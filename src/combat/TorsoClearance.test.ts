import * as THREE from "three";
import { describe, expect, it } from "vitest";

import {
    clearWeapon,
    EYE_CLEARANCE,
    eyeClearance,
    GRIP_ZONE,
    HELD_FOLLOW_BELOW,
    HELD_PITCH_MIN,
    heldPitch,
    heldPoints,
    TORSO,
    TORSO_CLEARANCE,
    torsoClearance,
    torsoPush,
} from "./TorsoClearance";

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe("torsoPush", () => {
    it("leaves points ahead of the chest, beside it and above it alone", () => {
        expect(torsoPush([v(0, -0.3, -0.2)])).toBe(0);
        expect(torsoPush([v(0.3, -0.3, 0.2)])).toBe(0);
        expect(torsoPush([v(0, 0.2, 0.2)])).toBe(0);
    });

    it("moves a point in the chest to the clearance ahead of its front", () => {
        expect(torsoPush([v(0, -0.3, 0.15)])).toBeCloseTo(0.15 - (TORSO.front - TORSO_CLEARANCE));
    });

    it("brings a point behind the body round to the front", () => {
        expect(torsoPush([v(0, -0.4, 0.6)])).toBeCloseTo(0.6 - (TORSO.front - TORSO_CLEARANCE));
    });

    it("fades out beside the torso rather than snapping off", () => {
        const at = (x: number) => torsoPush([v(x, -0.3, 0.15)]);
        const edge = at(TORSO.halfWidth);
        expect(at(TORSO.halfWidth + 0.001)).toBeGreaterThan(edge - 0.01);
        expect(at(TORSO.halfWidth + 0.05)).toBe(0);
    });
});

describe("heldPoints", () => {
    it("samples a broad face inside, not only at its corners", () => {
        const geometry = new THREE.BufferGeometry().setFromPoints([v(0, 0, 0), v(0.6, 0, 0), v(0, 0.6, 0)]);
        const model = new THREE.Group().add(new THREE.Mesh(geometry));
        const points = heldPoints(model);
        expect(points.length).toBeGreaterThan(20);
        expect(points.some((p) => Math.abs(p.x - 0.2) < 0.03 && Math.abs(p.y - 0.2) < 0.03)).toBe(true);
        expect(heldPoints(model)).toBe(points);
    });
});

describe("torsoClearance", () => {
    it("moves an item level and ahead of the body when the view looks down", () => {
        const body = new THREE.Group();
        const view = new THREE.Group();
        view.rotation.set(-1.4, 0, 0, "YXZ");
        // Low in the view looking down: behind the eyes, in the chest.
        const inChest = v(0, -0.15, 0.3).applyEuler(new THREE.Euler(1.4, 0, 0, "YXZ"));
        const shift = torsoClearance([inChest], view, body, new THREE.Vector3());
        view.updateMatrixWorld(true);
        const before = inChest.clone().applyMatrix4(view.matrixWorld);
        const after = inChest.clone().add(shift).applyMatrix4(view.matrixWorld);
        expect(after.y).toBeCloseTo(before.y);
        expect(after.x).toBeCloseTo(before.x);
        expect(after.z).toBeCloseTo(TORSO.front - TORSO_CLEARANCE);
    });
});

describe("heldPitch", () => {
    it("follows the view fully down to HELD_PITCH_MIN, then only a share of the rest", () => {
        expect(heldPitch(0.3)).toBe(0.3);
        expect(heldPitch(HELD_PITCH_MIN)).toBe(HELD_PITCH_MIN);
        expect(heldPitch(HELD_PITCH_MIN - 0.5)).toBeCloseTo(HELD_PITCH_MIN - 0.5 * HELD_FOLLOW_BELOW);
    });
});

/** Where `points` end up after a tilt about `grip` and then a move. */
const placed = (points: THREE.Vector3[], grip: THREE.Vector3, shift: THREE.Vector3, tilt: THREE.Quaternion) =>
    points.map((p) => p.clone().sub(grip).applyQuaternion(tilt).add(grip).add(shift));
const nearest = (points: THREE.Vector3[]) => Math.min(...points.map((p) => p.length()));
const IDENTITY = new THREE.Quaternion();

describe("eyeClearance", () => {
    it("leaves an item clear of the eyes alone", () => {
        const shift = new THREE.Vector3();
        const tilt = new THREE.Quaternion();
        eyeClearance([v(0.2, -0.2, -0.4), v(0.2, 0, -0.5)], v(0.2, -0.2, -0.4), shift, tilt);
        expect(shift.length()).toBe(0);
        expect(tilt.equals(IDENTITY)).toBe(true);
    });

    it("moves a short item by the face out whole", () => {
        const grip = v(0.1, -0.1, -0.12);
        const points = [grip, v(0.1, -0.05, -0.15)];
        const shift = new THREE.Vector3();
        const tilt = new THREE.Quaternion();
        eyeClearance(points, grip, shift, tilt);
        expect(tilt.equals(IDENTITY)).toBe(true);
        expect(nearest(placed(points, grip, shift, tilt))).toBeGreaterThanOrEqual(EYE_CLEARANCE - 1e-3);
    });

    it("tilts a long item's far end off the eyes about the grip, moving the grip only so far", () => {
        // A big axe drawn back: the grip out by the shoulder, the head beside the eyes.
        const grip = v(0.3, -0.25, -0.2);
        const points = [grip, v(0.2, 0, -0.1), v(0.12, 0.08, -0.06)];
        const shift = new THREE.Vector3();
        const tilt = new THREE.Quaternion();
        eyeClearance(points, grip, shift, tilt);
        expect(tilt.equals(IDENTITY)).toBe(false);
        expect(shift.length()).toBeLessThanOrEqual(0.18 + 1e-6);
        expect(nearest(placed(points, grip, shift, tilt))).toBeGreaterThanOrEqual(EYE_CLEARANCE - 1e-3);
    });
});

describe("clearWeapon", () => {
    const body = new THREE.Group();
    const view = new THREE.Group();

    it("leaves a weapon ahead of the body alone", () => {
        const shift = new THREE.Vector3();
        const tilt = new THREE.Quaternion();
        clearWeapon([v(0.2, -0.3, -0.4), v(0.2, 0.1, -0.5)], v(0.2, -0.3, -0.4), view, body, shift, tilt);
        expect(shift.length()).toBe(0);
        expect(tilt.equals(IDENTITY)).toBe(true);
    });

    it("tilts a long weapon's butt out of the legs about the grip, without moving it", () => {
        // A polearm held ahead of the chest, its butt back in the thighs.
        const grip = v(0.05, -0.4, -0.25);
        const points = [grip, v(0.05, -0.2, -0.45), v(0.05, -0.9, 0.1)];
        expect(points[2].distanceTo(grip)).toBeGreaterThan(GRIP_ZONE);
        const shift = new THREE.Vector3();
        const tilt = new THREE.Quaternion();
        clearWeapon(points, grip, view, body, shift, tilt);
        expect(shift.length()).toBeCloseTo(0);
        expect(tilt.equals(IDENTITY)).toBe(false);
        expect(torsoPush(placed(points, grip, shift, tilt))).toBeCloseTo(0, 3);
    });

    it("moves a grip in the chest ahead of it", () => {
        const grip = v(0, -0.3, 0.05);
        const shift = new THREE.Vector3();
        const tilt = new THREE.Quaternion();
        clearWeapon([grip], grip, view, body, shift, tilt);
        expect(grip.clone().add(shift).z).toBeCloseTo(TORSO.front - TORSO_CLEARANCE);
    });
});
