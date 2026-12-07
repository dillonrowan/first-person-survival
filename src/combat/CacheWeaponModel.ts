import * as THREE from "three";

import { isRepeaterCrossbow, type CacheWeaponInfo } from "../world/CacheWeaponFormat";
import type { NpcModelData } from "../world/NpcFormat";
import { RS_UNITS_PER_TILE } from "../world/WorldFormat";
import { BowString } from "./BowString";
import { CrossbowRig, magazineFaces, stringFaces } from "./CrossbowRig";
import { sampleTriangles } from "./SurfaceSamples";

/** RS units (y down, z south) to tiles in three.js axes, as the world vertex shader does. */
export const toThree = ([x, y, z]: readonly number[]) =>
    new THREE.Vector3(x, -y, -z).divideScalar(RS_UNITS_PER_TILE);

/**
 * Rotation taking the worn model into the weapon art contract (docs/weapon-models.md): grip at the
 * origin, blade along +Y, edge along +Z. The OSRS base pose holds weapons forward with the cutting
 * edge down (axe and halberd blades below the shaft, a scimitar's spine on top), so the worn
 * model's down becomes the edge side. A bow lies with its limbs curving up from the hand; the bow
 * view needs them curving back toward the archer along +Z, so for bows the model's up is +Z.
 */
export function cacheWeaponOrientation(info: Pick<CacheWeaponInfo, "blade" | "family">): THREE.Quaternion {
    if (info.family === "crossbow") {
        return CROSSBOW_ORIENTATION.clone();
    }
    const blade = toThree(info.blade).normalize();
    const facing = new THREE.Vector3(0, info.family === "bow" ? 1 : -1, 0);
    let edge = facing.clone().addScaledVector(blade, -facing.dot(blade));
    if (edge.lengthSq() < 1e-6) {
        // Blade points straight up or down: the edge faces forward.
        edge = new THREE.Vector3(0, 0, -1).addScaledVector(blade, blade.z);
    }
    edge.normalize();
    const side = new THREE.Vector3().crossVectors(blade, edge);
    // Columns are the contract's axes in model space; its transpose maps model to contract.
    const toModel = new THREE.Matrix4().makeBasis(side, blade, edge);
    return new THREE.Quaternion().setFromRotationMatrix(toModel).invert();
}

/**
 * Worn crossbows all lie the same way, unlike their exported blade directions: the prod toward
 * -Y, the limbs along ±X and the stock above the hand (+Z). A half turn about Z puts the muzzle on
 * +Y with the rail still on top, the crossbow contract (CrossbowRig).
 */
const CROSSBOW_ORIENTATION = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);

/** After every other transparent (world alpha faces use 2), so the depth-test-free effect lands on top. */
const WEAPON_EFFECT_RENDER_ORDER = 100;

/**
 * The exported model as the held weapon, drawn with the world materials like NPCs. A hand-drawn bow
 * also gets a string and nocked arrow (the models have none), found by name as a `BowString`; a
 * crossbow loses its drawn string for a `CrossbowRig` (string and bolt), found by name too. A
 * repeating crossbow's magazine box is split off into the rig, which slides it along the rail.
 */
export function createCacheWeaponModel(
    info: CacheWeaponInfo,
    data: NpcModelData,
    materials: { opaque: THREE.Material; transparent: THREE.Material; overlay?: THREE.Material },
): THREE.Group {
    // Alpha faces on a held weapon are effects (a magic bow's scrolling shimmer): drawn over
    // everything, last, so the bow, its string and nearby walls never cut into them.
    const effect = materials.overlay ?? materials.transparent;
    const orientation = cacheWeaponOrientation(info);
    const crossbow = info.family === "crossbow";
    if (info.family !== "bow" && !crossbow) {
        // The exported blade runs to the farthest vertex, the corner of an axe's or a pick's head:
        // stand the handle itself up instead.
        // Standing it up changes which slices read as the handle: settle over a few rounds.
        const surface = new Map<string, THREE.Vector3>();
        for (const part of [data.opaque, data.transparent]) {
            sampleTriangles([...contractPoints(info, part.positions, orientation)], part.indices, SHAFT_SAMPLE_STEP, surface);
        }
        const points = [...surface.values()];
        const turn = new THREE.Quaternion();
        for (let round = 0; round < SHAFT_ROUNDS; round++) {
            const step = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -shaftLean(points));
            points.forEach((p) => p.applyQuaternion(step));
            turn.premultiply(step);
        }
        orientation.premultiply(turn);
    }
    const parts = [
        { part: data.opaque, transparent: false },
        { part: data.transparent, transparent: true },
    ].map((p) => ({ ...p, points: crossbow ? [...contractPoints(info, p.part.positions, orientation)] : [] }));
    // Crossbows: drop the drawn string (the rig draws its own).
    const kept: THREE.Vector3[] = [];
    const string: THREE.Vector3[] = [];
    const strung = parts.map(({ part, points }) => {
        if (!crossbow) return part.indices;
        const drop = stringFaces(points, part.indices);
        part.indices.forEach((v, i) => (drop.has(Math.floor(i / 3)) ? string : kept).push(points[v]));
        return part.indices.filter((_, i) => !drop.has(Math.floor(i / 3)));
    });
    // A repeater: split the magazine box, standing over the string, from the rest.
    const stringTop = Math.max(-Infinity, ...string.map((p) => p.z));
    const repeater = crossbow && isRepeaterCrossbow(info.name) && string.length > 0;
    const magazineBounds = new THREE.Box3();
    const split = parts.map(({ points }, n) => {
        const indices = strung[n];
        if (!repeater) return { body: indices, magazine: new Uint32Array(0) };
        const box = magazineFaces(points, indices, stringTop);
        indices.forEach((v, i) => box.has(Math.floor(i / 3)) && magazineBounds.expandByPoint(points[v]));
        return {
            body: indices.filter((_, i) => !box.has(Math.floor(i / 3))),
            magazine: indices.filter((_, i) => box.has(Math.floor(i / 3))),
        };
    });
    const mesh = (n: number, indices: Uint32Array): THREE.Mesh | undefined => {
        const { part, transparent } = parts[n];
        if (indices.length === 0) return undefined;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("a_position", new THREE.BufferAttribute(part.positions, 4));
        geometry.setAttribute("a_color", new THREE.BufferAttribute(part.colors, 4, true));
        geometry.setAttribute("a_uv", new THREE.BufferAttribute(part.uvs, 2));
        geometry.setIndex(new THREE.BufferAttribute(indices, 1));
        // No `position` attribute for three.js to measure, so supply culling bounds.
        const [cx, cy, cz, radius] = data.bounds;
        geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), radius);
        const result = new THREE.Mesh(geometry, transparent ? effect : materials.opaque);
        result.renderOrder = transparent ? WEAPON_EFFECT_RENDER_ORDER : 1;
        if (transparent && materials.overlay) {
            // Only over everything in the first-person view: seen from outside (third person), it
            // is drawn depth tested so the holder's body hides it (WeaponView swaps the material).
            result.userData.overlayMaterial = materials.overlay;
            result.userData.depthMaterial = materials.transparent;
        }
        return result;
    };
    /** Meshes in RS model space, turned into the contract (grip at the origin). */
    const contract = (meshes: (THREE.Mesh | undefined)[]): THREE.Group => {
        const model = new THREE.Group();
        model.position.copy(toThree(info.grip)).negate();
        for (const m of meshes) if (m) model.add(m);
        const held = new THREE.Group();
        held.quaternion.copy(orientation);
        held.add(model);
        return held;
    };
    const held = contract(split.map(({ body }, n) => mesh(n, body)));
    const magazine = repeater && !magazineBounds.isEmpty() ? contract(split.map((s, n) => mesh(n, s.magazine))) : undefined;
    const weapon = new THREE.Group();
    weapon.name = `weapon_${info.id}`;
    weapon.add(held);
    // How far the far end reaches along the blade (+Y), for a fishing line off a rod's tip.
    weapon.userData.tipLength = Math.max(0, ...[data.opaque, data.transparent].flatMap((m) => [...contractPoints(info, m.positions, orientation)].map((p) => p.y)));
    if (info.family === "bow") {
        // Fit the string to the solid bow: effect faces (a magic bow's shimmer panels) stand off
        // the limbs and would pull the string back into them.
        const solid = data.opaque.indices.length > 0 ? [data.opaque] : [data.opaque, data.transparent];
        const points = solid.flatMap((mesh) => [...contractPoints(info, mesh.positions, orientation)]);
        const bowString = BowString.fit(points);
        if (bowString) {
            weapon.add(bowString);
        }
    } else if (crossbow) {
        const rig = CrossbowRig.fit(kept, string);
        if (rig) {
            if (magazine) rig.attachMagazine(magazine, magazineBounds);
            weapon.add(rig);
        } else if (magazine) {
            weapon.add(magazine);
        }
    }
    return weapon;
}

/** Spacing of the surface points the handle is found from (tiles). */
const SHAFT_SAMPLE_STEP = 0.01;
/** Slices of the weapon from its butt, up to SHAFT_REACH of its length, read for the handle. */
const SHAFT_SLICES = 12;
const SHAFT_REACH = 0.85;
/** A slice is part of the handle when no wider (edge to back, tiles) than the thinnest times this, plus SHAFT_SLACK. */
const SHAFT_WIDTH = 1.6;
const SHAFT_SLACK = 0.01;
/** The furthest a weapon is turned to stand its handle up (radians). [design] */
const SHAFT_MAX_TURN = 0.7;
/** A haft runs at least this share of the way from the butt to the far end. */
const SHAFT_HAFT = 0.4;
/** Rounds of finding the handle and standing it up. */
const SHAFT_ROUNDS = 3;

/**
 * How far (radians) the haft of a weapon in the contract (an axe's, a hammer's, a pick's) leans from +Y
 * towards +Z (its edge). Along the weapon from its butt, the unbroken run of slices through the grip no
 * wider front to back than the thinnest (the haft, not the head) is fitted with a line through their
 * middles. 0 for a weapon without a haft: when that run is under four slices or stops short of
 * SHAFT_HAFT of the way to the far end, as a sword's hilt stops at its guard (a curved blade is left
 * as its tip points).
 */
export function shaftLean(points: readonly THREE.Vector3[]): number {
    let top = 0;
    let bottom = 0;
    for (const p of points) {
        top = Math.max(top, p.y);
        bottom = Math.min(bottom, p.y);
    }
    const length = top - bottom;
    if (top < 0.1) return 0;
    const height = (length * SHAFT_REACH) / SHAFT_SLICES;
    const lo = new Array<number>(SHAFT_SLICES).fill(Infinity);
    const hi = new Array<number>(SHAFT_SLICES).fill(-Infinity);
    for (const p of points) {
        const i = Math.floor((p.y - bottom) / height);
        if (i < 0 || i >= SHAFT_SLICES) continue;
        lo[i] = Math.min(lo[i], p.z);
        hi[i] = Math.max(hi[i], p.z);
    }
    const widths = lo.map((min, i) => (min <= hi[i] ? hi[i] - min : Infinity));
    const thinnest = Math.min(...widths);
    const thin = (i: number) => i >= 0 && i < SHAFT_SLICES && widths[i] <= thinnest * SHAFT_WIDTH + SHAFT_SLACK;
    // The handle: the unbroken run of thin slices through the grip.
    const grip = Math.floor(-bottom / height);
    if (!thin(grip)) return 0;
    let first = grip;
    let last = grip;
    while (thin(first - 1)) first--;
    while (thin(last + 1)) last++;
    // A sword's hilt stops at the guard; only a haft runs on most of the way to the head.
    if (last - first + 1 < 4 || (last + 1) * height < length * SHAFT_HAFT) return 0;
    const handle = Array.from({ length: last - first + 1 }, (_, k) => first + k).map((i) => ({ y: bottom + (i + 0.5) * height, mid: (lo[i] + hi[i]) / 2 }));
    // Least squares: mid = a + b y.
    const n = handle.length;
    const my = handle.reduce((s, h) => s + h.y, 0) / n;
    const mz = handle.reduce((s, h) => s + h.mid, 0) / n;
    const b = handle.reduce((s, h) => s + (h.y - my) * (h.mid - mz), 0) / handle.reduce((s, h) => s + (h.y - my) ** 2, 0);
    return THREE.MathUtils.clamp(Math.atan(b), -SHAFT_MAX_TURN, SHAFT_MAX_TURN);
}

/** A mesh's vertices in the weapon contract's space (tiles, grip at the origin). */
function* contractPoints(info: CacheWeaponInfo, positions: Int16Array, orientation: THREE.Quaternion): Generator<THREE.Vector3> {
    const grip = toThree(info.grip);
    for (let i = 0; i < positions.length; i += 4) {
        yield toThree([positions[i], positions[i + 1], positions[i + 2]]).sub(grip).applyQuaternion(orientation);
    }
}

/**
 * Grip and blade for an item the cache has no worn model for (fishing rods, nets, harpoons, pots),
 * from its inventory model: the blade runs along the model's longest side, and the hand closes a
 * tenth of the way in from the end with more vertices (a rod's reel and handle, a net's frame
 * joint), on the model's middle line. [design]
 */
export function heldItemInfo(cacheId: number, name: string, file: string, data: Pick<NpcModelData, "opaque" | "transparent">): CacheWeaponInfo {
    const points: number[][] = [];
    for (const part of [data.opaque, data.transparent]) {
        for (let i = 0; i < part.positions.length; i += 4) points.push([part.positions[i], part.positions[i + 1], part.positions[i + 2]]);
    }
    const lo = [0, 1, 2].map((a) => Math.min(...points.map((p) => p[a])));
    const hi = [0, 1, 2].map((a) => Math.max(...points.map((p) => p[a])));
    const axis = [0, 1, 2].reduce((best, a) => (hi[a] - lo[a] > hi[best] - lo[best] ? a : best), 0);
    const length = hi[axis] - lo[axis];
    const near = (end: number) => points.filter((p) => Math.abs(p[axis] - end) <= length * 0.25).length;
    const handleAtLow = near(lo[axis]) >= near(hi[axis]);
    const handle = handleAtLow ? lo[axis] : hi[axis];
    const far = handleAtLow ? hi[axis] : lo[axis];
    const grip = [0, 1, 2].map((a) => (a === axis ? handle + (far - handle) * 0.1 : (lo[a] + hi[a]) / 2)) as [number, number, number];
    const blade = [0, 1, 2].map((a) => (a === axis ? far - grip[a] : 0)) as [number, number, number];
    return { id: `cache-${cacheId}`, cacheId, name, family: "sword", file, grip, blade };
}
