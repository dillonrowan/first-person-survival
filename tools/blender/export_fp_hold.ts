import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";

import { Avatar } from "../../src/avatar/Avatar";
import { FP_SHIELD_SHOULDER_SLIDE, SHIELD_TWIST_SCALE } from "../../src/avatar/avatarConfig";
import { createCacheAvatar } from "../../src/avatar/CacheAvatar";
import { createCacheShieldModel } from "../../src/combat/CacheShieldModel";
import { createCacheWeaponModel, toThree } from "../../src/combat/CacheWeaponModel";
import { MeleeController } from "../../src/combat/MeleeController";
import { ShieldView } from "../../src/combat/ShieldView";
import { cacheWeaponDef } from "../../src/combat/weapons";
import { WeaponView } from "../../src/combat/WeaponView";
import { CameraRig } from "../../src/player/CameraRig";
import type { CacheShieldInfo } from "../../src/world/CacheShieldFormat";
import type { CacheWeaponInfo } from "../../src/world/CacheWeaponFormat";
import { decodeNpcModel } from "../../src/world/NpcFormat";

// Usage: [WEAPON_ID=<cacheId>] [VIEW_YAW=<degrees>] export_fp_hold.ts <out.json>
// Poses the player's body (Hans) in first person holding a weapon (default Dragon scimitar 4587) and a shield
// (Rune kiteshield 1201) exactly as main.ts does, at several view pitches (looking ahead to straight
// down), idle in the guard and blocking with the shield, and dumps the skinned body, the weapon, the
// shield and the camera (three axes, tiles) for fp_hold.py, which measures the items cutting into the
// body. Writes nothing under public/. Not a guarded export.
const [out] = process.argv.slice(2);
if (!out) throw new Error("Usage: export_fp_hold.ts <out.json>");
const root = "public/world/";
const decode = (file: string) => {
    const bytes = gunzipSync(readFileSync(root + file));
    return decodeNpcModel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};
const npcs = JSON.parse(readFileSync(root + "npcs.json", "utf8")) as { appearances: { name: string; file: string }[] };
const hans = npcs.appearances.find((a) => a.name === "Hans")!.file;
const shields = JSON.parse(readFileSync(root + "cache-shields.json", "utf8")) as CacheShieldInfo[];
const weapons = JSON.parse(readFileSync(root + "cache-weapons.json", "utf8")) as CacheWeaponInfo[];
const materials = { opaque: new THREE.MeshBasicMaterial(), transparent: new THREE.MeshBasicMaterial() };
const SHIELD_ID = 1201;
const WEAPON_ID = Number(process.env.WEAPON_ID ?? 4587);
const PITCHES = [0, -30, -50, -65, -80, -89];
// VIEW_YAW (degrees, + turns the view left) turns the view from where the body faces; idle, the body
// only follows past 50 degrees, so the held items are seen from beside the body.
const VIEW_YAW = (Number(process.env.VIEW_YAW ?? 0) * Math.PI) / 180;

type Mesh = { verts: number[]; faces: number[]; cols: number[]; bones?: string[] };
const toSrgb = (c: number) => Math.round(255 * Math.pow(Math.max(0, c), 1 / 2.2));
function body(asset: NonNullable<ReturnType<typeof createCacheAvatar>>): Mesh {
    const result: Mesh = { verts: [], faces: [], cols: [], bones: [] };
    asset.root.updateMatrixWorld(true);
    const p = new THREE.Vector3();
    asset.model.traverse((object) => {
        if (!(object instanceof THREE.SkinnedMesh) || !object.visible) return;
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
            result.bones!.push(object.skeleton.bones[skin.getX(a)].name);
        }
    });
    return result;
}
/** A cache item model (a_position in cache units, mapped by toThree) in world space. */
function item(model: THREE.Object3D): Mesh {
    const result: Mesh = { verts: [], faces: [], cols: [] };
    model.updateMatrixWorld(true);
    model.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const geometry = object.geometry as THREE.BufferGeometry;
        const position = geometry.getAttribute("a_position");
        const color = geometry.getAttribute("a_color");
        const base = result.verts.length / 3;
        const a = position.array as ArrayLike<number>;
        for (let i = 0; i < position.count; i++) {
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

async function main() {
    const finished: object[] = [];
    const shieldInfo = shields.find((s) => s.cacheId === SHIELD_ID)!;
    const weaponInfo = weapons.find((w) => w.cacheId === WEAPON_ID)!;
    // guard and block: with the shield; bare: the weapon alone; swing: a quick strike, weapon alone.
    for (const state of ["guard", "block", "bare", "swing"] as const) {
        const withShield = state === "guard" || state === "block";
        for (const deg of PITCHES) {
            const pitch = (deg * Math.PI) / 180;
            const asset = createCacheAvatar(decode(hans))!;
            const avatar = new Avatar(asset);
            const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 100);
            const rig = new CameraRig(camera);
            const shieldModel = createCacheShieldModel(shieldInfo, decode(shieldInfo.file), materials);
            const weaponModel = createCacheWeaponModel(weaponInfo, decode(weaponInfo.file), materials);
            const shieldView = new ShieldView(camera, avatar.viewFrame, avatar.bodyFrame, async () => shieldModel, avatar.leftForearmLength);
            const weaponView = new WeaponView(camera, "/", avatar.viewFrame, () => Promise.resolve(weaponModel), avatar.bodyFrame);
            const melee = new MeleeController(cacheWeaponDef(weaponInfo));
            const target = { x: 0, y: 0, z: 0, yaw: VIEW_YAW, pitch, speed: 0, localForward: 0, grounded: true, flying: false };
            const fist = new THREE.Vector3();
            const forearm = new THREE.Vector3();
            const frame = (dt: number) => {
                // Fighting (blocking, swinging) squares the body up to the view at once; idle, it does not.
                avatar.update(dt, target, "first", state === "block" || melee.swing !== undefined);
                weaponView.update(melee, "first", true, undefined, { dt, shield: withShield, shieldBlocking: state === "block" });
                shieldView.update(withShield ? SHIELD_ID : undefined, "first", true, { dt, blocking: state === "block", engaged: true, lowered: 0, pitch });
                rig.update(target, undefined, dt);
                camera.updateMatrixWorld(true);
                const grip = weaponView.gripPoint(new THREE.Vector3());
                if (grip) avatar.reachRightHand(grip, camera, withShield ? SHIELD_TWIST_SCALE : 1);
                if (shieldView.armTarget(fist, forearm)) {
                    const elbow = fist.clone().addScaledVector(forearm, -avatar.leftForearmLength);
                    avatar.poseLeftArm(elbow, fist, FP_SHIELD_SHOULDER_SLIDE);
                    avatar.leftHand(fist, forearm);
                    shieldView.attach(fist, forearm);
                }
                asset.root.updateMatrixWorld(true);
                camera.updateMatrixWorld(true);
            };
            frame(0.05);
            await new Promise((resolve) => setTimeout(resolve, 0));
            for (let i = 0; i < 30; i++) frame(0.05);
            const dump = (name: string) =>
                finished.push({
                    state: name,
                    pitch: deg,
                    body: body(asset),
                    weapon: item(weaponModel),
                    shield: withShield ? item(shieldModel) : { verts: [], faces: [], cols: [] },
                    camera: camera.matrixWorld.toArray(),
                    fov: camera.fov,
                    // How far the right hand is from the weapon's grip (tiles): 0 when it holds it.
                    gripGap: weaponView
                        .gripPoint(new THREE.Vector3())!
                        .distanceTo((asset.sockets.handR ?? asset.bones.hand_r!).getWorldPosition(new THREE.Vector3())),
                });
            if (state !== "swing") {
                dump(state);
                continue;
            }
            // Sampled through the wind-up, the blow and the recovery.
            const input = { forward: 0, strafe: 0, pitch, megasprinting: false, airborne: false, fallSpeed: 0, aimingAtKnockedDown: false };
            for (let i = 0; i < 16; i++) {
                melee.update(0.05, { ...input, attackDown: i < 2 });
                frame(0.05);
                if (i % 3 === 2) dump(`swing${i}`);
            }
        }
    }
    writeFileSync(out, JSON.stringify({ cases: finished }));
    console.log(`Wrote ${finished.length} first-person holds to ${out}`);
}
void main();
