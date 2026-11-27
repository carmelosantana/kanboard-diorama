export function createAutosave({
    updatedAt, post, onConflict, onError, onSaved,
    schedule = setTimeout, cancel = clearTimeout,
}) {
    let pending;
    let timer;
    let saving = false;
    let paused = false;
    let conflictVersion;

    function clearTimer() {
        if (timer !== undefined) cancel(timer);
        timer = undefined;
    }

    async function flush() {
        if (paused || saving || !pending) return;
        const changes = pending;
        pending = undefined;
        saving = true;
        let failed = false;
        try {
            const response = await post({...changes, updated_at: updatedAt});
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
            onError?.();
        } finally {
            saving = false;
        }

        if (!failed && timer === undefined) return flush();
    }

    return {
        edit(changes) {
            pending = {...pending, ...changes};
            if (paused) return;
            clearTimer();
            timer = schedule(() => {
                timer = undefined;
                return flush();
            }, 2000);
        },
        keepMine() {
            if (!paused || !Number.isSafeInteger(conflictVersion)) return;
            updatedAt = conflictVersion;
            paused = false;
            return flush();
        },
    };
}

export function createCodeHistory(read, write) {
    const states = [];
    return {
        get canUndo() {
            return states.length > 0;
        },
        setCode(value) {
            const previous = read();
            if (value === previous) return;
            states.push(previous);
            if (states.length > 50) states.shift();
            write(value);
        },
        undo() {
            if (states.length) write(states.pop());
        },
    };
}
