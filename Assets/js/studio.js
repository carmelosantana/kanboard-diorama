import {mountChat} from './chat.js';
import {createAutosave, createCodeHistory} from './lib/autosave.js';
import {acceptMessage, startFrame} from './lib/bridge.js';
import {createHistory, DICE_GROUPS, roll} from './lib/dice.js';
import {classifyGpu} from './lib/gpu.js';
import {diceDefinitions, lookEnabledInCode, lookParameters, normalizeLook, toggleLookLine} from './lib/look.js';
import {populate, POPULATE_KINDS} from './lib/populate.js';
import {lookStrings} from './lib/strings.js';
import {createPngExporter, DEFAULT_STILL_TOTAL, mountExportMenu, STILL_TOTALS} from './runtime/still.js';

const strings = {
    back: 'Back',
    lockGroup: 'Lock %s',
    undoCode: 'Undo code change',
    saveFailed: 'Could not save changes.',
    saveConflict: 'Changed elsewhere: reload or keep mine',
    reload: 'Reload',
    keepMine: 'Keep mine',
    historyLoading: 'Loading history…',
    historyEmpty: 'No revisions yet.',
    historyFailed: 'Could not load history.',
    restore: 'Restore',
    restoreConfirm: 'Replace the current code and parameters with this revision?',
    restoreSaving: 'Saving current changes…',
    restorePending: 'Resolve any unsaved changes before restoring.',
    restoreFailed: 'Could not restore the revision.',
    unknownAuthor: 'Unknown author',
    revisionSources: {edit: 'Edit', chat: 'Chat', dice: 'Dice', populate: 'Populate', restore: 'Restore'},
    previewError: 'Preview error',
    chatPreviewUnavailable: 'Chat preview could not start.',
    chatPreviewTimeout: 'Chat preview timed out.',
    errorLine: 'Line %s: ',
    rocks: '+ Rocks',
    palms: '+ Palms',
    orbs: '+ Orbs',
    monoliths: '+ Monoliths',
    gpu: 'GPU: %s',
    gpuUnknown: 'GPU unknown',
    gpuBackend: 'Rendering backend: %s',
    webgpuAvailable: 'WebGPU adapter available',
};

function button(label) {
    const control = document.createElement('button');
    control.type = 'button';
    control.dataset.slot = 'button';
    control.textContent = label;
    return control;
}

function mountRevisionDrawer(trigger, csrf, saveBeforeRestore) {
    if (!trigger) return;
    const dialog = document.getElementById('scene-history');
    const status = document.getElementById('history-status');
    const list = document.getElementById('history-revisions');
    const close = dialog.querySelector('button');
    let loading;
    let restoring = false;

    async function restore(id) {
        if (restoring || !window.confirm(strings.restoreConfirm)) return;
        restoring = close.disabled = true;
        status.textContent = strings.restoreSaving;
        try {
            if (!await saveBeforeRestore()) {
                status.textContent = strings.restorePending;
                return;
            }
            const url = new URL(dialog.dataset.restoreUrl, document.baseURI);
            url.searchParams.set('revision_id', id);
            const response = await fetch(url, {method: 'POST', headers: {'X-CSRF-Token': csrf}});
            if (!response.ok) throw new Error();
            window.location.reload();
        } catch {
            status.textContent = strings.restoreFailed;
        } finally {
            restoring = close.disabled = false;
        }
    }

    function row(revision) {
        const item = document.createElement('li');
        const label = document.createElement('span');
        const time = document.createElement('time');
        const date = new Date(revision.created_at * 1000);
        time.dateTime = date.toISOString();
        time.textContent = date.toLocaleString();
        const source = strings.revisionSources[revision.source];
        label.textContent = `${source} · ${revision.author || strings.unknownAuthor}`;
        label.append(time);
        item.append(label);
        if (dialog.dataset.restoreUrl) {
            const control = button(strings.restore);
            control.addEventListener('click', () => restore(revision.id));
            item.append(control);
        }
        return item;
    }

    dialog.addEventListener('cancel', event => {
        if (restoring) event.preventDefault();
    });
    trigger.addEventListener('click', async () => {
        loading?.abort();
        const {signal} = loading = new AbortController();
        list.replaceChildren();
        status.textContent = strings.historyLoading;
        dialog.showModal();
        try {
            const response = await fetch(dialog.dataset.revisionsUrl, {signal});
            if (!response.ok) throw new Error();
            const {revisions} = await response.json();
            if (signal.aborted) return;
            list.replaceChildren(...revisions.map(row));
            status.textContent = revisions.length ? '' : strings.historyEmpty;
        } catch {
            if (!signal.aborted) status.textContent = strings.historyFailed;
        }
    });
}

function mountRenderControls(send, scene, csrf) {
    const modeButtons = [...document.querySelectorAll('#mode [data-mode]')];
    const modeStatus = document.getElementById('st-mode');
    const samples = document.getElementById('still-samples');
    const progress = document.getElementById('progress');
    const exportButton = document.getElementById('export');
    const exporter = createPngExporter({
        send,
        attachUrl: exportButton.dataset.attachUrl,
        taskId: Number(scene?.task_id),
        csrf,
    });
    let mode = 'live';
    let exporting = false;

    for (const total of STILL_TOTALS) {
        const option = document.createElement('option');
        option.value = String(total);
        option.textContent = String(total);
        samples.append(option);
    }
    samples.value = String(DEFAULT_STILL_TOTAL);

    function refreshRenderControls() {
        for (const control of modeButtons) {
            control.disabled = exporting;
            control.setAttribute('aria-pressed', String(control.dataset.mode === mode));
        }
        samples.disabled = exporting || mode !== 'still';
        progress.hidden = mode !== 'still';
    }

    function updateRenderMode() {
        progress.max = Number(samples.value);
        progress.value = 0;
        refreshRenderControls();
        send({type: 'render', mode, samples: Number(samples.value)});
    }

    for (const control of modeButtons) {
        control.addEventListener('click', () => {
            if (mode === control.dataset.mode) return;
            mode = control.dataset.mode;
            modeStatus.textContent = control.textContent;
            updateRenderMode();
        });
    }
    samples.addEventListener('change', updateRenderMode);
    mountExportMenu(exportButton, exporter, busy => {
        exporting = busy;
        refreshRenderControls();
    });
    refreshRenderControls();

    return message => {
        exporter.receive(message);
        if (message.type !== 'progress' || mode !== 'still') return;
        const {sample, total} = message;
        if (total === Number(samples.value) && Number.isInteger(sample) && sample >= 0 && sample <= total) {
            progress.value = sample;
        }
    };
}

function mountLookInspector(container, change) {
    if (!container) return () => {};
    const group = document.createElement('fieldset');
    group.className = 'look-params';
    const legend = document.createElement('legend');
    legend.textContent = lookStrings.group;
    group.append(legend);

    const controls = lookParameters.map(({key, name, min, max, step}) => {
        const label = document.createElement('label');
        const title = document.createElement('span');
        title.textContent = lookStrings[key];
        const input = document.createElement('input');
        Object.assign(input, {type: 'range', name, min, max, step});
        const output = document.createElement('output');
        output.setAttribute('aria-hidden', 'true');
        input.addEventListener('input', () => { output.textContent = input.value; });
        input.addEventListener('change', () => change(name, Number(input.value)));
        label.append(title);
        label.append(input);
        label.append(output);
        group.append(label);
        return {key, name, input, output};
    });
    container.append(group);
    return (settings, params, disabled) => {
        group.disabled = disabled;
        for (const {key, name, input, output} of controls) {
            input.value = String(params[name] ?? settings[key]);
            output.textContent = input.value;
        }
    };
}

export function startStudio() {
    const shell = document.getElementById('shell');
    const frame = document.getElementById('diorama-frame');
    const nonce = new URL(frame.src).hash.slice(1);
    const send = message => frame.contentWindow.postMessage({...message, nonce}, '*');
    const code = document.getElementById('code');
    const runButton = document.getElementById('run');
    const showHistory = document.getElementById('show-history');
    const live = document.getElementById('autorun');
    const gutter = document.getElementById('gutter');
    const overlay = document.getElementById('overlay');
    const log = document.getElementById('log');
    const gpuStatus = document.getElementById('st-gpu');
    const lookSwitch = document.getElementById('st-look');
    const scene = JSON.parse(shell.dataset.scene);
    const history = createHistory();
    let renderControls;
    let params = scene?.params ?? {};
    let locks = Array.isArray(scene?.locks) ? scene.locks : [];
    let defs = [];
    let ready = false;
    let running = false;
    let queuedRun = false;
    let runTimer;
    let nextRunId = 0;
    let activeRunId;
    let submittedCode;
    let lookCode;
    let lookSettings;
    let lookEnabled;
    let errorLine;
    let leaveEditor = false;
    let chatBusy = false;
    let chatPreview;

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
    let savingAction = false;
    const actionQueue = [];
    let deferredEdits;
    reload.addEventListener('click', () => {
        discardingChanges = true;
        window.location.reload();
    });
    const autosave = shell.dataset.saveUrl ? createAutosave({
        updatedAt: Number(scene.updated_at),
        post: (payload, {keepalive}) => {
            savingAction = Boolean(payload.source);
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
        onSaved() {
            showSaveStatus();
            if (!savingAction) return;
            actionQueue.shift();
            if (actionQueue.length) saveNextAction();
            else if (deferredEdits) {
                autosave.edit(deferredEdits);
                deferredEdits = undefined;
            }
        },
    }) : null;

    function saveNextAction() {
        autosave.edit(actionQueue[0]);
        void autosave.flushNow();
    }

    function saveChanges(changes, {source, immediate = false} = {}) {
        if (!autosave) return;
        // Preserve each action's snapshot when actions arrive faster than saves complete.
        if (source) {
            deferredEdits = undefined;
            actionQueue.push({code: code.value, params, locks, source});
            if (actionQueue.length === 1) saveNextAction();
        } else if (actionQueue.length) {
            deferredEdits = {...deferredEdits, ...changes};
        } else {
            autosave.edit(changes);
            if (immediate) void autosave.flushNow();
        }
    }

    mountRevisionDrawer(showHistory, shell.dataset.csrf, async () => {
        await autosave.flushNow();
        return !autosave.hasUnsavedChanges;
    });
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

    // Keep code-only undo entries for ordinary edits, and capture sliders with a chat edit.
    let editorState = {code: code.value};
    function readCode() {
        if (editorState.code !== code.value) editorState = {code: code.value};
        return editorState;
    }

    const codeHistory = createCodeHistory(readCode, state => {
        editorState = state;
        const applied = state.chatParams;
        const restored = state.undoParams;
        const source = state.source;
        delete state.chatParams;
        delete state.undoParams;
        delete state.source;
        if (applied || restored) params = applied ?? restored;
        code.value = state.code;
        codeChanged(applied || restored ? {params} : {}, source);
        if (!applied) run();
    });

    function setCode(value, chatParams, source) {
        if (chatParams === undefined && value === code.value) return;
        if (chatParams !== undefined) readCode().undoParams = params;
        codeHistory.setCode({code: value, chatParams, source});
    }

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
            saveChanges({locks}, {immediate: true});
        });
    }

    const palette = document.getElementById('populate');
    const populateButtons = POPULATE_KINDS.map(kind => {
        const control = button(strings[kind]);
        control.addEventListener('click', () => {
            setCode(populate(code.value, kind), undefined, 'populate');
        });
        palette.append(control);
        return control;
    });

    const refreshLookInspector = mountLookInspector(document.getElementById('params'), (name, value) => {
        params = {...params, [name]: value};
        saveChanges({params});
        run();
    });
    lookSwitch?.addEventListener('click', () => setCode(toggleLookLine(code.value, lookEnabled)));

    const refreshChat = mountChat(document.getElementById('composer'), {
        csrf: shell.dataset.csrf,
        read: () => ({
            code: code.value, defs, params, lastError: log.textContent, available: ready && !running && !chatBusy,
        }),
        setBusy(busy) {
            chatBusy = busy;
            code.readOnly = busy;
            live.disabled = busy;
            if (busy) clearTimeout(runTimer);
            refreshControls();
        },
        preview: edit => new Promise((resolve, reject) => {
            if (!run(edit.code, edit.params)) {
                reject(new Error(strings.chatPreviewUnavailable));
                return;
            }
            const timer = setTimeout(() => {
                chatPreview = undefined;
                activeRunId = undefined;
                running = false;
                reject(new Error(strings.chatPreviewTimeout));
            }, 30_000);
            chatPreview = {resolve, timer};
        }),
        commit: edit => setCode(edit.code, {...params, ...edit.params}, 'chat'),
        // A restore must leave controls usable even if the frame has stopped answering.
        restore: () => run(code.value, params, {blocking: false}),
    });

    function refreshControls() {
        if (showHistory) showHistory.disabled = chatBusy;
        runButton.disabled = !ready || running || chatBusy;
        undo.disabled = chatBusy || !codeHistory.canUndo;
        if (chatUndo) chatUndo.disabled = undo.disabled;
        back.disabled = !ready || running || chatBusy || !history.canBack;
        const rollable = diceDefinitions(defs);
        for (const control of rolls) {
            const group = control.dataset.roll;
            control.disabled = !ready || running || chatBusy || !rollable.some(def =>
                (group === '*' || def.group === group) && !locks.includes(def.group));
        }
        for (const [group, control] of lockButtons) {
            const locked = locks.includes(group);
            control.setAttribute('aria-pressed', String(locked));
            if (locked) control.dataset.variant = 'primary';
            else delete control.dataset.variant;
        }
        for (const control of populateButtons) control.disabled = !ready || running || chatBusy;
        const settings = lookCode === code.value ? lookSettings : undefined;
        lookEnabled = settings?.enabled ?? lookEnabledInCode(code.value);
        if (lookSwitch) {
            lookSwitch.disabled = !ready || chatBusy;
            lookSwitch.setAttribute('aria-pressed', String(lookEnabled));
        }
        refreshLookInspector(settings?.enabled ? settings : normalizeLook(), params, !ready || chatBusy || !lookEnabled);
        refreshChat();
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

    function codeChanged(changes = {}, source) {
        errorLine = null;
        renderGutter();
        refreshControls();
        saveChanges({code: code.value, ...changes}, {source});
    }

    function scheduleRun() {
        clearTimeout(runTimer);
        queuedRun = false;
        if (live.checked) runTimer = setTimeout(run, 300);
    }

    function run(source = code.value, values = params, {blocking = true} = {}) {
        clearTimeout(runTimer);
        if (!ready) return;
        if (running) {
            queuedRun = true;
            return;
        }
        queuedRun = false;
        running = blocking;
        activeRunId = ++nextRunId;
        submittedCode = source;
        refreshControls();
        send({type: 'run', runId: activeRunId, code: submittedCode, params: values});
        return true;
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
        if (event.isComposing || chatBusy) return;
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

    runButton.addEventListener('click', () => run());
    for (const control of rolls) {
        control.addEventListener('click', () => {
            history.push(params);
            params = roll(diceDefinitions(defs), params, {group: control.dataset.roll, locks});
            saveChanges({}, {source: 'dice'});
            run();
        });
    }
    back.addEventListener('click', () => {
        params = history.back();
        saveChanges({params}, {immediate: true});
        run();
    });

    renderGutter();
    refreshControls();
    window.addEventListener('message', event => {
        if (event.origin !== 'null') return;
        const message = acceptMessage(event, frame.contentWindow, nonce);
        if (!message) return;
        if (message.type === 'gpu-info') {
            if (!gpuStatus) return;
            const gpuLabel = document.getElementById('st-gpu-label');
            const gpuBackend = document.getElementById('st-gpu-backend');
            const gpuHelpLink = document.getElementById('st-gpu-help-link');
            const {state, name} = classifyGpu(message);
            const software = state === 'software';
            gpuStatus.dataset.state = state;
            gpuLabel.textContent = state === 'gpu' ? strings.gpu.replace('%s', () => name) : strings.gpuUnknown;
            gpuLabel.hidden = software;
            gpuHelpLink.hidden = !software;
            if (message.backend === 'WebGL2' || message.backend === 'WebGPU') {
                gpuBackend.textContent = message.backend;
                gpuStatus.title = strings.gpuBackend.replace('%s', message.backend);
                if (message.webgpu) gpuStatus.title += ' · ' + strings.webgpuAvailable;
            }
            return;
        }
        if (message.type === 'ready' && !ready) {
            ready = true;
            run();
            return;
        }
        if (!ready) return;
        if (message.type === 'need-asset') {
            const {id} = message;
            if (Number.isSafeInteger(id)) send({type: 'asset', id, error: 'unsupported'});
            return;
        }
        const ran = message.type === 'ran';
        const matchesRun = activeRunId !== undefined && message.runId === activeRunId;
        if (ran && !matchesRun) return;
        renderControls?.(message);
        if (!ran && message.type !== 'error') return;

        if (ran) {
            renderControls ??= mountRenderControls(send, scene, shell.dataset.csrf);
            lookCode = submittedCode;
            lookSettings = typeof message.look?.enabled === 'boolean'
                ? normalizeLook(message.look.enabled ? message.look : false)
                : undefined;
            defs = Array.isArray(message.paramDefs) ? [...message.paramDefs] : [];
            if (lookSettings?.enabled) {
                defs.push(...lookParameters.map(def => ({...def, value: lookSettings[def.key]})));
            }
            log.textContent = '';
            overlay.textContent = '';
            errorLine = null;
        } else {
            const line = Number.isInteger(message.line) && message.line > 0 ? message.line : null;
            const detail = typeof message.message === 'string' ? message.message : '';
            errorLine = submittedCode === code.value ? line : null;
            log.textContent = errorLine ? strings.errorLine.replace('%s', errorLine) + detail : detail;
            if (message.asset !== true) overlay.textContent = strings.previewError;
        }
        renderGutter();
        if (message.asset === true || (chatPreview && !matchesRun)) return;
        activeRunId = undefined;
        running = false;
        if (chatPreview) {
            clearTimeout(chatPreview.timer);
            chatPreview.resolve(message.type === 'error'
                ? (message.line > 0 ? strings.errorLine.replace('%s', message.line) + message.message : log.textContent || strings.previewError)
                : null);
            chatPreview = undefined;
        }
        refreshControls();
        if (queuedRun) run();
    });
    startFrame(frame, document.getElementById('diorama-status'));
    return {setCode};
}
