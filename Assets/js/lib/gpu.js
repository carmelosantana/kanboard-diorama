const softwareRenderer = /swiftshader|llvmpipe|lavapipe|microsoft basic render|softpipe/i;
const maskedRenderer = /^(?:angle|mozilla|webgl(?: 2(?:\.0)?)?|webkit(?: webgl)?|unknown|masked)$/i;

export function classifyGpu({renderer}) {
    const raw = typeof renderer === 'string' ? renderer.trim() : '';
    if (softwareRenderer.test(raw)) return {state: 'software'};

    const angle = /^ANGLE\s*\([^,]+,\s*(.+)\)$/i.exec(raw);
    const name = (angle ? angle[1].split(',')[0] : raw)
        .replace(/^ANGLE Metal Renderer:\s*/i, '')
        .replace(/\s+\(0x[\da-f]+\)/gi, '')
        .replace(/\s+(?:Direct3D\d+|OpenGL(?: ES)?(?:\s|$)|Vulkan(?:\s|$)).*$/i, '')
        .trim();
    return name && !maskedRenderer.test(name) ? {state: 'gpu', name} : {state: 'unknown'};
}
