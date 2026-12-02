type Vec = [number, number, number];

/** Rule R1: up on the shield is RS up (y down), failing that RS forward. */
const PRIMARY_UP: Vec = [0, -1, 0];
const FALLBACK_UP: Vec = [0, 0, -1];

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a: Vec, k: number): Vec => [a[0] * k, a[1] * k, a[2] * k];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const length = (a: Vec) => Math.hypot(a[0], a[1], a[2]);
const round3 = (a: Vec): Vec => a.map((c) => Math.round(c * 1000) / 1000 + 0) as Vec;

/** Eigenpairs of a symmetric 3x3 matrix (Jacobi rotations), smallest eigenvalue first. */
function eigen(m: number[][]): { value: number; vector: Vec }[] {
    const a = m.map((r) => r.slice());
    const v = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
    ];
    for (let sweep = 0; sweep < 60; sweep++) {
        for (let p = 0; p < 2; p++) {
            for (let q = p + 1; q < 3; q++) {
                if (Math.abs(a[p][q]) < 1e-12) continue;
                const th = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
                const c = Math.cos(th);
                const s = Math.sin(th);
                for (let k = 0; k < 3; k++) {
                    const x = a[k][p];
                    const y = a[k][q];
                    a[k][p] = c * x - s * y;
                    a[k][q] = s * x + c * y;
                }
                for (let k = 0; k < 3; k++) {
                    const x = a[p][k];
                    const y = a[q][k];
                    a[p][k] = c * x - s * y;
                    a[q][k] = s * x + c * y;
                }
                for (let k = 0; k < 3; k++) {
                    const x = v[k][p];
                    const y = v[k][q];
                    v[k][p] = c * x - s * y;
                    v[k][q] = s * x + c * y;
                }
            }
        }
    }
    return [0, 1, 2]
        .map((i) => ({ value: a[i][i], vector: [v[0][i], v[1][i], v[2][i]] as Vec }))
        .sort((x, y) => x.value - y.value);
}

/**
 * A worn shield's face and up directions (RS axes), from its vertices and the base pose's left grip. The face is
 * the plate's thinnest axis (smallest principal component of the vertices), pointing from the grip towards the
 * plate's centroid (the hand is behind the plate); when the centroid is within 2 units of the grip along it, it
 * points to +x (the player's left, outward in the base pose). Up is RS up (0, -1, 0) laid into the plate (minus its
 * part along the face), normalized; when that is shorter than 0.3, it is RS forward (0, 0, -1) laid into the plate.
 */
export function shieldFrame(vertices: readonly Vec[], grip: readonly [number, number, number]): { face: Vec; up: Vec } {
    const n = vertices.length;
    const centre = [0, 1, 2].map((a) => vertices.reduce((sum, p) => sum + p[a], 0) / n) as Vec;
    const cov = [0, 1, 2].map((a) =>
        [0, 1, 2].map((b) => vertices.reduce((sum, p) => sum + (p[a] - centre[a]) * (p[b] - centre[b]), 0) / n),
    );
    let face = eigen(cov)[0].vector;
    face = scale(face, 1 / length(face));
    const toCentre = dot(sub(centre, grip as Vec), face);
    if (Math.abs(toCentre) > 2 ? toCentre < 0 : face[0] < 0) face = scale(face, -1);
    const laid = (dir: Vec) => sub(dir, scale(face, dot(dir, face)));
    let up = laid(PRIMARY_UP);
    if (length(up) < 0.3) up = laid(FALLBACK_UP);
    return { face: round3(face), up: round3(scale(up, 1 / length(up))) };
}
