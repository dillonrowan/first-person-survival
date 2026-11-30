// Exports the OSRS prayer icons from the cache into one atlas (public/ui/prayers.png and
// prayers.json). Reads only the sprite index; takes seconds and deletes nothing.
//
//   npm run export-prayer-icons
//
// The sprite ids are the client's (RuneLite SpriteID.PRAYER_*), checked by eye against the wiki's
// icons: 115-134 are the first prayers (127-129 the three protection prayers), 502-505 Hawk Eye to
// Mystic Might, 945-947 Chivalry, Piety and Preserve, 1420-1421 Rigour and Augury.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { PrayerId } from "../../src/combat/Prayers";
import type { PrayerIconAtlas } from "../../src/ui/PrayerIcons";
import { readCacheFiles } from "./cache-files";
import { encodePng } from "./png";
import { SpriteLoader } from "./rs/sprite/SpriteLoader";
import { createWorldLoaders } from "./WorldLoaders";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT_DIR = path.join(ROOT, "public", "ui");

export const PRAYER_SPRITES: Record<PrayerId, number> = {
    thickSkin: 115,
    burstOfStrength: 116,
    clarityOfThought: 117,
    rockSkin: 118,
    superhumanStrength: 119,
    improvedReflexes: 120,
    rapidRestore: 121,
    rapidHeal: 122,
    protectItem: 123,
    steelSkin: 124,
    ultimateStrength: 125,
    incredibleReflexes: 126,
    protectFromMagic: 127,
    protectFromMissiles: 128,
    protectFromMelee: 129,
    redemption: 130,
    retribution: 131,
    smite: 132,
    sharpEye: 133,
    mysticWill: 134,
    hawkEye: 502,
    mysticLore: 503,
    eagleEye: 504,
    mysticMight: 505,
    chivalry: 945,
    piety: 946,
    preserve: 947,
    rigour: 1420,
    augury: 1421,
};

const loaders = createWorldLoaders(readCacheFiles(path.join(ROOT, "cache")));
const sprites = Object.entries(PRAYER_SPRITES).map(([id, sprite]) => {
    const s = SpriteLoader.loadIntoIndexedSprite(loaders.spriteIndex, sprite);
    if (!s) throw new Error(`Prayer sprite ${sprite} (${id}) not in the cache`);
    return { id: id as PrayerId, s };
});
const cell = Math.max(...sprites.map(({ s }) => Math.max(s.width, s.height)));
const cols = 8;
const width = cell * cols;
const height = cell * Math.ceil(sprites.length / cols);
const atlas = new Uint8Array(width * height * 4);
const manifest: PrayerIconAtlas = { image: "prayers.png", cell, icons: {} as PrayerIconAtlas["icons"] };
sprites.forEach(({ id, s }, k) => {
    const ox = (k % cols) * cell + Math.floor((cell - s.width) / 2);
    const oy = Math.floor(k / cols) * cell + Math.floor((cell - s.height) / 2);
    for (let y = 0; y < s.subHeight; y++) {
        for (let x = 0; x < s.subWidth; x++) {
            const index = s.pixels[x + y * s.subWidth] & 0xff;
            if (index === 0) continue;
            const rgb = s.palette[index];
            const at = ((oy + y + s.yOffset) * width + ox + x + s.xOffset) * 4;
            atlas.set([(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255, 255], at);
        }
    }
    manifest.icons[id] = { x: (k % cols) * cell, y: Math.floor(k / cols) * cell };
});

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, "prayers.png"), encodePng(width, height, atlas));
fs.writeFileSync(path.join(OUT_DIR, "prayers.json"), JSON.stringify(manifest, null, 1) + "\n");
console.log(`Exported ${sprites.length} prayer icons to public/ui/prayers.png`);
