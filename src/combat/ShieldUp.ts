import * as THREE from "three";

/** In-plate aspect (long / short principal axis, by area) from which a shield's long axis is its up. [measured: the round wards and shields are at most 1.07, the Dragonfire ward 1.12] */
export const SHIELD_LONG_ASPECT = 1.1;

/** Extra roll (degrees, about the face) for shields the rule still gets wrong, by cache id. */
export const SHIELD_UP_OVERRIDES: Readonly<Record<number, number>> = {};

/**
 * The roll (radians, about contract +Z) that stands a shield upright. `points` are contract-space
 * vertices (grip at the origin, face +Z, as oriented by cacheShieldOrientation) and `triangles` index
 * them in threes.
 * - The plate's shape is measured by area (each triangle weighted by its area seen face on), so painted
 *   patterns, which add vertices to one part of a plate, do not tip it; vertex density did, by up to 15
 *   degrees, and the area axis agrees with the models' handles (a median of 2 degrees off ACROSS_PHI).
 * - Near-round plates (aspect < SHIELD_LONG_ASPECT) keep the seed up: roll 0.
 * - Otherwise the plate's long axis becomes +Y. Lying nearer across than up and down (as the base pose
 *   lays kites), its top is the end towards contract -X (RS -Z), where the base pose holds a kite's
 *   wide end; already nearer up and down, its top is the end towards +Y.
 * SHIELD_UP_OVERRIDES[cacheId] degrees are added last.
 */
export function shieldRoll(points: readonly THREE.Vector3[], triangles: ArrayLike<number>, cacheId: number): number {
    const override = THREE.MathUtils.degToRad(SHIELD_UP_OVERRIDES[cacheId] ?? 0);
    let area = 0;
    let sx = 0;
    let sy = 0;
    let mxx = 0;
    let myy = 0;
    let mxy = 0;
    for (let t = 0; t + 2 < triangles.length; t += 3) {
        const a = points[triangles[t]];
        const b = points[triangles[t + 1]];
        const c = points[triangles[t + 2]];
        const w = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
        if (w < 1e-12) continue;
        // A triangle's second moment about the origin: w/12 (a a' + b b' + c c' + s s'), s = a + b + c.
        const tx = a.x + b.x + c.x;
        const ty = a.y + b.y + c.y;
        area += w;
        sx += (w * tx) / 3;
        sy += (w * ty) / 3;
        mxx += (w / 12) * (a.x * a.x + b.x * b.x + c.x * c.x + tx * tx);
        myy += (w / 12) * (a.y * a.y + b.y * b.y + c.y * c.y + ty * ty);
        mxy += (w / 12) * (a.x * a.y + b.x * b.y + c.x * c.y + tx * ty);
    }
    if (area < 1e-12) return override;
    const cx = sx / area;
    const cy = sy / area;
    const xx = mxx / area - cx * cx;
    const yy = myy / area - cy * cy;
    const xy = mxy / area - cx * cy;
    const mean = (xx + yy) / 2;
    const spread = Math.sqrt(((xx - yy) / 2) ** 2 + xy ** 2);
    const aspect = Math.sqrt((mean + spread) / Math.max(mean - spread, 1e-12));
    if (aspect < SHIELD_LONG_ASPECT) return override;
    const theta = 0.5 * Math.atan2(2 * xy, xx - yy);
    let ax = Math.cos(theta);
    let ay = Math.sin(theta);
    if (Math.abs(ay) > Math.abs(ax) ? ay < 0 : ax > 0) {
        ax = -ax;
        ay = -ay;
    }
    return Math.atan2(ax, ay) + override;
}

/** The forearm's angle across a kite's plate (radians, from the plate's +X towards +Y), elbow to fist. [measured: the median of the models' own] */
export const ACROSS_PHI = (-168 * Math.PI) / 180;
/** How far a model's own forearm angle may be from ACROSS_PHI and still be used. [measured: 211 of 234 models are within 20 degrees] */
export const PHI_TOLERANCE = (25 * Math.PI) / 180;

/**
 * The angle (radians, from the plate's +X towards +Y) of the forearm, elbow to fist, in the plate's
 * own axes. In the base pose the cache models a shield for, the left forearm hangs straight down
 * through the shield's handle; `orientation` takes the base pose's axes into the contract (the shield
 * group's quaternion, roll included). OSRS NPCs that hold elongated shields keep their forearm across
 * the plate (a median of 77 degrees from its long axis over 113 of them), and on 211 of the 234 models
 * the handle lies that way, within 20 degrees of ACROSS_PHI. Those keep their own angle, so the fist
 * stays in the handle; the rest (round plates, whose handle runs up and down, and a few odd models) are
 * held across at ACROSS_PHI, so every shield stands upright with the forearm level.
 */
export function forearmPhi(orientation: THREE.Quaternion): number {
    const down = new THREE.Vector3(0, -1, 0).applyQuaternion(orientation);
    const own = Math.atan2(down.y, down.x);
    const off = THREE.MathUtils.euclideanModulo(own - ACROSS_PHI + Math.PI, Math.PI * 2) - Math.PI;
    return Math.abs(off) <= PHI_TOLERANCE ? own : ACROSS_PHI;
}

/** Radius of the player's forearm and sleeve (tiles). [measured in Blender: Hans's forearm vertices are a median 0.06 from its axis; with 0.07 the forearm and cuff stay behind the face of every plate in every pose but 29, by at most 2.8 cm] */
export const FOREARM_RADIUS = 0.07;
/** Where along the forearm (tiles from the fist towards the elbow) the plate must clear it: past the handle, which the fist holds, to the elbow. [design] */
const CLEAR_FROM = 0.07;
const CLEAR_TO = 0.3;
const CLEAR_STEPS = 12;

/**
 * How far (tiles, along +Z) the plate must sit out from the fist so the forearm, which lies in the
 * plate's plane through the grip at `phi` (forearmPhi), never shows through its face. `points` are
 * contract-space vertices and `triangles` index them in threes. Along the forearm from just past the
 * handle to the elbow, the plate's front-most surface over each point must be at least FOREARM_RADIUS
 * out: kite wings fold back towards the arm. The forearm may pass behind the face, through the
 * shield's straps, as a strapped forearm does. 0 when nothing is in the way.
 */
export function gripDepth(points: readonly THREE.Vector3[], triangles: ArrayLike<number>, phi: number): number {
    const dx = -Math.cos(phi);
    const dy = -Math.sin(phi);
    let push = 0;
    for (let k = 0; k <= CLEAR_STEPS; k++) {
        const d = CLEAR_FROM + ((CLEAR_TO - CLEAR_FROM) * k) / CLEAR_STEPS;
        const x = dx * d;
        const y = dy * d;
        let front = -Infinity;
        for (let t = 0; t + 2 < triangles.length; t += 3) {
            const a = points[triangles[t]];
            const b = points[triangles[t + 1]];
            const c = points[triangles[t + 2]];
            const det = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
            if (Math.abs(det) < 1e-12) continue;
            const u = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / det;
            const w = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / det;
            if (u < 0 || w < 0 || u + w > 1) continue;
            front = Math.max(front, u * a.z + w * b.z + (1 - u - w) * c.z);
        }
        if (Number.isFinite(front)) push = Math.max(push, FOREARM_RADIUS - front);
    }
    return push;
}
