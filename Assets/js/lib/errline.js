export function errline(stack = '', sourceUrl) {
    const source = stack ?? '';
    if (sourceUrl) {
        const offset = source.indexOf(sourceUrl + ':');
        if (offset === -1) return null;
        const frame = /^(\d+)/.exec(source.slice(offset + sourceUrl.length + 1));
        return frame ? Number(frame[1]) - 3 : null;
    }
    const frame = /<anonymous>:(\d+)/.exec(source);
    return frame ? Number(frame[1]) - 3 : null;
}
