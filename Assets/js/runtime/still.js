import {createLookPass, sceneLook} from './look.js';

export const STILL_TOTALS = Object.freeze([8, 32, 128]);
export const DEFAULT_STILL_TOTAL = 32;
const EXPORT_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 120_000;

const strings = {
    download: 'Download',
    task: 'Attach to task',
    project: 'Attach to project',
    exportDestination: 'PNG destination',
    exporting: 'Preparing PNG…',
    attached: 'PNG attached.',
    exportFailed: 'Could not export the PNG.',
    uploadFailed: 'Could not upload the PNG.',
    pngTooLarge: 'This image is too large to attach; download it instead.',
};

export function createStillRuntime({THREE, renderer, runtime, getSun, reply, random = Math.random, lookPass = createLookPass({THREE, renderer})}) {
    const {scene, camera} = runtime;
    const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quadScene = new THREE.Scene();
    const geometry = new THREE.PlaneGeometry(2, 2);
    const quadOptions = {depthTest: false, depthWrite: false};
    const mix = new THREE.MeshBasicMaterial({...quadOptions, transparent: true, toneMapped: false});
    const show = new THREE.MeshBasicMaterial(quadOptions);
    const quad = new THREE.Mesh(geometry, mix);
    quad.frustumCulled = false;
    quadScene.add(quad);

    const size = new THREE.Vector2();
    const exports = new Set();
    let sampleTarget;
    let accumulation;
    let resolvedLook;
    let cameraKey;
    let still = false;
    let sample = 0;
    let total = DEFAULT_STILL_TOTAL;
    let sceneUpdates = 0;
    let assetRevision = runtime.assetRevision;
    let disposed = false;

    function progress() {
        reply('progress', {sample, total});
    }

    function reset() {
        sample = 0;
        resolvedLook = undefined;
        if (still) progress();
    }

    function prepare() {
        const {x: width, y: height} = renderer.getDrawingBufferSize(size);
        if (!sampleTarget) {
            const options = {type: THREE.HalfFloatType};
            sampleTarget = new THREE.WebGLRenderTarget(width, height, options);
            accumulation = new THREE.WebGLRenderTarget(width, height, {...options, depthBuffer: false});
            mix.map = sampleTarget.texture;
        } else if (sampleTarget.width !== width || sampleTarget.height !== height) {
            sampleTarget.setSize(width, height);
            accumulation.setSize(width, height);
            reset();
        }
        const key = JSON.stringify([
            ...camera.position, ...camera.quaternion, ...camera.scale, ...camera.projectionMatrix.elements,
        ]);
        if (cameraKey !== key) {
            cameraKey = key;
            if (sample > 0) reset();
        }
    }

    function refine() {
        const {width, height} = sampleTarget;
        const sun = getSun?.();
        const sunPosition = sun?.position.clone();
        const view = camera.view && {...camera.view};
        const aspect = camera.aspect;
        const target = renderer.getRenderTarget();
        const autoClear = renderer.autoClear;

        try {
            try {
                camera.setViewOffset(width, height, random() - 0.5, random() - 0.5, width, height);
                if (sun) {
                    sun.position.x += (random() - 0.5) * 3;
                    sun.position.y += (random() - 0.5) * 3;
                    sun.position.z += (random() - 0.5) * 3;
                }
                renderer.setRenderTarget(sampleTarget);
                renderer.render(scene, camera);
            } finally {
                if (sun) sun.position.copy(sunPosition);
                camera.aspect = aspect;
                camera.view = view;
                camera.updateProjectionMatrix();
            }

            quad.material = mix;
            mix.opacity = 1 / (sample + 1);
            renderer.setRenderTarget(accumulation);
            renderer.autoClear = sample === 0;
            renderer.render(quadScene, quadCamera);
        } finally {
            renderer.autoClear = autoClear;
            renderer.setRenderTarget(target);
        }
        sample++;
        progress();
    }

    function capture() {
        if (exports.size === 0) return;
        const ids = [...exports];
        exports.clear();
        renderer.domElement.toBlob(blob => {
            if (disposed) return;
            for (const id of ids) reply('frame-blob', {id, blob});
        }, 'image/png');
    }

    return {
        camera, scene, reset,
        get look() { return sceneLook(scene); },
        render(time) {
            if (disposed) return;
            const look = sceneLook(scene);
            if (still) {
                if (assetRevision !== runtime.assetRevision) {
                    assetRevision = runtime.assetRevision;
                    reset();
                }
                prepare();
                if (sceneUpdates === 0 && sample < total) refine();
                if (sample === 0) return;
                if (look.enabled && sample === total) {
                    resolvedLook ??= lookPass.apply(accumulation, look, true);
                }
                quad.material = show;
                show.map = resolvedLook ?? accumulation.texture;
                show.toneMapped = !resolvedLook;
                renderer.render(quadScene, quadCamera);
                if (sample < total) return;
            } else if (look.enabled) {
                lookPass.renderLive(() => runtime.render(time), look);
            } else {
                runtime.render(time);
            }
            if (sceneUpdates === 0 && !runtime.hasPendingAssets) capture();
        },
        async handleMessage(message) {
            if (disposed) return;
            if (message.type === 'render') {
                const nextStill = message.mode === 'still';
                const nextTotal = STILL_TOTALS.includes(message.samples) ? message.samples : total;
                if (still !== nextStill || total !== nextTotal) {
                    still = nextStill;
                    total = nextTotal;
                    reset();
                }
                return;
            }
            if (message.type === 'export') {
                if (Number.isSafeInteger(message.id)) exports.add(message.id);
                return;
            }
            if (message.type !== 'run' && message.type !== 'set-param') return runtime.handleMessage(message);

            sceneUpdates++;
            try {
                return await runtime.handleMessage(message);
            } finally {
                sceneUpdates--;
                reset();
            }
        },
        dispose() {
            disposed = true;
            exports.clear();
            sampleTarget?.dispose();
            accumulation?.dispose();
            geometry.dispose();
            mix.dispose();
            show.dispose();
            lookPass.dispose();
            runtime.dispose();
        },
    };
}

function downloadPng(blob) {
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = 'diorama.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function createPngExporter({send, attachUrl, taskId, csrf, download = downloadPng, fetch = globalThis.fetch}) {
    const destinations = ['download'];
    if (attachUrl) {
        if (taskId > 0) destinations.push('task');
        destinations.push('project');
    }
    const pending = new Map();
    let nextId = 0;

    async function attach(destination, blob) {
        const url = new URL(attachUrl, globalThis.document?.baseURI);
        url.searchParams.delete('task_id');
        if (destination === 'task') url.searchParams.set('task_id', taskId);
        const upload = new AbortController();
        const timeout = setTimeout(() => upload.abort(), UPLOAD_TIMEOUT_MS);
        let result;
        try {
            const response = await fetch(url, {
                method: 'POST',
                credentials: 'same-origin',
                headers: {'X-CSRF-Token': csrf},
                body: blob,
                signal: upload.signal,
            });
            result = await response.json();
            if (response.ok) return result.id;
        } catch {
            throw new Error(strings.uploadFailed);
        } finally {
            clearTimeout(timeout);
        }
        throw new Error(result?.error === 'png_too_large' ? strings.pngTooLarge : strings.uploadFailed);
    }

    return {
        destinations,
        async request(destination) {
            if (!destinations.includes(destination)) throw new Error(strings.exportFailed);
            const id = ++nextId;
            let timeout;
            let blob;
            try {
                blob = await new Promise((resolve, reject) => {
                    const fail = () => reject(new Error(strings.exportFailed));
                    const refresh = () => {
                        clearTimeout(timeout);
                        timeout = setTimeout(fail, EXPORT_TIMEOUT_MS);
                    };
                    pending.set(id, {resolve, fail, refresh});
                    refresh();
                    send({type: 'export', id});
                });
            } finally {
                clearTimeout(timeout);
                pending.delete(id);
            }
            if (!(blob instanceof Blob) || blob.type !== 'image/png' || blob.size === 0) {
                throw new Error(strings.exportFailed);
            }
            if (destination === 'download') {
                download(blob);
                return;
            }
            return attach(destination, blob);
        },
        receive(message) {
            if (message.type === 'frame-blob') pending.get(message.id)?.resolve(message.blob);
            if (message.type === 'progress' && STILL_TOTALS.includes(message.total)
                && Number.isInteger(message.sample) && message.sample >= 0 && message.sample <= message.total) {
                for (const {refresh} of pending.values()) refresh();
            }
            if (message.type === 'error' && message.asset !== true) {
                for (const {fail} of pending.values()) fail();
            }
        },
    };
}

export function mountExportMenu(button, exporter, setBusy) {
    const select = document.createElement('select');
    select.dataset.slot = 'select';
    select.setAttribute('aria-label', strings.exportDestination);
    for (const destination of exporter.destinations) {
        const option = document.createElement('option');
        option.value = destination;
        option.textContent = strings[destination];
        select.append(option);
    }
    const status = document.createElement('output');
    status.setAttribute('role', 'status');
    button.before(select);
    button.after(status);
    button.disabled = false;
    button.addEventListener('click', async () => {
        const destination = select.value;
        button.disabled = select.disabled = true;
        setBusy(true);
        status.textContent = strings.exporting;
        try {
            await exporter.request(destination);
            status.textContent = destination === 'download' ? '' : strings.attached;
        } catch (error) {
            const message = error?.message;
            status.textContent = [strings.uploadFailed, strings.pngTooLarge].includes(message)
                ? message : strings.exportFailed;
        } finally {
            button.disabled = select.disabled = false;
            setBusy(false);
            button.focus();
        }
    });
}
