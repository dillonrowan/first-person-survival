import * as THREE from "three";

/**
 * Points over a mesh's triangles at most `step` apart (a grid over each, corners included), so a
 * broad face or a long thin one is covered, not only its corners; points within 1 cm of one already
 * taken are left out. `index` lists each triangle's three vertices (all of `vertices` in threes when
 * absent). Appends to `out`.
 */
export function sampleTriangles(
    vertices: readonly THREE.Vector3[],
    index: ArrayLike<number> | undefined,
    step: number,
    out: Map<string, THREE.Vector3>,
): void {
    const add = (p: THREE.Vector3) => {
        const key = `${Math.round(p.x * 100)},${Math.round(p.y * 100)},${Math.round(p.z * 100)}`;
        if (!out.has(key)) out.set(key, p);
    };
    const count = index ? index.length : vertices.length;
    const at = (k: number) => vertices[index ? index[k] : k];
    for (let k = 0; k + 2 < count; k += 3) {
        const [a, b, c] = [at(k), at(k + 1), at(k + 2)];
        const ab = b.clone().sub(a);
        const ac = c.clone().sub(a);
        const n = Math.max(1, Math.ceil(Math.max(ab.length(), ac.length(), b.distanceTo(c)) / step));
        for (let i = 0; i <= n; i++) {
            for (let j = 0; i + j <= n; j++) add(a.clone().addScaledVector(ab, i / n).addScaledVector(ac, j / n));
        }
    }
}
