export function createAutosave({
    updatedAt, post, onConflict, onError, onSaved,
    schedule = setTimeout, cancel = clearTimeout,
}) {
    let pending;
    let timer;
    let saving = false;
    let paused = false;
    let conflictVersion;
    let keepaliveRequested = false;

    function clearTimer() {
        if (timer !== undefined) cancel(timer);
        timer = undefined;
    }

    function scheduleFlush(delay, retry = false) {
        clearTimer();
        timer = schedule(() => {
            timer = undefined;
            return flush(retry);
        }, delay);
    }

    async function flush(retry = false) {
        if (paused || saving || !pending) return;
        const changes = pending;
        const keepalive = keepaliveRequested;
        pending = undefined;
        keepaliveRequested = false;
        saving = true;
        let failed = false;
        try {
            const response = await post({...changes, updated_at: updatedAt}, {keepalive});
            if (response.status === 409) {
                paused = true;
                clearTimer();
                pending = {...changes, ...pending};
                const body = await response.json().catch(() => null);
                conflictVersion = body?.updated_at;
                onConflict?.(conflictVersion);
            } else {
                if (!response.ok) throw new Error();
                const body = await response.json();
                if (!Number.isSafeInteger(body.updated_at)) throw new Error();
                updatedAt = body.updated_at;
                onSaved?.();
            }
        } catch {
            pending = {...changes, ...pending};
            failed = true;
            keepaliveRequested ||= keepalive;
            // Replace any edit timer so pending changes share the same five-second backoff.
            if (!retry) scheduleFlush(5000, true);
            onError?.();
        } finally {
            saving = false;
        }

        if (!failed && timer === undefined) return flush();
    }

    return {
        get hasUnsavedChanges() {
            return saving || pending !== undefined;
        },
        edit(changes) {
            pending = {...pending, ...changes};
            if (paused) return;
            scheduleFlush(2000);
        },
        flushNow({keepalive = false} = {}) {
            if (paused || !pending) return;
            keepaliveRequested ||= keepalive;
            clearTimer();
            return flush();
        },
        keepMine() {
            if (!paused || !Number.isSafeInteger(conflictVersion)) return;
            updatedAt = conflictVersion;
            paused = false;
            return flush();
        },
    };
}

export function createCodeHistory(read, write, now = () => performance.now()) {
    const states = [];
    let current = read();
    let lastEditAt;

    function remember(value) {
        if (value === states.at(-1)) return;
        states.push(value);
        if (states.length > 50) states.shift();
    }

    return {
        get canUndo() {
            return states.length > 0;
        },
        recordEdit() {
            const value = read();
            if (value === current) return;
            const editedAt = now();
            if (lastEditAt === undefined || editedAt - lastEditAt >= 1000) remember(current);
            lastEditAt = editedAt;
            current = value;
        },
        setCode(value) {
            lastEditAt = undefined;
            const previous = read();
            if (value === previous) return;
            remember(previous);
            current = value;
            write(value);
        },
        undo() {
            if (!states.length) return;
            lastEditAt = undefined;
            current = states.pop();
            write(current);
        },
    };
}
