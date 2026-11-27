const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {test} = require('node:test');

const moduleUrls = import('../../Assets/js/lib/module-urls.js');

test('rewrites literal module specifiers without touching comments or other strings', async () => {
    const {rewriteSpecifiers} = await moduleUrls;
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
    const {createModuleUrls} = await moduleUrls;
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
    const {createModuleUrls} = await moduleUrls;
    assert.throws(
        () => createModuleUrls({three: "import './three.core.js';"}, () => assert.fail('unexpected blob')),
        /Missing module source.*three-core/,
    );
});

test('rewrites an import after a regex literal containing quotes and a backtick', async () => {
    const {rewriteSpecifiers} = await moduleUrls;
    const pattern = "const pattern = /['\"`]/;";
    const source = pattern + "\nimport {Scene} from 'three';";
    const urls = new Map([['three', 'blob:three']]);

    assert.equal(rewriteSpecifiers(source, urls), pattern + '\nimport {Scene} from "blob:three";');
});

test('loads the posted runtime modules and all vendored Three.js modules from rewritten URLs', async () => {
    const {createModuleUrls} = await moduleUrls;
    const {runtimeFiles} = await import('../../Assets/js/lib/bridge.js');
    for (const key of ['js/runtime/scene.js', 'js/runtime/api.js', 'js/lib/noise.js', 'js/lib/errline.js']) {
        assert.ok(Object.hasOwn(runtimeFiles, key), key);
    }
    const assets = resolve(__dirname, '../../Assets');
    const sources = Object.fromEntries(Object.entries(runtimeFiles).map(([specifier, file]) =>
        [specifier, readFileSync(resolve(assets, file), 'utf8')],
    ));
    const toDataUrl = source => {
        // Three.js documents bare specifiers in JSDoc examples.
        const code = source.replace(/^\s*\* @three_import .*$/gm, '');
        const bareImport = code.match(/\b(?:from\s*|import\s*(?:\(\s*)?)['"](?:three|three\/addons\/[^'"]+)['"]/);
        assert.equal(bareImport?.[0], undefined, 'Found an unrewritten Three.js specifier');
        return 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
    };
    const urls = createModuleUrls(sources, toDataUrl);

    for (const specifier of Object.keys(runtimeFiles)) {
        await assert.doesNotReject(() => import(urls.get(specifier)), specifier);
    }
    const {createSceneRuntime} = await import(urls.get('js/runtime/scene.js'));
    assert.equal(typeof createSceneRuntime, 'function');

    // OrbitControls is vendored for later tasks and isn't part of the posted module graph yet.
    const orbit = 'three/addons/controls/OrbitControls.js';
    const orbitUrls = createModuleUrls({
        three: sources.three,
        'three-core': sources['three-core'],
        [orbit]: readFileSync(resolve(assets, 'vendor/three@0.187.0/addons/controls/OrbitControls.js'), 'utf8'),
    }, toDataUrl);
    await assert.doesNotReject(() => import(orbitUrls.get(orbit)), orbit);
});
