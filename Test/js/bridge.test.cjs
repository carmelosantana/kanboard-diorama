const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {test} = require('node:test');

const bridge = import('../../Assets/js/lib/bridge.js');
const expectedWindow = {};
const nonce = 'channel-nonce';

test('accepts the frozen bridge types from the expected window with the correct nonce', async () => {
    const {acceptMessage} = await bridge;
    for (const type of [
        'load-runtime', 'run', 'set-param', 'roll', 'asset', 'render', 'export',
        'ready', 'ran', 'error', 'need-asset', 'progress', 'frame-blob', 'gpu-info',
    ]) {
        const data = {type, nonce};
        assert.equal(acceptMessage({source: expectedWindow, data}, expectedWindow, nonce), data, type);
    }
});

test('drops messages from any other window', async () => {
    const {acceptMessage} = await bridge;
    assert.equal(acceptMessage({source: {}, data: {type: 'ready', nonce}}, expectedWindow, nonce), null);
});

test('drops messages with a wrong or missing nonce', async () => {
    const {acceptMessage} = await bridge;
    for (const data of [{type: 'ready', nonce: 'wrong'}, {type: 'ready'}]) {
        assert.equal(acceptMessage({source: expectedWindow, data}, expectedWindow, nonce), null);
    }
});

test('drops unknown types and malformed payloads', async () => {
    const {acceptMessage} = await bridge;
    for (const data of [{type: 'unknown', nonce}, {type: 'constructor', nonce}, {nonce}, null, 'ready']) {
        assert.equal(acceptMessage({source: expectedWindow, data}, expectedWindow, nonce), null);
    }
});

test('guard: boot imports the rewritten Three blob, skips import maps and retains blob URLs', () => {
    const boot = readFileSync(resolve(__dirname, '../../Assets/js/runtime/boot.js'), 'utf8');
    assert.doesNotMatch(boot, /importmap/i);
    assert.doesNotMatch(boot, /revokeObjectURL/);
    assert.match(boot, /import\(\w+\.get\(['"]three['"]\)\)/);
});

test('frame dispatches runtime commands only from its parent on the bound channel', async () => {
    // The iframe template concatenates these modules into one nonce-bearing script.
    const source = ['lib/bridge.js', 'lib/module-urls.js', 'runtime/boot.js']
        .map(file => readFileSync(resolve(__dirname, '../../Assets/js', file), 'utf8'))
        .join('\n');
    const {startRuntimeFrame} = await import('data:text/javascript,' + encodeURIComponent(source));
    const received = [];
    const replies = [];
    const origin = 'https://kanboard.example';
    const parent = {postMessage: (...args) => replies.push(args)};
    let listener;
    const frameWindow = {parent, addEventListener(type, callback) {
        assert.equal(type, 'message');
        listener = callback;
    }};
    const modules = {'js/runtime/scene.js': 'export {};'};
    let loads = 0;
    startRuntimeFrame(frameWindow, nonce, async (sources, reply) => {
        assert.equal(sources, modules);
        loads++;
        return {handleMessage(message) {
            received.push(message);
            if (message.type === 'run') reply('ran', {objects: 1});
        }};
    });
    const send = (data, event = {}) => listener({source: parent, origin, data: {nonce, ...data}, ...event});
    const run = {type: 'run', code: 'box();', params: {size: 3}};
    await send(run);
    await send({type: 'load-runtime', modules});
    await send({type: 'load-runtime', modules});
    await send(run, {source: {}});
    await send(run, {origin: 'https://other.example'});
    await send({...run, nonce: 'wrong'});
    await send({type: 'unknown'});
    await send({type: 'ran'});
    const setParam = {type: 'set-param', name: 'size', value: 4};
    const asset = {type: 'asset', id: 1, bytes: new ArrayBuffer(8)};
    for (const data of [run, setParam, asset]) await send(data);

    assert.equal(loads, 1);
    assert.deepEqual(received, [run, setParam, asset].map(data => ({nonce, ...data})));
    assert.deepEqual(replies, [[{type: 'ready', nonce}, origin], [{type: 'ran', nonce, objects: 1}, origin]]);
});

test('frame blocks immutable WebRTC globals before loading scene code', async () => {
    const source = ['lib/bridge.js', 'lib/module-urls.js', 'runtime/boot.js']
        .map(file => readFileSync(resolve(__dirname, '../../Assets/js', file), 'utf8'))
        .join('\n');
    const {startRuntimeFrame} = await import('data:text/javascript,' + encodeURIComponent(source));
    const parent = {postMessage() {}};
    let listener;
    const frameWindow = {parent, addEventListener(_type, callback) { listener = callback; }};
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate']) {
        frameWindow[name] = function WebRtcConstructor() {};
    }

    let descriptors;
    startRuntimeFrame(frameWindow, nonce, async () => {
        descriptors = Object.fromEntries(
            ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate']
                .map(name => [name, Object.getOwnPropertyDescriptor(frameWindow, name)])
        );
        return {handleMessage() {}};
    });
    await listener({
        source: parent,
        origin: 'https://kanboard.example',
        data: {type: 'load-runtime', nonce, modules: {}},
    });
    for (const descriptor of Object.values(descriptors)) {
        assert.deepEqual(descriptor, {
            value: undefined,
            writable: false,
            enumerable: false,
            configurable: false,
        });
    }
});
