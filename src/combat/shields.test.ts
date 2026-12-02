import { describe, expect, it } from "vitest";

import { NO_BONUSES } from "../world/ItemFormat";
import type { DefenceType } from "../world/NpcFormat";
import { shieldNegateChance } from "./Shields";

const shield = (defStab: number, defSlash: number, defCrush: number, defRanged: number, defMagic: number) => ({
    ...NO_BONUSES,
    defStab,
    defSlash,
    defCrush,
    defRanged,
    defMagic,
});

// Bonuses from public/world/items.json; chances as stab, slash, crush, ranged, magic.
const TABLE = [
    ["Wooden shield", shield(4, 5, 3, 4, 1), [0.0125, 0.015625, 0.009375, 0.0125, 0.003125]],
    ["Bronze kiteshield", shield(5, 7, 6, 6, -1), [0.015625, 0.021875, 0.01875, 0.01875, 0]],
    ["Rune kiteshield", shield(44, 48, 46, 46, -1), [0.1375, 0.15, 0.14375, 0.14375, 0]],
    ["Dragon kiteshield", shield(56, 60, 58, 58, -1), [0.175, 0.1875, 0.18125, 0.18125, 0]],
    ["Elysian spirit shield", shield(63, 65, 75, 57, 2), [0.196875, 0.203125, 0.234375, 0.178125, 0.00625]],
    ["Crystal shield", shield(51, 54, 53, 80, 0), [0.159375, 0.16875, 0.165625, 0.25, 0]],
    ["Spectral spirit shield", shield(53, 55, 73, 52, 30), [0.165625, 0.171875, 0.228125, 0.1625, 0.09375]],
] as const;

const TYPES: DefenceType[] = ["stab", "slash", "crush", "standard", "magic"];

describe("shield negate chance", () => {
    it.each(TABLE)("%s", (_name, bonuses, expected) => {
        TYPES.forEach((type, i) => expect(shieldNegateChance(bonuses, type), type).toBeCloseTo(expected[i], 10));
    });

    it("is capped at the maximum and never below 0", () => {
        expect(shieldNegateChance(shield(0, 100, 0, 0, 0), "slash")).toBe(0.25);
        expect(shieldNegateChance(shield(0, -5, 0, 0, 0), "slash")).toBe(0);
    });

    it("uses the ranged defence for every ranged type", () => {
        const b = shield(0, 0, 0, 46, 0);
        expect(shieldNegateChance(b, "light")).toBe(shieldNegateChance(b, "standard"));
        expect(shieldNegateChance(b, "heavy")).toBe(shieldNegateChance(b, "standard"));
    });
});
