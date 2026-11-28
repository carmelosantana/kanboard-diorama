const messageTypes = new Set([
    'load-runtime', 'run', 'set-param', 'roll', 'asset', 'render', 'export',
    'ready', 'ran', 'error', 'need-asset', 'progress', 'frame-blob', 'gpu-info',
]);

const threeVendor = 'vendor/three@0.187.0/';
export const runtimeFiles = Object.freeze({
    three: threeVendor + 'build/three.module.js',
    'three-core': threeVendor + 'build/three.core.js',
    'three/addons/loaders/GLTFLoader.js': threeVendor + 'addons/loaders/GLTFLoader.js',
    'three/addons/objects/Sky.js': threeVendor + 'addons/objects/Sky.js',
    'three/addons/objects/Water.js': threeVendor + 'addons/objects/Water.js',
    'three/addons/utils/BufferGeometryUtils.js': threeVendor + 'addons/utils/BufferGeometryUtils.js',
    'three/addons/utils/SkeletonUtils.js': threeVendor + 'addons/utils/SkeletonUtils.js',
    'js/runtime/scene.js': 'js/runtime/scene.js',
    'js/runtime/api.js': 'js/runtime/api.js',
    'js/runtime/still.js': 'js/runtime/still.js',
    'js/runtime/look.js': 'js/runtime/look.js',
    'js/lib/look.js': 'js/lib/look.js',
    'js/lib/noise.js': 'js/lib/noise.js',
    'js/lib/errline.js': 'js/lib/errline.js',
});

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
        if (data?.type === 'error' && frame.dataset.runtime !== 'ready') reportError();
    });

    window.addEventListener('load', async () => {
        try {
            const sources = await Promise.all(Object.entries(runtimeFiles).map(async ([specifier, file]) => {
                const response = await fetch(frame.dataset.assets + file);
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
