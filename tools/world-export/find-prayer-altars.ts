// Finds every altar a player can pray at (a loc with a "Pray-at" or "Pray" option) in the cache's
// map squares, and writes their tiles to src/skills/prayer-altars.json. The map export has no such
// interactive kind, so the game places a target over each altar's scenery, as runecraft does for its
// ruins. Reads only the cache; takes a few seconds.
//
//   npm run find-prayer-altars

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PrayerAltar } from "../../src/skills/PrayerAltarFormat";
import { readCacheFiles } from "./cache-files";
import { decodePlacedLocs, listMapSquares } from "./DungeonInventory";
import { Scene } from "./rs/scene/Scene";
import { createWorldLoaders } from "./WorldLoaders";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "src", "skills", "prayer-altars.json");

const loaders = createWorldLoaders(readCacheFiles(path.join(ROOT, "cache")));
const prayable = new Map<number, { name: string; action: string; sizeX: number; sizeY: number } | null>();
const typeOf = (id: number) => {
    if (!prayable.has(id)) {
        const t = loaders.locTypeLoader.load(id);
        const action = (t.actions ?? []).find((a) => !!a && /^pray(-at)?$/i.test(a));
        prayable.set(id, action ? { name: t.name, action, sizeX: t.sizeX, sizeY: t.sizeY } : null);
    }
    return prayable.get(id);
};

const altars: PrayerAltar[] = [];
for (const [mapX, mapY] of listMapSquares(loaders)) {
    const data = loaders.sceneBuilder.getLocData(mapX, mapY);
    if (!data) continue;
    let bridge: ((x: number, y: number) => boolean) | undefined;
    for (const loc of decodePlacedLocs(data)) {
        const t = typeOf(loc.id);
        if (!t) continue;
        if (!bridge) {
            const terrain = loaders.sceneBuilder.getTerrainData(mapX, mapY);
            const scene = new Scene(Scene.MAX_LEVELS, 64, 64);
            if (terrain) loaders.sceneBuilder.decodeTerrain(scene, terrain, 0, 0, mapX * 64, mapY * 64);
            bridge = (x, y) => !!terrain && (scene.tileRenderFlags[1][x][y] & 2) === 2;
        }
        // Rotated a quarter turn, the footprint swaps its sides.
        const turned = (loc.rotation & 1) === 1;
        altars.push({
            id: loc.id,
            name: t.name,
            action: t.action,
            x: mapX * 64 + loc.localX,
            y: mapY * 64 + loc.localY,
            plane: bridge(loc.localX, loc.localY) ? loc.level - 1 : loc.level,
            sizeX: turned ? t.sizeY : t.sizeX,
            sizeY: turned ? t.sizeX : t.sizeY,
        });
    }
}
altars.sort((a, b) => a.y - b.y || a.x - b.x);
fs.writeFileSync(OUT, JSON.stringify(altars) + "\n");
console.log(`${altars.length} prayer altars written to ${path.relative(ROOT, OUT)}`);
