import {createAutosave, createCodeHistory} from './lib/autosave.js';
import {acceptMessage, startFrame} from './lib/bridge.js';
import {createHistory, DICE_GROUPS, roll} from './lib/dice.js';
import {populate, POPULATE_KINDS} from './lib/populate.js';

const strings = {
    back: 'Back',
    lockGroup: 'Lock %s',
    undoCode: 'Undo code change',
    saveFailed: 'Could not save changes.',
    saveConflict: 'Changed elsewhere: reload or keep mine',
    reload: 'Reload',
    keepMine: 'Keep mine',
    previewError: 'Preview error',
    errorLine: 'Line %s: ',
    rocks: '+ Rocks',
    palms: '+ Palms',
    orbs: '+ Orbs',
    monoliths: '+ Monoliths',
};

function button(label) {
    const control = document.createElement('button');
    control.type = 'button';
    control.dataset.slot = 'button';
    control.textContent = label;
    return control;
}

export function startStudio() {
    const shell = document.getElementById('shell');
    const frame = document.getElementById('diorama-frame');
    const nonce = new URL(frame.src).hash.slice(1);
    const code = document.getElementById('code');
    const runButton = document.getElementById('run');
    const live = document.getElementById('autorun');
    const gutter = document.getElementById('gutter');
    const overlay = document.getElementById('overlay');
    const log = document.getElementById('log');
    const scene = JSON.parse(shell.dataset.scene);
    const history = createHistory();
    let params = scene?.params ?? {};
    let locks = Array.isArray(scene?.locks) ? scene.locks : [];
    let defs = [];
    let ready = false;
    let running = false;
    let queuedRun = false;
    let runTimer;
    let submittedCode;
    let errorLine;
    let leaveEditor = false;

    const saveStatus = document.createElement('output');
    saveStatus.setAttribute('role', 'status');
    const reload = button(strings.reload);
    const keepMine = button(strings.keepMine);
    const showSaveStatus = (message = '', conflict = false, version) => {
        saveStatus.textContent = message;
        reload.hidden = !conflict;
        keepMine.hidden = !conflict || !Number.isSafeInteger(version);
    };
    showSaveStatus();
    runButton.after(saveStatus, reload, keepMine);
    let discardingChanges = false;
    reload.addEventListener('click', () => {
        discardingChanges = true;
        window.location.reload();
    });
    const autosave = shell.dataset.saveUrl ? createAutosave({
        updatedAt: Number(scene.updated_at),
        post: (payload, {keepalive}) => {
            const body = JSON.stringify(payload);
            return fetch(shell.dataset.saveUrl, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {'Content-Type': 'application/json', 'X-CSRF-Token': shell.dataset.csrf},
                body,
                // Fetch caps keepalive request bodies at 64 KiB.
                keepalive: keepalive && new TextEncoder().encode(body).byteLength <= 64 * 1024,
            });
        },
        onConflict: version => showSaveStatus(strings.saveConflict, true, version),
        onError: () => showSaveStatus(strings.saveFailed),
        onSaved: showSaveStatus,
    }) : null;
    if (autosave) {
        const flushOnExit = () => { void autosave.flushNow({keepalive: true}); };
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') flushOnExit();
        });
        window.addEventListener('pagehide', flushOnExit);
        window.addEventListener('beforeunload', event => {
            if (discardingChanges || !autosave.hasUnsavedChanges) return;
            event.preventDefault();
            event.returnValue = true;
        });
    }
    keepMine.addEventListener('click', () => {
        showSaveStatus();
        void autosave?.keepMine();
    });

    const codeHistory = createCodeHistory(() => code.value, value => {
        code.value = value;
        codeChanged();
        run();
    });
    const undo = button(strings.undoCode);
    const chatUndo = document.getElementById('undo');
    runButton.before(undo);
    undo.addEventListener('click', codeHistory.undo);
    chatUndo?.addEventListener('click', codeHistory.undo);

    const rolls = [...shell.querySelectorAll('[data-roll]')];
    const diceGrid = shell.querySelector('.dice-grid');
    const back = button(strings.back);
    back.id = 'dice-back';
    diceGrid.after(back);

    const lockButtons = new Map();
    for (const control of rolls) {
        const group = control.dataset.roll;
        if (!DICE_GROUPS.includes(group)) continue;
        const lock = button(strings.lockGroup.replace('%s', control.textContent.trim()));
        lock.dataset.lock = group;
        control.after(lock);
        lockButtons.set(group, lock);
        lock.addEventListener('click', () => {
            locks = locks.includes(group) ? locks.filter(name => name !== group) : [...locks, group];
            refreshControls();
            autosave?.edit({locks});
            void autosave?.flushNow();
        });
    }

    const palette = document.getElementById('populate');
    const populateButtons = POPULATE_KINDS.map(kind => {
        const control = button(strings[kind]);
        control.addEventListener('click', () => {
            codeHistory.setCode(populate(code.value, kind));
        });
        palette.append(control);
        return control;
    });

    function refreshControls() {
        runButton.disabled = !ready || running;
        undo.disabled = !codeHistory.canUndo;
        if (chatUndo) chatUndo.disabled = undo.disabled;
        back.disabled = !ready || running || !history.canBack;
        for (const control of rolls) {
            const group = control.dataset.roll;
            control.disabled = !ready || running || !defs.some(def =>
                (group === '*' || def.group === group) && !locks.includes(def.group));
        }
        for (const [group, control] of lockButtons) {
            const locked = locks.includes(group);
            control.setAttribute('aria-pressed', String(locked));
            if (locked) control.dataset.variant = 'primary';
            else delete control.dataset.variant;
        }
        for (const control of populateButtons) control.disabled = !ready || running;
    }

    function renderGutter() {
        const count = code.value.split('\n').length;
        const numbers = Array.from({length: count}, (_, index) => index + 1);
        if (Number.isInteger(errorLine) && errorLine >= 1 && errorLine <= count) {
            const mark = document.createElement('mark');
            mark.textContent = String(errorLine);
            mark.className = 'gutter-error';
            const before = numbers.slice(0, errorLine - 1).join('\n');
            const after = numbers.slice(errorLine).join('\n');
            gutter.replaceChildren(before ? before + '\n' : '', mark, after ? '\n' + after : '');
        } else {
            gutter.textContent = numbers.join('\n');
        }
        gutter.scrollTop = code.scrollTop;
    }

    function codeChanged() {
        errorLine = null;
        renderGutter();
        refreshControls();
        autosave?.edit({code: code.value});
    }

    function scheduleRun() {
        clearTimeout(runTimer);
        queuedRun = false;
        if (live.checked) runTimer = setTimeout(run, 300);
    }

    function run() {
        clearTimeout(runTimer);
        if (!ready) return;
        if (running) {
            queuedRun = true;
            return;
        }
        queuedRun = false;
        running = true;
        submittedCode = code.value;
        refreshControls();
        frame.contentWindow.postMessage({type: 'run', nonce, code: submittedCode, params}, '*');
    }

    live.disabled = false;
    live.addEventListener('change', scheduleRun);
    code.addEventListener('scroll', () => { gutter.scrollTop = code.scrollTop; });
    function onCodeInput() {
        codeHistory.recordEdit();
        codeChanged();
        scheduleRun();
    }
    code.addEventListener('input', onCodeInput);
    code.addEventListener('keydown', event => {
        if (event.isComposing) return;
        const escaped = leaveEditor;
        leaveEditor = event.key === 'Escape';
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            run();
        } else if (event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey
            && !event.altKey && !escaped) {
            event.preventDefault();
            code.setRangeText('  ', code.selectionStart, code.selectionEnd, 'end');
            onCodeInput();
        }
    });
    code.addEventListener('blur', () => { leaveEditor = false; });

    runButton.addEventListener('click', run);
    for (const control of rolls) {
        control.addEventListener('click', () => {
            history.push(params);
            params = roll(defs, params, {group: control.dataset.roll, locks});
            run();
        });
    }
    back.addEventListener('click', () => {
        params = history.back();
        run();
    });

    renderGutter();
    refreshControls();
    window.addEventListener('message', event => {
        if (event.origin !== 'null') return;
        const message = acceptMessage(event, frame.contentWindow, nonce);
        if (message?.type === 'ready' && !ready) {
            ready = true;
            run();
            return;
        }
        if (!ready || (message?.type !== 'ran' && message?.type !== 'error')) return;

        if (message.type === 'ran') {
            defs = Array.isArray(message.paramDefs) ? message.paramDefs : [];
            log.textContent = '';
            overlay.textContent = '';
            errorLine = null;
        } else {
            const line = Number.isInteger(message.line) && message.line > 0 ? message.line : null;
            const detail = typeof message.message === 'string' ? message.message : '';
            errorLine = submittedCode === code.value ? line : null;
            log.textContent = errorLine ? strings.errorLine.replace('%s', errorLine) + detail : detail;
            overlay.textContent = strings.previewError;
        }
        renderGutter();
        running = false;
        refreshControls();
        if (queuedRun) run();
    });
    startFrame(frame, document.getElementById('diorama-status'));
    return {setCode: codeHistory.setCode};
}
