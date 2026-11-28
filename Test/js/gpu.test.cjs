const assert = require('node:assert/strict');
const {test} = require('node:test');

const loadGpu = () => import('../../Assets/js/lib/gpu.js');
const boot = import('../../Assets/js/runtime/boot.js');

test('recognizes software renderers inside driver descriptions', async () => {
    const {classifyGpu} = await loadGpu();
    for (const renderer of [
        'ANGLE (Google, Vulkan SwiftShader Device)',
        'llvmpipe (LLVM 17.0.6, 256 bits)',
        'Mesa lavapipe',
        'Microsoft Basic Render Driver',
        'Gallium on softpipe',
    ]) {
        assert.deepEqual(classifyGpu({backend: 'WebGL2', renderer, vendor: 'Example'}), {state: 'software'}, renderer);
    }
});

test('cleans an ANGLE hardware renderer name', async () => {
    const {classifyGpu} = await loadGpu();
    for (const [renderer, name] of [
        ['ANGLE (NVIDIA, NVIDIA GeForce RTX 2070 SUPER (0x00001E84) OpenGL 4.5)', 'NVIDIA GeForce RTX 2070 SUPER'],
        ['ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Intel(R) UHD Graphics'],
        ['ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)', 'Apple M1'],
        [' AMD Radeon RX 6800 ', 'AMD Radeon RX 6800'],
    ]) {
        assert.deepEqual(classifyGpu({backend: 'WebGL2', renderer}), {state: 'gpu', name});
    }
});

test('treats masked or missing renderer names as unknown', async () => {
    const {classifyGpu} = await loadGpu();
    for (const renderer of ['', '  ', 'WebKit WebGL', 'Mozilla', 'ANGLE', undefined]) {
        assert.deepEqual(classifyGpu({backend: 'WebGL2', renderer, vendor: 'NVIDIA'}), {state: 'unknown'});
    }
});

test('reports the active WebGL2 renderer immediately and WebGPU adapter details separately', async () => {
    const {reportGpuInfo} = await boot;
    const extension = {UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2};
    const gl = {
        getExtension(name) {
            assert.equal(name, 'WEBGL_debug_renderer_info');
            return extension;
        },
        getParameter(key) {
            return {1: 'llvmpipe', 2: 'Mesa'}[key];
        },
    };
    const webgpu = {vendor: 'nvidia', architecture: 'turing', device: '', description: 'NVIDIA GeForce RTX 2070 SUPER'};
    const replies = [];
    const report = reportGpuInfo(gl, {requestAdapter: async () => ({info: webgpu})}, (...args) => replies.push(args));
    const active = {backend: 'WebGL2', renderer: 'llvmpipe', vendor: 'Mesa'};
    assert.deepEqual(replies, [['gpu-info', active]]);
    await report;
    assert.deepEqual(replies, [['gpu-info', active], ['gpu-info', {...active, webgpu}]]);
});

test('reports an unknown WebGL2 renderer when debug info is masked and WebGPU is unavailable', async () => {
    const {reportGpuInfo} = await boot;
    const gl = {getExtension: () => null};
    const replies = [];
    const reply = (...args) => replies.push(args);
    await reportGpuInfo(gl, undefined, reply);
    await reportGpuInfo(gl, {requestAdapter: async () => { throw new Error('Unavailable'); }}, reply);
    assert.deepEqual(replies, Array(2).fill(['gpu-info', {backend: 'WebGL2', renderer: '', vendor: ''}]));
});
