export const DICE_GROUPS = Object.freeze(['sky', 'terrain', 'materials', 'objects']);

function rollRange({min, max, step, roll}, rng) {
    const low = Math.max(min, roll?.[0] ?? min);
    const high = Math.min(max, roll?.[1] ?? max);
    if (!Number.isFinite(low) || !Number.isFinite(high) || low > high) return;
    if (min === max) return min;
    if (!Number.isFinite(step) || step <= 0) return;

    // Avoid losing a grid point at a decimal boundary due to floating-point drift.
    const gridIndex = bound => {
        const index = (bound - min) / step;
        const rounded = Math.round(index);
        const tolerance = Number.EPSILON * Math.max(1, Math.abs(index)) * 4;
        return Math.abs(index - rounded) <= tolerance ? rounded : index;
    };
    const first = Math.ceil(gridIndex(low));
    const last = Math.floor(gridIndex(high));
    if (first > last || !Number.isSafeInteger(last)) return;
    const index = first + Math.floor(rng() * (last - first + 1));
    return Math.min(high, Math.max(low, min + index * step));
}

export function roll(defs, params, {group = '*', locks = [], rng = Math.random} = {}) {
    const fromMap = params instanceof Map;
    const values = new Map(fromMap ? params : Object.entries(params));
    const locked = new Set(locks);
    for (const def of defs) {
        if (locked.has(def.group) || (group !== '*' && def.group !== group)) continue;
        const value = def.kind === 'choice'
            ? def.options[Math.floor(rng() * def.options.length)]
            : rollRange(def, rng);
        if (value !== undefined) values.set(def.name, value);
    }
    return fromMap ? values : Object.fromEntries(values);
}

export function createHistory() {
    const snapshots = [];
    return {
        push(params) {
            snapshots.push(structuredClone(params));
        },
        back() {
            return snapshots.pop();
        },
        get canBack() {
            return snapshots.length > 0;
        },
    };
}
