import { describe, expect, it } from "vitest";

import { isBlockingShield } from "./CacheShieldFormat";

describe("which off-hand items are shields", () => {
    it("counts shields, wards, bucklers and the toktz-ket-xil", () => {
        for (const name of [
            "Wooden shield", "Bronze sq shield", "Rune kiteshield", "Anti-dragon shield", "Dragonfire shield",
            "Toktz-ket-xil", "Elysian spirit shield", "Crystal shield", "Malediction ward", "Odium ward",
            "Elidinis' ward (f)", "Twisted buckler", "Rondache",
        ]) {
            expect(isBlockingShield(name), name).toBe(true);
        }
    });

    it("leaves out defenders, books, tomes and other off-hand items", () => {
        for (const name of [
            "Dragon defender", "Avernic defender", "Mage's book", "Unholy book", "Tome of fire", "Book of Law",
            "Arcane grimoire", "Lit bug lantern",
        ]) {
            expect(isBlockingShield(name), name).toBe(false);
        }
    });
});
