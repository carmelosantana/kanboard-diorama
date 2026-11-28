const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {test} = require('node:test');

const stillModule = import('../../Assets/js/runtime/still.js');
const threeModule = import('../../Assets/vendor/three@0.187.0/build/three.module.js');

async function fixture({compile, GLTFLoader} = {}) {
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
        shadowMap: {},
        getDrawingBufferSize: size => size.set(800, 600),
        getRenderTarget: () => target,
        setRenderTarget: value => { target = value; },
        render(scene, camera) { calls.push({target, scene, jitter: camera.view?.enabled, sun: sun.position.toArray()}); },
        domElement: {toBlob: (callback, mime) => callback(new Blob(['png'], {type: mime}))},
    };
    const reply = (type, payload) => messages.push({type, ...payload});
    const {createSceneRuntime} = await import('../../Assets/js/runtime/scene.js');
    const runtime = compile ? createSceneRuntime({THREE, renderer, compile, GLTFLoader, reply}) : {
        camera, scene,
        render: () => renderer.render(scene, camera),
        handleMessage: async () => {},
        dispose: () => {},
    };
    const still = createStillRuntime({
        THREE, renderer, runtime, getSun: () => sun, random: () => 0.75,
        reply,
    });
    return {THREE, still, scene: runtime.scene, camera: runtime.camera, sun, calls, messages};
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

test('the frame loads the still module and dispatches render and export on its bound channel', async () => {
    const source = ['lib/bridge.js', 'lib/module-urls.js', 'runtime/boot.js']
        .map(file => readFileSync(resolve(__dirname, '../../Assets/js', file), 'utf8'))
        .join('\n');
    const {runtimeFiles, startRuntimeFrame} = await import('data:text/javascript,' + encodeURIComponent(source));
    assert.equal(runtimeFiles['js/runtime/still.js'], 'js/runtime/still.js');

    const {still, messages} = await fixture();
    const origin = 'https://kanboard.example';
    const nonce = 'still-test';
    const parent = {postMessage() {}};
    let onMessage;
    const frame = {parent, addEventListener: (type, listener) => { onMessage = listener; }};
    startRuntimeFrame(frame, nonce, async () => still);
    const send = (data, event = {}) => onMessage({source: parent, origin, data: {nonce, ...data}, ...event});

    await send({type: 'load-runtime'});
    await send({type: 'render', mode: 'still', samples: 8});
    await send({type: 'export', id: 17}, {origin: 'https://other.example'});
    await send({type: 'export', id: 18});
    for (let i = 0; i < 7; i++) still.render();
    assert.deepEqual(messages.at(-1), {type: 'progress', sample: 7, total: 8});
    assert.equal(messages.some(({type}) => type === 'frame-blob'), false);
    still.render();
    assert.deepEqual(messages.filter(({type}) => type === 'frame-blob').map(({id}) => id), [18]);
});

test('a model arriving mid-refinement resets samples and export waits for every model', async () => {
    const decodes = [];
    const {THREE, still, scene, messages} = await fixture({
        compile: async () => ({
            program({model}) {
                model({url: 'tree.glb'});
                model({url: 'rock.glb'});
            },
        }),
        GLTFLoader: class {
            parseAsync() {
                return new Promise(resolve => decodes.push(resolve));
            }
        },
    });
    const progress = () => messages.filter(({type}) => type === 'progress').at(-1)?.sample;
    const blobs = () => messages.filter(({type}) => type === 'frame-blob');
    await still.handleMessage({type: 'run', code: 'models'});
    const [tree, rock] = messages.filter(({type}) => type === 'need-asset');
    await still.handleMessage({type: 'render', mode: 'still', samples: 8});
    await still.handleMessage({type: 'export', id: 5});
    for (let i = 0; i < 3; i++) still.render();
    assert.equal(progress(), 3);

    async function deliver({id}) {
        await still.handleMessage({type: 'asset', id, bytes: new ArrayBuffer(12)});
    }

    await deliver(tree);
    still.render();
    assert.equal(progress(), 4);
    decodes.shift()({scene: new THREE.Group()});
    await new Promise(setImmediate);
    assert.equal(scene.children[0].children[0].children.length, 1);
    const beforeReset = messages.length;
    still.render();
    assert.equal(messages[beforeReset].sample, 0);
    for (let i = 1; i < 8; i++) still.render();
    assert.equal(progress(), 8);
    assert.deepEqual(blobs(), []);

    await deliver(rock);
    still.render();
    assert.deepEqual(blobs(), []);
    decodes.shift()({scene: new THREE.Group()});
    await new Promise(setImmediate);
    for (let i = 0; i < 7; i++) still.render();
    assert.equal(progress(), 7);
    assert.deepEqual(blobs(), []);
    still.render();
    assert.equal(progress(), 8);
    assert.deepEqual(blobs().map(({id}) => id), [5]);
});

test('Studio sends the selected still tier and attaches only a PNG returned on the preview channel', async t => {
    const {startStudio} = await import('../../Assets/js/studio.js');
    class Control extends EventTarget {
        dataset = {};
        children = [];
        attributes = {};
        append(child) { this.children.push(child); }
        setAttribute(name, value) { this.attributes[name] = value; }
        before(control) { this.previous = control; }
        after(control) { this.next = control; }
        focus() { this.focused = true; }
    }
    const elements = Object.fromEntries(
        ['shell', 'diorama-frame', 'code', 'run', 'autorun', 'gutter', 'overlay', 'log', 'populate',
            'st-mode', 'still-samples', 'progress', 'export'].map(id => [id, new Control()]),
    );
    const {shell, code, progress} = elements;
    const frame = elements['diorama-frame'];
    const samples = elements['still-samples'];
    const exportButton = elements.export;
    const modes = ['live', 'still'].map(mode => Object.assign(new Control(), {dataset: {mode}, textContent: mode}));
    shell.dataset = {scene: '{"task_id":12}', csrf: 'token'};
    shell.querySelectorAll = () => [];
    shell.querySelector = () => new Control();
    frame.src = 'https://kanboard.example/frame#channel';
    const posted = [];
    frame.contentWindow = {postMessage: (message, target) => posted.push({message, target})};
    code.value = 'box();';
    exportButton.dataset.attachUrl = '/diorama/scene/3/export';
    const document = {
        baseURI: 'https://kanboard.example/diorama/scene/3',
        getElementById: id => elements[id],
        querySelectorAll: () => modes,
        createElement: () => new Control(),
    };
    const window = new EventTarget();
    t.mock.method(globalThis, 'fetch', async () => ({ok: true, json: async () => ({id: 7})}));
    Object.assign(globalThis, {document, window});
    t.after(() => {
        delete globalThis.document;
        delete globalThis.window;
    });

    const receive = (message, origin = 'null') => window.dispatchEvent(Object.assign(new Event('message'), {
        source: frame.contentWindow, origin, data: {nonce: 'channel', ...message},
    }));
    startStudio();
    receive({type: 'ready'});
    receive({type: 'ran'});
    assert.deepEqual(samples.children.map(({value}) => value), ['8', '32', '128']);
    assert.equal(samples.value, '32');
    assert.equal(samples.disabled, true);
    modes[1].dispatchEvent(new Event('click'));
    samples.value = '8';
    samples.dispatchEvent(new Event('change'));
    assert.deepEqual(posted.at(-1), {
        message: {type: 'render', mode: 'still', samples: 8, nonce: 'channel'}, target: '*',
    });
    assert.equal(modes[1].attributes['aria-pressed'], 'true');
    receive({type: 'progress', sample: 7, total: 8});
    assert.equal(progress.value, 7);

    const destinations = exportButton.previous;
    assert.deepEqual(destinations.children.map(({value}) => value), ['download', 'task', 'project']);
    destinations.value = 'task';
    exportButton.dispatchEvent(new Event('click'));
    const request = posted.at(-1).message;
    assert.equal(request.type, 'export');
    assert.equal(modes[0].disabled, true);
    const blob = new Blob(['test'], {type: 'image/png'});
    receive({type: 'frame-blob', id: request.id, blob}, 'https://other.example');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(fetch.mock.callCount(), 0);

    receive({type: 'progress', sample: 8, total: 8});
    receive({type: 'frame-blob', id: request.id, blob});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(progress.value, 8);
    assert.equal(fetch.mock.callCount(), 1);
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(url.href, 'https://kanboard.example/diorama/scene/3/export?task_id=12');
    assert.equal(options.body, blob);
    assert.equal(exportButton.focused, true);
    assert.equal(modes[0].disabled, false);

    t.mock.timers.enable({apis: ['setTimeout']});
    for (const finish of [
        () => t.mock.timers.tick(30_000),
        () => receive({type: 'error', message: 'Model asset is unavailable.'}),
    ]) {
        exportButton.dispatchEvent(new Event('click'));
        const {id} = posted.at(-1).message;
        assert.equal(exportButton.disabled, true);
        finish();
        await new Promise(setImmediate);
        assert.equal(exportButton.disabled, false);
        assert.equal(destinations.disabled, false);
        assert.equal(modes[0].disabled, false);
        assert.equal(samples.disabled, false);
        assert.equal(exportButton.next.textContent, 'Could not export the PNG.');
        receive({type: 'frame-blob', id, blob});
        await new Promise(setImmediate);
        assert.equal(fetch.mock.callCount(), 1);
    }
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
