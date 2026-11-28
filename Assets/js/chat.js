import {applyReply, currentSliders} from './lib/chat.js';

const strings = {
    pending: 'Waiting for Diorama chat…',
    failed: 'Diorama chat could not complete the request.',
    sceneRequired: 'Open an editable scene to use chat.',
    notApplied: detail => `Not applied: ${detail}`,
    repair: '1 repair',
    duration: seconds => `${seconds}s`,
    none: 'Reply',
    edit: 'Edit',
    rewrite: 'Rewrite',
};

const startsOver = /\b(start (?:fresh|over|from scratch)|(?:rewrite|replace) (?:the |this )?(?:entire |whole )?(?:scene|script)|new scene from scratch)\b/i;

export async function applyChat({code, defs, params, text, request, preview}) {
    let repair;
    for (let attempt = 0; attempt < 2; attempt++) {
        const {reply, model} = await request(repair);
        const edit = applyReply(code, defs, reply, {allowRewrite: startsOver.test(text)});
        if (!edit.errors.length && edit.changes.length) {
            const failure = await preview({...edit, params: {...params, ...edit.params}});
            if (failure) edit.errors.push(failure);
        }
        if (!edit.errors.length || attempt === 1) {
            return {reply, model, edit: edit.errors.length ? null : edit, errors: edit.errors, repaired: attempt === 1};
        }
        repair = {reply, error: edit.errors.join(' ')};
    }
}

export function mountChat(form, {csrf, read, preview, commit, restore, setBusy}) {
    if (!form) return () => {};
    const input = form.querySelector('#prompt');
    const send = form.querySelector('#send');
    const status = form.querySelector('#chat-status');
    const log = document.getElementById('chat-log');
    const url = form.dataset.chatUrl;
    const history = [];
    const canSend = () => Boolean(url && read().available && input.value.trim());
    const refresh = () => { send.disabled = !canSend(); };

    function message(text, detail = '') {
        const entry = document.createElement('div');
        const body = document.createElement('p');
        body.textContent = text;
        entry.append(body);
        if (detail) {
            const meta = document.createElement('small');
            meta.textContent = detail;
            entry.append(meta);
        }
        log.append(entry);
        log.scrollTop = log.scrollHeight;
    }

    if (!url) {
        input.disabled = true;
        status.textContent = strings.sceneRequired;
        return refresh;
    }
    input.addEventListener('input', refresh);
    input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            if (canSend()) form.requestSubmit();
        }
    });
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (!canSend()) return;
        const {code, defs, params, lastError} = read();
        const text = input.value.trim();
        const started = performance.now();
        input.value = '';
        message(text);
        status.textContent = strings.pending;
        setBusy(true);
        input.readOnly = true;
        refresh();
        let triedPreview = false;
        try {
            const result = await applyChat({
                code, defs, params, text,
                preview: edit => {
                    triedPreview = true;
                    return preview(edit);
                },
                request: async repair => {
                    const response = await fetch(url, {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
                        body: JSON.stringify({code, text, params: currentSliders(defs, params), history, lastError, repair}),
                    });
                    const data = await response.json().catch(() => null);
                    if (!response.ok || !data?.reply) throw new Error(data?.error || strings.failed);
                    return data;
                },
            });
            if (result.edit?.changes.length) commit(result.edit);
            else if (triedPreview) restore();
            const detail = [
                result.model, strings[result.reply.kind],
                result.errors.length ? strings.notApplied(result.errors.join(' ')) : result.edit.changes.join(', '),
                strings.duration(((performance.now() - started) / 1000).toFixed(1)),
                result.repaired && strings.repair,
            ].filter(Boolean).join(' · ');
            message(result.reply.reply, detail);
            history.push({role: 'user', content: text}, {role: 'assistant', content: result.reply.reply});
            if (history.length > 6) history.splice(0, history.length - 6);
        } catch (error) {
            if (triedPreview) restore();
            message(error.message || strings.failed);
        } finally {
            status.textContent = '';
            input.readOnly = false;
            setBusy(false);
            refresh();
        }
    });
    return refresh;
}
