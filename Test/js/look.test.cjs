const assert = require('node:assert/strict');
const {test} = require('node:test');

const lookModule = import('../../Assets/js/lib/look.js');
const defaults = {enabled: true, focus: 0.5, band: 0.25, blur: 0.6, saturation: 1.15, contrast: 1.05};

test('scenes get the Diorama look by default', async () => {
    const {normalizeLook} = await lookModule;
    assert.deepEqual(normalizeLook(undefined), defaults);
});

test('false disables blur and color adjustments', async () => {
    const {normalizeLook} = await lookModule;
    const off = normalizeLook(false);
    assert.equal(off.enabled, false);
    assert.equal(off.blur, 0);
    assert.equal(off.saturation, 1);
    assert.equal(off.contrast, 1);
});

test('partial options merge with defaults and each slider clamps to its limits', async () => {
    const {normalizeLook} = await lookModule;
    assert.deepEqual(normalizeLook({band: 0.4}), {...defaults, band: 0.4});
    assert.deepEqual(normalizeLook({focus: -1, band: 0, blur: -1, saturation: 0, contrast: 0}),
        {enabled: true, focus: 0, band: 0.05, blur: 0, saturation: 0.5, contrast: 0.5});
    assert.deepEqual(normalizeLook({focus: 2, band: 1, blur: 2, saturation: 3, contrast: 2}),
        {enabled: true, focus: 1, band: 0.9, blur: 1, saturation: 2, contrast: 1.5});
});

test('blur starts with a flat derivative at the band edge and increases toward both edges', async () => {
    const {normalizeLook, blurWeight} = await lookModule;
    const look = normalizeLook();
    const edge = look.band / 2;
    for (const direction of [-1, 1]) {
        const weight = distance => blurWeight(look.focus + direction * distance, look);
        assert.equal(weight(edge / 2), 0);
        assert.equal(weight(edge), 0);
        assert.equal(weight(0.5), 1);
        assert.ok(weight(edge + 0.0001) / 0.0001 < 0.01);
        assert.ok(weight(0.2) < weight(0.3));
    }
});

test('the switch appends and removes its own line without changing the original text', async () => {
    const {toggleLookLine} = await lookModule;
    assert.equal(toggleLookLine('box();'), 'box();\nlook(false);');
    assert.equal(toggleLookLine('box();\nlook(false);\nsphere();'), 'box();\nsphere();');
    for (const code of ['', 'box();\n', 'box();\r\n', '// look({blur: 1})\nbox();', 'const note = "look(false)";']) {
        assert.equal(toggleLookLine(toggleLookLine(code)), code);
    }
});

test('the switch ignores regular expression literals and property methods', async () => {
    const {toggleLookLine} = await lookModule;
    const code = 'const pattern = /look(false)/;\nother.look({blur: 1});\nbox();';
    assert.equal(toggleLookLine(code), code + '\nlook(false);');
});

test('the switch preserves the last custom call in a trailing comment and restores it exactly', async () => {
    const {toggleLookLine} = await lookModule;
    const original = "look({blur: 0.5});\nlook( {\n  focus: Math.min(0.7, 1),\n  band: 0.2, /* keep */\n} ); // scene\nsphere();\n";
    const off = toggleLookLine(original);
    assert.match(off, /look\(false\)\s*\/\*/);
    assert.ok(off.startsWith('look({blur: 0.5});\n'));
    assert.equal(toggleLookLine(off), original);
    const multiple = 'look(false);\nlook(false);\nsphere();';
    assert.match(toggleLookLine(multiple), /look\(\)/);
    assert.equal(toggleLookLine(toggleLookLine(multiple)), multiple);
});

test('the manifest describes look parameters and defaults for chat and docs', () => {
    const manifest = require('../../Assets/js/lib/api-manifest.json');
    const entry = manifest.find(({name}) => name === 'look');
    assert.ok(entry);
    for (const key of ['focus', 'band', 'blur', 'saturation', 'contrast']) {
        assert.match(entry.signature, new RegExp(key));
        assert.match(entry.doc, new RegExp(key + ' ' + defaults[key]));
    }
    assert.match(entry.doc, /look\(false\)/);
});

test('the scene API uses saved slider values and the last look call wins', async () => {
    const {createApi} = await import('../../Assets/js/runtime/api.js');
    const THREE = await import('../../Assets/vendor/three@0.187.0/build/three.module.js');
    const {api, group} = createApi({THREE, params: new Map([['look.blur', 0]])});
    assert.deepEqual(group.userData.look, {...defaults, blur: 0});
    api.look({focus: 0.25, blur: 0.8});
    assert.deepEqual(group.userData.look, {...defaults, focus: 0.25, blur: 0});
    api.look(false);
    assert.equal(group.userData.look.enabled, false);
    api.look({band: 0.4});
    assert.deepEqual(group.userData.look, {...defaults, band: 0.4, blur: 0});
});
