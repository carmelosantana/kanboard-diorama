const blocks = {
    rocks: index => `scatter(param('rocks ${index}', 0, 60, 15, { step: 1, group: 'objects' }), [-50, -50, 50, 50], (x, z, r, i) =>
  groundAt(x, z) >= 0 && rock({ pos: [x, groundAt(x, z) + 0.2, z], scale: 0.5 + r() ** 2 * 3, rot: [0, r() * 6.28, 0], seed: i + ${index * 100} }), ${index * 17});`,
    palms: index => `scatter(param('palms ${index}', 0, 30, 8, { step: 1, group: 'objects' }), [-40, -40, 40, 40], (x, z, r) =>
  groundAt(x, z) >= 0 && palm({ pos: [x, groundAt(x, z) - 0.2, z], height: 5 + r() * 5, lean: (r() - 0.5) * 0.5, rot: r() * 6.28 }), ${index * 29});`,
    orbs: index => `scatter(param('orbs ${index}', 0, 12, 4, { step: 1, group: 'objects' }), [-25, -25, 25, 25], (x, z, r) =>
  sphere({ r: 0.5 + r() * 1.5, pos: [x, Math.max(0, groundAt(x, z)) + 2 + r() * 5, z],
    material: choice('orbs ${index} material', ['glass', 'metal', 'glow'], 'glow', { group: 'objects' }) }), ${index * 31});`,
    monoliths: index => `scatter(param('monoliths ${index}', 0, 10, 3, { step: 1, group: 'objects' }), [-35, -35, 35, 35], (x, z, r) => {
  const height = 6 + r() * 6;
  const ground = groundAt(x, z);
  if (ground >= 0) box({ size: [1.2, height, 0.4], pos: [x, ground + height / 2, z], rot: [0, r() * 3.14, 0],
    material: { color: 'rgb(32, 32, 36)', roughness: 0.3, metalness: 0.6 } });
}, ${index * 37});`,
};

export const POPULATE_KINDS = Object.freeze(Object.keys(blocks));

export function populate(code, kind) {
    if (!Object.hasOwn(blocks, kind)) return code;
    const names = /(['"\x60])([a-z]+) (\d+)(?: material)?\1/g;
    const occupied = new Set();
    for (const [, , name, index] of code.matchAll(names)) {
        if (name === kind) occupied.add(Number(index));
    }
    let index = 1;
    while (occupied.has(index)) index++;
    // A semicolon keeps the new call separate from the preceding expression.
    return code + (code ? '\n;\n' : '') + blocks[kind](index) + '\n';
}
