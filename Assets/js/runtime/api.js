import {lookParameters, normalizeLook} from '../lib/look.js';
import {heightGrid, rng, rockJitter, valueNoise2D} from '../lib/noise.js';

const noise = valueNoise2D(7);
const defaultStepCount = 200;

export const API_NAMES = [
    'THREE', 'param', 'choice', 'groundAt', 'model', 'seed', 'rand', 'noise', 'animate',
    'camera', 'look', 'fog', 'sky', 'sun', 'terrain', 'water', 'sphere', 'box', 'torus', 'rock', 'palm', 'scatter',
];

export function createApi({THREE, Sky, Water, waterNormals, loadModel, params = new Map()}) {
    const group = new THREE.Group();
    const animators = [];
    const paramDefs = [];
    const names = new Set();
    const cameraSpec = {pos: [-22, 3.5, -24], target: [4, 2.5, 6], fov: 50};
    const env = {
        sunDir: new THREE.Vector3(0.3, 0.5, -0.8).normalize(),
        sun: null,
        sky: null,
        water: null,
        height: null,
        fog: null,
    };
    let seed = 1;

    const lookOverrides = Object.fromEntries(lookParameters
        .filter(({name}) => typeof params.get(name) === 'number')
        .map(({key, name}) => [key, params.get(name)]));

    function look(options) {
        group.userData.look = normalizeLook(options === false ? false : {...options, ...lookOverrides});
    }
    look();

    function add(object) {
        group.add(object);
        return object;
    }

    function define(def) {
        if (names.has(def.name)) return;
        names.add(def.name);
        paramDefs.push(def);
    }

    function material(value = {}) {
        if (value instanceof THREE.Material) return value;
        const preset = typeof value === 'string' ? {kind: value} : value;
        const base = {
            color: preset.color ?? 'rgb(204, 204, 204)',
            roughness: preset.roughness ?? 0.6,
            metalness: preset.metalness ?? 0,
            flatShading: Boolean(preset.flat),
        };
        if (preset.kind === 'metal') Object.assign(base, {metalness: 1, roughness: preset.roughness ?? 0.25});
        if (preset.kind === 'glass') {
            return new THREE.MeshPhysicalMaterial({...base, transmission: 1, roughness: 0.05, thickness: 1, ior: 1.5});
        }
        if (preset.kind === 'glow') {
            return new THREE.MeshStandardMaterial({...base, emissive: base.color, emissiveIntensity: preset.intensity ?? 2});
        }
        return new THREE.MeshStandardMaterial(base);
    }

    function place(object, {pos, rot, scale, shadow}) {
        if (pos) object.position.set(...pos);
        if (Array.isArray(rot)) object.rotation.set(...rot);
        else if (rot != null) object.rotation.y = rot;
        if (Array.isArray(scale)) object.scale.set(...scale);
        else if (scale != null) object.scale.setScalar(scale);
        object.traverse(child => {
            if (!child.isMesh) return;
            child.castShadow = shadow !== false;
            child.receiveShadow = true;
        });
        return add(object);
    }

    const api = {
        THREE, look,
        param(name, min, max, value, options = {}) {
            const opt = typeof options === 'number' ? {step: options} : options;
            define({kind: 'range', name, min, max, value, step: opt.step ?? (max - min) / defaultStepCount, group: opt.group ?? 'misc'});
            return params.has(name) ? params.get(name) : value;
        },

        choice(name, options, value = options[0], {group = 'misc'} = {}) {
            define({kind: 'choice', name, options: [...options], value, group});
            const stored = params.get(name);
            return options.includes(stored) ? stored : value;
        },

        groundAt(x, z) {
            return env.height ? env.height(x, z) : 0;
        },

        model(options = {}) {
            const object = place(new THREE.Group(), options);
            loadModel(options, object);
            return object;
        },

        seed(value) {
            seed = value;
        },

        rand(value = seed) {
            return rng(value);
        },

        noise,

        animate(fn) {
            animators.push(fn);
        },

        camera(options) {
            Object.assign(cameraSpec, options);
        },

        fog({color = 'rgb(232, 201, 168)', density = 0.006} = {}) {
            env.fog = new THREE.FogExp2(color, density);
        },

        sky({elevation = 9, azimuth = 30, turbidity = 6, rayleigh = 2.2, clouds = 0.4} = {}) {
            const phi = THREE.MathUtils.degToRad(90 - elevation);
            const theta = THREE.MathUtils.degToRad(azimuth);
            env.sunDir.setFromSphericalCoords(1, phi, theta);
            const sky = new Sky();
            sky.scale.setScalar(10000);
            const uniforms = sky.material.uniforms;
            uniforms.turbidity.value = turbidity;
            uniforms.rayleigh.value = rayleigh;
            uniforms.mieCoefficient.value = 0.006;
            uniforms.mieDirectionalG.value = 0.85;
            uniforms.sunPosition.value.copy(env.sunDir);
            uniforms.cloudCoverage.value = clouds;
            env.sky = add(sky);
            return sky;
        },

        sun({color = 'rgb(255, 210, 160)', intensity = 3, area = 60} = {}) {
            const light = new THREE.DirectionalLight(color, intensity);
            light.position.copy(env.sunDir).multiplyScalar(80);
            light.castShadow = true;
            light.shadow.mapSize.set(2048, 2048);
            Object.assign(light.shadow.camera, {left: -area, right: area, top: area, bottom: -area, far: 250});
            light.shadow.bias = -0.0005;
            env.sun = add(light);
            add(new THREE.HemisphereLight('rgb(143, 180, 224)', 'rgb(220, 195, 154)', 0.4));
            return light;
        },

        terrain({
            size = 200, segments = 160, height = () => 0,
            low = 'rgb(164, 138, 100)', high = 'rgb(220, 195, 154)', blend = [-0.2, 0.8],
        } = {}) {
            const {positions, indices} = heightGrid(height, size, segments);
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            geometry.setIndex(new THREE.BufferAttribute(indices, 1));
            geometry.computeVertexNormals();
            const lowColor = new THREE.Color(low);
            const highColor = new THREE.Color(high);
            const color = new THREE.Color();
            const colors = new Float32Array(positions.length);
            for (let i = 0; i < colors.length; i += 3) {
                color.copy(lowColor).lerp(highColor, THREE.MathUtils.smoothstep(positions[i + 1], blend[0], blend[1]));
                color.toArray(colors, i);
            }
            geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
            const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({vertexColors: true, roughness: 0.95}));
            mesh.userData.height = height;
            env.height = height;
            return place(mesh, {});
        },

        water({level = 0, color = 'rgb(29, 95, 115)', distortion = 2.5} = {}) {
            const water = new Water(new THREE.PlaneGeometry(4000, 4000), {
                textureWidth: 512,
                textureHeight: 512,
                waterNormals: waterNormals(),
                sunDirection: env.sunDir.clone(),
                sunColor: 'white',
                waterColor: color,
                distortionScale: distortion,
                fog: true,
            });
            water.rotation.x = -Math.PI / 2;
            water.position.y = level;
            env.water = add(water);
            return water;
        },

        sphere(options = {}) {
            const geometry = new THREE.SphereGeometry(options.r ?? 1, 48, 24);
            return place(new THREE.Mesh(geometry, material(options.material)), options);
        },

        box(options = {}) {
            const geometry = new THREE.BoxGeometry(...(options.size ?? [1, 1, 1]));
            return place(new THREE.Mesh(geometry, material(options.material)), options);
        },

        torus(options = {}) {
            const geometry = new THREE.TorusKnotGeometry(options.r ?? 1, options.tube ?? 0.3, 160, 24);
            return place(new THREE.Mesh(geometry, material(options.material)), options);
        },

        rock(options = {}) {
            const geometry = new THREE.IcosahedronGeometry(1, options.detail ?? 1);
            const positions = geometry.attributes.position;
            for (let i = 0; i < positions.count; i++) {
                const x = positions.getX(i);
                const y = positions.getY(i);
                const z = positions.getZ(i);
                const [a, b, c] = rockJitter(x, y, z, options.seed);
                positions.setXYZ(i, x * a, y * b, z * c);
            }
            geometry.computeVertexNormals();
            const surface = material({color: options.color ?? 'rgb(107, 97, 88)', roughness: 0.9, flat: true});
            return place(new THREE.Mesh(geometry, surface), options);
        },

        palm(options = {}) {
            const h = options.height ?? 7;
            const lean = options.lean ?? 0.2;
            const curve = new THREE.QuadraticBezierCurve3(
                new THREE.Vector3(),
                new THREE.Vector3(lean * h, h * 0.5, 0),
                new THREE.Vector3(lean * h * 1.6, h, 0),
            );
            const palm = new THREE.Group();
            const trunk = material({color: options.trunk ?? 'rgb(122, 90, 58)', roughness: 1});
            palm.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.22, 8), trunk));
            const leafMaterial = new THREE.MeshStandardMaterial({
                color: options.leaf ?? 'rgb(63, 122, 58)', roughness: 0.8, side: THREE.DoubleSide,
            });
            const top = curve.getPoint(1);
            for (let i = 0; i < 8; i++) {
                const leaf = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 4.2, 1, 6), leafMaterial);
                const positions = leaf.geometry.attributes.position;
                for (let v = 0; v < positions.count; v++) {
                    const y = positions.getY(v) + 2.1;
                    positions.setXYZ(v, positions.getX(v) * (1 - y / 4.6), y, -0.12 * y * y);
                }
                leaf.geometry.computeVertexNormals();
                leaf.position.copy(top);
                leaf.rotation.set(-1.1, (i / 8) * Math.PI * 2, 0, 'YXZ');
                palm.add(leaf);
            }
            return place(palm, options);
        },

        scatter(count, [x0, z0, x1, z1], make, value = seed) {
            const random = rng(value);
            for (let i = 0; i < count; i++) {
                make(x0 + random() * (x1 - x0), z0 + random() * (z1 - z0), random, i);
            }
        },
    };

    return {api, group, animators, env, cameraSpec, paramDefs};
}
