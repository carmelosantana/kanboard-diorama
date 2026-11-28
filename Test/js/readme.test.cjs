const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {render, readmeBlock, ROOT} = require('./api-reference.cjs');

const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');

test('the README scene API reference matches api-manifest.json', () => {
    assert.equal(readmeBlock(readme), render());
});

test('the README covers install, sandbox, the look, AiConnector and the GPU chip', () => {
    for (const heading of ['## Install', '## Scene API', '## Sandbox', '## The Diorama look', '## Chat with AiConnector', '## Troubleshooting']) {
        assert.ok(readme.includes(heading), heading);
    }
    assert.match(readme, /look\(false\)/);
    assert.match(readme, /GPU acceleration is off/);
});
