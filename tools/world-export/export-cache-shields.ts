// Exports every wearable shield-slot item from the cache for the in-game shield view.
//
//   npm run export-cache-shields
//
// Replaces only public/world/cache-shields/ and cache-shields.json.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { gzipSync } from "fflate";

import { isBlockingShield, type CacheShieldInfo } from "../../src/world/CacheShieldFormat";
import { encodeNpcModel } from "../../src/world/NpcFormat";
import { readCacheFiles } from "./cache-files";
import { FaceColors } from "./FaceColors";
import { buildModelMeshes, computeBounds } from "./NpcModelBuilder";
import { shieldFrame } from "./ShieldFrame";
import { createWorldLoaders } from "./WorldLoaders";
import { wornModel } from "./WornModel";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT_DIR = path.join(ROOT, "public", "world");
const MODEL_DIR = "cache-shields";
const SHIELD_SLOT = 5;
const PRIORITY_SHIELD = 1;
/** Blender-measured left hand of the player's base pose, in RS units. */
const LEFT_GRIP: [number, number, number] = [32, -95, -4];

const cache = readCacheFiles(path.join(ROOT, "cache"));
const loaders = createWorldLoaders(cache);
const faceColors = new FaceColors(loaders.textureLoader);

const shields: CacheShieldInfo[] = [];
const files = new Map<string, Uint8Array>();
const sharedModels = new Map<string, Pick<CacheShieldInfo, "file" | "face" | "up">>();
for (let id = 0; id < loaders.objTypeLoader.getCount(); id++) {
    const obj = loaders.objTypeLoader.load(id);
    if (
        obj.isTemplated ||
        obj.wearPos1 !== SHIELD_SLOT ||
        obj.name === "null" ||
        (!obj.inventoryOptions.includes("Wear") && !obj.inventoryOptions.includes("Wield")) ||
        !isBlockingShield(obj.name)
    ) {
        continue;
    }

    const key = JSON.stringify([
        obj.name,
        obj.maleModel0,
        obj.maleModel1,
        obj.maleModel2,
        obj.maleOffset,
        obj.recolorFrom,
        obj.recolorTo,
        obj.retextureFrom,
        obj.retextureTo,
    ]);
    const shared = sharedModels.get(key);
    if (shared) {
        shields.push({ id: `cache-${id}`, cacheId: id, name: obj.name, file: shared.file, grip: LEFT_GRIP, face: shared.face, up: shared.up });
        continue;
    }

    const data = wornModel(obj, loaders);
    if (!data) {
        console.warn(`Skipping shield ${id} (${obj.name}): no worn model`);
        continue;
    }
    const model = data.light(loaders.textureLoader, 64, 850, -30, -50, -30);
    if (model.verticesCount === 0 || model.verticesCount > 0xffff) {
        console.warn(`Skipping shield ${id} (${obj.name}): unsupported model size (${model.verticesCount} vertices)`);
        continue;
    }
    const meshes = buildModelMeshes(model, faceColors, loaders.textureLoader, PRIORITY_SHIELD);
    if (!meshes) {
        console.warn(`Skipping shield ${id} (${obj.name}): no visible faces`);
        continue;
    }
    const file = `${MODEL_DIR}/${id}.bin`;
    files.set(
        file,
        gzipSync(
            encodeNpcModel({
                vertexCount: model.verticesCount,
                bounds: computeBounds(model, []),
                ...meshes,
            }),
            { level: 6 },
        ),
    );
    const vertices: [number, number, number][] = [];
    for (let vertex = 0; vertex < model.verticesCount; vertex++) {
        vertices.push([model.verticesX[vertex], model.verticesY[vertex], model.verticesZ[vertex]]);
    }
    const { face, up } = shieldFrame(vertices, LEFT_GRIP);
    sharedModels.set(key, { file, face, up });
    shields.push({ id: `cache-${id}`, cacheId: id, name: obj.name, file, grip: LEFT_GRIP, face, up });
}
shields.sort((a, b) => a.name.localeCompare(b.name) || a.cacheId - b.cacheId);

fs.rmSync(path.join(OUT_DIR, MODEL_DIR), { recursive: true, force: true });
fs.mkdirSync(path.join(OUT_DIR, MODEL_DIR), { recursive: true });
for (const [file, bytes] of files) {
    fs.writeFileSync(path.join(OUT_DIR, file), bytes);
}
fs.writeFileSync(path.join(OUT_DIR, "cache-shields.json"), JSON.stringify(shields, null, 2) + "\n");
console.log(`Exported ${shields.length} shields (${files.size} model files).`);
