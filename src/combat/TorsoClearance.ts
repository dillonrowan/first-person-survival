import * as THREE from "three";

import { toThree } from "./CacheWeaponModel";
import { sampleTriangles } from "./SurfaceSamples";

/**
 * The player's torso (and legs below it) in Avatar.bodyFrame (at the eyes, facing the way the body
 * faces, unpitched; +Z behind, +Y up), as first person holds it (no lean): its front this far behind
 * the eyes, this wide either side of the middle, from this far below the eyes down (the head above is
 * hidden). Tiles, measured on the player body (Hans) in Blender: tools/blender/export_fp_hold.ts and
 * fp_hold.py. It is taken to run back without end: a held item behind the body within its width comes
 * round to the front, the way it would have to go, so one push along −Z always clears it.
 */
export const TORSO = { front: 0.07, halfWidth: 0.13, top: -0.12 };
/** How far ahead of the torso's front a held item stays (tiles). [design] */
export const TORSO_CLEARANCE = 0.04;
/**
 * Beside and above the torso, the space a point needs ahead shrinks this fast with its distance from
 * it: the push fades out within a few centimetres rather than snapping off. [design]
 */
const FADE = 8;
/** Spacing of the points sampled over an item's triangles (tiles). */
const SAMPLE_STEP = 0.05;

/**
 * First person: held items follow the view's pitch fully down to this (radians, − down); looking
 * further down they follow only HELD_FOLLOW_BELOW of the rest, as arms do not drop with the eyes, so
 * the item stays out in front of the chest, turned as the hand holds it. Down to here nothing touches
 * the body (tools/blender/fp_hold.py). [design]
 */
export const HELD_PITCH_MIN = -0.6;
export const HELD_FOLLOW_BELOW = 0.2;

/** The view pitch a first-person held item is posed for, given the view's own. */
export function heldPitch(pitch: number): number {
    return pitch >= HELD_PITCH_MIN ? pitch : HELD_PITCH_MIN + (pitch - HELD_PITCH_MIN) * HELD_FOLLOW_BELOW;
}

/** How far (tiles) points in the body frame must move ahead (−Z) to stand clear of the torso; 0 when they do. */
export function torsoPush(points: Iterable<THREE.Vector3>): number {
    let push = 0;
    for (const p of points) {
        const outside = Math.max(0, Math.abs(p.x) - TORSO.halfWidth) + Math.max(0, p.y - TORSO.top);
        push = Math.max(push, p.z - (TORSO.front - TORSO_CLEARANCE) - FADE * outside);
    }
    return push;
}

const toBody = new THREE.Matrix4();
const turn = new THREE.Quaternion();

/**
 * First person: the shift, in the view's space, that moves a held item out of the player's torso when
 * looking down. Items are posed in the camera, so they follow the view's pitch and, looking down,
 * swing back into the chest; this moves them straight ahead of the body, level, until they clear it.
 * `points` sample the item in the view's space (heldPoints); `view` stands for the camera
 * (Avatar.viewFrame, set like it) and `body` is Avatar.bodyFrame. Writes the shift into `out` (zero
 * when clear).
 */
export function torsoClearance(points: readonly THREE.Vector3[], view: THREE.Object3D, body: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
    view.updateWorldMatrix(true, false);
    body.updateWorldMatrix(true, false);
    toBody.copy(body.matrixWorld).invert().multiply(view.matrixWorld);
    const push = torsoPush(points.map((p) => p.clone().applyMatrix4(toBody)));
    if (push <= 0) return out.set(0, 0, 0);
    // Ahead of the body, turned into the view's space.
    turn.setFromRotationMatrix(toBody).invert();
    return out.set(0, 0, -push).applyQuaternion(turn);
}

/**
 * First person: the nearest a held item comes to the eyes (tiles). Nearer, the hand holding it fills a
 * corner of the view (the daggers' guard is keyed by the face), a swing's wind-up (a big axe head drawn
 * back by the face) blots out the view, or the camera's near plane (0.05) cuts it. [design]
 */
export const EYE_CLEARANCE = 0.25;
const EYE_ROUNDS = 3;
/** The most a held item is moved off the eyes before it is tilted instead (tiles): the arm follows it this far. [design] */
const EYE_MAX_SHIFT = 0.18;
/** Added to the grip to give the way an item moves off the eyes: ahead of them. [design] */
const EYE_AHEAD = new THREE.Vector3(0, 0, -0.3);

/**
 * How to keep a held item, in the view's space (the eyes at the origin), from coming nearer the eyes
 * than EYE_CLEARANCE with the hand still on its grip. It is moved out ahead of the eyes, up to
 * EYE_MAX_SHIFT; if a part beyond GRIP_ZONE of the grip is still too near (a big axe head drawn back by
 * the face), the item is tilted about its grip, the least that clears it (at most MAX_GRIP_TILT);
 * whatever is still too near (the grip itself) is moved out the rest of the way. Writes the move into
 * `shift` and the tilt (about the grip, applied before the move) into `tilt` (zero and identity when clear).
 */
export function eyeClearance(
    points: readonly THREE.Vector3[],
    grip: THREE.Vector3,
    shift: THREE.Vector3,
    tilt: THREE.Quaternion,
): void {
    shift.set(0, 0, 0);
    tilt.identity();
    // Leaning ahead: a grip drawn back by the shoulder (a wind-up) goes out in front, where the arm
    // still reaches, not further back.
    const away = grip.clone().add(EYE_AHEAD).normalize();
    const moved = new THREE.Vector3();
    const moveOut = (list: readonly THREE.Vector3[], most: number) => {
        for (let round = 0; round < EYE_ROUNDS; round++) {
            let nearest = Infinity;
            for (const p of list) nearest = Math.min(nearest, moved.copy(p).add(shift).length());
            const step = Math.min(EYE_CLEARANCE - nearest, most - shift.length());
            if (step <= 1e-4) break;
            shift.addScaledVector(away, step);
        }
    };
    // Moved first, as far as the arm follows (a dagger by the face goes out whole)...
    moveOut(points, EYE_MAX_SHIFT);
    const nearestOf = (list: readonly THREE.Vector3[]) => {
        let best: THREE.Vector3 | undefined;
        for (const p of list) if (!best || p.lengthSq() < best.lengthSq()) best = p;
        return best;
    };
    // ...then tilted about the (moved) grip.
    grip = grip.clone().add(shift);
    const far = points.map((p) => p.clone().add(shift)).filter((p) => p.distanceTo(grip) > GRIP_ZONE);
    const closest = nearestOf(far);
    if (closest && closest.length() < EYE_CLEARANCE) {
        // Turning about this axis moves the nearest part straight away from the eyes.
        const axis = closest.clone().sub(grip).cross(closest);
        if (axis.lengthSq() > 1e-12) {
            axis.normalize();
            const offsets = far.map((p) => p.clone().sub(grip));
            const q = new THREE.Quaternion();
            const nearAt = (angle: number) => {
                q.setFromAxisAngle(axis, angle);
                let nearest = Infinity;
                for (const o of offsets) nearest = Math.min(nearest, o.clone().applyQuaternion(q).add(grip).length());
                return nearest;
            };
            let angle = MAX_GRIP_TILT;
            if (nearAt(MAX_GRIP_TILT) >= EYE_CLEARANCE) {
                let lo = 0;
                let hi = MAX_GRIP_TILT;
                for (let i = 0; i < TILT_STEPS; i++) {
                    const mid = (lo + hi) / 2;
                    if (nearAt(mid) < EYE_CLEARANCE) lo = mid;
                    else hi = mid;
                }
                angle = hi;
            }
            tilt.setFromAxisAngle(axis, angle);
        }
    }
    // Whatever is still too near (the grip itself) goes out the rest of the way.
    const start = shift.clone();
    const turned = points.map((p) => p.clone().add(start).sub(grip).applyQuaternion(tilt).add(grip).sub(start));
    moveOut(turned, Infinity);
}

/** Within this far of the grip (tiles) a weapon is moved, not tilted, out of the torso: the hand follows it. */
export const GRIP_ZONE = 0.15;
/** The furthest a weapon tilts about its grip to clear the torso (radians). [design] */
export const MAX_GRIP_TILT = 0.8;
const TILT_STEPS = 12;
const SIDE = new THREE.Vector3(1, 0, 0);

/**
 * First person, a held weapon: how to keep it out of the torso with the hand still on its grip. The
 * part within GRIP_ZONE of the grip is moved level ahead of the body, as the hand can follow it; a long
 * weapon's far end still in the body (a polearm's butt by the legs) is then swung clear by tilting the
 * weapon about the grip, forward or back about the body's side axis, the least that clears it (at most
 * MAX_GRIP_TILT); whatever that leaves is moved ahead too. `points` and `grip` are in the view's space;
 * `view` stands for the camera (Avatar.viewFrame) and `body` is Avatar.bodyFrame. Writes the move and
 * the tilt (about the grip), both in the view's space, into `shift` and `tilt`.
 */
export function clearWeapon(
    points: readonly THREE.Vector3[],
    grip: THREE.Vector3,
    view: THREE.Object3D,
    body: THREE.Object3D,
    shift: THREE.Vector3,
    tilt: THREE.Quaternion,
): void {
    view.updateWorldMatrix(true, false);
    body.updateWorldMatrix(true, false);
    toBody.copy(body.matrixWorld).invert().multiply(view.matrixWorld);
    const g = grip.clone().applyMatrix4(toBody);
    const local = points.map((p) => p.clone().applyMatrix4(toBody));
    const near = torsoPush(local.filter((p) => p.distanceTo(g) <= GRIP_ZONE));
    g.z -= near;
    local.forEach((p) => (p.z -= near));
    const offsets = local.map((p) => p.sub(g));
    const q = new THREE.Quaternion();
    const pushAt = (angle: number) => {
        q.setFromAxisAngle(SIDE, angle);
        return torsoPush(offsets.map((o) => o.clone().applyQuaternion(q).add(g)));
    };
    let angle = 0;
    let rest = pushAt(0);
    if (rest > 0) {
        // The least tilt that clears, either way; failing that, the way that leaves least to move.
        const least = (sign: number) => {
            if (pushAt(sign * MAX_GRIP_TILT) > 0) return undefined;
            let lo = 0;
            let hi = MAX_GRIP_TILT;
            for (let i = 0; i < TILT_STEPS; i++) {
                const mid = (lo + hi) / 2;
                if (pushAt(sign * mid) > 0) lo = mid;
                else hi = mid;
            }
            return sign * hi;
        };
        const ways = [least(1), least(-1)].filter((a): a is number => a !== undefined);
        if (ways.length > 0) {
            angle = ways.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
            rest = 0;
        } else {
            const forward = pushAt(MAX_GRIP_TILT);
            const back = pushAt(-MAX_GRIP_TILT);
            angle = forward <= back ? MAX_GRIP_TILT : -MAX_GRIP_TILT;
            rest = Math.min(forward, back);
        }
    }
    // Into the view's space.
    turn.setFromRotationMatrix(toBody).invert();
    shift.set(0, 0, -(near + rest)).applyQuaternion(turn);
    tilt.setFromAxisAngle(SIDE.clone().applyQuaternion(turn), angle);
}

/**
 * Points on a held model's surface in its own space (before its own position and turn): a grid over
 * each triangle at most SAMPLE_STEP apart, corners included, so a broad plate or a long blade face
 * passing through the torso is caught; within 1 cm of each other only once. Measured once and kept on the model.
 * Cache meshes (a_position, in RS units) are read as the world vertex shader places them.
 */
export function heldPoints(model: THREE.Object3D): readonly THREE.Vector3[] {
    const cached = model.userData.clearancePoints as THREE.Vector3[] | undefined;
    if (cached) return cached;
    const seen = new Map<string, THREE.Vector3>();
    model.updateMatrixWorld(true);
    const toModel = model.matrixWorld.clone().invert();
    model.traverse((object) => {
        const geometry = (object as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
        if (!geometry) return;
        const cache = geometry.getAttribute("a_position");
        const plain = geometry.getAttribute("position");
        const attribute = cache ?? plain;
        if (!attribute) return;
        // A cache mesh's vertices are placed in its parent (CacheWeaponModel, CacheShieldModel).
        const frame = toModel.clone().multiply((cache ? object.parent : object)?.matrixWorld ?? object.matrixWorld);
        const vertex = (i: number) =>
            (cache
                ? toThree([attribute.getX(i), attribute.getY(i), attribute.getZ(i)])
                : new THREE.Vector3(attribute.getX(i), attribute.getY(i), attribute.getZ(i))
            ).applyMatrix4(frame);
        const vertices = Array.from({ length: attribute.count }, (_, i) => vertex(i));
        sampleTriangles(vertices, geometry.index?.array, SAMPLE_STEP, seen);
    });
    const points = [...seen.values()];
    model.userData.clearancePoints = points;
    return points;
}
