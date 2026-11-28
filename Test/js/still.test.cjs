const assert = require('node:assert/strict');
const {test} = require('node:test');

const stillModule = import('../../Assets/js/runtime/still.js');
const threeModule = import('../../Assets/vendor/three@0.187.0/build/three.module.js');

async function fixture() {
    const {createStillRuntime} = await stillModule;
    const THREE = await threeModule;
    const camera = new THREE.PerspectiveCamera();
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight();
    scene.add(sun);
    const calls = [];
    const messages = [];
    let target = null;
    const renderer = {
        autoClear: true,
        getDrawingBufferSize: size => size.set(800, 600),
        getRenderTarget: () => target,
        setRenderTarget: value => { target = value; },
        render(scene, camera) { calls.push({target, scene, jitter: camera.view?.enabled, sun: sun.position.toArray()}); },
        domElement: {toBlob: (callback, mime) => callback(new Blob(['png'], {type: mime}))},
    };
    const runtime = {
        camera, scene,
        render: () => renderer.render(scene, camera),
        handleMessage: async () => {},
        dispose: () => {},
    };
    const still = createStillRuntime({
        THREE, renderer, runtime, getSun: () => sun, random: () => 0.75,
        reply: (type, payload) => messages.push({type, ...payload}),
    });
    return {THREE, still, scene, camera, sun, calls, messages};
}

test('still mode reports each supported sample total and restarts after a parameter or camera edit', async () => {
    const {still, camera, messages} = await fixture();
    const progress = () => messages.filter(({type}) => type === 'progress').at(-1);
    for (const total of [8, 32, 128]) {
        still.handleMessage({type: 'render', mode: 'still', samples: total});
        for (let i = 0; i < total + 1; i++) still.render();
        assert.deepEqual(progress(), {type: 'progress', sample: total, total});

        await still.handleMessage({type: 'set-param', name: 'height', value: 10});
        still.render();
        assert.deepEqual(progress(), {type: 'progress', sample: 1, total});

        camera.position.x++;
        still.render();
        assert.deepEqual(progress(), {type: 'progress', sample: 1, total});
    }
});

test('still mode uses half-float targets, jitters the scene, and exports only after refinement', async () => {
    const {THREE, still, camera, sun, scene, calls, messages} = await fixture();
    const originalSun = sun.position.toArray();
    still.handleMessage({type: 'render', mode: 'still', samples: 8});
    still.handleMessage({type: 'export', id: 5});
    for (let i = 0; i < 7; i++) still.render();
    assert.equal(messages.some(({type}) => type === 'frame-blob'), false);

    still.render();
    const samples = calls.filter(call => call.scene === scene);
    assert.equal(samples.length, 8);
    assert.ok(samples.every(call => call.target.texture.type === THREE.HalfFloatType && call.jitter));
    assert.notDeepEqual(samples[0].sun, originalSun);
    assert.deepEqual(sun.position.toArray(), originalSun);
    assert.equal(camera.view, null);
    assert.equal(calls.at(-1).target, null);
    const result = messages.at(-1);
    assert.equal(result.type, 'frame-blob');
    assert.equal(result.id, 5);
    assert.equal(result.blob.type, 'image/png');
});

test('export dispatch uses the matching frame blob for the selected destination', async () => {
    const {createPngExporter} = await stillModule;
    const messages = [];
    const downloads = [];
    const uploads = [];
    const exporter = createPngExporter({
        send: message => messages.push(message),
        download: blob => downloads.push(blob),
        attachUrl: 'https://example.test/?scene_id=3',
        taskId: 12,
        csrf: 'token',
        fetch: async (url, options) => {
            uploads.push({url, options});
            return {ok: true, json: async () => ({id: 7})};
        },
    });
    const blob = new Blob(['png'], {type: 'image/png'});
    for (const destination of ['download', 'task', 'project']) {
        const result = exporter.request(destination);
        const {id} = messages.at(-1);
        assert.deepEqual(messages.at(-1), {type: 'export', id});
        await exporter.receive({type: 'frame-blob', id: id + 1, blob});
        assert.equal(downloads.length + uploads.length, ['download', 'task', 'project'].indexOf(destination));

        await exporter.receive({type: 'frame-blob', id, blob});
        assert.equal(await result, destination === 'download' ? undefined : 7);
    }
    assert.deepEqual(downloads, [blob]);
    assert.equal(new URL(uploads[0].url).searchParams.get('task_id'), '12');
    assert.equal(new URL(uploads[1].url).searchParams.has('task_id'), false);
    for (const {options} of uploads) {
        assert.equal(options.method, 'POST');
        assert.equal(options.headers['X-CSRF-Token'], 'token');
        assert.equal(options.body, blob);
    }
});
