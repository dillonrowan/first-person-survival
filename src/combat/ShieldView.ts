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

export type ShieldPoseName = "block" | "guard" | "relaxed";

type ShieldPose = { top: THREE.Vector3; face: THREE.Vector3; up: THREE.Vector3; follow: number };
type Transform = { position: THREE.Vector3; quaternion: THREE.Quaternion };

const SHIELD_BLEND = 0.12;
const UP = new THREE.Vector3(0, 1, 0);

const POSES: Record<ShieldPoseName, Record<"first" | "third", ShieldPose>> = {
    block: {
        first: { top: new THREE.Vector3(-0.14, -0.044, -0.42), face: new THREE.Vector3(0.12, 0, -0.99), up: UP, follow: 1 },
        third: { top: new THREE.Vector3(-0.06, -0.02, -0.4), face: new THREE.Vector3(0.15, 0, -0.99), up: UP, follow: 0.5 },
    },
    guard: {
        first: { top: new THREE.Vector3(-0.36, -0.26, -0.4), face: new THREE.Vector3(-0.45, 0, -0.89), up: UP, follow: 1 },
        third: { top: new THREE.Vector3(-0.28, -0.28, -0.3), face: new THREE.Vector3(-0.55, 0, -0.83), up: UP, follow: 0 },
    },
    relaxed: {
        first: { top: new THREE.Vector3(-0.4, -0.44, -0.3), face: new THREE.Vector3(-0.7, 0, -0.71), up: UP, follow: 1 },
        third: { top: new THREE.Vector3(-0.34, -0.42, 0), face: new THREE.Vector3(-1, 0, 0), up: UP, follow: 0 },
    },
};

const smooth = (t: number) => t * t * (3 - 2 * t);

function orientation(upInput: THREE.Vector3, faceInput: THREE.Vector3): THREE.Quaternion {
    const face = faceInput.clone().normalize();
    const up = upInput.clone().addScaledVector(face, -upInput.dot(face)).normalize();
    const side = new THREE.Vector3().crossVectors(up, face);
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, face));
}

function poseTransform(
    model: THREE.Object3D,
    name: ShieldPoseName,
    mode: "first" | "third",
    pitch: number,
    lowered: number,
): Transform {
    const pose = POSES[name][mode];
    const q = orientation(pose.up, pose.face);
    const top = pose.top.clone();
    if (mode === "third") {
        const correction = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -pitch * (1 - pose.follow));
        top.applyQuaternion(correction);
        q.premultiply(correction);
    }
    top.y -= LOWER_DROP * lowered;
    const modelTop = model.userData.top as THREE.Vector3;
    const position = top.sub(modelTop.clone().applyQuaternion(q));
    return { position, quaternion: q };
}

function transformed(from: Transform, to: Transform, weight: number): Transform {
    return {
        position: from.position.clone().lerp(to.position, weight),
        quaternion: from.quaternion.clone().slerp(to.quaternion, weight),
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

/** Poses a worn shield on the left hand in first and third person. */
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
    private blendFrom: Transform | undefined;
    private blendTime = 0;
    private blendLength = SHIELD_BLEND;

    constructor(
        private readonly camera: THREE.Camera,
        private readonly bodyAim: THREE.Object3D,
        private readonly loadModel: (cacheId: number) => Promise<THREE.Object3D> | undefined,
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
        state: { dt: number; blocking: boolean; engaged: boolean; lowered: number },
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
            this.blendFrom = {
                position: this.holder.position.clone(),
                quaternion: this.holder.quaternion.clone(),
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
        this.holder.visible = true;

        const parent = mode === "first" ? this.camera : this.bodyAim;
        if (this.holder.parent !== parent) parent.add(this.holder);
        const target = poseTransform(model, this.poseName, mode, this.bodyAim.rotation.x, state.lowered);
        if (modeChanged || !this.blendFrom) {
            this.holder.position.copy(target.position);
            this.holder.quaternion.copy(target.quaternion);
            this.blendFrom = undefined;
        } else if (this.blendFrom) {
            this.blendTime = Math.min(this.blendLength, this.blendTime + dt);
            const weight = smooth(this.blendTime / this.blendLength);
            const blended = transformed(this.blendFrom, target, weight);
            this.holder.position.copy(blended.position);
            this.holder.quaternion.copy(blended.quaternion);
            if (this.blendTime >= this.blendLength) this.blendFrom = undefined;
        } else {
            this.holder.position.copy(target.position);
            this.holder.quaternion.copy(target.quaternion);
        }
        if (this.clashing > 1e-3) {
            const a = this.clashing;
            this.holder.position.x += Math.sin(this.clock * 95) * CLASH_RATTLE * a;
            this.holder.position.y += Math.cos(this.clock * 83) * CLASH_RATTLE * a;
            this.holder.position.z += CLASH_KNOCK * a;
            this.holder.rotateZ(Math.sin(this.clock * 77) * CLASH_TWIST * a);
            this.clashing *= Math.exp(-CLASH_DECAY * dt);
        } else {
            this.clashing = 0;
        }
    }

    /** World position of the left-hand grip when the shield is drawn. */
    gripPoint(out: THREE.Vector3): THREE.Vector3 | undefined {
        if (!this.holder.visible || !this.holder.parent) return undefined;
        this.holder.updateWorldMatrix(true, false);
        return out.setFromMatrixPosition(this.holder.matrixWorld);
    }

    clash(strength: number): void {
        this.clashing = Math.max(this.clashing, strength);
    }

    /** World-space corners of the shield's contract bounds. */
    worldCorners(): THREE.Vector3[] {
        if (!this.current || !this.holder.visible) return [];
        this.holder.updateWorldMatrix(true, false);
        return corners(this.current.userData.box as THREE.Box3).map((point) => point.applyMatrix4(this.holder.matrixWorld));
    }
}
