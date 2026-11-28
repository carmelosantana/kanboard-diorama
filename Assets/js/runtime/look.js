import {normalizeLook} from '../lib/look.js';

const defaultLook = Object.freeze(normalizeLook());

export function sceneLook(scene) {
    return scene.children.find(object => object.userData.look)?.userData.look ?? defaultLook;
}

const vertexShader = /* glsl */ `
    varying vec2 vUv;
    void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
    }
`;

const toneFragment = /* glsl */ `
    uniform sampler2D inputMap;
    varying vec2 vUv;
    #include <tonemapping_pars_fragment>

    void main() {
        vec4 color = texture2D(inputMap, vUv);
        gl_FragColor = vec4(ACESFilmicToneMapping(color.rgb), color.a);
    }
`;

const blurFragment = /* glsl */ `
    uniform sampler2D inputMap;
    uniform vec2 direction;
    uniform float focus, band, radius, saturation, contrast;
    uniform bool grade;
    varying vec2 vUv;

    void main() {
        float weight = smoothstep(band * 0.5, max(focus, 1.0 - focus), abs(vUv.y - focus));
        vec2 delta = direction * (radius * weight / 6.0);
        vec4 color = texture2D(inputMap, vUv);
        if (weight > 0.0 && radius > 0.0) {
            float sum = 1.0;
            for (int i = 1; i <= 6; ++i) {
                float offset = float(i);
                float gaussian = exp(-0.125 * offset * offset);
                color += gaussian * (texture2D(inputMap, vUv + delta * offset)
                    + texture2D(inputMap, vUv - delta * offset));
                sum += 2.0 * gaussian;
            }
            color /= sum;
        }
        if (grade) {
            float luminance = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
            color.rgb = mix(vec3(luminance), color.rgb, saturation);
            color.rgb = clamp((color.rgb - 0.5) * contrast + 0.5, 0.0, 1.0);
        }
        gl_FragColor = color;
        #include <colorspace_fragment>
    }
`;

export function createLookPass({THREE, renderer}) {
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const scene = new THREE.Scene();
    const geometry = new THREE.PlaneGeometry(2, 2);
    const options = {vertexShader, toneMapped: false, depthTest: false, depthWrite: false};
    const tone = new THREE.ShaderMaterial({
        ...options, fragmentShader: toneFragment,
        uniforms: {inputMap: {value: null}, toneMappingExposure: {value: 1}},
    });
    const blur = new THREE.ShaderMaterial({
        ...options, fragmentShader: blurFragment,
        uniforms: {
            inputMap: {value: null},
            direction: {value: new THREE.Vector2()},
            focus: {value: 0}, band: {value: 0}, radius: {value: 0},
            saturation: {value: 1}, contrast: {value: 1}, grade: {value: false},
        },
    });
    const quad = new THREE.Mesh(geometry, tone);
    quad.frustumCulled = false;
    quad.userData.look = true;
    scene.add(quad);

    const size = new THREE.Vector2();
    const targetOptions = {type: THREE.HalfFloatType};
    const toneMapped = new THREE.WebGLRenderTarget(1, 1, {...targetOptions, depthBuffer: false});
    const horizontal = toneMapped.clone();
    let live;

    function draw(material, source, destination) {
        material.uniforms.inputMap.value = source.texture;
        quad.material = material;
        renderer.setRenderTarget(destination);
        renderer.render(scene, camera);
    }

    function apply(source, settings, cache = false) {
        const {width, height} = source;
        toneMapped.setSize(width, height);
        horizontal.setSize(width, height);
        const target = renderer.getRenderTarget();
        try {
            // SceneRuntime uses ACES. Three leaves ordinary render targets in linear HDR.
            tone.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
            draw(tone, source, toneMapped);
            const {uniforms} = blur;
            for (const key of ['focus', 'band', 'saturation', 'contrast']) uniforms[key].value = settings[key];
            uniforms.radius.value = settings.blur * 12 * height / 1080;
            uniforms.direction.value.set(1 / width, 0);
            uniforms.grade.value = false;
            draw(blur, toneMapped, horizontal);
            uniforms.direction.value.set(0, 1 / height);
            uniforms.grade.value = true;
            draw(blur, horizontal, cache ? toneMapped : target);
        } finally {
            renderer.setRenderTarget(target);
        }
        if (cache) return toneMapped.texture;
    }

    return {
        apply,
        renderLive(drawFrame, settings) {
            const {x: width, y: height} = renderer.getDrawingBufferSize(size);
            live ??= new THREE.WebGLRenderTarget(width, height, {...targetOptions, samples: 4});
            live.setSize(width, height);
            const target = renderer.getRenderTarget();
            try {
                renderer.setRenderTarget(live);
                drawFrame();
            } finally {
                renderer.setRenderTarget(target);
            }
            apply(live, settings);
        },
        dispose() {
            live?.dispose();
            toneMapped.dispose();
            horizontal.dispose();
            tone.dispose();
            blur.dispose();
            geometry.dispose();
        },
    };
}
