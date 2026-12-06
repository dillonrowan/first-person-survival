import * as THREE from "three";
import { describe, expect, it } from "vitest";

import type { CacheShieldInfo } from "../world/CacheShieldFormat";
import type { NpcMeshData, NpcModelData } from "../world/NpcFormat";
import { cacheShieldOrientation, createCacheShieldModel } from "./CacheShieldModel";

const INFO: CacheShieldInfo = {
    id: "cache-1201",
    cacheId: 1201,
    name: "Rune kiteshield",
    file: "cache-shields/1201.bin",
    grip: [32, -95, -4],
    face: [1, 0, 0],
    up: [0, -1, 0],
};

function mesh(positions: number[], indices: number[]): NpcMeshData {
    const vertexCount = positions.length / 4;
    return {
        positions: new Int16Array(positions),
        colors: new Uint8Array(vertexCount * 4),
        uvs: new Int16Array(vertexCount * 2),
        sources: new Uint16Array(vertexCount),
        indices: new Uint32Array(indices),
    };
}

function modelData(): NpcModelData {
    return {
        vertexCount: 4,
        bounds: new Float32Array([0, 0, 0, 1]),
        opaque: mesh([40, -140, -30, 0, 40, -140, 30, 0, 40, -60, 30, 0, 40, -60, -30, 0], [0, 1, 2, 0, 2, 3]),
        transparent: mesh([], []),
    };
}

describe("cache shield model", () => {
    it("turns the measured face and top into the view-model contract axes", () => {
        const q = cacheShieldOrientation(INFO);
        expect(new THREE.Vector3(1, 0, 0).applyQuaternion(q).distanceTo(new THREE.Vector3(0, 0, 1))).toBeLessThan(1e-6);
        expect(new THREE.Vector3(0, 1, 0).applyQuaternion(q).distanceTo(new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-6);
    });

    it("stores its grip-relative bounds and top edge in contract space", () => {
        const shield = createCacheShieldModel(INFO, modelData(), {
            opaque: new THREE.MeshBasicMaterial(),
            transparent: new THREE.MeshBasicMaterial({ transparent: true }),
        });
        const box = shield.userData.box as THREE.Box3;
        const top = shield.userData.top as THREE.Vector3;
        expect(shield.name).toBe("shield_cache-1201");
        expect(box.getCenter(new THREE.Vector3()).y).toBeCloseTo(5 / 128);
        expect(top.x).toBeCloseTo((box.min.x + box.max.x) / 2);
        expect(top.y).toBeCloseTo(box.max.y);
        expect(top.z).toBe(0);
    });
    it("records the forearm's angle in the plate and how far the plate sits out from the fist", () => {
        const shield = createCacheShieldModel(INFO, modelData(), {
            opaque: new THREE.MeshBasicMaterial(),
            transparent: new THREE.MeshBasicMaterial({ transparent: true }),
        });
        expect(Number.isFinite(shield.userData.forearmPhi)).toBe(true);
        expect(shield.userData.gripDepth).toBeGreaterThanOrEqual(0);
    });

    it("stands a plate that lies along RS z upright", () => {
        const data = modelData();
        // RS y is up in the cache (negative y above the grip); this plate is wide in z and short in y.
        data.opaque = mesh([40, -100, -60, 0, 40, -100, 60, 0, 40, -80, 60, 0, 40, -80, -60, 0], [0, 1, 2, 0, 2, 3]);
        const shield = createCacheShieldModel({ ...INFO, face: [1, 0, 0], up: [0, -1, 0] }, data, {
            opaque: new THREE.MeshBasicMaterial(),
            transparent: new THREE.MeshBasicMaterial({ transparent: true }),
        });
        const box = shield.userData.box as THREE.Box3;
        expect(box.max.y - box.min.y).toBeGreaterThan(box.max.x - box.min.x);
    });
});
