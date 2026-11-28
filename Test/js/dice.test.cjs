const assert = require('node:assert/strict');
const {test} = require('node:test');

const dice = import('../../Assets/js/lib/dice.js');

const defs = [
    {kind: 'range', name: 'mist', group: 'sky', min: 0, max: 10, step: 2},
    {kind: 'choice', name: 'ground', group: 'materials', options: ['sand', 'moss']},
    {kind: 'range', name: 'count', group: 'objects', min: 0, max: 30, step: 5},
];

test('a group roll preserves other groups and unlisted params', async () => {
    const {roll} = await dice;
    const params = {mist: 0, ground: 'sand', count: 0, stale: 3};
    assert.deepEqual(roll(defs, params, {group: 'sky', locks: [], rng: () => 0.99}),
        {mist: 10, ground: 'sand', count: 0, stale: 3});
    assert.deepEqual(params, {mist: 0, ground: 'sand', count: 0, stale: 3});
});

test('both whole-scene and single-group rolls honor locks', async () => {
    const {roll} = await dice;
    const params = new Map([['mist', 0], ['ground', 'sand'], ['count', 0]]);
    const options = {locks: new Set(['sky']), rng: () => 0.99};
    assert.deepEqual(roll(defs, params, {...options, group: '*'}),
        new Map([['mist', 0], ['ground', 'moss'], ['count', 30]]));
    assert.deepEqual(roll(defs, params, {...options, group: 'sky'}), params);
});

test('range rolls stay on the slider grid even when the upper bound is off-grid', async () => {
    const {roll} = await dice;
    const range = {kind: 'range', name: 'slope', min: -2, max: 5, step: 3};
    const results = [0, 0.2, 0.5, 0.8, 0.99].map(sample => roll([range], {}, {rng: () => sample}).slope);
    assert.deepEqual([...new Set(results)], [-2, 1, 4]);
});

test('choices use the available options', async () => {
    const {roll} = await dice;
    assert.deepEqual([0, 0.99].map(sample => roll(defs, {}, {rng: () => sample}).ground), ['sand', 'moss']);
});

test('curated ranges narrow the roll without moving the slider grid', async () => {
    const {roll} = await dice;
    const range = {kind: 'range', name: 'slope', min: 0.1, max: 1.1, step: 0.2, roll: [0.2, 0.7]};
    const results = [0, 0.5, 0.99].map(sample => roll([range], {}, {rng: () => sample}).slope);
    assert.deepEqual(results.map(value => Number(value.toFixed(8))), [0.3, 0.5, 0.7]);
});

test('Back restores the exact previous snapshots in order', async () => {
    const {createHistory} = await dice;
    const history = createHistory();
    const params = new Map([['mist', 0], ['ground', 'sand']]);
    history.push(params);
    params.set('mist', 6);
    history.push(params);
    params.set('count', 15);

    assert.equal(history.canBack, true);
    assert.deepEqual(history.back(), new Map([['mist', 6], ['ground', 'sand']]));
    assert.deepEqual(history.back(), new Map([['mist', 0], ['ground', 'sand']]));
    assert.equal(history.canBack, false);
    assert.equal(history.back(), undefined);
});

test('a whole-scene roll preserves Look parameters while rolling the other groups', async () => {
    const {roll} = await dice;
    const {diceDefinitions, lookParameters} = await import('../../Assets/js/lib/look.js');
    const params = {mist: 0, 'look.focus': 0.35, 'look.blur': 0.15};
    assert.deepEqual(roll(diceDefinitions([...defs, ...lookParameters]), params, {rng: () => 0.99}),
        {...params, mist: 10, ground: 'moss', count: 30});
});
