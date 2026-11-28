const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {test} = require('node:test');

const stillModule = import('../../Assets/js/runtime/still.js');
const threeModule = import('../../Assets/vendor/three@0.187.0/build/three.module.js');

async function fixture({compile, GLTFLoader, lookPass} = {}) {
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
        render(scene, camera) { calls.push({target, scene, map: scene.children[0]?.material?.map, jitter: camera.view?.enabled, sun: sun.position.toArray()}); },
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
        THREE, renderer, runtime, getSun: () => sun, random: () => 0.75, lookPass,
        reply,
    });
    return {THREE, still, runtime, scene: runtime.scene, camera: runtime.camera, sun, calls, messages};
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

test('still applies Look once to the resolved image and exports the displayed result', async () => {
    const applies = [];
    const output = {};
    const lookPass = {apply(...args) { applies.push(args); return output; }};
    const {still, calls, messages} = await fixture({lookPass});
    await still.handleMessage({type: 'render', mode: 'still', samples: 32});
    await still.handleMessage({type: 'export', id: 3});
    for (let i = 0; i < 31; i++) still.render();
    assert.equal(applies.length, 0);
    still.render();
    assert.equal(applies.length, 1);
    const [source, settings] = applies[0];
    assert.equal(source.depthBuffer, false);
    assert.equal(settings.enabled, true);
    assert.equal(messages.at(-1).type, 'frame-blob');
    still.render();
    assert.equal(applies.length, 1);
    assert.equal(calls.at(-1).map, output);

    await still.handleMessage({type: 'set-param', name: 'look.focus', value: 0.2});
    for (let i = 0; i < 32; i++) still.render();
    assert.equal(applies.length, 2);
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
    const replies = [];
    let reportAnimationError;
    const parent = {postMessage: (message, target) => replies.push({message, target})};
    let onMessage;
    const frame = {parent, addEventListener: (type, listener) => { onMessage = listener; }};
    startRuntimeFrame(frame, nonce, async (_modules, reply) => {
        reportAnimationError = () => reply('error', {message: 'Animation failed.'});
        return {
            handleMessage(message) {
                if (message.type === 'run') {
                    if (message.code === 'broken') reply('error', {message: 'Scene failed.'});
                    else reply('ran', {paramDefs: []});
                } else {
                    return still.handleMessage(message);
                }
            },
        };
    });
    const send = (data, event = {}) => onMessage({source: parent, origin, data: {nonce, ...data}, ...event});

    await send({type: 'load-runtime'});
    await send({type: 'run', runId: 1, code: 'box()'});
    await send({type: 'run', runId: 2, code: 'broken'});
    assert.deepEqual(replies.slice(1), [
        {message: {type: 'ran', nonce, runId: 1, paramDefs: []}, target: origin},
        {message: {type: 'error', nonce, runId: 2, message: 'Scene failed.'}, target: origin},
    ]);
    await send({type: 'set-param', name: 'height', value: 2});
    reportAnimationError();
    assert.deepEqual(replies.at(-1),
        {message: {type: 'error', nonce, runId: 2, message: 'Animation failed.'}, target: origin});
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

for (const failure of ['reply', 'timeout']) {
    test(`a model asset ${failure} failure shows the source line and allows still export`, async t => {
        t.mock.timers.enable({apis: ['setTimeout']});
        const url = 'blob:scene';
        const program = new Function('api', '\napi.model({url: "tree.glb"});\n//# sourceURL=' + url);
        const {still, runtime, messages} = await fixture({compile: async () => ({url, program})});
        await still.handleMessage({type: 'run', code: 'models'});
        const {id} = messages.find(({type}) => type === 'need-asset');
        await still.handleMessage({type: 'render', mode: 'still', samples: 8});
        await still.handleMessage({type: 'export', id: 5});
        assert.equal(runtime.hasPendingAssets, true);
        if (failure === 'reply') {
            await still.handleMessage({type: 'asset', id, error: 'unavailable', bytes: new ArrayBuffer(12)});
        } else {
            t.mock.timers.tick(19_999);
            assert.equal(runtime.hasPendingAssets, true);
            t.mock.timers.tick(1);
        }
        await new Promise(setImmediate);
        assert.equal(runtime.hasPendingAssets, false);
        assert.deepEqual(messages.find(({type}) => type === 'error'), {
            type: 'error', line: 1, message: 'Model asset is unavailable.', asset: true,
        });
        for (let i = 0; i < 8; i++) still.render();
        assert.equal(messages.at(-1).type, 'frame-blob');
    });
}

async function studioFixture(t, fetchResponse = async () => new Response('{"id":7}'), chatEnabled = false) {
    const {startStudio} = await import('../../Assets/js/studio.js');
    class Control extends EventTarget {
        dataset = {};
        children = [];
        attributes = {};
        append(child) { this.children.push(child); }
        replaceChildren(...children) { this.children = children; }
        setAttribute(name, value) { this.attributes[name] = value; }
        before(control) { this.previous = control; }
        after(control) { this.next = control; }
        focus() { this.focused = true; }
    }
    const elements = Object.fromEntries(
        ['shell', 'diorama-frame', 'code', 'run', 'autorun', 'gutter', 'overlay', 'log', 'populate',
            'st-mode', 'st-look', 'params', 'still-samples', 'progress', 'export'].map(id => [id, new Control()]),
    );
    const {shell, code} = elements;
    const frame = elements['diorama-frame'];
    const exportButton = elements.export;
    const modes = ['live', 'still'].map(mode => Object.assign(new Control(), {dataset: {mode}, textContent: mode}));
    shell.dataset = {scene: '{"task_id":12}', csrf: 'token'};
    const paramDefs = [{name: 'height', group: 'objects', kind: 'number', min: 0, max: 10, value: 1}];
    if (chatEnabled) {
        for (const id of ['composer', 'prompt', 'send', 'chat-log', 'chat-status', 'undo']) {
            elements[id] = new Control();
        }
        elements.composer.dataset.chatUrl = '/chat';
        elements.composer.querySelector = selector => elements[selector.slice(1)];
        elements.prompt.value = '';
        shell.dataset.scene = '{"task_id":12,"params":{"height":3}}';
    }
    const rollAll = new Control();
    rollAll.dataset.roll = '*';
    shell.querySelectorAll = () => [rollAll];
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
    window.location = new URL(document.baseURI);
    const fetch = t.mock.method(globalThis, 'fetch', fetchResponse);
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
    receive({type: 'ran', runId: posted.at(-1).message.runId, paramDefs});

    return {elements, exportButton, modes, posted, receive, fetch, rollAll};
}

test('Studio exposes five Look sliders and toggles the script as one undoable edit', async t => {
    const {elements, posted, receive, rollAll} = await studioFixture(t);
    const control = elements['st-look'];
    const [group] = elements.params.children;
    const sliders = group.children.slice(1).map(label => label.children[1]);
    assert.equal(group.children[0].textContent, 'Look');
    assert.deepEqual(sliders.map(({name}) => name),
        ['look.focus', 'look.band', 'look.blur', 'look.saturation', 'look.contrast']);
    assert.equal(control.attributes['aria-pressed'], 'true');

    sliders[0].value = '0.3';
    sliders[0].dispatchEvent(new Event('change'));
    assert.deepEqual(posted.at(-1).message.params, {'look.focus': 0.3});
    receive({type: 'ran', runId: posted.at(-1).message.runId});

    control.dispatchEvent(new Event('click'));
    assert.equal(elements.code.value, 'box();\nlook(false);');
    assert.equal(posted.at(-1).message.code, elements.code.value);
    assert.equal(control.attributes['aria-pressed'], 'false');
    assert.equal(group.disabled, true);
    receive({type: 'ran', runId: posted.at(-1).message.runId, look: {enabled: false}});

    elements.run.previous.dispatchEvent(new Event('click'));
    assert.equal(elements.code.value, 'box();');
    assert.equal(control.attributes['aria-pressed'], 'true');
    assert.equal(group.disabled, false);
    assert.deepEqual(posted.at(-1).message.params, {'look.focus': 0.3});

    receive({type: 'ran', runId: posted.at(-1).message.runId, paramDefs: [
        {name: 'height', kind: 'range', group: 'objects', min: 2, max: 2, step: 1},
        {name: 'look.focus', kind: 'range', group: 'Look', min: 1, max: 1, step: 1},
    ]});
    rollAll.dispatchEvent(new Event('click'));
    assert.deepEqual(posted.at(-1).message.params, {'look.focus': 0.3, height: 2});
});

const chatReply = {reply: 'Raised the box.', kind: 'edit', set: [{name: 'height', value: '7'}],
    replace: [{find: 'box();', with: 'box({height: 7});'}], append: '', code: ''};

async function startChatPreview(t) {
    const studio = await studioFixture(t, async () => Response.json({reply: chatReply}), true);
    const {elements, posted} = studio;
    const initial = posted.at(-1).message;
    elements.prompt.value = 'Raise the box';
    elements.composer.dispatchEvent(new Event('submit', {cancelable: true}));
    await new Promise(setImmediate);
    const preview = posted.at(-1).message;
    assert.equal(preview.code, 'box({height: 7});');
    assert.deepEqual(preview.params, {height: 7});
    return {...studio, initial, preview};
}

test('Studio only accepts the chat preview result for its own run and undo restores code and sliders', async t => {
    const {elements, posted, receive, fetch, initial, preview} = await startChatPreview(t);
    assert.notEqual(preview.runId, initial.runId);
    receive({type: 'ran', runId: initial.runId});
    receive({type: 'error', message: 'Unrelated error'});
    await new Promise(setImmediate);
    assert.equal(elements.code.value, initial.code);
    assert.equal(elements.code.readOnly, true);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(elements.log.textContent, 'Unrelated error');
    assert.equal(elements.overlay.textContent, 'Preview error');

    receive({type: 'ran', runId: preview.runId});
    await new Promise(setImmediate);
    assert.equal(elements.code.value, preview.code);
    assert.equal(elements.undo.disabled, false);
    elements.undo.dispatchEvent(new Event('click'));
    assert.equal(elements.code.value, initial.code);
    assert.deepEqual(posted.at(-1).message.params, initial.params);
    assert.deepEqual(initial.params, {height: 3});
});

test('Studio reverts an unanswered chat preview at 30 seconds and logs its late error', async t => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const {elements, posted, receive, fetch, initial, preview} = await startChatPreview(t);
    t.mock.timers.tick(29_999);
    assert.equal(elements.code.readOnly, true);
    assert.equal(posted.at(-1).message, preview);
    t.mock.timers.tick(1);
    await new Promise(setImmediate);
    const restored = posted.at(-1).message;
    assert.notEqual(restored.runId, preview.runId);
    assert.equal(restored.code, initial.code);
    assert.deepEqual(restored.params, initial.params);
    assert.equal(elements.code.readOnly, false);
    assert.equal(elements['chat-status'].textContent, '');
    assert.equal(elements.run.disabled, false);
    assert.equal(fetch.mock.callCount(), 1);
    assert.match(elements['chat-log'].children.at(-1).children[0].textContent, /timed out/i);

    receive({type: 'error', runId: preview.runId, message: 'Late preview error'});
    await new Promise(setImmediate);
    assert.equal(elements.code.value, initial.code);
    assert.equal(elements.log.textContent, 'Late preview error');
    assert.equal(elements.overlay.textContent, 'Preview error');
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(elements.undo.disabled, true);
});

for (const [scope, url] of [
    ['same-origin', '/models/tree.glb'],
    ['cross-origin', 'https://other.example/model.glb'],
]) {
    test(`Studio declines a ${scope} model URL without fetching it`, async t => {
        const {fetch, posted, receive} = await studioFixture(t);
        receive({type: 'need-asset', id: 1, url});
        assert.equal(fetch.mock.callCount(), 0);
        assert.deepEqual(posted.at(-1), {
            message: {type: 'asset', id: 1, error: 'unsupported', nonce: 'channel'}, target: '*',
        });
    });
}

test('a model without URL support is skipped and the still PNG exports', async t => {
    const {elements, receive} = await studioFixture(t);
    const url = 'blob:scene';
    const program = new Function('api', '\napi.model({url: "tree.glb"});\n//# sourceURL=' + url);
    const {still, runtime, scene, messages} = await fixture({compile: async () => ({url, program})});
    await still.handleMessage({type: 'run', code: 'models'});
    await still.handleMessage({type: 'render', mode: 'still', samples: 8});
    await still.handleMessage({type: 'export', id: 5});
    assert.equal(runtime.hasPendingAssets, true);

    const {id} = messages.find(({type}) => type === 'need-asset');
    await still.handleMessage({type: 'asset', id, error: 'unsupported'});
    await new Promise(setImmediate);

    assert.equal(runtime.hasPendingAssets, false);
    assert.equal(scene.children[0].children[0].children.length, 0);
    for (let i = 0; i < 8; i++) still.render();
    assert.equal(messages.at(-1).type, 'frame-blob');
    assert.equal(messages.at(-1).id, 5);
    const error = messages.find(({type}) => type === 'error');
    assert.equal(error.asset, true);
    receive(error);
    assert.equal(elements.log.textContent, "Line 1: Model URLs aren't supported yet");
});

test('Studio sends the selected still tier and displays its progress', async t => {
    const {elements, modes, posted, receive} = await studioFixture(t);
    const samples = elements['still-samples'];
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
    assert.equal(elements.progress.value, 7);

});

test('Studio attaches a PNG returned on the preview channel', async t => {
    const {exportButton, modes, posted, receive, fetch} = await studioFixture(t);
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
    assert.equal(fetch.mock.callCount(), 1);
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(url.href, 'https://kanboard.example/diorama/scene/3/export?task_id=12');
    assert.equal(options.body, blob);
    assert.equal(exportButton.focused, true);
    assert.equal(modes[0].disabled, false);

});

for (const failure of ['frame timeout', 'scene error', 'tagged animation error']) {
    test(`Studio recovers from a ${failure} and ignores the late PNG`, async t => {
        const {elements, exportButton, modes, posted, receive, fetch} = await studioFixture(t);
        const destinations = exportButton.previous;
        destinations.value = 'task';
        modes[1].dispatchEvent(new Event('click'));
        const {runId} = posted.find(({message}) => message.type === 'run').message;
        t.mock.timers.enable({apis: ['setTimeout']});
        exportButton.dispatchEvent(new Event('click'));
        const {id} = posted.at(-1).message;
        assert.equal(exportButton.disabled, true);
        if (failure === 'frame timeout') t.mock.timers.tick(30_000);
        else {
            const correlation = failure === 'tagged animation error' ? {runId} : {};
            receive({type: 'error', ...correlation, line: 1, message: 'Scene failed.'});
            assert.equal(elements.overlay.textContent, 'Preview error');
            assert.equal(elements.log.textContent, 'Line 1: Scene failed.');
            assert.equal(elements.gutter.children[1].className, 'gutter-error');
        }
        await new Promise(setImmediate);
        assert.equal(exportButton.disabled, false);
        assert.equal(destinations.disabled, false);
        assert.equal(modes[0].disabled, false);
        assert.equal(elements['still-samples'].disabled, false);
        assert.equal(exportButton.next.textContent, 'Could not export the PNG.');

        receive({type: 'frame-blob', id, blob: new Blob(['test'], {type: 'image/png'})});
        await new Promise(setImmediate);
        assert.equal(fetch.mock.callCount(), 0);
    });
}

test('Studio aborts a PNG upload after 120 seconds', async t => {
    let uploadSignal;
    const {exportButton, posted, receive} = await studioFixture(t, (url, {signal}) => new Promise((resolve, reject) => {
        uploadSignal = signal;
        signal.addEventListener('abort', () => reject(signal.reason), {once: true});
    }));
    t.mock.timers.enable({apis: ['setTimeout']});
    exportButton.previous.value = 'task';
    exportButton.dispatchEvent(new Event('click'));
    receive({type: 'frame-blob', id: posted.at(-1).message.id, blob: new Blob(['test'], {type: 'image/png'})});
    await new Promise(setImmediate);
    t.mock.timers.tick(119_999);
    assert.equal(uploadSignal.aborted, false);
    assert.equal(exportButton.disabled, true);
    t.mock.timers.tick(1);
    await new Promise(setImmediate);
    assert.equal(uploadSignal.aborted, true);
    assert.equal(exportButton.disabled, false);
    assert.equal(exportButton.next.textContent, 'Could not upload the PNG.');
});

test('Studio suggests downloading a PNG that the server rejects as too large', async t => {
    const {exportButton, posted, receive} = await studioFixture(t, async () =>
        Response.json({error: 'png_too_large'}, {status: 413}));
    exportButton.previous.value = 'task';
    exportButton.dispatchEvent(new Event('click'));
    receive({type: 'frame-blob', id: posted.at(-1).message.id, blob: new Blob(['test'], {type: 'image/png'})});
    await new Promise(setImmediate);
    assert.equal(exportButton.next.textContent, 'This image is too large to attach; download it instead.');
    assert.equal(exportButton.disabled, false);
});

test('export timeout restarts on refinement progress and expires after 30 seconds of silence', async t => {
    const {createPngExporter} = await stillModule;
    t.mock.timers.enable({apis: ['setTimeout']});
    const download = t.mock.fn();
    const send = t.mock.fn();
    const exporter = createPngExporter({send, download});
    const blob = new Blob(['png'], {type: 'image/png'});
    const result = exporter.request('download');
    const {id} = send.mock.calls[0].arguments[0];
    for (let sample = 1; sample <= 4; sample++) {
        t.mock.timers.tick(20_000);
        exporter.receive({type: 'progress', sample, total: 128});
    }
    t.mock.timers.tick(10_000);
    exporter.receive({type: 'frame-blob', id, blob});
    await result;
    assert.deepEqual(download.mock.calls[0].arguments, [blob]);

    const silent = assert.rejects(exporter.request('download'), {message: 'Could not export the PNG.'});
    t.mock.timers.tick(20_000);
    exporter.receive({type: 'progress', sample: 1, total: 128});
    t.mock.timers.tick(29_999);
    await new Promise(setImmediate);
    assert.equal(download.mock.callCount(), 1);
    t.mock.timers.tick(1);
    await silent;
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
