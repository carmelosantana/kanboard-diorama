const assert = require('node:assert/strict');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

const palette = import('../../Assets/js/lib/populate.js');

test('populate appends a new objects parameter with the next free index', async () => {
    const {populate} = await palette;
    const original = 'terrain();\n';
    const first = populate(original, 'rocks');
    const second = populate(first, 'rocks');

    assert.ok(first.startsWith(original));
    assert.match(first.slice(original.length), /param\('rocks 1', [^\n]+group: 'objects'/);
    assert.ok(second.startsWith(first));
    assert.match(second.slice(first.length), /param\('rocks 2', [^\n]+group: 'objects'/);
});

test('populate fills holes without colliding with another parameter or renumbering other kinds', async () => {
    const {populate} = await palette;
    const original = 'param("rocks 1", 0, 10, 1);\nparam(\x60rocks 3\x60, 0, 10, 1);\n';
    const next = populate(original, 'rocks');
    assert.match(next.slice(original.length), /'rocks 2'/);
    assert.match(populate(next, 'rocks').slice(next.length), /'rocks 4'/);
    assert.match(populate(next, 'palms').slice(next.length), /'palms 1'/);
    assert.equal(populate(next, 'constructor'), next);
});

test('each palette block uses the scene API and draws its controls from Objects', async () => {
    const {populate, POPULATE_KINDS} = await palette;
    assert.deepEqual([...POPULATE_KINDS], ['rocks', 'palms', 'orbs', 'monoliths']);
    for (const [index, kind] of POPULATE_KINDS.entries()) {
        const calls = [];
        const primitives = ['rock', 'palm', 'sphere', 'box'];
        const api = Object.fromEntries(primitives.map(name => [name, () => calls.push(name)]));
        runInNewContext(populate('', kind), {
            ...api,
            groundAt: () => 2,
            param(name, min, max, value, {group}) {
                assert.equal(name, kind + ' 1');
                assert.equal(group, 'objects');
                return value;
            },
            choice(name, options, value, {group}) {
                assert.equal(name, kind + ' 1 material');
                assert.equal(group, 'objects');
                return value;
            },
            scatter(count, bounds, place) {
                assert.ok(count > 0);
                place(1, 1, () => 0.5, 0);
            },
        });
        assert.deepEqual(calls, [primitives[index]]);
    }
});
