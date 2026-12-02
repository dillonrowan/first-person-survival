import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { ShieldView } from "./ShieldView";

function plate(): THREE.Group {
    const model = new THREE.Group();
    model.userData.box = new THREE.Box3(new THREE.Vector3(-0.3, -0.42, -0.03), new THREE.Vector3(0.3, 0.35, 0.03));
    model.userData.top = new THREE.Vector3(0, 0.35, 0);
    return model;
}

async function setup(mode: "first" | "third", blocking: boolean, engaged = false) {
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 100);
    const bodyAim = new THREE.Group();
    const model = plate();
    const view = new ShieldView(camera, bodyAim, async () => model);
    const state = { dt: 0.05, blocking, engaged, lowered: 0 };
    view.update(1201, mode, true, state);
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 20; i++) view.update(1201, mode, true, state);
    camera.updateMatrixWorld(true);
    bodyAim.updateMatrixWorld(true);
    return { camera, bodyAim, model, view, state };
}

function projectBox(view: ShieldView, camera: THREE.Camera): THREE.Vector3[] {
    camera.updateMatrixWorld(true);
    return view.worldCorners().map((corner) => corner.project(camera));
}

function holder(camera: THREE.Camera, bodyAim: THREE.Object3D): THREE.Group {
    const parent = camera.children.find((child) => child.type === "Group") ?? bodyAim.children.find((child) => child.type === "Group");
    if (!(parent instanceof THREE.Group)) throw new Error("shield holder was not attached");
    return parent;
}

describe("shield view", () => {
    it("keeps the first-person block under the reticule while covering the lower-left view", async () => {
        const { camera, bodyAim, model, view } = await setup("first", true);
        const corners = projectBox(view, camera);
        const xs = corners.map((p) => p.x);
        const ys = corners.map((p) => p.y);
        const left = Math.max(-0.6, Math.min(...xs));
        const right = Math.min(0, Math.max(...xs));
        const bottom = Math.max(-1, Math.min(...ys));
        const top = Math.min(-0.1, Math.max(...ys));
        const covered = Math.max(0, right - left) * Math.max(0, top - bottom);
        expect(covered / (0.6 * 0.9)).toBeGreaterThanOrEqual(0.3);

        const box = new THREE.Box2(
            new THREE.Vector2(Math.min(...xs), Math.min(...ys)),
            new THREE.Vector2(Math.max(...xs), Math.max(...ys)),
        );
        expect(box.containsPoint(new THREE.Vector2(0, 0.05))).toBe(false);
        const shieldHolder = holder(camera, bodyAim);
        const topEdge = (model.userData.top as THREE.Vector3).clone().applyMatrix4(shieldHolder.matrixWorld).project(camera);
        expect(topEdge.y).toBeGreaterThan(-0.3);
        expect(topEdge.y).toBeLessThan(-0.03);
        expect(view.pose).toBe("block");
    });

    it("keeps the first-person guard visible below the centre of the view", async () => {
        const { camera, bodyAim, view } = await setup("first", false, true);
        const ys = projectBox(view, camera).map((p) => p.y);
        expect(Math.max(...ys)).toBeLessThan(-0.3);
        expect(Math.max(...ys)).toBeGreaterThan(-1);
        expect(view.pose).toBe("guard");
    });

    it("keeps third-person poses in front of the chest and follows half the pitch only while blocking", async () => {
        const block = await setup("third", true);
        expect(block.view.worldCorners().every((corner) => corner.z < -0.2)).toBe(true);
        const blockHolder = holder(block.camera, block.bodyAim);
        const topBefore = (block.model.userData.top as THREE.Vector3).clone().applyMatrix4(blockHolder.matrixWorld).y;
        block.bodyAim.rotation.x = -0.6;
        block.bodyAim.updateMatrixWorld(true);
        block.view.update(1201, "third", true, block.state);
        blockHolder.updateWorldMatrix(true, false);
        const topAfter = (block.model.userData.top as THREE.Vector3).clone().applyMatrix4(blockHolder.matrixWorld).y;
        expect(topBefore - topAfter).toBeGreaterThan(0.05);

        const guard = await setup("third", false, true);
        expect(guard.view.worldCorners().every((corner) => corner.z < 0)).toBe(true);
        const guardHolder = holder(guard.camera, guard.bodyAim);
        const guardPosition = guardHolder.getWorldPosition(new THREE.Vector3());
        guard.bodyAim.rotation.x = -0.6;
        guard.bodyAim.updateMatrixWorld(true);
        guard.view.update(1201, "third", true, guard.state);
        guardHolder.updateWorldMatrix(true, false);
        expect(guardHolder.getWorldPosition(new THREE.Vector3()).distanceTo(guardPosition)).toBeLessThan(1e-6);
    });

    it("hides missing or invisible shields and only reports a loaded visible id", async () => {
        const camera = new THREE.PerspectiveCamera();
        const bodyAim = new THREE.Group();
        const view = new ShieldView(camera, bodyAim, async () => plate());
        view.update(undefined, "first", true, { dt: 0.05, blocking: false, engaged: false, lowered: 0 });
        expect(view.shownId).toBeUndefined();
        view.update(1201, "first", false, { dt: 0.05, blocking: false, engaged: false, lowered: 0 });
        expect(view.shownId).toBeUndefined();
        view.update(1201, "first", true, { dt: 0.05, blocking: false, engaged: false, lowered: 0 });
        await new Promise((resolve) => setTimeout(resolve, 0));
        view.update(1201, "first", true, { dt: 0.05, blocking: false, engaged: false, lowered: 0 });
        expect(view.shownId).toBe(1201);
    });

    it("chooses guard and relaxed poses from engagement and idle time, and exposes the world grip", async () => {
        const { camera, bodyAim, view, state } = await setup("third", false, true);
        expect(view.pose).toBe("guard");
        const shieldHolder = holder(camera, bodyAim);
        expect(view.gripPoint(new THREE.Vector3())?.distanceTo(shieldHolder.getWorldPosition(new THREE.Vector3()))).toBeLessThan(1e-6);
        for (let i = 0; i < 43; i++) view.update(1201, "third", true, { ...state, blocking: false, engaged: false, dt: 0.05 });
        expect(view.pose).toBe("relaxed");
    });
});
