import * as THREE from "three";

import type { CacheShieldInfo } from "../world/CacheShieldFormat";
import type { NpcModelData, NpcMeshData } from "../world/NpcFormat";
import { toThree } from "./CacheWeaponModel";
import { forearmPhi, gripDepth, shieldRoll } from "./ShieldUp";

/**
 * Rotates a worn shield into its seed contract: grip at the origin, RS up along +Y and outer face
 * along +Z. `createCacheShieldModel` then rolls it about the face so its long axis is up
 * (ShieldUp.shieldRoll).
 */
export function cacheShieldOrientation(info: Pick<CacheShieldInfo, "face" | "up">): THREE.Quaternion {
    const face = new THREE.Vector3(info.face[0], -info.face[1], -info.face[2]).normalize();
    const up = new THREE.Vector3(info.up[0], -info.up[1], -info.up[2]);
    up.addScaledVector(face, -up.dot(face)).normalize();
    const side = new THREE.Vector3().crossVectors(up, face);
    const toModel = new THREE.Matrix4().makeBasis(side, up, face);
    return new THREE.Quaternion().setFromRotationMatrix(toModel).invert();
}

function contractPoints(
    info: CacheShieldInfo,
    positions: Int16Array,
    orientation: THREE.Quaternion,
): THREE.Vector3[] {
    const grip = toThree(info.grip);
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < positions.length; i += 4) {
        points.push(toThree([positions[i], positions[i + 1], positions[i + 2]]).sub(grip).applyQuaternion(orientation));
    }
    return points;
}

function mesh(
    part: NpcMeshData,
    data: NpcModelData,
    material: THREE.Material,
    renderOrder: number,
): THREE.Mesh | undefined {
    if (part.indices.length === 0) return undefined;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("a_position", new THREE.BufferAttribute(part.positions, 4));
    geometry.setAttribute("a_color", new THREE.BufferAttribute(part.colors, 4, true));
    geometry.setAttribute("a_uv", new THREE.BufferAttribute(part.uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(part.indices, 1));
    const [x, y, z, radius] = data.bounds;
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, y, z), radius);
    const result = new THREE.Mesh(geometry, material);
    result.renderOrder = renderOrder;
    return result;
}

/** Builds the cache model in the shield view's grip/top/face contract. */
export function createCacheShieldModel(
    info: CacheShieldInfo,
    data: NpcModelData,
    materials: { opaque: THREE.Material; transparent: THREE.Material },
): THREE.Group {
    const orientation = cacheShieldOrientation(info);
    const model = new THREE.Group();
    model.position.copy(toThree(info.grip)).negate();
    const opaque = mesh(data.opaque, data, materials.opaque, 1);
    const transparent = mesh(data.transparent, data, materials.transparent, 2);
    if (opaque) model.add(opaque);
    if (transparent) model.add(transparent);

    const shield = new THREE.Group();
    shield.name = `shield_${info.id}`;
    shield.quaternion.copy(orientation);
    shield.add(model);

    const points = [
        ...contractPoints(info, data.opaque.positions, orientation),
        ...contractPoints(info, data.transparent.positions, orientation),
    ];
    // The opaque mesh's vertices come first in `points`, then the transparent mesh's.
    const offset = data.opaque.positions.length / 4;
    const triangles = [...data.opaque.indices, ...Array.from(data.transparent.indices, (i) => i + offset)];
    // Stand the plate upright: its long axis is up, whatever way the base pose held it.
    const roll = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), shieldRoll(points, triangles, info.cacheId));
    shield.quaternion.premultiply(roll);
    for (const point of points) point.applyQuaternion(roll);
    const box = new THREE.Box3().setFromPoints(points);
    shield.userData.box = box;
    shield.userData.top = new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y, 0);
    shield.userData.forearmPhi = forearmPhi(shield.quaternion);
    shield.userData.gripDepth = gripDepth(points, triangles, shield.userData.forearmPhi as number);
    return shield;
}
