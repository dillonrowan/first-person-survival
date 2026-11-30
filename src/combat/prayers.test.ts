import { describe, expect, it } from "vitest";

import { xpForLevel } from "./Osrs";
import { PRAYERS, PlayerPrayers, drainResistance, prayerById, secondsPerPoint } from "./Prayers";
import { PlayerSkills } from "./Skills";

const skillsAt = (prayer: number, defence = 1) => {
    const s = new PlayerSkills();
    s.setXp("prayer", xpForLevel(prayer));
    s.setXp("defence", xpForLevel(defence));
    return s;
};

describe("prayer book", () => {
    it("has the wiki's levels and drain effects", () => {
        expect(PRAYERS).toHaveLength(29);
        expect(prayerById("protectFromMelee")).toMatchObject({ level: 43, drain: 12, protect: "melee" });
        expect(prayerById("piety")).toMatchObject({ level: 70, defenceLevel: 70, drain: 24, attack: 0.2, strength: 0.23, defence: 0.25 });
        expect(prayerById("thickSkin").drain).toBe(1);
    });

    it("drains a point every 0.6 x resistance / effect seconds", () => {
        expect(drainResistance(0)).toBe(60);
        expect(drainResistance(15)).toBe(90);
        expect(secondsPerPoint(12, 0)).toBeCloseTo(3);
        expect(secondsPerPoint(24, 0)).toBeCloseTo(1.5);
        expect(secondsPerPoint(1, 0)).toBeCloseTo(36);
    });
});

describe("PlayerPrayers", () => {
    it("needs the levels and some prayer points", () => {
        const p = new PlayerPrayers(skillsAt(42));
        expect(p.activate("protectFromMelee")).toBe(false);
        expect(p.blocked("protectFromMelee")).toMatch(/Prayer level of 43/);
        const q = new PlayerPrayers(skillsAt(99, 60));
        expect(q.blocked("piety")).toMatch(/Defence level of 70/);
        expect(q.activate("eagleEye")).toBe(true);
    });

    it("turns off the prayers a new one conflicts with", () => {
        const p = new PlayerPrayers(skillsAt(99, 99));
        p.activate("burstOfStrength");
        p.activate("clarityOfThought");
        p.activate("thickSkin");
        expect(p.active).toEqual(["thickSkin", "burstOfStrength", "clarityOfThought"]);
        // A ranged prayer turns off attack and strength prayers, not defence ones.
        p.activate("sharpEye");
        expect(p.active).toEqual(["thickSkin", "sharpEye"]);
        // Piety takes every boost slot.
        p.activate("piety");
        p.activate("rapidHeal");
        expect(p.active).toEqual(["rapidHeal", "piety"]);
        // Overheads exclude each other only.
        p.activate("protectFromMagic");
        p.activate("protectFromMelee");
        expect(p.active).toEqual(["rapidHeal", "protectFromMelee", "piety"]);
        expect(p.protecting).toBe("melee");
        expect(p.boosts).toMatchObject({ attack: 1.2, strength: 1.23, defence: 1.25 });
    });

    it("drains points on game ticks and switches off at 0", () => {
        const skills = skillsAt(10);
        const p = new PlayerPrayers(skills);
        const messages: string[] = [];
        p.onMessage = (m) => messages.push(m);
        p.activate("rockSkin"); // 6 per tick: a point every 6 s
        for (let t = 0; t < 6.05; t += 0.05) p.update(0.05);
        expect(skills.current("prayer")).toBe(9);
        for (let t = 0; t < 60; t += 0.05) p.update(0.05);
        expect(skills.current("prayer")).toBe(0);
        expect(p.active).toEqual([]);
        expect(messages.at(-1)).toMatch(/run out of Prayer points/);
    });

    it("lasts longer with a prayer bonus", () => {
        const skills = skillsAt(10);
        const p = new PlayerPrayers(skills);
        p.prayerBonus = () => 30; // resistance 120: a point every 12 s
        p.activate("rockSkin");
        for (let t = 0; t < 12.05; t += 0.05) p.update(0.05);
        expect(skills.current("prayer")).toBe(9);
    });

    it("toggles the quick prayers, skipping those the levels do not allow", () => {
        const p = new PlayerPrayers(skillsAt(45, 1));
        expect(p.quickPrayers).toEqual(["protectFromMelee", "piety"]);
        p.toggleQuickPrayers();
        expect(p.active).toEqual(["protectFromMelee"]);
        expect(p.quickOn).toBe(true);
        p.toggleQuickPrayers();
        expect(p.active).toEqual([]);
        p.toggleQuick("eagleEye");
        p.toggleQuick("protectFromMissiles");
        expect(p.quickPrayers).toEqual(["protectFromMissiles", "eagleEye"]);
    });
});

describe("boosts and drains", () => {
    it("boosts from the base level and never stacks", () => {
        const s = new PlayerSkills();
        s.setXp("melee", xpForLevel(99));
        s.setXp("defence", xpForLevel(99));
        s.boost("attack", 19);
        s.boost("strength", 19);
        s.boost("defence", 19);
        s.boost("defence", 10);
        expect([s.attackLevel(), s.strengthLevel(), s.current("defence")]).toEqual([118, 118, 118]);
        expect(s.current("melee")).toBe(99);
        expect(s.boosted("melee")).toBe(true);
    });

    it("decays boosts every 60 s (90 with Preserve) and restores drains every 60 s (30 with Rapid Restore)", () => {
        const s = new PlayerSkills();
        s.setXp("melee", xpForLevel(50));
        s.setXp("ranged", xpForLevel(50));
        s.boost("attack", 5);
        s.drain("ranged", 5);
        s.update(59);
        expect(s.attackLevel()).toBe(55);
        s.update(1);
        expect([s.attackLevel(), s.current("ranged")]).toEqual([54, 46]);
        s.update(30, { rapidRestore: true, preserve: true });
        expect([s.attackLevel(), s.current("ranged")]).toEqual([54, 47]);
        s.update(60, { rapidRestore: true, preserve: true });
        expect([s.attackLevel(), s.current("ranged")]).toEqual([53, 49]);
    });

    it("holds a divine boost, and never restores prayer points by itself", () => {
        const s = new PlayerSkills();
        s.setXp("magic", xpForLevel(80));
        s.setXp("prayer", xpForLevel(80));
        s.boost("magic", 4, 300);
        s.drain("prayer", 30);
        s.update(299);
        expect(s.current("magic")).toBe(84);
        expect(s.current("prayer")).toBe(50);
        s.update(61);
        expect(s.current("magic")).toBe(83);
        expect(s.current("prayer")).toBe(50);
        expect(s.restore("prayer", 100)).toBe(30);
        expect(s.current("prayer")).toBe(80);
    });

    it("lowers Attack and Strength apart, and restores them", () => {
        const s = new PlayerSkills();
        s.setXp("melee", xpForLevel(60));
        s.boost("strength", 10);
        s.lower("strength", 12);
        expect(s.strengthLevel()).toBe(58);
        expect(s.attackLevel()).toBe(60);
        expect(s.drained("melee")).toBe(true);
        s.restore("melee", 1);
        expect(s.strengthLevel()).toBe(59);
        s.lower("attack", 5);
        s.update(60);
        expect([s.attackLevel(), s.strengthLevel()]).toEqual([56, 60]);
        s.resetTemporary();
        expect([s.attackLevel(), s.strengthLevel()]).toEqual([60, 60]);
    });
});
