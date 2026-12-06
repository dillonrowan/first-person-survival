import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";

import { createCacheShieldModel } from "../../src/combat/CacheShieldModel";
import { toThree } from "../../src/combat/CacheWeaponModel";
import type { CacheShieldInfo } from "../../src/world/CacheShieldFormat";
import { decodeNpcModel } from "../../src/world/NpcFormat";

// Usage: export_shield_contracts.ts <out.json> [cacheId ...]
// Dumps each distinct worn shield exactly as the game builds it (createCacheShieldModel: grip at the
// origin, face +Z, long axis up) as { id, name, verts (three axes, tiles), faces, cols }, for
// checking the up rule in Blender (shield_up_grid.py). Writes nothing under public/. Not a guarded export.
const [out, ...ids] = process.argv.slice(2);
if (!out) throw new Error("Usage: export_shield_contracts.ts <out.json> [cacheId ...]");
const root = "public/world/";
const list = JSON.parse(readFileSync(root + "cache-shields.json", "utf8")) as CacheShieldInfo[];
const wanted = new Set(ids.map(Number));
const seen = new Set<string>();
const materials = { opaque: new THREE.MeshBasicMaterial(), transparent: new THREE.MeshBasicMaterial() };
const items: { id: number; name: string; verts: number[]; faces: number[]; cols: number[] }[] = [];
for (const info of list) {
    if (seen.has(info.file) || (wanted.size > 0 && !wanted.has(info.cacheId))) continue;
    seen.add(info.file);
    const bytes = gunzipSync(readFileSync(root + info.file));
    const data = decodeNpcModel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const shield = createCacheShieldModel(info, data, materials);
    shield.updateMatrixWorld(true);
    const verts: number[] = [];
    const faces: number[] = [];
    const cols: number[] = [];
    let base = 0;
    shield.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const geometry = object.geometry as THREE.BufferGeometry;
        const position = geometry.getAttribute("a_position");
        const color = geometry.getAttribute("a_color");
        const index = geometry.index!;
        // a_position is in RS units (the game's shader converts it): toThree, then the model's own
        // transform (grip to the origin) and the shield's orientation.
        for (let i = 0; i < position.count; i++) {
            const k = i * 4;
            const array = position.array as ArrayLike<number>;
            const point = toThree([array[k], array[k + 1], array[k + 2]]).applyMatrix4(object.parent!.matrixWorld);
            verts.push(point.x, point.y, point.z);
        }
        for (let i = 0; i < index.count; i += 3) {
            faces.push(base + index.getX(i), base + index.getX(i + 1), base + index.getX(i + 2));
            const k = index.getX(i) * 4;
            cols.push(color.array[k], color.array[k + 1], color.array[k + 2]);
        }
        base += position.count;
    });
    items.push({ id: info.cacheId, name: info.name, verts, faces, cols });
}
writeFileSync(out, JSON.stringify(items));
console.log(`Wrote ${items.length} shields to ${out}`);
