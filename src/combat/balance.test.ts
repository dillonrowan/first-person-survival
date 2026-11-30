import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import type { ItemInfo } from "../world/ItemFormat";
import type { NpcAppearanceInfo } from "../world/NpcFormat";
import { type FightEstimate, type NpcInfo, estimateFight } from "./Balance";
import { BOSS_SETUPS, TIERS, type Tier } from "./BalanceSetups";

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

/**
 * Bosses whose OSRS strategy needs what the game does not have yet: Callisto is fought from range
 * while frozen ("a method of freezing the boss in place is strongly recommended" [wiki]); without
 * freezes the recommended ranger has to move or block to survive him. Their recommended setup must
 * still come close.
 */
const NEEDS_MOVEMENT = new Set(["Callisto"]);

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

    it("the wiki's recommended setup wins standing still, and is a real fight below it", () => {
        expect(fights.recommended.ttk).toBeLessThan(5 * 60);
        expect(fights.recommended.margin).toBeGreaterThanOrEqual(NEEDS_MOVEMENT.has(setup.spec.name) ? 0.6 : 1);
        expect(fights.below.margin).toBeLessThan(1);
    });

    it("maxed is much easier than recommended", () => {
        expect(fights.max.ttk).toBeLessThan(fights.recommended.ttk * 0.7);
        expect(fights.max.damageTaken).toBeLessThan(fights.recommended.damageTaken * 0.6);
        expect(fights.max.margin).toBeGreaterThan(1);
    });
});
