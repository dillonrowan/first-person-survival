import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";

import { Avatar } from "../../src/avatar/Avatar";
import { SHIELD_TWIST_SCALE, TP_SHIELD_SHOULDER_SLIDE } from "../../src/avatar/avatarConfig";
import { guardPose, shieldBlockPose } from "../../src/combat/BodySwings";
import { createCacheAvatar } from "../../src/avatar/CacheAvatar";
import { createCacheShieldModel } from "../../src/combat/CacheShieldModel";
import { toThree } from "../../src/combat/CacheWeaponModel";
import { ShieldView } from "../../src/combat/ShieldView";
import type { CacheShieldInfo } from "../../src/world/CacheShieldFormat";
import { decodeNpcModel } from "../../src/world/NpcFormat";

// Usage: export_shield_hold.ts <out.json> [cacheId ...]
// Poses the player's body (Hans) holding each given shield (by default the Rune kiteshield 1201, the
// Anti-dragon shield 1540 and the Twisted buckler 21000; "all" for one item of every distinct model) in
// each third-person pose exactly as main.ts does, and dumps the skinned
// body, the shield and the left arm's joints (three axes, tiles) for shield_hold.py. Writes nothing
// under public/. Not a guarded export.
// VIEW_YAW (radians, + turns the view left) turns the view from where the body faces, as when the
// player looks around: idle, the body only follows past 50 degrees.
const VIEW_YAW = Number(process.env.VIEW_YAW ?? 0);
const [out, ...idArgs] = process.argv.slice(2);
if (!out) throw new Error("Usage: export_shield_hold.ts <out.json> [cacheId ... | all]");
const root = "public/world/";
const decode = (file: string) => {
    const bytes = gunzipSync(readFileSync(root + file));
    return decodeNpcModel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};
const npcs = JSON.parse(readFileSync(root + "npcs.json", "utf8")) as { appearances: { name: string; file: string }[] };
const hans = npcs.appearances.find((a) => a.name === "Hans")!.file;
const shields = JSON.parse(readFileSync(root + "cache-shields.json", "utf8")) as CacheShieldInfo[];
const materials = { opaque: new THREE.MeshBasicMaterial(), transparent: new THREE.MeshBasicMaterial() };

type Mesh = { verts: number[]; faces: number[]; cols: number[]; bones?: string[] };
const toSrgb = (c: number) => Math.round(255 * Math.pow(Math.max(0, c), 1 / 2.2));
function body(asset: ReturnType<typeof createCacheAvatar> & object): Mesh {
    const result: Mesh = { verts: [], faces: [], cols: [], bones: [] };
    asset.root.updateMatrixWorld(true);
    const p = new THREE.Vector3();
    asset.model.traverse((object) => {
        if (!(object instanceof THREE.SkinnedMesh)) return;
        const base = result.verts.length / 3;
        const count = object.geometry.getAttribute("position").count;
        const color = object.geometry.getAttribute("color");
        const skin = object.geometry.getAttribute("skinIndex");
        object.skeleton.update();
        for (let i = 0; i < count; i++) {
            object.getVertexPosition(i, p).applyMatrix4(object.matrixWorld);
            result.verts.push(p.x, p.y, p.z);
        }
        const index = object.geometry.index!;
        for (let i = 0; i < index.count; i += 3) {
            const a = index.getX(i);
            result.faces.push(base + a, base + index.getX(i + 1), base + index.getX(i + 2));
            result.cols.push(toSrgb(color.getX(a)), toSrgb(color.getY(a)), toSrgb(color.getZ(a)));
            // Each vertex follows one bone (CacheAvatar): the face's, for telling the hand from the torso.
            result.bones!.push(object.skeleton.bones[skin.getX(a)].name);
        }
    });
    return result;
}
function plate(model: THREE.Object3D): Mesh {
    const result: Mesh = { verts: [], faces: [], cols: [] };
    model.updateMatrixWorld(true);
    model.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const geometry = object.geometry as THREE.BufferGeometry;
        const position = geometry.getAttribute("a_position");
        const color = geometry.getAttribute("a_color");
        const base = result.verts.length / 3;
        for (let i = 0; i < position.count; i++) {
            const a = position.array as ArrayLike<number>;
            const point = toThree([a[i * 4], a[i * 4 + 1], a[i * 4 + 2]]).applyMatrix4(object.parent!.matrixWorld);
            result.verts.push(point.x, point.y, point.z);
        }
        const index = geometry.index!;
        for (let i = 0; i < index.count; i += 3) {
            result.faces.push(base + index.getX(i), base + index.getX(i + 1), base + index.getX(i + 2));
            const k = index.getX(i) * 4;
            result.cols.push(color.array[k], color.array[k + 1], color.array[k + 2]);
        }
    });
    return result;
}

const target = { x: 0, y: 0, z: 0, yaw: VIEW_YAW, pitch: 0, speed: 0, localForward: 0, grounded: true, flying: false };
const cases: object[] = [];
const distinct = [...new Map(shields.map((s) => [s.file, s.cacheId])).values()];
const ids = idArgs[0] === "all" ? distinct : idArgs.length > 0 ? idArgs.map(Number) : [1201, 1540, 21000];
for (const id of ids) {
    const info = shields.find((s) => s.cacheId === id)!;
    for (const pose of ["relaxed", "guard", "block"] as const) {
        const asset = createCacheAvatar(decode(hans))!;
        const avatar = new Avatar(asset);
        const model = createCacheShieldModel(info, decode(info.file), materials);
        const camera = new THREE.PerspectiveCamera();
        const view = new ShieldView(camera, avatar.viewFrame, avatar.bodyFrame, async () => model, avatar.leftForearmLength);
        // Blocking counts as engaged in the game (main.ts): the body squares up to the view.
        const state = { dt: 0.05, blocking: pose === "block", engaged: pose !== "relaxed", lowered: 0, pitch: 0 };
        // The model loads on a promise: drive the frames asynchronously below.
        cases.push({ id, name: info.name, pose, asset, avatar, view, state, model });
    }
}
const finished: object[] = [];
const fist = new THREE.Vector3();
const forearm = new THREE.Vector3();
const world = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3()).toArray();
async function main() {
    for (const c of cases as any[]) {
        const { asset, avatar, view, state } = c;
        const frame = (dt: number) => {
            avatar.update(dt, target, "third", state.engaged);
            view.update(c.id, "third", true, { ...state, dt });
            // The weapon as the game holds it beside a shield (BodySwings.guardPose; at ease when relaxed;
            // drawn back while the shield blocks),
            // the chest turning with it by SHIELD_TWIST_SCALE.
            const weapon = (c.pose === "block" ? shieldBlockPose(0) : guardPose(0, c.pose === "relaxed" ? 1 : 0, true)).pos;
            avatar.reachRightHand(avatar.viewFrame.localToWorld(weapon.clone()), avatar.viewFrame, SHIELD_TWIST_SCALE);
            if (view.armTarget(fist, forearm)) {
                const elbow = fist.clone().addScaledVector(forearm, -avatar.leftForearmLength);
                avatar.poseLeftArm(elbow, fist, TP_SHIELD_SHOULDER_SLIDE);
                avatar.leftHand(fist, forearm);
                view.attach(fist, forearm);
            }
            asset.root.updateMatrixWorld(true);
        };
        frame(0.05);
        await new Promise((resolve) => setTimeout(resolve, 0));
        // Relaxed needs the idle time to pass; the others only the blend.
        for (let i = 0; i < 60; i++) frame(0.05);
        const holder = c.model.parent as THREE.Object3D;
        const q = holder.getWorldQuaternion(new THREE.Quaternion());
        finished.push({
            id: c.id,
            name: c.name,
            pose: c.pose,
            body: body(asset),
            shield: plate(c.model),
            shoulder: world(asset.bones.upperarm_l!),
            elbow: world(asset.bones.forearm_l!),
            fist: world(asset.sockets.handL!),
            up: new THREE.Vector3(0, 1, 0).applyQuaternion(q).toArray(),
            face: new THREE.Vector3(0, 0, 1).applyQuaternion(q).toArray(),
            slide: avatar.lastLeftSlide,
            eye: world(avatar.viewFrame),
            viewYaw: VIEW_YAW,
            bodyYaw: avatar.bodyYaw,
        });
    }
    writeFileSync(out, JSON.stringify({ cases: finished }));
    console.log(`Wrote ${finished.length} holds to ${out}`);
}
void main();
