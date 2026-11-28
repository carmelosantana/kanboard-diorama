const assert = require('node:assert/strict');
const {test} = require('node:test');

function deferred() {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return {promise, resolve};
}

function fixture(createAutosave) {
    const requests = [];
    const conflicts = [];
    const failures = [];
    let now = 0;
    let scheduled;
    const autosave = createAutosave({
        updatedAt: 10,
        post(payload, options) {
            const request = deferred();
            requests.push({payload, options, ...request});
            return request.promise;
        },
        onConflict: updatedAt => conflicts.push(updatedAt),
        onError: () => failures.push('failed'),
        schedule(fn, delay) {
            assert.equal(scheduled, undefined, 'only one timer may be scheduled');
            scheduled = {fn, at: now + delay};
            return scheduled;
        },
        cancel(timer) {
            if (timer === scheduled) scheduled = undefined;
        },
    });
    return {
        autosave, requests, conflicts, failures,
        advance(ms = 2000) {
            now += ms;
            if (scheduled && scheduled.at <= now) {
                const {fn} = scheduled;
                scheduled = undefined;
                return fn();
            }
        },
    };
}

test('autosave coalesces edits after two seconds of quiet and serializes POSTs', async () => {
    const {createAutosave} = await import('../../Assets/js/lib/autosave.js');
    const {autosave, requests, advance} = fixture(createAutosave);
    autosave.edit({code: 'one'});
    advance(1500);
    autosave.edit({code: 'two', locks: ['sky']});
    advance(1999);
    assert.equal(requests.length, 0);
    const first = advance(1);
    assert.deepEqual(requests[0].payload, {code: 'two', locks: ['sky'], updated_at: 10});

    autosave.edit({code: 'three'});
    await advance();
    assert.equal(requests.length, 1, 'a timer firing during a POST must not start another POST');
    requests[0].resolve({ok: true, json: async () => ({updated_at: 11})});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].payload, {code: 'three', updated_at: 11});
    requests[1].resolve({ok: true, json: async () => ({updated_at: 12})});
    await first;
});

test('a 409 pauses autosave until keep mine explicitly retries the newest edits', async () => {
    const {createAutosave} = await import('../../Assets/js/lib/autosave.js');
    const {autosave, requests, conflicts, advance} = fixture(createAutosave);
    autosave.edit({code: 'one', locks: ['sky']});
    const first = advance();
    autosave.edit({code: 'two'});
    requests[0].resolve({ok: false, status: 409, json: async () => ({updated_at: 20})});
    await first;
    autosave.edit({code: 'three'});
    await advance();
    assert.deepEqual(conflicts, [20]);
    assert.equal(requests.length, 1);

    const retry = autosave.keepMine();
    assert.deepEqual(requests[1].payload, {code: 'three', locks: ['sky'], updated_at: 20});
    requests[1].resolve({ok: false, status: 409, json: async () => ({updated_at: 21})});
    await retry;
    assert.deepEqual(conflicts, [20, 21]);
});

test('a failed POST retries once after five seconds and preserves pending fields', async () => {
    const {createAutosave} = await import('../../Assets/js/lib/autosave.js');
    const {autosave, requests, failures, advance} = fixture(createAutosave);
    autosave.edit({locks: ['sky']});
    const first = advance();
    requests[0].resolve({ok: false, status: 500});
    await first;
    assert.deepEqual(failures, ['failed']);
    await advance(4999);
    assert.equal(requests.length, 1);
    const retry = advance(1);
    assert.deepEqual(requests[1].payload, {locks: ['sky'], updated_at: 10});
    requests[1].resolve({ok: false, status: 500});
    await retry;
    await advance(10000);
    assert.equal(requests.length, 2);

    autosave.edit({code: 'two'});
    const next = advance();
    assert.deepEqual(requests[2].payload, {code: 'two', locks: ['sky'], updated_at: 10});
    requests[2].resolve({ok: true, json: async () => ({updated_at: 11})});
    await next;
});

test('flushNow bypasses the timer and queues a keepalive save behind a pending POST', async () => {
    const {createAutosave} = await import('../../Assets/js/lib/autosave.js');
    const {autosave, requests, advance} = fixture(createAutosave);
    assert.equal(autosave.hasUnsavedChanges, false);
    autosave.edit({code: 'one'});
    assert.equal(autosave.hasUnsavedChanges, true);
    const first = autosave.flushNow();
    assert.equal(requests.length, 1);
    assert.equal(autosave.hasUnsavedChanges, true);
    autosave.edit({code: 'two'});
    autosave.flushNow({keepalive: true});
    await advance();
    assert.equal(requests.length, 1);
    requests[0].resolve({ok: true, json: async () => ({updated_at: 11})});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests[1].payload, {code: 'two', updated_at: 11});
    assert.equal(requests[1].options.keepalive, true);
    requests[1].resolve({ok: true, json: async () => ({updated_at: 12})});
    await first;
    assert.equal(autosave.hasUnsavedChanges, false);
});

test('setCode pushes the old code and undo keeps the last 50 states', async () => {
    const {createCodeHistory} = await import('../../Assets/js/lib/autosave.js');
    let code = '0';
    const history = createCodeHistory(() => code, value => { code = value; });
    assert.equal(history.canUndo, false);
    for (let i = 1; i <= 51; i++) history.setCode(String(i));
    assert.equal(code, '51');
    for (let i = 50; i >= 1; i--) {
        assert.equal(history.canUndo, true);
        history.undo();
        assert.equal(code, String(i));
    }
    assert.equal(history.canUndo, false);
    history.undo();
    assert.equal(code, '1');
});

test('undo restores the latest typed text before stepping back through populate', async () => {
    const {createCodeHistory} = await import('../../Assets/js/lib/autosave.js');
    const {populate} = await import('../../Assets/js/lib/populate.js');
    let code = '';
    let now = 0;
    const history = createCodeHistory(() => code, value => { code = value; }, () => now);
    code = 'box();';
    history.recordEdit();
    history.setCode(populate(code, 'rocks'));
    const populated = code;
    code += '\nsphere();';
    history.recordEdit();
    const typed = code;
    now += 1000;
    code += '\nplane();';
    history.recordEdit();
    history.undo();
    assert.equal(code, typed);
    history.undo();
    assert.equal(code, populated);
    history.undo();
    assert.equal(code, 'box();');
});

test('a typing burst after populate takes one undo slot and undo starts a new burst', async () => {
    const {createCodeHistory} = await import('../../Assets/js/lib/autosave.js');
    const {populate} = await import('../../Assets/js/lib/populate.js');
    let code = 'box();';
    let now = 0;
    const history = createCodeHistory(() => code, value => { code = value; }, () => now);
    const populated = populate(code, 'rocks');
    history.setCode(populated);

    for (let i = 0; i < 120; i++) {
        now += 20;
        code += 'x';
        history.recordEdit();
    }
    history.undo();
    assert.equal(code, populated);
    history.undo();
    assert.equal(code, 'box();');

    code += '\nsphere();';
    history.recordEdit();
    history.undo();
    assert.equal(code, 'box();');
});

test('Studio saves lock changes immediately and flushes unsaved typing on exit', async t => {
    const {startStudio} = await import('../../Assets/js/studio.js');
    class Element extends EventTarget {
        dataset = {};
        textContent = '';
        before() {}
        after() {}
        append() {}
        setAttribute() {}
    }
    const elements = Object.fromEntries(
        ['shell', 'diorama-frame', 'code', 'run', 'autorun', 'gutter', 'overlay', 'log', 'populate']
            .map(id => [id, new Element()]),
    );
    const {shell, code} = elements;
    const roll = new Element();
    roll.dataset.roll = 'sky';
    let lock;
    roll.after = control => { lock = control; };
    shell.querySelectorAll = () => [roll];
    shell.querySelector = () => new Element();
    shell.dataset = {scene: '{"updated_at":10}', saveUrl: '/save', csrf: 'token'};
    elements['diorama-frame'].src = 'https://kanboard.example/frame#nonce';
    code.value = '';
    const document = Object.assign(new EventTarget(), {
        visibilityState: 'visible',
        getElementById: id => elements[id],
        createElement: () => new Element(),
    });
    const window = new EventTarget();
    Object.assign(globalThis, {document, window});
    t.after(() => {
        delete globalThis.document;
        delete globalThis.window;
    });
    t.mock.method(globalThis, 'setTimeout', () => 1);
    t.mock.method(globalThis, 'fetch', async () => ({
        ok: true,
        json: async () => ({updated_at: 10 + fetch.mock.callCount()}),
    }));

    startStudio();
    lock.dispatchEvent(new Event('click'));
    assert.equal(fetch.mock.callCount(), 1);
    assert.deepEqual(JSON.parse(fetch.mock.calls[0].arguments[1].body), {locks: ['sky'], updated_at: 10});
    await new Promise(resolve => setImmediate(resolve));

    code.value = 'box();';
    code.dispatchEvent(new Event('input'));
    const unload = new Event('beforeunload', {cancelable: true});
    assert.equal(window.dispatchEvent(unload), false);
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(fetch.mock.callCount(), 2);
    assert.equal(fetch.mock.calls[1].arguments[1].keepalive, true);
    assert.deepEqual(JSON.parse(fetch.mock.calls[1].arguments[1].body), {code: 'box();', updated_at: 11});
    assert.equal(window.dispatchEvent(new Event('beforeunload', {cancelable: true})), false);
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(window.dispatchEvent(new Event('beforeunload', {cancelable: true})), true);
    code.value = 'sphere();';
    code.dispatchEvent(new Event('input'));
    window.dispatchEvent(new Event('pagehide'));
    assert.equal(fetch.mock.callCount(), 3);
    assert.equal(fetch.mock.calls[2].arguments[1].keepalive, true);
});
