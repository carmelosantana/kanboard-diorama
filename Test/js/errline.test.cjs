const assert = require('node:assert/strict');
const {test} = require('node:test');

const errlineModule = import('../../Assets/js/lib/errline.js');

test('errline removes the three wrapper lines from an anonymous function frame', async () => {
    const {errline} = await errlineModule;
    assert.equal(errline('Error: bad\n    at eval (eval at run (scene.js:15:2), <anonymous>:12:9)'), 9);
    assert.equal(errline('<anonymous>:4'), 1);
});

test('errline returns null when no scene frame is present', async () => {
    const {errline} = await errlineModule;
    assert.equal(errline('Error: bad\n    at render (scene.js:12:9)'), null);
    assert.equal(errline(undefined), null);
});

test('errline uses the scene blob frame when a runtime module threw the error', async () => {
    const {errline} = await errlineModule;
    const runtime = 'blob:null/diorama-runtime';
    const scene = 'blob:null/scene';
    const stack = `Error: bad\n    at model (${runtime}:64:17)\n    at dioramaScene (${scene}:5:1)`;
    assert.equal(errline(stack, scene), 2);
    assert.equal(errline(`Error: bad\n    at model (${runtime}:64:17)`, scene), null);
});
