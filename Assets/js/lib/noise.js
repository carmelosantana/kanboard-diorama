export function rng(seed = 1) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}

export function valueNoise2D(seed = 7) {
    const random = rng(seed);
    const permutation = Array.from({length: 256}, (_, i) => i);
    for (let i = permutation.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [permutation[i], permutation[j]] = [permutation[j], permutation[i]];
    }
    const values = Array.from({length: 256}, random);
    const at = (x, y) => values[permutation[(permutation[x & 255] + y) & 255]];
    const smooth = t => t * t * (3 - 2 * t);
    return (x, y) => {
        const xi = Math.floor(x);
        const yi = Math.floor(y);
        const xf = smooth(x - xi);
        const yf = smooth(y - yi);
        const a = at(xi, yi);
        const b = at(xi + 1, yi);
        const c = at(xi, yi + 1);
        const d = at(xi + 1, yi + 1);
        return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
    };
}

export function waterNormalPixels(size = 256, seed = 5) {
    const random = rng(seed);
    const waves = Array.from({length: 24}, () => {
        const x = Math.round((random() - 0.5) * 16);
        const y = Math.round((random() - 0.5) * 16);
        const amplitude = 0.3 + random();
        const phase = random() * 6.283;
        return {x, y, strength: amplitude / Math.hypot(x, y), phase};
    }).filter(wave => wave.x || wave.y);
    const pixels = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            let dx = 0;
            let dy = 0;
            for (const wave of waves) {
                const slope = Math.cos((wave.x * x + wave.y * y) / size * 6.283 + wave.phase) * wave.strength;
                dx += slope * wave.x;
                dy += slope * wave.y;
            }
            const nx = -dx * 0.15;
            const ny = -dy * 0.15;
            const length = Math.hypot(nx, ny, 1);
            const i = (y * size + x) * 4;
            pixels[i] = (nx / length * 0.5 + 0.5) * 255;
            pixels[i + 1] = (ny / length * 0.5 + 0.5) * 255;
            pixels[i + 2] = (1 / length * 0.5 + 0.5) * 255;
            pixels[i + 3] = 255;
        }
    }
    return pixels;
}

export function heightGrid(height, size, segments) {
    const side = segments + 1;
    const positions = new Float32Array(side * side * 3);
    const indices = new Uint32Array(segments * segments * 6);
    for (let row = 0; row < side; row++) {
        for (let col = 0; col < side; col++) {
            const x = (col / segments - 0.5) * size;
            const z = (row / segments - 0.5) * size;
            positions.set([x, height(x, z), z], (row * side + col) * 3);
            if (row < segments && col < segments) {
                const a = row * side + col;
                const b = a + 1;
                const c = a + side;
                const d = c + 1;
                indices.set([a, c, b, b, c, d], (row * segments + col) * 6);
            }
        }
    }
    return {positions, indices};
}

// Vertices duplicated at shared corners and UV seams get the same displacement.
export function rockJitter(x, y, z, seed = 0) {
    const hash = (a, b, c) => {
        const value = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719 + seed * 4.1414) * 43758.5453;
        return value - Math.floor(value);
    };
    const a = Math.round(x * 1000);
    const b = Math.round(y * 1000);
    const c = Math.round(z * 1000);
    return [
        0.75 + hash(a, b, c) * 0.5,
        0.55 + hash(b, c, a) * 0.35,
        0.75 + hash(c, a, b) * 0.5,
    ];
}
