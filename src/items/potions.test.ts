import { describe, expect, it } from "vitest";

import { Combatant } from "../combat/Combatant";
import { xpForLevel } from "../combat/Osrs";
import { PlayerSkills } from "../combat/Skills";
import { Antifire, applyPotion, potionBaseName, potionEffect } from "./Potions";

function target(levels: Partial<Record<"melee" | "defence" | "ranged" | "magic" | "prayer" | "hitpoints", number>>) {
    const skills = new PlayerSkills();
    for (const [id, level] of Object.entries(levels)) skills.setXp(id as "melee", xpForLevel(level));
    const combatant = new Combatant(levels.hitpoints ?? 10);
    return { skills, combatant, antifire: new Antifire(), stamina: { value: 0, max: 9 } };
}

const drink = (name: string, t: ReturnType<typeof target>) => applyPotion(potionEffect(name)!, t);

describe("potions", () => {
    it("names doses and mixes", () => {
        expect(potionBaseName("Super restore(3)")).toBe("Super restore");
        expect(potionBaseName("Antipoison potion (4)")).toBe("Antipoison potion");
        expect(potionEffect("Shark")).toBeUndefined();
        expect(potionEffect("Superattack mix(2)")?.heal?.flat).toBe(6);
    });

    it("super combat boosts 5 + 15% of each base level", () => {
        const t = target({ melee: 99, defence: 99 });
        drink("Super combat potion(4)", t);
        expect([t.skills.attackLevel(), t.skills.strengthLevel(), t.skills.current("defence")]).toEqual([118, 118, 118]);
        const u = target({ melee: 50 });
        drink("Super attack(4)", u);
        expect([u.skills.attackLevel(), u.skills.strengthLevel()]).toEqual([62, 50]);
    });

    it("ranging and magic potions", () => {
        const t = target({ ranged: 99, magic: 99 });
        drink("Ranging potion(4)", t);
        drink("Magic potion(4)", t);
        expect([t.skills.current("ranged"), t.skills.current("magic")]).toEqual([112, 103]);
    });

    it("prayer potion and super restore", () => {
        const t = target({ prayer: 70, ranged: 70 });
        t.skills.drain("prayer", 60);
        drink("Prayer potion(4)", t);
        expect(t.skills.current("prayer")).toBe(10 + 7 + 17);
        t.skills.drain("ranged", 30);
        drink("Super restore(4)", t);
        expect(t.skills.current("ranged")).toBe(40 + 8 + 17);
        expect(t.skills.current("prayer")).toBe(34 + 25);
        drink("Super restore(3)", t);
        expect(t.skills.current("prayer")).toBe(70);
    });

    it("Saradomin brew heals above the maximum and lowers offence", () => {
        const t = target({ hitpoints: 99, defence: 99, melee: 99, ranged: 99 });
        drink("Saradomin brew(4)", t);
        expect(t.combatant.health).toBe(99 + 16);
        expect(t.skills.current("defence")).toBe(99 + 21);
        expect(t.skills.attackLevel()).toBe(99 - 11);
        expect(t.skills.current("ranged")).toBe(99 - 11);
    });

    it("Zamorak brew hurts and boosts", () => {
        const t = target({ hitpoints: 99, defence: 99, melee: 99 });
        drink("Zamorak brew(4)", t);
        expect(t.skills.attackLevel()).toBe(99 + 21);
        expect(t.skills.strengthLevel()).toBe(99 + 13);
        expect(t.skills.current("defence")).toBe(99 - 11);
        expect(t.combatant.health).toBe(99 - 11);
    });

    it("divine potions cost 10 hitpoints and need more than 10", () => {
        const t = target({ hitpoints: 10, ranged: 80 });
        expect(drink("Divine ranging potion(4)", t)).toMatch(/more than 10 hitpoints/);
        expect(t.skills.current("ranged")).toBe(80);
        const u = target({ hitpoints: 50, ranged: 80 });
        expect(drink("Divine ranging potion(4)", u)).toBeUndefined();
        expect(u.combatant.health).toBe(40);
        u.skills.update(299);
        expect(u.skills.current("ranged")).toBe(92);
    });

    it("antipoison cures and keeps poison off", () => {
        const t = target({});
        t.combatant.poison.apply(40);
        drink("Superantipoison(4)", t);
        expect(t.combatant.poison.active).toBe(false);
        expect(t.combatant.poison.apply(40)).toBe(false);
        t.combatant.poison.update(361);
        expect(t.combatant.poison.apply(40)).toBe(true);
    });

    it("antifire lasts its time, warns, and is not replaced by a weaker one", () => {
        const t = target({});
        const messages: string[] = [];
        t.antifire.onMessage = (m) => messages.push(m);
        drink("Extended super antifire(4)", t);
        drink("Antifire potion(4)", t);
        expect(t.antifire.active).toBe("super");
        t.antifire.update(350);
        expect(messages).toEqual(["Your super antifire potion is about to expire."]);
        t.antifire.update(11);
        expect(t.antifire.active).toBeUndefined();
        expect(messages.at(-1)).toBe("Your super antifire potion has expired.");
    });

    it("energy potions refill the stamina bar", () => {
        const t = target({});
        drink("Super energy(4)", t);
        expect(t.stamina.value).toBeCloseTo(1.8);
    });
});
