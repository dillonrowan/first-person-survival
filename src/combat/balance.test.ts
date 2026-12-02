import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import type { ItemInfo } from "../world/ItemFormat";
import type { NpcAppearanceInfo } from "../world/NpcFormat";
import { isBlockingShield } from "../world/CacheShieldFormat";
import { type FightEstimate, type NpcInfo, estimateFight } from "./Balance";
import { BOSS_SETUPS, SHIELD_BLOCK_SETUPS, TIERS, type Tier } from "./BalanceSetups";

// The exported items and NPCs (public/world, committed): the same numbers the game fights with.
const world = (file: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../public/world/${file}`, import.meta.url)), "utf8"));
const items = new Map<string, ItemInfo>();
for (const item of world("items.json").items as ItemInfo[]) {
    const known = items.get(item.name);
    if (!known || (item.bonuses && !known.bonuses) || (item.heal !== undefined && known.heal === undefined)) items.set(item.name, item);
}
const appearances = world("npcs.json").appearances as NpcAppearanceInfo[];
const npcOf = (id: number): NpcInfo => {
    const a = appearances.find((x) => x.id === id);
    if (!a?.combat) throw new Error(`NPC ${id} has no combat stats`);
    return { stats: a.combat, styles: a.attackStyles ?? [{ style: "melee", weight: 1, hitPow: 0.7, minGap: 0 }], name: a.name, size: a.size };
};

describe.each(BOSS_SETUPS.map((s) => [s.spec.name, s] as const))("%s", (_, setup) => {
    const fights = Object.fromEntries(TIERS.map((t) => [t, estimateFight(setup.tiers[t], setup.spec, npcOf, items)])) as Record<Tier, FightEstimate>;

    it("a fresh account in bronze cannot win", () => {
        expect(fights.starter.margin).toBeLessThan(0.05);
    });

    it("each step up in levels and gear kills faster and takes no more damage", () => {
        for (let i = 1; i < TIERS.length; i++) {
            const lower = fights[TIERS[i - 1]];
            const higher = fights[TIERS[i]];
            expect(higher.ttk, `${TIERS[i]} kills faster than ${TIERS[i - 1]}`).toBeLessThan(lower.ttk);
            expect(higher.damageTaken, `${TIERS[i]} takes no more damage than ${TIERS[i - 1]}`).toBeLessThanOrEqual(lower.damageTaken * 1.001);
            expect(higher.margin, `${TIERS[i]} is safer than ${TIERS[i - 1]}`).toBeGreaterThan(lower.margin);
        }
    });

    it("the wiki's recommended setup wins standing still, and is much harder below it", () => {
        expect(fights.recommended.ttk).toBeLessThan(5 * 60);
        expect(fights.recommended.margin).toBeGreaterThanOrEqual(1);
        expect(fights.below.margin).toBeLessThan(fights.recommended.margin / 2);
    });

    it("maxed is much easier than recommended", () => {
        expect(fights.max.ttk).toBeLessThan(fights.recommended.ttk * 0.7);
        expect(fights.max.damageTaken).toBeLessThan(fights.recommended.damageTaken * 0.6);
        expect(fights.max.margin).toBeGreaterThan(1);
    });
});

it("shield block setups use real items, blocking shields, and one-handed weapons", () => {
    for (const setup of SHIELD_BLOCK_SETUPS) {
        for (const loadout of [setup.starter, setup.shielded]) {
            for (const name of loadout.gear) {
                expect(items.has(name), `${setup.name} ${loadout.name}: ${name}`).toBe(true);
            }
        }
        const shieldName = setup.shielded.gear.find((name) => items.get(name)?.slot === "shield");
        expect(shieldName, `${setup.name} has an off-hand shield`).toBeDefined();
        expect(isBlockingShield(shieldName!), `${setup.name} shield is blockable`).toBe(true);
        const weaponName = setup.shielded.gear.find((name) => items.get(name)?.slot === "weapon");
        expect(weaponName, `${setup.name} has a weapon`).toBeDefined();
        expect(items.get(weaponName!)?.twoHanded, `${setup.name} weapon is one-handed`).toBeUndefined();
    }
});
