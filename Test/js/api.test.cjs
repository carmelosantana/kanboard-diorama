const assert = require('node:assert/strict');
const {test} = require('node:test');

const apiModule = import('../../Assets/js/runtime/api.js');
const noiseModule = import('../../Assets/js/lib/noise.js');
const sceneModule = import('../../Assets/js/runtime/scene.js');
const threeModule = import('../../Assets/vendor/three@0.187.0/build/three.module.js');

async function apiWith(params) {
    const {createApi} = await apiModule;
    return createApi({THREE: await threeModule, params: new Map(params)});
}

test('param records each name once and returns the stored value, including zero', async () => {
    const {api, paramDefs} = await apiWith([['size', 0]]);
    assert.equal(api.param('size', 0, 10, 4), 0);
    assert.equal(api.param('size', 0, 20, 8, {group: 'objects'}), 0);
    assert.equal(api.param('slope', 0, 10, 2, {step: 1, group: 'terrain'}), 2);
    assert.deepEqual(paramDefs, [
        {kind: 'range', name: 'size', min: 0, max: 10, value: 4, step: 0.05, group: 'misc'},
        {kind: 'range', name: 'slope', min: 0, max: 10, value: 2, step: 1, group: 'terrain'},
    ]);
});

test('choice honours stored values only while they are in the options', async () => {
    const {api, paramDefs} = await apiWith([['material', 'glass'], ['sky', 'storm']]);
    assert.equal(api.choice('material', ['metal', 'glass']), 'glass');
    assert.equal(api.choice('sky', ['clear', 'dusk'], 'dusk', {group: 'sky'}), 'dusk');
    assert.deepEqual(paramDefs, [
        {kind: 'choice', name: 'material', options: ['metal', 'glass'], value: 'metal', group: 'misc'},
        {kind: 'choice', name: 'sky', options: ['clear', 'dusk'], value: 'dusk', group: 'sky'},
    ]);
});

test('rng generates the same first five values for the same seed', async () => {
    const {rng} = await noiseModule;
    const samples = (seed) => Array.from({length: 5}, rng(seed));
    const values = samples(42);
    assert.deepEqual(values, samples(42));
    assert.notDeepEqual(values, samples(43));
    assert.equal(new Set(values).size, 5);
    assert.ok(values.every(value => value >= 0 && value < 1));
});

test('equal vertex positions get equal rock jitter', async () => {
    const {rockJitter} = await noiseModule;
    assert.deepEqual(rockJitter(0.1, -0.2, 0.3, 17), rockJitter(0.1, -0.2, 0.3, 17));
    assert.notDeepEqual(rockJitter(0.1, -0.2, 0.3, 17), rockJitter(0.2, -0.2, 0.3, 17));
});

test('the manifest lists exactly the exposed API names', async () => {
    const {API_NAMES} = await apiModule;
    const manifest = require('../../Assets/js/lib/api-manifest.json');
    const {api} = await apiWith();
    assert.deepEqual(manifest.map(entry => entry.name).sort(), [...API_NAMES].sort());
    assert.deepEqual(Object.keys(api).sort(), [...API_NAMES].sort());
});

async function sceneFixture(options = {}) {
    const {createSceneRuntime, sceneSource} = await sceneModule;
    const THREE = await threeModule;
    const messages = [];
    const models = [];
    // Import the same generated module source as the browser without requiring blob URL support in Node.
    const compile = async code => {
        const url = 'data:text/javascript,' + encodeURIComponent(sceneSource(code));
        return {program: (await import(url)).default, url};
    };
    const runtime = createSceneRuntime({
        THREE,
        GLTFLoader: class {
            async parseAsync(bytes) {
                models.push(bytes);
                return {scene: new THREE.Group()};
            }
        },
        renderer: {shadowMap: {}, render() {}},
        compile,
        reply: (type, payload) => messages.push({type, ...payload}),
        ...options,
    });
    return {runtime, messages, models};
}

test('a failed run preserves the last good scene, and a later run disposes it', async () => {
    const {runtime, messages} = await sceneFixture();
    await runtime.handleMessage({type: 'run', code: "fog({density: 0.2}); box({size: [param('size', 1, 4, 2), 1, 1]});", params: {size: 3}});
    const [lastGood] = runtime.scene.children;
    const [mesh] = lastGood.children;
    assert.equal(mesh.geometry.parameters.width, 3);
    assert.equal(messages[0].type, 'ran');
    assert.equal(messages[0].objects, 1);
    let disposed = 0;
    mesh.geometry.addEventListener('dispose', () => disposed++);

    await runtime.handleMessage({type: 'run', code: "camera({pos: [0, 0, 0]});\nsphere(); throw new Error('broken');"});
    assert.deepEqual(messages.at(-1), {type: 'error', line: 2, message: 'broken'});
    assert.deepEqual(runtime.scene.children, [lastGood]);
    assert.equal(runtime.scene.fog.density, 0.2);
    assert.deepEqual(runtime.camera.position.toArray(), [-22, 3.5, -24]);
    assert.equal(disposed, 0);

    await runtime.handleMessage({type: 'run', code: 'sphere();'});
    assert.equal(runtime.scene.fog, null);
    assert.equal(disposed, 1);
    runtime.dispose();
});

test('model requests bytes via the bridge and shares the load for a repeated URL', async () => {
    const {runtime, messages, models} = await sceneFixture();
    await runtime.handleMessage({type: 'run', code: "model({url: 'tree.glb'}); model({url: 'tree.glb'});"});
    const needs = messages.filter(({type}) => type === 'need-asset');
    assert.equal(needs.length, 1);
    assert.equal(needs[0].url, 'tree.glb');
    const bytes = new ArrayBuffer(12);
    await runtime.handleMessage({type: 'asset', id: needs[0].id, bytes});
    await new Promise(setImmediate);
    assert.deepEqual(models, [bytes]);
    assert.deepEqual(runtime.scene.children[0].children.map(group => group.children.length), [1, 1]);
    runtime.dispose();
});

test('set-param rebuilds the current script with other parameters preserved', async () => {
    const {runtime, messages} = await sceneFixture();
    await runtime.handleMessage({type: 'set-param', name: 'width', value: 4});
    assert.deepEqual(messages, []);
    await runtime.handleMessage({
        type: 'run',
        code: "box({size: [param('width', 1, 5, 2), param('height', 1, 5, 2), 1]});",
        params: {width: 3, height: 5},
    });
    await runtime.handleMessage({type: 'set-param', name: 'width', value: 4});
    const {width, height} = runtime.scene.children[0].children[0].geometry.parameters;
    assert.deepEqual([width, height], [4, 5]);
    assert.deepEqual(messages.map(({type}) => type), ['ran', 'ran']);
    runtime.dispose();
});

test('PMREM reuses equivalent skies and swaps or clears the target with the scene', async () => {
    const THREE = await threeModule;
    const targets = [];
    const {runtime, messages} = await sceneFixture({
        THREE: {
            ...THREE,
            PMREMGenerator: class {
                fromScene(capture) {
                    if (capture.children[0].material.uniforms.cloudCoverage.value < 0) throw new Error('capture failed');
                    const target = {texture: new THREE.Texture(), disposals: 0, dispose() { this.disposals++; }};
                    targets.push(target);
                    return target;
                }
                dispose() {}
            },
        },
        Sky: class extends THREE.Mesh {
            constructor() {
                const uniforms = Object.fromEntries(
                    ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG', 'cloudCoverage'].map(name => [name, {value: 0}]),
                );
                uniforms.sunPosition = {value: new THREE.Vector3()};
                super(new THREE.BoxGeometry(), new THREE.ShaderMaterial({uniforms}));
            }
        },
    });
    const run = code => runtime.handleMessage({type: 'run', code});
    await run('sky();');
    await run('sky(); sphere();');
    assert.equal(targets.length, 1);
    assert.equal(runtime.scene.environment, targets[0].texture);

    await run('sky({clouds: -1});');
    assert.equal(messages.at(-1).type, 'error');
    assert.equal(runtime.scene.environment, targets[0].texture);
    assert.equal(runtime.scene.children[0].children.length, 2);
    assert.equal(targets[0].disposals, 0);

    await run('sky().rotation.y = 0.6;');
    assert.equal(targets.length, 2);
    assert.equal(targets[0].disposals, 1);
    assert.equal(runtime.scene.environment, targets[1].texture);

    await run('sphere();');
    assert.equal(runtime.scene.environment, null);
    assert.equal(targets[1].disposals, 1);
    runtime.dispose();
});
