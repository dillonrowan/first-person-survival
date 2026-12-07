import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";

import { createCacheWeaponModel, toThree } from "../../src/combat/CacheWeaponModel";
import { MeleeController } from "../../src/combat/MeleeController";
import { rayFor } from "../../src/combat/moves";
import { rayDirection, raySign } from "../../src/combat/SwingRay";
import { WeaponView } from "../../src/combat/WeaponView";
import { cacheWeaponDef } from "../../src/combat/weapons";
import type { CacheWeaponInfo } from "../../src/world/CacheWeaponFormat";
import { decodeNpcModel } from "../../src/world/NpcFormat";

// Usage: npx tsx tools/blender/export_double_slash.ts <out.json> [cacheId ...]
// Plays the standing power attack (charge without moving, release) of each sword-family cache
// weapon through the game's MeleeController and WeaponView, in first and third person, and dumps
// the held weapon's pose at 30 fps with the weapon mesh (three axes, tiles) and each frame's attack
// ray, for double_slash.py to show in Blender. Default weapons: a longsword, a scimitar, an axe and
// a battleaxe. Writes nothing under public/. Not a guarded export.
const [out, ...ids] = process.argv.slice(2);
if (!out) throw new Error("Usage: export_double_slash.ts <out.json> [cacheId ...]");
const wanted = ids.length > 0 ? ids.map(Number) : [1303, 1333, 1359, 1373];
const root = "public/world/";
const list = JSON.parse(readFileSync(root + "cache-weapons.json", "utf8")) as CacheWeaponInfo[];
const materials = { opaque: new THREE.MeshBasicMaterial(), transparent: new THREE.MeshBasicMaterial() };

/** The weapon mesh in weapon space (grip at the origin, blade +Y, edge +Z). */
function mesh(info: CacheWeaponInfo) {
    const bytes = gunzipSync(readFileSync(root + info.file));
    const data = decodeNpcModel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const model = createCacheWeaponModel(info, data, materials);
    model.updateMatrixWorld(true);
    const verts: number[] = [];
    const faces: number[] = [];
    const cols: number[] = [];
    let base = 0;
    model.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const geometry = object.geometry as THREE.BufferGeometry;
        const position = geometry.getAttribute("a_position");
        const color = geometry.getAttribute("a_color");
        const index = geometry.index!;
        for (let i = 0; i < position.count; i++) {
            const k = i * 4;
            const array = position.array as ArrayLike<number>;
            const p = toThree([array[k], array[k + 1], array[k + 2]]).applyMatrix4(object.parent!.matrixWorld);
            verts.push(p.x, p.y, p.z);
        }
        for (let i = 0; i < index.count; i += 3) {
            faces.push(base + index.getX(i), base + index.getX(i + 1), base + index.getX(i + 2));
            const k = index.getX(i) * 4;
            cols.push(color.array[k], color.array[k + 1], color.array[k + 2]);
        }
        base += position.count;
    });
    return { verts, faces, cols };
}

const DT = 1 / 240;
const CHARGE = 1.2;
const AFTER = 1.4;

type Frame = { t: number; pos: number[]; quat: number[]; hit?: number; ray?: number[] };

/** The standing power attack, charged and released, as `mode` draws it, every 1/30 s from the release. */
function play(info: CacheWeaponInfo, mode: "first" | "third"): Frame[] {
    const camera = new THREE.PerspectiveCamera();
    const aim = new THREE.Object3D();
    // No model loader: the held object is a placeholder; only its pose is dumped.
    const view = new WeaponView(camera, "/", aim, () => Promise.resolve(new THREE.Group()));
    const melee = new MeleeController(cacheWeaponDef(info));
    const holder = (mode === "first" ? camera : aim).children;
    const frames: Frame[] = [];
    let next = 0;
    for (let t = 0; t < CHARGE + AFTER; t += DT) {
        melee.update(DT, {
            attackDown: t < CHARGE,
            forward: 0,
            strafe: 0,
            pitch: 0,
            megasprinting: false,
            airborne: false,
            fallSpeed: 0,
            aimingAtKnockedDown: false,
        });
        view.update(melee, mode, true, undefined, { dt: DT });
        const since = t - CHARGE;
        if (since < next - 1e-9) continue;
        next += 1 / 30;
        const group = holder.find((c) => c.type === "Group")!;
        const frame: Frame = { t: since, pos: group.position.toArray(), quat: group.quaternion.toArray() as number[] };
        const swing = melee.swing;
        if (swing) {
            for (let i = 0; i < swing.move.hits.length; i++) {
                const ray = rayFor(swing.timeline, i);
                if (swing.elapsed >= ray.on && swing.elapsed <= ray.off) {
                    const d = rayDirection(ray, raySign(ray, swing.move.hits[i].impact), (swing.elapsed - ray.on) / (ray.off - ray.on));
                    frame.hit = i;
                    frame.ray = [d.x, d.y, -d.z];
                }
            }
        }
        frames.push(frame);
    }
    return frames;
}

const weapons = wanted.map((id) => {
    const info = list.find((w) => w.cacheId === id);
    if (!info) throw new Error(`No cache weapon ${id}`);
    return { id, name: info.name, ...mesh(info), first: play(info, "first"), third: play(info, "third") };
});
writeFileSync(out, JSON.stringify(weapons));
console.log(`Wrote ${weapons.length} weapons to ${out}`);
