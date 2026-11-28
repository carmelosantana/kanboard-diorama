// Validates the model's proposed edit without changing the editor or preview.
const strings = {
    random: 'The code uses Math.random. Use r() inside scatter or rand(n).',
    network: 'The code uses the network.',
    browser: 'The code uses the browser page.',
    imports: 'The code imports code.',
    timers: 'The code uses timers.',
    emptyRewrite: 'The rewrite has no code.',
    unexpectedRewrite: 'The user did not ask to start over. Use an edit.',
    rewrote: 'rewrote the script',
    unknownSlider: name => `There is no slider named "${name}".`,
    invalidChoice: (name, value, options) => `For "${name}", "${value}" is not one of ${options.join(', ')}.`,
    invalidNumber: (name, value) => `For "${name}", "${value}" is not a number.`,
    sliderChange: (name, value, clamped) => `${name} → ${value}${clamped ? ' (clamped)' : ''}`,
    missingMatch: find => `The text to replace was not found: ${find}.`,
    multipleMatches: find => `The text to replace appears more than once: ${find}.`,
    edited: 'edited the script',
    appended: 'added a block',
    size: 'The edited script exceeds 200 KB.',
};

const forbidden = [
    [/\bMath\s*\.\s*random\b/, strings.random],
    [/\b(fetch|XMLHttpRequest|WebSocket|EventSource)\b/, strings.network],
    [/\b(document|window|localStorage|sessionStorage|globalThis)\b/, strings.browser],
    [/\bimport\b|\brequire\s*\(/, strings.imports],
    [/\b(setTimeout|setInterval|requestAnimationFrame)\b/, strings.timers],
];
const maxCodeBytes = 200 * 1024;

export const lint = code => forbidden.filter(([pattern]) => pattern.test(code)).map(([, message]) => message);

export function currentSliders(defs, values) {
    return defs.map(def => {
        const stored = Object.hasOwn(values, def.name) ? values[def.name] : def.value;
        const value = def.kind === 'choice' && !def.options.includes(stored) ? def.value : stored;
        return {...def, value};
    });
}

export function describeParams(defs, values = new Map()) {
    return currentSliders(defs, Object.fromEntries(values)).map(def => def.kind === 'choice'
        ? `${def.name} [${def.group}] choice: ${def.options.join(' | ')} = ${def.value}`
        : `${def.name} [${def.group}] ${def.min}..${def.max} = ${+Number(def.value).toFixed(4)}`,
    ).join('\n') || '(none)';
}

export function applyReply(code, defs, reply, {allowRewrite = true} = {}) {
    const errors = [...new Set([reply.code, reply.append, ...(reply.replace ?? []).map(item => item.with)]
        .flatMap(text => lint(text ?? '')))];
    const changes = [];
    const values = new Map();
    if (errors.length || reply.kind === 'none') return {code, params: {}, changes, errors};
    if (reply.kind === 'rewrite') {
        if (!allowRewrite) errors.push(strings.unexpectedRewrite);
        if (!reply.code?.trim()) errors.push(strings.emptyRewrite);
        if (!errors.length) {
            code = reply.code.trimEnd() + '\n';
            changes.push(strings.rewrote);
        }
    } else {
        for (const {name, value} of reply.set ?? []) {
            const def = defs.find(item => item.name === name);
            if (!def) {
                errors.push(strings.unknownSlider(name));
            } else if (def.kind === 'choice') {
                if (!def.options.includes(value)) {
                    errors.push(strings.invalidChoice(name, value, def.options));
                    continue;
                }
                values.set(name, value);
                changes.push(strings.sliderChange(name, value, false));
            } else {
                const number = Number(value);
                if (!value.trim() || !Number.isFinite(number)) {
                    errors.push(strings.invalidNumber(name, value));
                    continue;
                }
                const clamped = Math.min(def.max, Math.max(def.min, number));
                values.set(name, clamped);
                changes.push(strings.sliderChange(name, +clamped.toFixed(4), clamped !== number));
            }
        }
        for (const {find, with: replacement} of reply.replace ?? []) {
            const index = find ? code.indexOf(find) : -1;
            const excerpt = JSON.stringify(find.slice(0, 60));
            if (index === -1) {
                errors.push(strings.missingMatch(excerpt));
            } else if (code.indexOf(find, index + 1) !== -1) {
                errors.push(strings.multipleMatches(excerpt));
            } else {
                code = code.slice(0, index) + replacement + code.slice(index + find.length);
                changes.push(strings.edited);
            }
        }
        if (reply.append?.trim()) {
            code = `${code.trimEnd()}\n\n// + chat\n${reply.append.trim()}\n`;
            changes.push(strings.appended);
        }
    }
    if (new TextEncoder().encode(code).length > maxCodeBytes) errors.push(strings.size);
    return {code, params: Object.fromEntries(values), changes, errors};
}
