import {acceptMessage, startFrame} from './lib/bridge.js';
import {createHistory, DICE_GROUPS, roll} from './lib/dice.js';
import {populate, POPULATE_KINDS} from './lib/populate.js';

const strings = {
    back: 'Back',
    lockGroup: 'Lock %s',
    lockSaveFailed: 'Could not save dice locks.',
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
    const log = document.getElementById('log');
    const scene = JSON.parse(shell.dataset.scene);
    const history = createHistory();
    let params = scene?.params ?? {};
    let locks = Array.isArray(scene?.locks) ? scene.locks : [];
    let savedLocks = locks;
    let savingLocks = false;
    let defs = [];
    let ready = false;
    let running = false;

    const rolls = [...shell.querySelectorAll('[data-roll]')];
    const diceGrid = shell.querySelector('.dice-grid');
    const back = button(strings.back);
    back.id = 'dice-back';
    diceGrid.after(back);

    const lockStatus = document.createElement('output');
    lockStatus.setAttribute('role', 'status');
    back.after(lockStatus);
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
            lockStatus.textContent = '';
            refreshControls();
            void saveLocks();
        });
    }

    const palette = document.getElementById('populate');
    const populateButtons = POPULATE_KINDS.map(kind => {
        const control = button(strings[kind]);
        control.addEventListener('click', () => {
            code.value = populate(code.value, kind);
            run();
        });
        palette.append(control);
        return control;
    });

    function refreshControls() {
        runButton.disabled = !ready || running;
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

    async function saveLocks() {
        if (!shell.dataset.saveUrl || savingLocks) return;
        savingLocks = true;
        try {
            while (savedLocks !== locks) {
                const next = locks;
                const response = await fetch(shell.dataset.saveUrl, {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: {'Content-Type': 'application/json', 'X-CSRF-Token': shell.dataset.csrf},
                    body: JSON.stringify({locks: next}),
                });
                if (!response.ok) throw new Error();
                savedLocks = next;
            }
        } catch {
            locks = savedLocks;
            lockStatus.textContent = strings.lockSaveFailed;
            refreshControls();
        } finally {
            savingLocks = false;
        }
    }

    function run() {
        running = true;
        refreshControls();
        frame.contentWindow.postMessage({type: 'run', nonce, code: code.value, params}, '*');
    }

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

    refreshControls();
    window.addEventListener('message', event => {
        if (event.origin !== 'null') return;
        const message = acceptMessage(event, frame.contentWindow, nonce);
        if (message?.type === 'ready' && !ready) {
            ready = true;
            run();
        } else if (message?.type === 'ran') {
            defs = Array.isArray(message.paramDefs) ? message.paramDefs : [];
            log.textContent = '';
            running = false;
            refreshControls();
        } else if (message?.type === 'error' && ready && running) {
            log.textContent = typeof message.message === 'string' ? message.message : '';
            running = false;
            refreshControls();
        }
    });
    startFrame(frame, document.getElementById('diorama-status'));
}
