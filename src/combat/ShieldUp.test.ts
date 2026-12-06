import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { ACROSS_PHI, FOREARM_RADIUS, forearmPhi, gripDepth, shieldRoll } from "./ShieldUp";

/** A flat plate as a grid of triangles, `halfX` by `halfY`, turned by `tilt` about the face. */
function plate(halfX: number, halfY: number, tilt = 0, flip = 1): { points: THREE.Vector3[]; triangles: number[] } {
    const points: THREE.Vector3[] = [];
    const triangles: number[] = [];
    const n = 8;
    for (let i = 0; i <= n; i++) {
        for (let j = 0; j <= n; j++) {
            const p = new THREE.Vector3(((i / n) * 2 - 1) * halfX * flip, ((j / n) * 2 - 1) * halfY, 0);
            points.push(p.applyAxisAngle(new THREE.Vector3(0, 0, 1), tilt));
        }
    }
    for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
            const a = i * (n + 1) + j;
            triangles.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
        }
    }
    return { points, triangles };
}

const deg = (radians: number) => (radians * 180) / Math.PI;

describe("shield up", () => {
    it("stands a plate lying along contract -X upright, its -X end going to the top", () => {
        const { points, triangles } = plate(0.4, 0.25);
        const roll = shieldRoll(points, triangles, 1);
        expect(deg(roll)).toBeCloseTo(-90, 0);
        const end = new THREE.Vector3(-0.4, 0, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), roll);
        expect(end.y).toBeCloseTo(0.4, 5);
    });

    it("sends the -X end to the top even when the plate is mirrored", () => {
        // The long axis is symmetric, so the rule only depends on the axis, not which end is wide.
        const mirrored = plate(0.4, 0.25, 0, -1);
        const roll = shieldRoll(mirrored.points, mirrored.triangles, 1);
        const end = new THREE.Vector3(-0.4, 0, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), roll);
        expect(end.y).toBeCloseTo(0.4, 5);
    });

    it("keeps a square plate as it is", () => {
        const square = plate(0.3, 0.3);
        expect(shieldRoll(square.points, square.triangles, 1)).toBe(0);
    });

    it("keeps a plate that is already long along +Y upright", () => {
        const tall = plate(0.25, 0.4);
        expect(Math.abs(deg(shieldRoll(tall.points, tall.triangles, 1)))).toBeLessThan(1e-6);
    });

    it("straightens a plate tilted 12 degrees off the -X axis", () => {
        const tilt = (12 * Math.PI) / 180;
        const { points, triangles } = plate(0.4, 0.25, tilt);
        const roll = shieldRoll(points, triangles, 1);
        const turned = points.map((p) => p.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), roll));
        const spreadY = Math.max(...turned.map((p) => p.y)) - Math.min(...turned.map((p) => p.y));
        const spreadX = Math.max(...turned.map((p) => p.x)) - Math.min(...turned.map((p) => p.x));
        expect(spreadY).toBeGreaterThan(spreadX);
        const axis = new THREE.Vector3(-1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), tilt + roll);
        expect(deg(Math.atan2(axis.x, axis.y))).toBeCloseTo(0, 0);
    });

    it("is not tipped by a pattern that crowds vertices into one corner", () => {
        const { points, triangles } = plate(0.25, 0.4);
        // A painted patch: many tiny triangles near one corner.
        for (let k = 0; k < 200; k++) {
            const base = points.length;
            const x = 0.15 + (k % 10) * 0.005;
            const y = 0.25 + Math.floor(k / 10) * 0.005;
            points.push(new THREE.Vector3(x, y, 0.001), new THREE.Vector3(x + 0.004, y, 0.001), new THREE.Vector3(x, y + 0.004, 0.001));
            triangles.push(base, base + 1, base + 2);
        }
        expect(Math.abs(deg(shieldRoll(points, triangles, 1)))).toBeLessThan(1);
    });

    it("keeps a model's own forearm angle when it lies across the plate", () => {
        // The base pose's forearm (down) turned to lie 10 degrees off ACROSS_PHI in the plate.
        const own = ACROSS_PHI + (10 * Math.PI) / 180;
        const orientation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(Math.cos(own), Math.sin(own), 0));
        expect(forearmPhi(orientation)).toBeCloseTo(own, 6);
    });

    it("holds a shield whose handle runs up and down across it instead", () => {
        // Seed orientation of a round plate: the forearm runs down the plate (-90 degrees).
        expect(forearmPhi(new THREE.Quaternion())).toBeCloseTo(ACROSS_PHI, 6);
    });

    it("pushes the plate out only where its face would leave the forearm showing", () => {
        const phi = Math.PI; // the forearm runs from +X (elbow) to the grip
        // A thin plate whose face is 0.02 out along the forearm and far out elsewhere.
        const points = [
            new THREE.Vector3(0, -0.1, 0.02),
            new THREE.Vector3(0.4, -0.1, 0.02),
            new THREE.Vector3(0.4, 0.1, 0.02),
            new THREE.Vector3(0, 0.1, 0.02),
            // Behind it, a strap the forearm passes through: does not count.
            new THREE.Vector3(0.1, -0.05, -0.05),
            new THREE.Vector3(0.2, -0.05, -0.05),
            new THREE.Vector3(0.2, 0.05, -0.05),
        ];
        const triangles = [0, 1, 2, 0, 2, 3, 4, 5, 6];
        expect(gripDepth(points, triangles, phi)).toBeCloseTo(FOREARM_RADIUS - 0.02, 6);
        const clear = points.map((p, i) => (i < 4 ? p.clone().setZ(0.2) : p));
        expect(gripDepth(clear, triangles, phi)).toBe(0);
    });
});
