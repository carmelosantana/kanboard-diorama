const assert = require('node:assert/strict');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

function exercise(lines) {
    const calls = [];
    const definitions = [];
    const record = name => () => calls.push(name);
    const vector = {
        setFromSphericalCoords() { return this; },
        copy() { return this; },
        multiplyScalar() { return this; },
    };
    runInNewContext(lines.join('\n'), {
        THREE: {Vector3: function () { return vector; }, MathUtils: {degToRad: value => value * Math.PI / 180}},
        param(name, min, max, value, {group} = {}) {
            definitions.push({name, group, kind: 'param'});
            return value;
        },
        choice(name, options, value, {group} = {}) {
            assert.ok(options.includes(value));
            definitions.push({name, group, kind: 'choice'});
            return value;
        },
        noise: () => 0.65,
        terrain({height}) {
            assert.ok(Number.isFinite(height(0, 0)));
            calls.push('terrain');
        },
        scatter(count, [x0, z0, x1, z1], place) {
            for (let i = 0; i < count; i++) {
                place((x0 + x1) / 2, (z0 + z1) / 2, () => 0.5, i);
            }
        },
        animate: fn => fn(1),
        sky() {
            calls.push('sky');
            return {material: {uniforms: {sunPosition: {value: vector}}}};
        },
        sun: () => ({position: vector}),
        torus: () => ({rotation: {}}),
        fog: record('fog'),
        water: record('water'),
        seed: record('seed'),
        camera: record('camera'),
        rock: record('rock'),
        palm: record('palm'),
        sphere: record('sphere'),
        box: record('box'),
    }, {timeout: 1000});
    return {calls, definitions};
}

async function starterScenes() {
    const {default: presets} = await import('../../Assets/js/lib/presets.js');
    assert.deepEqual(Object.keys(presets), ['random-world', 'island-beach', 'glass-and-chrome', 'dusk-dunes']);
    return Object.entries(presets);
}

test('each starter scene runs clean and builds a scene', async () => {
    for (const [id, lines] of await starterScenes()) {
        const {calls} = exercise(lines);
        for (const call of ['sky', 'terrain', 'camera']) assert.ok(calls.includes(call), `${id}: ${call}`);
    }
});

test('each starter scene declares sliders in sky, terrain and objects', async () => {
    for (const [id, lines] of await starterScenes()) {
        const {definitions} = exercise(lines);
        for (const group of ['sky', 'terrain', 'objects']) {
            assert.ok(definitions.some(def => def.kind === 'param' && def.group === group), `${id}: ${group}`);
        }
    }
});

test('starter scene parameter names are unique within each scene', async () => {
    for (const [id, lines] of await starterScenes()) {
        const {definitions} = exercise(lines);
        const names = new Set();
        for (const {name} of definitions) {
            assert.ok(!names.has(name), `${id}: duplicate ${name}`);
            names.add(name);
        }
    }
});
