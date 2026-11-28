export async function reportGpuInfo(gl, gpu, reply) {
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    const active = {
        backend: 'WebGL2',
        renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) ?? '' : '',
        vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) ?? '' : '',
    };
    reply('gpu-info', active);

    let info;
    try {
        const adapter = await gpu?.requestAdapter();
        info = adapter?.info;
    } catch {
        // WebGPU may be unavailable in the sandbox or disabled by the browser.
    }
    if (info) {
        const {vendor, architecture, device, description} = info;
        reply('gpu-info', {...active, webgpu: {vendor, architecture, device, description}});
    }
}

function blockWebRtc(frameWindow) {
    Object.defineProperties(frameWindow, Object.fromEntries(
        ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate']
            .map(name => [name, {value: undefined, writable: false, enumerable: false, configurable: false}]),
    ));
}

async function loadSceneRuntime(modules, reply, frameWindow) {
    const urls = createModuleUrls(modules, source =>
        URL.createObjectURL(new Blob([source], {type: 'text/javascript'})),
    );
    const [THREE, {GLTFLoader}, {Sky}, {Water}, {createSceneRuntime}, {createStillRuntime}] = await Promise.all([
        import(urls.get('three')),
        import(urls.get('three/addons/loaders/GLTFLoader.js')),
        import(urls.get('three/addons/objects/Sky.js')),
        import(urls.get('three/addons/objects/Water.js')),
        import(urls.get('js/runtime/scene.js')),
        import(urls.get('js/runtime/still.js')),
    ]);
    const renderer = new THREE.WebGLRenderer({antialias: true});
    const runtime = createSceneRuntime({
        THREE, GLTFLoader, Sky, Water, renderer,
        reply(type, payload) {
            reply(type, type === 'ran' ? {...payload, look: still.look} : payload);
        },
    });
    const still = createStillRuntime({
        THREE, renderer, runtime, reply,
        getSun() {
            let sun;
            runtime.scene.traverse(object => {
                if (object.isDirectionalLight && object.castShadow) sun = object;
            });
            return sun;
        },
    });
    const {body} = frameWindow.document;
    body.style.margin = '0';
    renderer.domElement.style.display = 'block';
    body.append(renderer.domElement);

    function resize() {
        const width = Math.max(1, frameWindow.innerWidth);
        const height = Math.max(1, frameWindow.innerHeight);
        runtime.camera.aspect = width / height;
        runtime.camera.updateProjectionMatrix();
        renderer.setSize(width, height, false);
    }
    resize();
    frameWindow.addEventListener('resize', resize);
    const start = performance.now();
    renderer.setAnimationLoop(time => still.render((time - start) / 1000));
    void reportGpuInfo(renderer.getContext(), frameWindow.navigator.gpu, reply);
    return still;
}

export function startRuntimeFrame(frameWindow, nonce, loadRuntime = loadSceneRuntime) {
    blockWebRtc(frameWindow);
    const parent = frameWindow.parent;
    if (parent === frameWindow) return;

    let parentOrigin;
    let runtime;
    let sceneRunId;
    const reply = (type, payload) => {
        const result = type === 'ran' || (type === 'error' && !payload?.asset);
        const correlation = result && sceneRunId !== undefined ? {runId: sceneRunId} : {};
        parent.postMessage({...payload, ...correlation, type, nonce}, parentOrigin);
    };
    frameWindow.addEventListener('message', async event => {
        const message = acceptMessage(event, parent, nonce);
        if (!message) return;

        if (parentOrigin === undefined) {
            if (message.type !== 'load-runtime') return;
            parentOrigin = event.origin;
            try {
                runtime = await loadRuntime(message.modules, reply, frameWindow);
                reply('ready');
            } catch (error) {
                reply('error', {line: null, message: String(error?.message ?? error)});
            }
            return;
        }

        if (event.origin === parentOrigin && ['run', 'set-param', 'asset', 'render', 'export'].includes(message.type)) {
            // The scene runtime suppresses results from superseded runs. Asset errors are asynchronous.
            if (message.type === 'run') sceneRunId = message.runId;
            return runtime?.handleMessage(message);
        }
    });
}
