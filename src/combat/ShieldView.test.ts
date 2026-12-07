import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { ACROSS_PHI } from "./ShieldUp";
import { ShieldPoseName, ShieldView } from "./ShieldView";

function plate(): THREE.Group {
    const model = new THREE.Group();
    model.userData.box = new THREE.Box3(new THREE.Vector3(-0.3, -0.42, -0.03), new THREE.Vector3(0.3, 0.35, 0.03));
    model.userData.top = new THREE.Vector3(0, 0.35, 0);
    model.userData.gripDepth = 0.02;
    model.userData.forearmPhi = ACROSS_PHI;
    return model;
}

/** Hans's forearm, elbow to hand socket. */
const FOREARM = 0.231;
const IDLE = { dt: 0.05, blocking: false, engaged: false, lowered: 0, pitch: 0 };

/** The view, its arm following the target exactly (a perfect IK). */
function follow(view: ShieldView, shieldId = 1201) {
    return (mode: "first" | "third", state: typeof IDLE) => {
        view.update(shieldId, mode, true, state);
        const fist = new THREE.Vector3();
        const forearm = new THREE.Vector3();
        if (view.armTarget(fist, forearm)) view.attach(fist, forearm);
        return { fist, forearm };
    };
}

async function setup(mode: "first" | "third", blocking: boolean, engaged = false) {
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 100);
    // Where the first-person camera sits (turned with the view) and the body frame, both at the eyes.
    const viewFrame = new THREE.Group();
    const bodyFrame = new THREE.Group();
    const model = plate();
    const view = new ShieldView(camera, viewFrame, bodyFrame, async () => model, FOREARM);
    const state = { dt: 0.05, blocking, engaged, lowered: 0, pitch: 0 };
    const step = follow(view);
    step(mode, state);
    await new Promise((resolve) => setTimeout(resolve, 0));
    let arm = step(mode, state);
    for (let i = 0; i < 20; i++) arm = step(mode, state);
    camera.updateMatrixWorld(true);
    bodyFrame.updateMatrixWorld(true);
    return { camera, viewFrame, bodyFrame, model, view, state, step, arm };
}

function projectBox(view: ShieldView, camera: THREE.Camera): THREE.Vector3[] {
    camera.updateMatrixWorld(true);
    return view.worldCorners().map((corner) => corner.project(camera));
}

function holder(camera: THREE.Camera, bodyFrame: THREE.Object3D): THREE.Group {
    const parent = camera.children.find((child) => child.type === "Group") ?? bodyFrame.children.find((child) => child.type === "Group");
    if (!(parent instanceof THREE.Group)) throw new Error("shield holder was not attached");
    return parent;
}

/** The plate's top edge in world space. */
function topEdge(model: THREE.Object3D, shieldHolder: THREE.Object3D): THREE.Vector3 {
    shieldHolder.updateWorldMatrix(true, false);
    const top = (model.userData.top as THREE.Vector3).clone();
    top.z += model.userData.gripDepth as number;
    return top.applyMatrix4(shieldHolder.matrixWorld);
}


describe("shield view", () => {
    it("keeps the first-person block under the reticule while covering the lower-left view", async () => {
        const { camera, bodyFrame, model, view } = await setup("first", true);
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
        const edge = topEdge(model, holder(camera, bodyFrame)).project(camera);
        expect(edge.y).toBeGreaterThan(-0.3);
        expect(edge.y).toBeLessThan(-0.03);
        expect(view.pose).toBe("block");
    });

    it("keeps the first-person guard visible below the centre of the view", async () => {
        const { camera, view } = await setup("first", false, true);
        const ys = projectBox(view, camera).map((p) => p.y);
        expect(Math.max(...ys)).toBeLessThan(-0.3);
        expect(Math.max(...ys)).toBeGreaterThan(-1);
        expect(view.pose).toBe("guard");
    });

    it("keeps third-person poses in front of the chest and follows half the pitch only while blocking", async () => {
        const block = await setup("third", true);
        expect(block.view.worldCorners().every((corner) => corner.z < 0.171 - 0.04)).toBe(true);
        const blockHolder = holder(block.camera, block.bodyFrame);
        const facing = (shieldHolder: THREE.Object3D) =>
            new THREE.Vector3(0, 0, 1).applyQuaternion(shieldHolder.getWorldQuaternion(new THREE.Quaternion()));
        const faceBefore = facing(blockHolder);
        block.state.pitch = -0.6;
        block.step("third", block.state);
        const faceAfter = facing(blockHolder);
        // Looking down 0.6 tips the block's face down by half of that.
        expect(faceBefore.y - faceAfter.y).toBeGreaterThan(0.25);
        expect(faceBefore.y - faceAfter.y).toBeLessThan(0.34);

        const guard = await setup("third", false, true);
        expect(guard.view.worldCorners().every((corner) => corner.z < 0.171 - 0.04)).toBe(true);
        const guardHolder = holder(guard.camera, guard.bodyFrame);
        const fistBefore = guardHolder.getWorldPosition(new THREE.Vector3());
        const guardFaceBefore = facing(guardHolder);
        guard.state.pitch = -0.6;
        guard.step("third", guard.state);
        guardHolder.updateWorldMatrix(true, false);
        expect(guardHolder.getWorldPosition(new THREE.Vector3()).distanceTo(fistBefore)).toBeLessThan(1e-6);
        expect(facing(guardHolder).distanceTo(guardFaceBefore)).toBeLessThan(1e-6);
    });

    it("lays the forearm flat across the back of the plate at the handle's angle in every pose", async () => {
        const cases: [ShieldPoseName, boolean, boolean][] = [
            ["block", true, false],
            ["guard", false, true],
        ];
        const check = (view: ShieldView, camera: THREE.Camera, bodyFrame: THREE.Object3D, arm: { fist: THREE.Vector3; forearm: THREE.Vector3 }, label: string) => {
            const shieldHolder = holder(camera, bodyFrame);
            shieldHolder.updateWorldMatrix(true, false);
            const local = arm.forearm.clone().applyQuaternion(shieldHolder.getWorldQuaternion(new THREE.Quaternion()).invert());
            expect(Math.abs(local.z), label).toBeLessThan(1e-3);
            expect(Math.atan2(local.y, local.x), label).toBeCloseTo(ACROSS_PHI, 3);
            expect(shieldHolder.getWorldPosition(new THREE.Vector3()).distanceTo(arm.fist), label).toBeLessThan(1e-6);
        };
        for (const mode of ["first", "third"] as const) {
            for (const [name, blocking, engaged] of cases) {
                const { camera, bodyFrame, view, arm } = await setup(mode, blocking, engaged);
                expect(view.pose).toBe(name);
                check(view, camera, bodyFrame, arm, `${mode} ${name}`);
            }
            const rest = await relaxed(mode);
            expect(rest.view.pose).toBe("relaxed");
            check(rest.view, rest.camera, rest.bodyFrame, rest.arm, `${mode} relaxed`);
        }
    });

    it("bends the third-person arm at the elbow the pose sets, the forearm its length from it", async () => {
        const { arm } = await setup("third", false, true);
        const elbow = arm.fist.clone().addScaledVector(arm.forearm, -FOREARM);
        // Within reach of the left shoulder (upper arm 0.218).
        expect(elbow.distanceTo(new THREE.Vector3(-0.144, -0.144, 0.171))).toBeCloseTo(0.218, 3);
        // Level-ish across the body, not hanging or raised.
        expect(Math.abs(arm.forearm.y)).toBeLessThan(0.35);
    });

    it("stands the plate upright in every pose that is drawn in the view", async () => {
        for (const [mode, blocking, engaged] of [
            ["first", true, false],
            ["third", true, false],
            ["third", false, true],
        ] as const) {
            const { camera, bodyFrame } = await setup(mode, blocking, engaged);
            const up = new THREE.Vector3(0, 1, 0).applyQuaternion(holder(camera, bodyFrame).getWorldQuaternion(new THREE.Quaternion()));
            expect(up.y, `${mode} blocking ${blocking}`).toBeGreaterThan(0.95);
        }
        const rest = await relaxed("third");
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(holder(rest.camera, rest.bodyFrame).getWorldQuaternion(new THREE.Quaternion()));
        expect(up.y).toBeGreaterThan(0.95);
    });

    it("carries the shield at the body's left side with its face out, the elbow bent", async () => {
        const { camera, bodyFrame, arm } = await relaxed("third");
        const face = new THREE.Vector3(0, 0, 1).applyQuaternion(holder(camera, bodyFrame).getWorldQuaternion(new THREE.Quaternion()));
        expect(face.x).toBeLessThan(-0.9);
        // The forearm points ahead, not down: the shield stands upright beside the hip.
        expect(arm.forearm.z).toBeLessThan(-0.8);
        expect(arm.fist.x).toBeLessThan(-0.1);
    });

    it("eases the fist from the carry to the block", async () => {
        const { arm: carried, step } = await relaxed("third");
        const block = await setup("third", true);
        // Half way through the 0.12 s block blend (smoothstep of 0.5 is 0.5).
        const half = step("third", { dt: 0.06, blocking: true, engaged: false, lowered: 0, pitch: 0 });
        const middle = carried.fist.clone().lerp(block.arm.fist, 0.5);
        expect(half.fist.distanceTo(middle)).toBeLessThan(1e-3);
    });

    it("keeps the third-person shield with the body however the view turns", async () => {
        for (const [blocking, engaged] of [
            [false, false],
            [false, true],
            [true, false],
        ] as const) {
            const made = blocking || engaged ? await setup("third", blocking, engaged) : await relaxed("third");
            const before = made.arm.fist.clone();
            // The player looks 0.8 to the left without the body turning (idle, it follows past 50 degrees).
            made.viewFrame.rotation.y = 0.8;
            made.viewFrame.updateMatrixWorld(true);
            const after = made.step("third", blocking || engaged ? made.state : IDLE);
            expect(after.fist.distanceTo(before), `blocking ${blocking}, engaged ${engaged}`).toBeLessThan(1e-6);
        }
    });

    it("keeps the first-person carry at the body's side while the view turns, and the block in view", async () => {
        const rest = await relaxed("first");
        const carried = rest.arm.fist.clone();
        rest.camera.rotation.y = 0.8;
        rest.viewFrame.rotation.y = 0.8;
        rest.camera.updateMatrixWorld(true);
        rest.viewFrame.updateMatrixWorld(true);
        expect(rest.step("first", IDLE).fist.distanceTo(carried)).toBeLessThan(1e-6);

        const block = await setup("first", true);
        const inView = block.camera.worldToLocal(block.arm.fist.clone());
        block.camera.rotation.y = 0.8;
        block.viewFrame.rotation.y = 0.8;
        block.camera.updateMatrixWorld(true);
        block.viewFrame.updateMatrixWorld(true);
        const turned = block.step("first", block.state);
        expect(block.camera.worldToLocal(turned.fist.clone()).distanceTo(inView)).toBeLessThan(1e-6);
    });

    it("hides missing or invisible shields and only reports a loaded visible id", async () => {
        const camera = new THREE.PerspectiveCamera();
        const view = new ShieldView(camera, new THREE.Group(), new THREE.Group(), async () => plate(), FOREARM);
        view.update(undefined, "first", true, IDLE);
        expect(view.shownId).toBeUndefined();
        view.update(1201, "first", false, IDLE);
        expect(view.shownId).toBeUndefined();
        view.update(1201, "first", true, IDLE);
        await new Promise((resolve) => setTimeout(resolve, 0));
        view.update(1201, "first", true, IDLE);
        expect(view.shownId).toBe(1201);
        expect(view.armTarget(new THREE.Vector3(), new THREE.Vector3())).toBe(true);
        view.update(1201, "first", false, IDLE);
        expect(view.armTarget(new THREE.Vector3(), new THREE.Vector3())).toBe(false);
    });

    it("chooses guard and relaxed poses from engagement and idle time, and hands its fist to the arm", async () => {
        const { camera, bodyFrame, view, state } = await setup("third", false, true);
        expect(view.pose).toBe("guard");
        const fist = new THREE.Vector3();
        expect(view.armTarget(fist, new THREE.Vector3())).toBe(true);
        expect(fist.distanceTo(holder(camera, bodyFrame).getWorldPosition(new THREE.Vector3()))).toBeLessThan(1e-6);
        for (let i = 0; i < 43; i++) view.update(1201, "third", true, { ...state, blocking: false, engaged: false, dt: 0.05 });
        expect(view.pose).toBe("relaxed");
    });
});


/** A view that has been idle long enough to carry its shield. */
async function relaxed(mode: "first" | "third") {
    const made = await setup(mode, false, true);
    let arm = made.arm;
    for (let i = 0; i < 60; i++) arm = made.step(mode, { ...IDLE, dt: 0.05 });
    return { ...made, arm };
}
