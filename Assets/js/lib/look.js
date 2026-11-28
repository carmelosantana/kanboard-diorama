export const LOOK_GROUP = 'Look';

export const lookParameters = Object.freeze([
    {key: 'focus', min: 0, max: 1, value: 0.5},
    {key: 'band', min: 0.05, max: 0.9, value: 0.25},
    {key: 'blur', min: 0, max: 1, value: 0.6},
    {key: 'saturation', min: 0.5, max: 2, value: 1.15},
    {key: 'contrast', min: 0.5, max: 1.5, value: 1.05},
].map(def => Object.freeze({...def, name: 'look.' + def.key, kind: 'range', step: 0.01, group: LOOK_GROUP})));

export function normalizeLook(options) {
    const look = {enabled: options !== false};
    for (const {key, min, max, value} of lookParameters) {
        const input = options?.[key];
        look[key] = typeof input === 'number' && !Number.isNaN(input) ? Math.min(max, Math.max(min, input)) : value;
    }
    if (!look.enabled) Object.assign(look, {blur: 0, saturation: 1, contrast: 1});
    return look;
}

export function blurWeight(y, {focus, band}) {
    const edge = band / 2;
    const outer = Math.max(focus, 1 - focus);
    const t = Math.min(1, Math.max(0, (Math.abs(y - focus) - edge) / (outer - edge)));
    return t * t * (3 - 2 * t);
}

export function diceDefinitions(defs) {
    return defs.filter(({group}) => group !== LOOK_GROUP);
}

// Skip comments and literals when finding calls. Match balanced parentheses so a
// multiline option object can contain calls of its own.
const token = /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60|[$\w]+|\.\.\.|[^\s]/g;
const regexLiteral = /\/(?:\\[^\r\n]|\[(?:\\[^\r\n]|[^\]\\\r\n])*\]|[^/\\[\r\n])+\/[a-z]*/y;
const beforeRegex = /^(?:[=(:,\[!&|?;{}]|return|throw|case|>)$/;
const savedCall = /^ \/\* diorama:look ("(?:\\[\s\S]|[^"\\])*") \*\//;

function findLookCalls(code) {
    const tokens = [];
    for (let match; (match = token.exec(code));) {
        const [value] = match;
        if (value.startsWith('//') || value.startsWith('/*')) continue;
        if (value === '/' && (!tokens.length || beforeRegex.test(tokens.at(-1)[0]))) {
            regexLiteral.lastIndex = match.index;
            const literal = regexLiteral.exec(code);
            if (literal) {
                tokens.push(literal);
                token.lastIndex = regexLiteral.lastIndex;
                continue;
            }
        }
        tokens.push(match);
    }
    const calls = [];
    for (let i = 0; i < tokens.length - 1; i++) {
        const [value] = tokens[i];
        if (value !== 'look' || tokens[i - 1]?.[0] === '.' || tokens[i + 1][0] !== '(') continue;
        let depth = 1;
        for (let j = i + 2; j < tokens.length; j++) {
            const [part] = tokens[j];
            if (part === '(') depth++;
            if (part === ')') depth--;
            if (depth !== 0) continue;
            const start = tokens[i].index;
            const end = tokens[j].index + 1;
            if (tokens[j + 1]?.[0] === '{') break;
            const off = j === i + 3 && tokens[i + 2][0] === 'false';
            calls.push({start, end, off});
            i = j;
            break;
        }
    }
    return calls;
}

export function lookEnabledInCode(code) {
    return !findLookCalls(code).at(-1)?.off;
}

export function toggleLookLine(code, enabled) {
    const calls = findLookCalls(code);
    const call = calls.at(-1);
    if (!call) {
        const newline = code.includes('\r\n') ? '\r\n' : '\n';
        return code + (code ? newline : '') + 'look(false);';
    }

    const {start, end, off} = call;
    enabled ??= !off;
    const before = code.slice(0, start);
    const after = code.slice(end);
    const saved = after.match(savedCall);
    if (saved) {
        try {
            return before + JSON.parse(saved[1]) + after.slice(saved[0].length);
        } catch {
            // A manually edited marker may no longer contain valid saved source.
        }
    }

    if (off && !enabled && !calls.at(-2)?.off) {
        const indent = before.match(/(?:^|\r?\n)([ \t]*)$/);
        const lineEnd = after.match(/^[ \t]*;?[ \t]*(\r?\n|$)/);
        if (indent && lineEnd) {
            const removeBefore = lineEnd[1] ? indent[1] : indent[0];
            return before.slice(0, before.length - removeBefore.length) + after.slice(lineEnd[0].length);
        }
    }

    const original = JSON.stringify(code.slice(start, end)).replaceAll('*/', '\\u002a/');
    return before + (enabled ? 'look(false)' : 'look()') + ' /* diorama:look ' + original + ' */' + after;
}
