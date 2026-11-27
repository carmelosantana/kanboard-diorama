const messageTypes = new Set([
    'load-runtime', 'run', 'set-param', 'roll', 'asset', 'render', 'export',
    'ready', 'ran', 'error', 'need-asset', 'progress', 'frame-blob', 'gpu-info',
]);

export function acceptMessage(event, expectedWindow, nonce) {
    const {source, data} = event;
    if (source !== expectedWindow || !nonce || data?.nonce !== nonce || !messageTypes.has(data.type)) {
        return null;
    }
    return data;
}

export function startFrame(frame, status) {
    const nonce = new URL(frame.src).hash.slice(1);
    const reportError = () => {
        status.textContent = status.dataset.error;
        frame.dataset.runtime = 'error';
    };
    window.addEventListener('message', (event) => {
        const data = acceptMessage(event, frame.contentWindow, nonce);
        if (event.origin !== 'null') return;

        if (data?.type === 'ready') frame.dataset.runtime = 'ready';
        if (data?.type === 'error') reportError();
    });

    window.addEventListener('load', async () => {
        const vendor = frame.dataset.assets + 'vendor/three@0.187.0/build/';
        const files = {three: 'three.module.js', 'three-core': 'three.core.js'};
        try {
            const sources = await Promise.all(Object.entries(files).map(async ([specifier, file]) => {
                const response = await fetch(vendor + file);
                if (!response.ok) throw new Error();
                return [specifier, await response.text()];
            }));
            // An opaque origin can only be addressed with the wildcard target.
            frame.contentWindow.postMessage({type: 'load-runtime', nonce, modules: Object.fromEntries(sources)}, '*');
        } catch {
            reportError();
        }
    }, {once: true});
}
