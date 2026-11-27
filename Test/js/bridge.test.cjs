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

test('rewrites literal module specifiers without touching comments or other strings', async () => {
    const {rewriteSpecifiers} = await import('../../Assets/js/lib/module-urls.js');
    const source = [
        "import {Scene} from 'three';",
        'export {Vector3} from "three";',
        "const core = import('./three.core.js');",
        "export * from './three.core.js';",
        "import /* load addon */ 'three/addons/x.js';",
        'const addon = import(/* optional */ "three/addons/x.js");',
        "const label = 'three';",
        'const example = "import(\'three\')";',
        "const shader = `import('three')`;",
        "// import('three')",
        "/* export * from 'three'; */",
        "object.import('three');",
        "import external from 'unmapped';",
    ];
    const expected = [
        'import {Scene} from "blob:three";',
        'export {Vector3} from "blob:three";',
        'const core = import("blob:core");',
        'export * from "blob:core";',
        'import /* load addon */ "blob:addon";',
        'const addon = import(/* optional */ "blob:addon");',
        ...source.slice(6),
    ];
    const urls = new Map([['three', 'blob:three'], ['./three.core.js', 'blob:core'], ['three/addons/x.js', 'blob:addon']]);

    assert.equal(rewriteSpecifiers(source.join('\n'), urls), expected.join('\n'));
});

test('creates blob URLs only after their dependencies, even with dependents listed first', async () => {
    const {createModuleUrls} = await import('../../Assets/js/lib/module-urls.js');
    const sources = {
        'three/addons/loaders/Example.js': "import 'three'; export * from '../utils/x.js';",
        three: "export * from './three.core.js';",
        'three/addons/utils/x.js': "export {Scene} from 'three';",
        'three-core': 'export class Scene {}',
    };
    const blobs = [];
    const urls = createModuleUrls(sources, source => {
        blobs.push(source);
        return 'blob:' + blobs.length;
    });

    assert.deepEqual(blobs, [
        'export class Scene {}',
        'export * from "blob:1";',
        'export {Scene} from "blob:2";',
        'import "blob:2"; export * from "blob:3";',
    ]);
    assert.equal(urls.get('three'), 'blob:2');
    assert.equal(urls.get('three/addons/loaders/Example.js'), 'blob:4');
});

test('fails before creating a blob whose dependency has no module source', async () => {
    const {createModuleUrls} = await import('../../Assets/js/lib/module-urls.js');
    assert.throws(
        () => createModuleUrls({three: "import './three.core.js';"}, () => assert.fail('unexpected blob')),
        /Missing module source.*three-core/,
    );
});

test('boots from the rewritten Three blob and creates no import map', () => {
    const boot = readFileSync(resolve(__dirname, '../../Assets/js/runtime/boot.js'), 'utf8');
    assert.doesNotMatch(boot, /importmap/i);
    assert.doesNotMatch(boot, /revokeObjectURL/);
    assert.match(boot, /import\(\w+\.get\(['"]three['"]\)\)/);
});
