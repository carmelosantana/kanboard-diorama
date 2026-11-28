const {test} = require('node:test');
const assert = require('node:assert/strict');

const chat = import('../../Assets/js/lib/chat.js');

const defs = [
  { kind: 'choice', name: 'mood', options: ['dawn', 'dusk'], value: 'dawn', group: 'sky' },
  { kind: 'range', name: 'mist', min: 0, max: 0.01, value: 0.004, step: 0.001, group: 'sky' },
];
const code = "const mood = choice('mood', ['dawn','dusk'], 'dawn')\nsky({ elevation: 5 })\n";

test('none changes nothing', async () => {
  const {applyReply} = await chat;
  const r = applyReply(code, defs, { kind: 'none', reply: 'hi', set: [], replace: [], append: '', code: '' });
  assert.equal(r.code, code); assert.deepEqual(r.params, {}); assert.deepEqual(r.errors, []);
});

test('set picks a valid choice and clamps a range', async () => {
  const {applyReply} = await chat;
  const r = applyReply(code, defs, { kind: 'edit', set: [{ name: 'mood', value: 'dusk' }, { name: 'mist', value: '0.5' }], replace: [], append: '', code: '' });
  assert.deepEqual(r.params, { mood: 'dusk', mist: 0.01 });
  assert.deepEqual(r.errors, []);
  assert.match(r.changes.join('\n'), /mist .*clamped/);
});

test('set rejects unknown names and invalid options', async () => {
  const {applyReply} = await chat;
  const r = applyReply(code, defs, { kind: 'edit', set: [{ name: 'fogginess', value: '1' }, { name: 'mood', value: 'noon' }], replace: [], append: '', code: '' });
  assert.equal(r.errors.length, 2);
  assert.match(r.errors[0], /no slider named "fogginess"/);
  assert.match(r.errors[1], /"noon" is not one of dawn, dusk/);
});

test('replace needs exactly one match', async () => {
  const {applyReply} = await chat;
  const ok = applyReply(code, defs, { kind: 'edit', set: [], replace: [{ find: 'elevation: 5', with: 'elevation: 8' }], append: '', code: '' });
  assert.match(ok.code, /elevation: 8/); assert.deepEqual(ok.errors, []);
  const miss = applyReply(code, defs, { kind: 'edit', set: [], replace: [{ find: 'elevation: 9', with: 'x' }], append: '', code: '' });
  assert.match(miss.errors[0], /not found/); assert.equal(miss.code, code);
});

test('append adds a marked block; rewrite replaces the script', async () => {
  const {applyReply} = await chat;
  const a = applyReply(code, defs, { kind: 'edit', set: [], replace: [], append: "rock({ pos: [0, 1, 0] })", code: '' });
  assert.ok(a.code.endsWith("// + chat\nrock({ pos: [0, 1, 0] })\n"));
  const w = applyReply(code, defs, { kind: 'rewrite', set: [], replace: [], append: '', code: 'sky({})' });
  assert.equal(w.code, 'sky({})\n');
});

test('lint flags Math.random and browser access', async () => {
  const {lint} = await chat;
  assert.deepEqual(lint('const r = rand(1)'), []);
  assert.equal(lint('Math.random(); fetch("/x"); document.body').length, 3);
});

test('describeParams lists ranges and options with current values', async () => {
  const {describeParams} = await chat;
  const s = describeParams(defs, new Map([['mist', 0.002]]));
  assert.match(s, /mood \[sky\] choice: dawn \| dusk = dawn/);
  assert.match(s, /mist \[sky\] 0\.\.0\.01 = 0\.002/);
});

test('repair gets lint errors from append before preview or commit', async () => {
    const {applyChat} = await import('../../Assets/js/chat.js');
    const requests = [];
    const previews = [];
    const first = {reply: 'Adding fog', kind: 'edit', set: [], replace: [],
        append: 'Math.random(); fetch("/"); import("x"); setTimeout(() => {}, 0);', code: ''};
    const fixed = {...first, append: 'fog({density: 0.01})'};
    const result = await applyChat({
        code, defs, params: {}, text: 'add fog',
        request: async repair => {
            requests.push(repair);
            return {reply: repair ? fixed : first, model: 'local'};
        },
        preview: async edit => { previews.push(edit.code); },
    });
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].reply, first);
    assert.match(requests[1].error, /Math.random.*network.*imports.*timers/);
    assert.deepEqual(previews, [result.edit.code]);
    assert.equal(result.model, 'local');
    assert.deepEqual(result.edit.errors, []);
});

test('two runtime errors yield one repair and no edit to commit', async () => {
    const {applyChat} = await import('../../Assets/js/chat.js');
    const reply = {reply: 'Changed fog', kind: 'edit', set: [{name: 'mist', value: '0.007'}],
        replace: [], append: 'fog({})', code: ''};
    const requests = [];
    const result = await applyChat({
        code, defs, params: {}, text: 'change the fog',
        request: async repair => { requests.push(repair); return {reply}; },
        preview: async () => 'Line 5: unknown fog',
    });
    assert.equal(requests.length, 2);
    assert.match(requests[1].error, /Line 5: unknown fog/);
    assert.equal(result.edit, null);
    assert.deepEqual(result.errors, ['Line 5: unknown fog']);
});
