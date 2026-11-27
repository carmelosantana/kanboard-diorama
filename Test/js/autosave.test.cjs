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
        post(payload) {
            const request = deferred();
            requests.push({payload, ...request});
            return request.promise;
        },
        onConflict: updatedAt => conflicts.push(updatedAt),
        onError: () => failures.push('failed'),
        schedule(fn, delay) {
            assert.equal(delay, 2000);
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

test('a failed POST preserves pending fields for the next edit', async () => {
    const {createAutosave} = await import('../../Assets/js/lib/autosave.js');
    const {autosave, requests, failures, advance} = fixture(createAutosave);
    autosave.edit({locks: ['sky']});
    const first = advance();
    requests[0].resolve({ok: false, status: 500});
    await first;
    assert.deepEqual(failures, ['failed']);
    assert.equal(advance(), undefined);

    autosave.edit({code: 'two'});
    const retry = advance();
    assert.deepEqual(requests[1].payload, {code: 'two', locks: ['sky'], updated_at: 10});
    requests[1].resolve({ok: true, json: async () => ({updated_at: 11})});
    await retry;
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
