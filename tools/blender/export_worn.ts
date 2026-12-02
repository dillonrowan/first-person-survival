import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readCacheFiles } from "../world-export/cache-files";
import { createWorldLoaders } from "../world-export/WorldLoaders";
import { wornModel } from "../world-export/WornModel";

// Usage: export_worn.ts <out.json> <objId> [objId ...]
// Dumps each item's worn model (RS units, as the cache places it on the player's base pose) as JSON, for
// measuring grips in Blender. Reads cache/ only; writes nothing under public/. Not a guarded export.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const [out, ...ids] = process.argv.slice(2);
if (!out || ids.length === 0) throw new Error("Usage: export_worn.ts <out.json> <objId> [objId ...]");
const loaders = createWorldLoaders(readCacheFiles(path.join(ROOT, "cache")));
const items = ids.map((arg) => {
    const id = Number(arg);
    const obj = loaders.objTypeLoader.load(id);
    const model = wornModel(obj, loaders);
    if (!model) throw new Error(`${id} ${obj.name} has no worn model`);
    const rs: number[] = [];
    for (let v = 0; v < model.verticesCount; v++) rs.push(model.verticesX[v], model.verticesY[v], model.verticesZ[v]);
    const faces: number[] = [];
    for (let f = 0; f < model.faceCount; f++) faces.push(model.indices1[f], model.indices2[f], model.indices3[f]);
    return { id, name: obj.name, rs, faces };
});
writeFileSync(out, JSON.stringify({ items }));
console.log(`Wrote ${items.length} worn models to ${out}`);
