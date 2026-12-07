import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";

import { Avatar } from "../../src/avatar/Avatar";
import { createCacheAvatar } from "../../src/avatar/CacheAvatar";
import { createCacheWeaponModel } from "../../src/combat/CacheWeaponModel";
import { MeleeController } from "../../src/combat/MeleeController";
import { heldPoints, torsoPush } from "../../src/combat/TorsoClearance";
import { cacheWeaponDef } from "../../src/combat/weapons";
import { WeaponView } from "../../src/combat/WeaponView";
import { CameraRig } from "../../src/player/CameraRig";
import type { CacheWeaponInfo } from "../../src/world/CacheWeaponFormat";
import { decodeNpcModel } from "../../src/world/NpcFormat";

// Usage: sweep_fp_weapons.ts <out.json> [cacheId ... | all]
// Holds every cache weapon (default: one of each family) in first person on the player's body (Hans)
// exactly as main.ts does: idle, and through a quick strike, looking from ahead to straight down and
// 45 degrees either side (idle, the body does not turn that far; striking, it squares up). For each pose
// it measures what makes a held weapon look wrong, worst first in the report:
// - torso: how far the weapon is still in the torso (TorsoClearance.torsoPush, tiles; should be 0),
// - arm: how far the right arm (shoulder, elbow, hand) is in the torso (tiles),
// - gap: the right hand's distance from the grip (tiles),
// - near: the weapon's closest point to the eyes (tiles; under the camera's 0.05 near plane it is cut),
// - shown: the share of the weapon's points in the view.
// Writes nothing under public/. Not a guarded export. Render a case with export_fp_hold.ts (WEAPON_ID).
const [out, ...idArgs] = process.argv.slice(2);
if (!out) throw new Error("Usage: sweep_fp_weapons.ts <out.json> [cacheId ... | all]");
const root = "public/world/";
const decode = (file: string) => {
    const bytes = gunzipSync(readFileSync(root + file));
    return decodeNpcModel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};
const npcs = JSON.parse(readFileSync(root + "npcs.json", "utf8")) as { appearances: { name: string; file: string }[] };
const hans = npcs.appearances.find((a) => a.name === "Hans")!.file;
const weapons = JSON.parse(readFileSync(root + "cache-weapons.json", "utf8")) as CacheWeaponInfo[];
const materials = { opaque: new THREE.MeshBasicMaterial(), transparent: new THREE.MeshBasicMaterial() };
const PITCHES = [0, -35, -60, -89];
const YAWS = (process.env.YAWS ?? "0,45,-45").split(",").map(Number);

const chosen =
    idArgs[0] === "all"
        ? weapons
        : idArgs.length > 0
          ? idArgs.map((id) => weapons.find((w) => w.cacheId === Number(id))!)
          : [...new Map(weapons.map((w) => [w.family, w])).values()];

type Sample = { torso: number; arm: number; gap: number; near: number; shown: number };
type Row = Sample & { id: number; name: string; family: string; pose: string; pitch: number; yaw: number };

async function main() {
    const body = decode(hans);
    const rows: Row[] = [];
    for (const [n, info] of chosen.entries()) {
        const model = createCacheWeaponModel(info, decode(info.file), materials);
        const points = heldPoints(model);
        for (const yawDeg of YAWS) {
            for (const deg of PITCHES) {
                // A fresh body each pose: one carried over keeps the last pose's bones and skews the next.
                const asset = createCacheAvatar(body)!;
                const avatar = new Avatar(asset);
                const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 100);
                const rig = new CameraRig(camera);
                const view = new WeaponView(camera, "/", avatar.viewFrame, () => Promise.resolve(model), avatar.bodyFrame);
                const melee = new MeleeController(cacheWeaponDef(info));
                const pitch = (deg * Math.PI) / 180;
                const target = { x: 0, y: 0, z: 0, yaw: (yawDeg * Math.PI) / 180, pitch, speed: 0, localForward: 0, grounded: true, flying: false };
                let engaged = false;
                const frame = () => {
                    avatar.update(0.05, target, "first", engaged);
                    view.update(melee, "first", true, undefined, { dt: 0.05 });
                    rig.update(target, undefined, 0.05);
                    camera.updateMatrixWorld(true);
                    const grip = view.gripPoint(new THREE.Vector3());
                    if (grip) avatar.reachRightHand(grip, camera);
                    asset.root.updateMatrixWorld(true);
                };
                const measure = (pose: string) => {
                    const toBody = avatar.bodyFrame.matrixWorld.clone().invert();
                    model.updateMatrixWorld(true);
                    const world = points.map((p) => p.clone().applyMatrix4(model.matrixWorld));
                    const eye = camera.getWorldPosition(new THREE.Vector3());
                    const projected = world.map((p) => p.clone().project(camera));
                    const { upperarm_r: shoulder, forearm_r: elbow } = asset.bones;
                    const hand = asset.sockets.handR!;
                    const joints = [shoulder!, elbow!, hand].map((b) => b.getWorldPosition(new THREE.Vector3()));
                    const arm: THREE.Vector3[] = [];
                    for (let j = 0; j + 1 < joints.length; j++) {
                        for (let s = 0; s <= 10; s++) arm.push(joints[j].clone().lerp(joints[j + 1], s / 10).applyMatrix4(toBody));
                    }
                    const grip = view.gripPoint(new THREE.Vector3())!;
                    rows.push({
                        id: info.cacheId,
                        name: info.name,
                        family: info.family,
                        pose,
                        pitch: deg,
                        yaw: yawDeg,
                        torso: torsoPush(world.map((p) => p.clone().applyMatrix4(toBody))),
                        // The shoulder joint itself sits at the torso's side: only the arm's run counts.
                        arm: torsoPush(arm.slice(2)),
                        gap: grip.distanceTo(hand.getWorldPosition(new THREE.Vector3())),
                        near: Math.min(...world.map((p) => p.distanceTo(eye))),
                        shown: projected.filter((p) => Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && p.z < 1).length / projected.length,
                    });
                };
                frame();
                await new Promise((resolve) => setTimeout(resolve, 0));
                for (let i = 0; i < 12; i++) frame();
                measure("idle");
                if (info.family === "bow" || info.family === "crossbow") continue;
                engaged = true;
                const input = { forward: 0, strafe: 0, pitch, megasprinting: false, airborne: false, fallSpeed: 0, aimingAtKnockedDown: false };
                for (let i = 0; i < 16; i++) {
                    melee.update(0.05, { ...input, attackDown: i < 2 });
                    frame();
                    if (i % 3 === 2) measure(`swing${i}`);
                }
            }
        }
        if (n % 50 === 49) console.log(`${n + 1} / ${chosen.length}`);
    }
    writeFileSync(out, JSON.stringify(rows));
    const worst = (key: keyof Sample, sign: 1 | -1) => [...rows].sort((a, b) => sign * (b[key] - a[key])).slice(0, 8);
    const line = (r: Row) =>
        `${r.name} (${r.id}, ${r.family}) ${r.pose} pitch ${r.pitch} yaw ${r.yaw}: torso ${r.torso.toFixed(3)} arm ${r.arm.toFixed(3)} gap ${r.gap.toFixed(3)} near ${r.near.toFixed(3)} shown ${r.shown.toFixed(2)}`;
    for (const [key, sign] of [["torso", 1], ["arm", 1], ["gap", 1], ["near", -1], ["shown", -1]] as const) {
        console.log(`\nWorst ${key}:`);
        worst(key, sign).forEach((r) => console.log("  " + line(r)));
    }
    console.log(`\n${rows.length} poses of ${chosen.length} weapons written to ${out}`);
}
void main();
