const comment = String.raw`//[^\r\n]*|/\*[\s\S]*?\*/`;
const trivia = String.raw`(?:\s|${comment})*`;
const quoted = String.raw`"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'`;
const regexClass = String.raw`\[(?:\\[^\r\n]|[^\]\\\r\n])*\]`;
const regexAfterEquals = String.raw`=${trivia}/(?:\\[^\r\n]|${regexClass}|[^/\[\\\r\n])+/[a-z]*`;
const identifier = String.raw`[$\w]+`;
const namespace = String.raw`\*${trivia}as\b${trivia}${identifier}`;
const named = String.raw`\{(?:${comment}|${quoted}|[^}/'"]|/(?![/*]))*\}`;
const bindings = String.raw`(?:(?:${identifier}${trivia},${trivia})?(?:${namespace}|${named})|${identifier})`;
const importPrefix = String.raw`import\b${trivia}(?:\(${trivia}|${bindings}${trivia}from\b${trivia})?`;
const exportPrefix = String.raw`export\b${trivia}(?:${namespace}|\*|${named})${trivia}from\b${trivia}`;

// Match the literal import and re-export forms used by the vendored modules.
// Consume comments, strings, shader templates and regex literals after an equals sign.
// This scanner handles vendored modules covered by the real-load test. Scene code bypasses it.
const moduleSpecifiers = new RegExp(
    String.raw`(?<![.\w$])(${importPrefix}|${exportPrefix})(${quoted})|${comment}|${quoted}|\x60(?:\\[\s\S]|[^\x60\\])*\x60|${regexAfterEquals}`,
    'g',
);

function replaceSpecifiers(source, resolve) {
    return source.replace(moduleSpecifiers, (match, prefix, literal) => {
        if (!literal) return match;
        const url = resolve(literal.slice(1, -1));
        return url === undefined ? match : prefix + JSON.stringify(url);
    });
}

export function rewriteSpecifiers(source, urlMap) {
    return replaceSpecifiers(source, specifier => urlMap.get(specifier));
}

function dependencyKey(module, specifier) {
    // bridge.js posts three.module.js as `three` and its sibling three.core.js as `three-core`.
    if (module === 'three' && specifier === './three.core.js') return 'three-core';
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
        const base = new URL(module, 'https://diorama.invalid/');
        return new URL(specifier, base).pathname.slice(1);
    }
    return specifier;
}

export function createModuleUrls(modules, createUrl) {
    const urls = new Map();
    const visiting = new Set();

    function visit(module) {
        if (urls.has(module)) return urls.get(module);
        if (visiting.has(module)) throw new Error('Circular module dependency: ' + module);
        if (!Object.hasOwn(modules, module)) throw new Error('Missing module source: ' + module);

        visiting.add(module);
        const source = replaceSpecifiers(modules[module], specifier => visit(dependencyKey(module, specifier)));
        const url = createUrl(source);
        visiting.delete(module);
        urls.set(module, url);
        return url;
    }

    for (const module of Object.keys(modules)) visit(module);
    return urls;
}
