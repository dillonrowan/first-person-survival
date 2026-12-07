import * as THREE from "three";

import {
    CLASH_DECAY,
    CLASH_KNOCK,
    CLASH_RATTLE,
    CLASH_TWIST,
    LOWER_DROP,
    RELAX_AFTER,
    RELAX_BLEND,
} from "./WeaponView";
import { ACROSS_PHI } from "./ShieldUp";
import { heldPitch, heldPoints, torsoClearance } from "./TorsoClearance";

export type ShieldPoseName = "block" | "guard" | "relaxed";

/** Where the fist is, which way the forearm points and which way the plate faces, in the holder's parent's space. */
type ArmTarget = { fist: THREE.Vector3; forearm: THREE.Vector3; face: THREE.Vector3; phi: number };
type ShieldPose = {
    /**
     * What `at` places: the plate's top edge (userData.top; the forearm then follows from an upright
     * plate), or the elbow (the forearm then points along `forearm` and the plate rolls to fit it).
     */
    anchor: "top" | "elbow";
    at: THREE.Vector3;
    /** The outer face wanted before it is laid square to the forearm. */
    face: THREE.Vector3;
    /** Elbow to fist, for an elbow anchor. */
    forearm?: THREE.Vector3;
    /** Share of the view pitch followed. */
    follow: number;
    /**
     * First person: "body" lays the pose out in the body frame (Avatar.bodyFrame), as third person does,
     * so the carried shield stays at the body's side however the view turns; otherwise it is laid out in
     * the camera, in view.
     */
    frame?: "body";
};

const SHIELD_BLEND = 0.12;
const UP = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** `length` along `direction` (normalized) from the left shoulder of the player body, in the view frame. */
const fromShoulder = (direction: THREE.Vector3, length: number) => v(-0.144, -0.144, 0.171).addScaledVector(direction.normalize(), length);

/**
 * The fist always sits in the shield's handle and the forearm crosses the back of the plate at the angle
 * the handle is made for (userData.forearmPhi), so a shield stands upright when the forearm is about
 * level, as a person holds one. The poses' forearms are for a handle straight across (ACROSS_PHI); each
 * shield turns the forearm by its own handle's difference, so every shield stands alike.
 *
 * First-person block and guard place the plate's top edge in the view (they cover the lower left of it,
 * as the view tests require) and stand it upright; the arm is posed to meet it. Third person and the
 * relaxed carry place the elbow of the player body (Hans: left shoulder (-0.144, -0.144, 0.171) in the
 * view frame, upper arm 0.218) and point the forearm, laid out in Blender (tools/blender/shield_hold.py):
 * - relaxed: the upper arm hangs at the side, a little back, the elbow bent so the forearm points ahead
 *   and 20 degrees down, the shield on its outside beside the hip, face out: carried, its top tipped a
 *   little forward;
 * - guard: the elbow out and forward, the forearm level across the belly (12 degrees down to the fist,
 *   which stands a kite upright), the shield ahead and to the left;
 * - block: the upper arm reaching ahead and out, the forearm level straight across the chest, the
 *   shield square to the front with its top at the eyes, as far out as the arm allows, covering the left
 *   side and the middle while the weapon is drawn back at the right side (BodySwings.shieldBlockPose).
 */
export const POSES: Record<ShieldPoseName, Record<"first" | "third", ShieldPose>> = {
    block: {
        first: { anchor: "top", at: v(-0.14, -0.044, -0.42), face: v(0.12, 0, -0.99), follow: 1 },
        third: {
            anchor: "elbow",
            at: fromShoulder(v(-0.35, -0.3, -0.89), 0.218),
            face: v(0.05, 0, -1),
            forearm: v(0.978, -0.208, 0),
            follow: 0.5,
        },
    },
    guard: {
        first: { anchor: "top", at: v(-0.36, -0.26, -0.4), face: v(-0.45, 0, -0.89), follow: 1 },
        third: {
            anchor: "elbow",
            at: fromShoulder(v(-0.25, -0.85, -0.45), 0.218),
            face: v(-0.45, 0, -0.89),
            forearm: v(0.873, -0.208, -0.441),
            follow: 0,
        },
    },
    relaxed: {
        first: {
            frame: "body",
            anchor: "elbow",
            at: fromShoulder(v(-0.12, -1, 0.2), 0.218),
            face: v(-1, 0, 0),
            forearm: v(0, -0.342, -0.94),
            follow: 0,
        },
        third: {
            anchor: "elbow",
            at: fromShoulder(v(-0.12, -1, 0.2), 0.218),
            face: v(-1, 0, 0),
            forearm: v(0, -0.342, -0.94),
            follow: 0,
        },
    },
};

const smooth = (t: number) => t * t * (3 - 2 * t);
const wrap = (angle: number) => THREE.MathUtils.euclideanModulo(angle + Math.PI, Math.PI * 2) - Math.PI;

/** The plate's basis (side, up, face), the face laid square to the forearm and the forearm at `phi` in the plate's axes. */
function plateBasis(forearm: THREE.Vector3, face: THREE.Vector3, phi: number, previous: THREE.Vector3): THREE.Quaternion {
    const f = forearm.clone().normalize();
    const n = face.clone();
    if (Math.abs(n.dot(f)) > 0.98) n.copy(previous);
    const z = n.addScaledVector(f, -n.dot(f)).normalize();
    const g = new THREE.Vector3().crossVectors(z, f);
    const cos = Math.cos(phi);
    const sin = Math.sin(phi);
    const side = f.clone().multiplyScalar(cos).addScaledVector(g, -sin);
    const up = f.clone().multiplyScalar(sin).addScaledVector(g, cos);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, z));
}

function orientation(upInput: THREE.Vector3, faceInput: THREE.Vector3): THREE.Quaternion {
    const face = faceInput.clone().normalize();
    const up = upInput.clone().addScaledVector(face, -upInput.dot(face)).normalize();
    const side = new THREE.Vector3().crossVectors(up, face);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, face));
}

/** How far the plate sits out from the fist (ShieldUp.gripDepth). */
const depthOf = (model: THREE.Object3D) => (model.userData.gripDepth as number | undefined) ?? 0;

/** The shield model's forearm angle in its plate (ShieldUp.forearmPhi). */
export function modelPhi(model: THREE.Object3D): number {
    return (model.userData.forearmPhi as number | undefined) ?? ACROSS_PHI;
}

function poseTarget(
    model: THREE.Object3D,
    name: ShieldPoseName,
    mode: "first" | "third",
    pitch: number,
    lowered: number,
    forearmLength: number,
    /** First person, for a body-frame pose: the body frame's space to the camera's (through Avatar.viewFrame). */
    bodyToCamera: THREE.Matrix4,
): ArmTarget {
    const pose = POSES[name][mode];
    const phi = modelPhi(model);
    let plate: THREE.Quaternion;
    let forearm: THREE.Vector3;
    if (pose.forearm) {
        // The pose's forearm is laid out for a handle straight across (ACROSS_PHI). A handle at another
        // angle turns the forearm about the face by the difference, so the fist stays in the handle and
        // the plate stands as upright as a kite's: the fist a little higher or lower, not the shield tipped.
        const face = pose.face.clone().normalize();
        forearm = pose.forearm.clone().normalize();
        forearm.applyAxisAngle(face.addScaledVector(forearm, -face.dot(forearm)).normalize(), phi - ACROSS_PHI);
        plate = plateBasis(forearm, pose.face, phi, pose.face);
    } else {
        // An upright plate facing `face`; the forearm crosses it at the handle's angle.
        plate = orientation(UP, pose.face);
        forearm = v(Math.cos(phi), Math.sin(phi), 0).applyQuaternion(plate);
    }
    const face = v(0, 0, 1).applyQuaternion(plate);
    const fist =
        pose.anchor === "elbow"
            ? pose.at.clone().addScaledVector(forearm, forearmLength)
            : pose.at.clone().sub(v(0, 0, depthOf(model)).add(model.userData.top as THREE.Vector3).applyQuaternion(plate));
    // `follow` of the view's pitch: the first-person camera already has all of it, the body frame none.
    // In the camera, looking far down, the shield stays out in front of the chest (heldPitch).
    const inCamera = mode === "first" && pose.frame !== "body";
    const turn = inCamera ? heldPitch(pitch) * pose.follow - pitch : pitch * pose.follow;
    if (turn !== 0) {
        const correction = new THREE.Quaternion().setFromAxisAngle(AXIS_X, turn);
        fist.applyQuaternion(correction);
        forearm.applyQuaternion(correction);
        face.applyQuaternion(correction);
    }
    fist.y -= LOWER_DROP * lowered;
    if (mode === "first" && !inCamera) {
        const turnTo = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(bodyToCamera));
        fist.applyMatrix4(bodyToCamera);
        forearm.applyQuaternion(turnTo);
        face.applyQuaternion(turnTo);
    }
    return { fist, forearm: forearm.normalize(), face, phi };
}

function blended(from: ArmTarget, to: ArmTarget, weight: number): ArmTarget {
    return {
        fist: from.fist.clone().lerp(to.fist, weight),
        forearm: from.forearm.clone().lerp(to.forearm, weight).normalize(),
        face: from.face.clone().lerp(to.face, weight).normalize(),
        phi: from.phi + wrap(to.phi - from.phi) * weight,
    };
}

function corners(box: THREE.Box3): THREE.Vector3[] {
    const { min, max } = box;
    return [
        new THREE.Vector3(min.x, min.y, min.z),
        new THREE.Vector3(min.x, min.y, max.z),
        new THREE.Vector3(min.x, max.y, min.z),
        new THREE.Vector3(min.x, max.y, max.z),
        new THREE.Vector3(max.x, min.y, min.z),
        new THREE.Vector3(max.x, min.y, max.z),
        new THREE.Vector3(max.x, max.y, min.z),
        new THREE.Vector3(max.x, max.y, max.z),
    ];
}

/**
 * Poses a worn shield on the left forearm in first and third person. `update` chooses an arm target
 * per pose (where the fist goes and which way the forearm and the plate point); `armTarget` hands it
 * to the avatar, and once the arm is posed `attach` lays the plate along the actual forearm: the fist
 * in the shield's handle and the forearm across the back of the plate at the handle's angle, so the
 * shield can neither float off the arm nor be pierced by it.
 */
export class ShieldView {
    private readonly holder = new THREE.Group();
    private readonly models = new Map<number, THREE.Object3D>();
    private readonly loading = new Set<number>();
    private readonly failed = new Set<number>();
    private current: THREE.Object3D | undefined;
    private currentId: number | undefined;
    private mode: "first" | "third" | undefined;
    private poseName: ShieldPoseName = "guard";
    private idleFor = 0;
    private clashing = 0;
    private clock = 0;
    private target: ArmTarget | undefined;
    private blendFrom: ArmTarget | undefined;
    private blendTime = 0;
    private blendLength = SHIELD_BLEND;
    /** The last plate face used, for when the wanted face lies along the forearm. */
    private readonly lastFace = new THREE.Vector3(0, 0, -1);
    /** First person: how far the fist moves ahead to keep the plate out of the torso (TorsoClearance), in the camera. */
    private readonly clear = new THREE.Vector3();

    constructor(
        private readonly camera: THREE.Camera,
        /** Where the first-person camera sits, turned with the view: Avatar.viewFrame. */
        private readonly viewFrame: THREE.Object3D,
        /** Third-person parent: Avatar.bodyFrame, which faces the body's way, not the view's. */
        private readonly bodyFrame: THREE.Object3D,
        private readonly loadModel: (cacheId: number) => Promise<THREE.Object3D> | undefined,
        /** The body's forearm, elbow joint to hand socket (Avatar.leftForearmLength), for elbow-anchored poses. */
        private readonly forearmLength: number,
    ) {
        this.holder.rotation.order = "YXZ";
        camera.add(this.holder);
        this.holder.visible = false;
    }

    get shownId(): number | undefined {
        return this.holder.visible && this.current ? this.currentId : undefined;
    }

    get pose(): ShieldPoseName {
        return this.poseName;
    }

    private requestModel(id: number): void {
        if (this.models.has(id) || this.loading.has(id) || this.failed.has(id)) return;
        const promise = this.loadModel(id);
        if (!promise) return;
        this.loading.add(id);
        void promise
            .then((model) => {
                if (!(model.userData.box instanceof THREE.Box3) || !(model.userData.top instanceof THREE.Vector3)) {
                    throw new Error(`Shield model ${id} is missing its contract bounds`);
                }
                this.models.set(id, model);
            })
            .catch((error: unknown) => {
                this.failed.add(id);
                console.warn(`Shield model ${id} could not be loaded`, error);
            })
            .finally(() => this.loading.delete(id));
    }

    update(
        shieldId: number | undefined,
        mode: "first" | "third",
        visible: boolean,
        /** `pitch`: the view's (radians, + up); the first-person camera has it, the body frame does not. */
        state: { dt: number; blocking: boolean; engaged: boolean; lowered: number; pitch: number },
    ): void {
        const dt = Math.max(0, state.dt);
        this.clock += dt;
        this.idleFor = state.blocking || state.engaged ? 0 : this.idleFor + dt;
        const nextPose: ShieldPoseName = state.blocking ? "block" : state.engaged || this.idleFor < RELAX_AFTER ? "guard" : "relaxed";
        const previousPose = this.poseName;
        const poseChanged = nextPose !== this.poseName;
        const modeChanged = mode !== this.mode;
        if (poseChanged) {
            this.poseName = nextPose;
            this.blendFrom = this.target && {
                fist: this.target.fist.clone(),
                forearm: this.target.forearm.clone(),
                face: this.target.face.clone(),
                phi: this.target.phi,
            };
            this.blendTime = 0;
            this.blendLength = nextPose === "block" || previousPose === "block" ? SHIELD_BLEND : RELAX_BLEND;
        }
        this.mode = mode;

        if (this.currentId !== shieldId) {
            if (this.current) this.holder.remove(this.current);
            this.current = undefined;
            this.currentId = shieldId;
            this.blendFrom = undefined;
        }
        if (shieldId === undefined || !visible) {
            this.holder.visible = false;
            return;
        }
        this.requestModel(shieldId);
        const model = this.models.get(shieldId);
        if (!model) {
            this.holder.visible = false;
            return;
        }
        this.current = model;
        if (model.parent !== this.holder) this.holder.add(model);
        // The plate sits out from the fist far enough that its back clears the forearm.
        model.position.set(0, 0, depthOf(model));
        this.holder.visible = true;

        const parent = mode === "first" ? this.camera : this.bodyFrame;
        if (this.holder.parent !== parent) parent.add(this.holder);
        this.viewFrame.updateWorldMatrix(true, false);
        this.bodyFrame.updateWorldMatrix(true, false);
        const bodyToCamera = this.viewFrame.matrixWorld.clone().invert().multiply(this.bodyFrame.matrixWorld);
        const goal = poseTarget(model, this.poseName, mode, state.pitch, state.lowered, this.forearmLength, bodyToCamera);
        if (modeChanged || !this.blendFrom) {
            this.target = goal;
            this.blendFrom = undefined;
        } else {
            this.blendTime = Math.min(this.blendLength, this.blendTime + dt);
            this.target = blended(this.blendFrom, goal, smooth(this.blendTime / this.blendLength));
            if (this.blendTime >= this.blendLength) this.blendFrom = undefined;
        }
        this.clear.set(0, 0, 0);
        if (mode === "first" && state.lowered < 1) {
            // Looking down, a plate posed in the view swings back into the torso: the fist (and so the
            // arm and the plate) moves ahead of the body instead, less as the shield is put away.
            const target = this.target;
            model.updateMatrix();
            const toView = new THREE.Matrix4()
                .compose(target.fist, plateBasis(target.forearm, target.face, target.phi, this.lastFace), new THREE.Vector3(1, 1, 1))
                .multiply(model.matrix);
            const points = heldPoints(model).map((p) => p.clone().applyMatrix4(toView));
            torsoClearance(points, this.viewFrame, this.bodyFrame, this.clear).multiplyScalar(1 - state.lowered);
        }
        // A clash rattles the plate (in `attach`) and dies away.
        this.clashing = this.clashing > 1e-3 ? this.clashing * Math.exp(-CLASH_DECAY * dt) : 0;
    }

    /**
     * Where the shield wants the left fist and which way the forearm should point, in world space: the
     * avatar poses its arm to these, then `attach` lays the plate along the arm as posed. False when
     * no shield is drawn.
     */
    armTarget(outFist: THREE.Vector3, outForearm: THREE.Vector3): boolean {
        const parent = this.holder.parent;
        if (!this.holder.visible || !this.target || !parent) return false;
        parent.updateWorldMatrix(true, false);
        outFist.copy(this.target.fist).add(this.clear).applyMatrix4(parent.matrixWorld);
        outForearm.copy(this.target.forearm).applyQuaternion(parent.getWorldQuaternion(new THREE.Quaternion()));
        return true;
    }

    /** Lays the plate on the arm as posed: `fist` and `forearm` are world space (Avatar.leftHand). */
    attach(fist: THREE.Vector3, forearm: THREE.Vector3): void {
        const parent = this.holder.parent;
        if (!this.holder.visible || !this.target || !parent) return;
        parent.updateWorldMatrix(true, false);
        const parentQuaternion = parent.getWorldQuaternion(new THREE.Quaternion());
        const face = this.target.face.clone().applyQuaternion(parentQuaternion);
        const world = plateBasis(forearm, face, this.target.phi, this.lastFace);
        this.lastFace.set(0, 0, 1).applyQuaternion(world);
        this.holder.position.copy(parent.worldToLocal(fist.clone()));
        this.holder.quaternion.copy(parentQuaternion.invert().multiply(world));
        if (this.clashing > 1e-3) {
            const a = this.clashing;
            this.holder.position.x += Math.sin(this.clock * 95) * CLASH_RATTLE * a;
            this.holder.position.y += Math.cos(this.clock * 83) * CLASH_RATTLE * a;
            this.holder.position.z += CLASH_KNOCK * a;
            this.holder.rotateZ(Math.sin(this.clock * 77) * CLASH_TWIST * a);
        }
    }

    clash(strength: number): void {
        this.clashing = Math.max(this.clashing, strength);
    }

    /** World-space corners of the shield's contract bounds. */
    worldCorners(): THREE.Vector3[] {
        if (!this.current || !this.holder.visible) return [];
        this.holder.updateWorldMatrix(true, false);
        const depth = depthOf(this.current);
        return corners(this.current.userData.box as THREE.Box3).map((point) => {
            point.z += depth;
            return point.applyMatrix4(this.holder.matrixWorld);
        });
    }
}
