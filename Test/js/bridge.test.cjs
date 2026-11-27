const assert = require('node:assert/strict');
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
