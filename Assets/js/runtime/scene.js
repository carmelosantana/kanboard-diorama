import {errline} from '../lib/errline.js';
import {waterNormalPixels} from '../lib/noise.js';
import {API_NAMES, createApi} from './api.js';

const strings = {
    assetUnavailable: 'Model asset is unavailable.',
    modelUrlsUnsupported: "Model URLs aren't supported yet",
    modelUrlRequired: 'model() requires an asset URL.',
};
const ASSET_TIMEOUT_MS = 20_000;

export function sceneSource(code) {
    // Keep three wrapper lines before the scene source for errline().
    return 'export default function dioramaScene(api) {\n'
        + 'const { ' + API_NAMES.join(', ') + ' } = api;\n'
        + '\n' + code + '\n}\n';
}

async function compileBlob(code) {
    const url = URL.createObjectURL(new Blob([sceneSource(code)], {type: 'text/javascript'}));
    try {
        return {program: (await import(url)).default, url};
    } finally {
        URL.revokeObjectURL(url);
    }
}

function collectResources(group, resources, includeCached = false) {
    group.traverse(object => {
        if (object.userData.keep && !includeCached) return;
        if (object.geometry) resources.add(object.geometry);
        if (object.shadow) resources.add(object.shadow);
        for (const material of [].concat(object.material ?? [])) {
            if (!material) continue;
            resources.add(material);
            for (const value of Object.values(material)) {
                if (value?.isTexture) resources.add(value);
            }
            // Water exposes its otherwise private reflection target through the sampler.
            const reflection = material.uniforms?.mirrorSampler?.value?.renderTarget;
            if (reflection) resources.add(reflection);
        }
    });
    return resources;
}

function disposeGroup(group) {
    for (const resource of collectResources(group, new Set())) resource.dispose();
}

function prepareModel(THREE, root, atlas) {
    root.traverse(object => {
        object.userData.keep = true;
        if (!object.isMesh) return;
        const positionAO = object.geometry.getAttribute('_ao') ?? object.geometry.getAttribute('_AO');
        if (positionAO && !object.geometry.hasAttribute('color')) {
            const colors = new Float32Array(positionAO.count * 3);
            for (let i = 0; i < positionAO.count; i++) {
                colors.fill(positionAO.getX(i), i * 3, i * 3 + 3);
            }
            object.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        }
        for (const material of [].concat(object.material)) {
            if (positionAO) material.vertexColors = true;
            if (atlas && !material.map) material.map = atlas;
            material.needsUpdate = true;
        }
    });
}

export function createSceneRuntime({THREE, Sky, Water, GLTFLoader, renderer, reply, compile = compileBlob}) {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.5, 20000);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.6;
    renderer.shadowMap.enabled = true;

    const pendingAssets = new Map();
    const models = new Map();
    const loadedModels = new Set();
    const atlases = new Set();
    let assetId = 0;
    let assetRevision = 0;
    let normals;
    let loader;
    let pmrem;
    let environmentKey = null;
    let environment = null;
    let lastCamera = null;
    let lastCompilation;
    let lastRun;
    let current;
    let runId = 0;
    let disposed = false;

    function reportError(error, url) {
        reply('error', {line: url ? errline(error?.stack, url) : null, message: String(error?.message ?? error)});
    }

    function requestAsset(url) {
        const id = ++assetId;
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => receiveAsset({id}), ASSET_TIMEOUT_MS);
            pendingAssets.set(id, {resolve, reject, timeout});
            reply('need-asset', {id, url});
        });
    }

    function receiveAsset({id, bytes, error}) {
        const pending = pendingAssets.get(id);
        if (!pending) return;
        pendingAssets.delete(id);
        clearTimeout(pending.timeout);
        if (error === undefined && bytes instanceof ArrayBuffer && bytes.byteLength > 0) pending.resolve(bytes);
        else pending.reject(new Error(error === 'unsupported' ? strings.modelUrlsUnsupported : strings.assetUnavailable));
    }

    function getWaterNormals() {
        if (!normals) {
            normals = new THREE.DataTexture(waterNormalPixels(), 256, 256);
            normals.wrapS = normals.wrapT = THREE.RepeatWrapping;
            normals.needsUpdate = true;
        }
        return normals;
    }

    async function loadAtlas(bytes) {
        const url = URL.createObjectURL(new Blob([bytes]));
        try {
            const texture = await new THREE.TextureLoader().loadAsync(url);
            texture.flipY = false;
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
            return texture;
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    async function loadModel(url, atlasUrl) {
        const [bytes, atlasBytes] = await Promise.all([
            requestAsset(url),
            atlasUrl ? requestAsset(atlasUrl) : null,
        ]);
        if (!loader) {
            loader = new GLTFLoader();
            // Embedded GLB images have blob URLs. Use image loading under img-src.
            loader.register?.(parser => {
                parser.textureLoader = new THREE.TextureLoader(parser.options.manager);
                return {name: 'DIORAMA_image_loading'};
            });
        }
        const {scene: root} = await loader.parseAsync(bytes, '');
        let atlas;
        try {
            if (atlasBytes) atlas = await loadAtlas(atlasBytes);
            if (disposed) throw new Error(strings.assetUnavailable);
            prepareModel(THREE, root, atlas);
            loadedModels.add(root);
            if (atlas) atlases.add(atlas);
            return root;
        } catch (error) {
            const resources = collectResources(root, new Set(atlas ? [atlas] : []), true);
            for (const resource of resources) resource.dispose();
            throw error;
        }
    }

    function attachModel(build, {url, atlas, shadow}, group, line) {
        build.pendingModels++;
        const key = JSON.stringify([url, atlas]);
        if (!models.has(key)) {
            models.set(key, loadModel(url, atlas).catch(error => {
                models.delete(key);
                throw error;
            }));
        }
        models.get(key).then(root => {
            if (current !== build) return;
            const model = root.clone(true);
            model.traverse(object => {
                if (!object.isMesh) return;
                object.castShadow = shadow !== false;
                object.receiveShadow = true;
            });
            group.add(model);
            assetRevision++;
        }).catch(error => {
            if (current === build) reply('error', {line, message: String(error?.message ?? error), asset: true});
        }).finally(() => {
            build.pendingModels--;
        });
    }

    function prepareEnvironment(sky) {
        if (!sky) return {key: null, target: null};
        const uniforms = Object.values(sky.material.uniforms).map(({value}) => value?.toArray?.() ?? value);
        const key = JSON.stringify([uniforms, sky.position.toArray(), sky.quaternion.toArray(), sky.scale.toArray()]);
        if (key === environmentKey) return {key, target: environment};
        pmrem ??= new THREE.PMREMGenerator(renderer);
        const capture = new THREE.Scene();
        const mesh = new THREE.Mesh(sky.geometry, sky.material);
        mesh.scale.copy(sky.scale);
        mesh.position.copy(sky.position);
        mesh.quaternion.copy(sky.quaternion);
        capture.add(mesh);
        return {key, target: pmrem.fromScene(capture, 0, 0.1, camera.far)};
    }

    async function run({code, params}) {
        if (disposed) return;
        const id = ++runId;
        const start = performance.now();
        const queued = [];
        let build;
        let url;
        let cameraKey;
        let nextCamera;
        let nextEnvironment;
        let paramDefs;
        try {
            const values = params instanceof Map ? params : new Map(Object.entries(params ?? {}));
            lastRun = {code, params: values};
            if (!lastCompilation || lastCompilation.code !== code) lastCompilation = {code, result: compile(code)};
            const compiled = await lastCompilation.result;
            url = compiled.url;
            if (id !== runId) return;
            build = createApi({
                THREE, Sky, Water, waterNormals: getWaterNormals,
                params: values,
                loadModel(options, group) {
                    const {url, atlas, shadow} = options;
                    if (typeof url !== 'string' || !url) throw new Error(strings.modelUrlRequired);
                    const line = errline(new Error().stack, build.sourceUrl);
                    const load = () => attachModel(build, {url, atlas, shadow}, group, line);
                    if (build === current) load();
                    else queued.push(load);
                },
            });
            build.pendingModels = 0;
            build.sourceUrl = url;
            compiled.program(build.api);
            paramDefs = structuredClone(build.paramDefs);
            cameraKey = JSON.stringify(build.cameraSpec);
            if (cameraKey !== lastCamera) {
                const {pos, target, fov} = build.cameraSpec;
                nextCamera = camera.clone();
                nextCamera.position.set(...pos);
                nextCamera.lookAt(...target);
                nextCamera.fov = fov;
                nextCamera.updateProjectionMatrix();
            }
            nextEnvironment = prepareEnvironment(build.env.sky);
        } catch (error) {
            if (build) disposeGroup(build.group);
            if (id === runId) reportError(error, url);
            return;
        }

        const previous = current;
        const previousEnvironment = environment;
        current = build;
        scene.add(build.group);
        if (previous) scene.remove(previous.group);
        scene.fog = build.env.fog;
        environmentKey = nextEnvironment.key;
        environment = nextEnvironment.target;
        scene.environment = environment?.texture ?? null;
        if (nextCamera) {
            camera.copy(nextCamera);
            lastCamera = cameraKey;
        }

        if (previous) disposeGroup(previous.group);
        if (previousEnvironment !== environment) previousEnvironment?.dispose();
        reply('ran', {ms: performance.now() - start, objects: build.group.children.length, paramDefs});
        for (const load of queued) load();
        queued.length = 0;
    }

    function render(time) {
        if (disposed) return;
        try {
            for (const animate of current?.animators ?? []) animate(time);
            const water = current?.env.water;
            if (water) water.material.uniforms.time.value = time * 0.6;
        } catch (error) {
            current.animators.length = 0;
            reportError(error, current.sourceUrl);
        }
        renderer.render(scene, camera);
    }

    function dispose() {
        if (disposed) return;
        disposed = true;
        runId++;
        if (current) {
            scene.remove(current.group);
            disposeGroup(current.group);
            current = null;
        }
        scene.environment = null;
        environment?.dispose();
        pmrem?.dispose();
        normals?.dispose();
        // Include atlases even when every material in the model supplied its own texture.
        const modelResources = new Set(atlases);
        for (const model of loadedModels) collectResources(model, modelResources, true);
        for (const resource of modelResources) resource.dispose();
        for (const id of pendingAssets.keys()) receiveAsset({id});
        loadedModels.clear();
        atlases.clear();
        models.clear();
    }

    return {
        scene, camera, render, dispose,
        get assetRevision() { return assetRevision; },
        get hasPendingAssets() { return (current?.pendingModels ?? 0) > 0; },
        handleMessage(message) {
            if (message.type === 'run') return run(message);
            if (message.type === 'set-param' && lastRun && typeof message.name === 'string') {
                const params = new Map(lastRun.params);
                params.set(message.name, message.value);
                return run({code: lastRun.code, params});
            }
            if (message.type === 'asset') receiveAsset(message);
        },
    };
}
