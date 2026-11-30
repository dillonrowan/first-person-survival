import { describe, expect, it } from "vitest";

import {
    NO_PLAN,
    type PassiveGear,
    type PassiveTarget,
    boltEffect,
    expectedHit,
    firesOwnArrows,
    hitPlan,
    inWilderness,
    planned,
    poweredStaff,
    rollHit,
    runeSaveChance,
    twistedBowPercent,
} from "./Passives";

const target = (over: Partial<PassiveTarget> = {}): PassiveTarget => ({
    name: "Monster",
    size: 1,
    attributes: [],
    magic: 1,
    magicAttack: 0,
    health: 100,
    ...over,
});
const gear = (over: Partial<PassiveGear>): PassiveGear => ({ kind: "melee", worn: [], inWilderness: false, rangedLevel: 99, ...over });
/** A random() that returns the given numbers in turn, then 0.5. */
const scripted = (...values: number[]) => () => values.shift() ?? 0.5;

describe("weapon passives", () => {
    it("twisted bow scales with the target's magic, capped at 140% accuracy", () => {
        expect(twistedBowPercent(250)).toEqual({ accuracy: 140, damage: 215 });
        expect(twistedBowPercent(400)).toEqual(twistedBowPercent(250));
        const low = twistedBowPercent(1);
        expect(low.accuracy).toBeLessThan(50);
        const plan = hitPlan(gear({ kind: "ranged", weapon: "Twisted bow" }), target({ magic: 50, magicAttack: 300 }));
        expect(plan.accuracy).toEqual([1.4]);
        expect(plan.damage).toEqual([2.15]);
    });

    it("dragon hunter weapons work only on dragons", () => {
        const kbd = target({ attributes: ["dragon", "fiery"] });
        expect(hitPlan(gear({ weapon: "Dragon hunter lance" }), kbd)).toMatchObject({ accuracy: [1.2], damage: [1.2] });
        expect(hitPlan(gear({ kind: "ranged", weapon: "Dragon hunter crossbow" }), kbd)).toMatchObject({ accuracy: [1.3], damage: [1.25] });
        expect(hitPlan(gear({ kind: "magic", weapon: "Dragon hunter wand" }), kbd)).toMatchObject({ accuracy: [1.75], damage: [1.4] });
        expect(hitPlan(gear({ weapon: "Dragon hunter lance" }), target())).toMatchObject({ accuracy: [], damage: [] });
    });

    it("Wilderness weapons get +50% only in the Wilderness, and only charged", () => {
        expect(inWilderness(3359, 10328)).toBe(true); // Callisto's den
        expect(inWilderness(1759, 11545)).toBe(true); // Hunter's End
        expect(inWilderness(3222, 3218)).toBe(false); // Lumbridge
        const there = gear({ kind: "ranged", weapon: "Craw's bow", inWilderness: true });
        expect(hitPlan(there, target())).toMatchObject({ accuracy: [1.5], damage: [1.5] });
        expect(hitPlan({ ...there, inWilderness: false }, target()).accuracy).toEqual([]);
        expect(hitPlan({ ...there, weapon: "Craw's bow (u)" }, target()).accuracy).toEqual([]);
        expect(hitPlan(gear({ weapon: "Ursine chainmace", inWilderness: true }), target()).damage).toEqual([1.5]);
        expect(hitPlan(gear({ kind: "magic", weapon: "Accursed sceptre", inWilderness: true }), target()).damage).toEqual([1.5]);
    });

    it("demon, kalphite, golem, leafy and rat weapons", () => {
        const demon = target({ attributes: ["demon"] });
        expect(hitPlan(gear({ weapon: "Arclight" }), demon)).toMatchObject({ accuracy: [1.7], damage: [1.7] });
        expect(hitPlan(gear({ weapon: "Silverlight" }), demon)).toMatchObject({ accuracy: [], damage: [1.6] });
        expect(hitPlan(gear({ kind: "ranged", weapon: "Scorching bow" }), demon)).toMatchObject({ accuracy: [1.3], damage: [1.3] });
        const kalphite = target({ attributes: ["kalphite"] });
        expect(hitPlan(gear({ weapon: "Keris" }), kalphite)).toMatchObject({ accuracy: [], damage: [1.33], tripleChance: 1 / 51 });
        expect(hitPlan(gear({ weapon: "Keris partisan of breaching" }), kalphite).accuracy).toEqual([1.33]);
        expect(hitPlan(gear({ weapon: "Granite hammer" }), target({ attributes: ["golem"] })).damage).toEqual([1.3]);
        expect(hitPlan(gear({ weapon: "Leaf-bladed battleaxe" }), target({ name: "Kurask" })).damage).toEqual([1.175]);
        const rat = target({ attributes: ["rat"] });
        expect(hitPlan(gear({ weapon: "Bone mace" }), rat).maxHitBonus).toBe(10);
        expect(hitPlan(gear({ kind: "ranged", weapon: "Bone shortbow" }), rat).maxHitBonus).toBe(10);
        expect(hitPlan(gear({ weapon: "Bone mace" }), target()).maxHitBonus).toBe(0);
    });

    it("colossal blade adds twice the size, at most 10", () => {
        expect(hitPlan(gear({ weapon: "Colossal blade" }), target({ size: 3 })).maxHitBonus).toBe(6);
        expect(hitPlan(gear({ weapon: "Colossal blade" }), target({ size: 7 })).maxHitBonus).toBe(10);
    });

    it("scythe hits twice on 2x2, three times on bigger", () => {
        const scythe = gear({ weapon: "Scythe of Vitur" });
        expect(hitPlan(scythe, target({ size: 1 })).extraHits).toBe(0);
        expect(hitPlan(scythe, target({ size: 2 })).extraHits).toBe(1);
        expect(hitPlan(scythe, target({ size: 5 })).extraHits).toBe(2);
        // All three land: 40, then up to 20, then up to 10.
        const r = rollHit(hitPlan(scythe, target({ size: 3 })), 1e6, 0, 40, target({ size: 3 }), 99, scripted(0, 0.999, 0, 0.999, 0, 0.999));
        expect(r.damage).toBe(40 + 20 + 10);
    });

    it("Osmumten's fang rolls accuracy twice on stab and deals 15% to 85% of the max", () => {
        const plan = hitPlan(gear({ weapon: "Osmumten's fang", meleeType: "stab" }), target());
        expect(plan).toMatchObject({ doubleAccuracy: true, fangDamage: true });
        // First roll misses, second lands; the top of the range is 85% of 60: 51.
        const r = rollHit(plan, 100, 100, 60, target(), 99, scripted(0.99, 0.1, 0.999));
        expect(r).toMatchObject({ success: true, damage: 51, maxHit: true });
        const low = rollHit(plan, 100, 100, 60, target(), 99, scripted(0.1, 0));
        expect(low.damage).toBe(9);
    });

    it("sets that need their weapon", () => {
        const crystal = gear({ kind: "ranged", weapon: "Bow of Faerdhinen", worn: ["Crystal helm", "Crystal body", "Crystal legs"] });
        const plan = hitPlan(crystal, target());
        expect(plan.accuracy[0]).toBeCloseTo(1.3);
        expect(plan.damage[0]).toBeCloseTo(1.15);
        expect(hitPlan({ ...crystal, weapon: "Magic shortbow" }, target()).accuracy).toEqual([]);
        const obsidian = gear({ weapon: "Toktz-xil-ak", worn: ["Obsidian helmet", "Obsidian platebody", "Obsidian platelegs", "Berserker necklace"] });
        expect(hitPlan(obsidian, target())).toMatchObject({ accuracy: [1.1], damage: [1.1, 1.2] });
        const inquisitor = gear({ weapon: "Inquisitor's mace", meleeType: "crush", worn: ["Inquisitor's great helm", "Inquisitor's hauberk", "Inquisitor's plateskirt"] });
        expect(hitPlan(inquisitor, target()).damage[0]).toBeCloseTo(1.025);
        expect(hitPlan({ ...inquisitor, meleeType: "stab" }, target()).damage).toEqual([]);
    });

    it("powered staves cast their own spell", () => {
        expect(poweredStaff("Trident of the Seas")?.maxHit(75)).toBe(20);
        expect(poweredStaff("Trident of the Swamp")?.maxHit(99)).toBe(31);
        expect(poweredStaff("Sanguinesti staff")?.maxHit(82)).toBe(27);
        expect(poweredStaff("Tumeken's shadow")?.maxHit(99)).toBe(34);
        expect(poweredStaff("Accursed sceptre")?.maxHit(99)).toBe(27);
        expect(poweredStaff("Warped sceptre")?.maxHit(99)).toBe(24);
        expect(poweredStaff("Accursed sceptre (a)")).toBeUndefined();
        expect(poweredStaff("Sanguinesti staff (uncharged)")).toBeUndefined();
        expect(poweredStaff("Staff of fire")).toBeUndefined();
        expect(hitPlan(gear({ kind: "magic", weapon: "Sanguinesti staff", builtInSpell: true }), target()).lifeLeech).toBe(true);
    });

    it("crystal and ether bows need no arrows; two staves keep runes", () => {
        expect(firesOwnArrows("Bow of Faerdhinen")).toBe(true);
        expect(firesOwnArrows("Crystal bow full")).toBe(true);
        expect(firesOwnArrows("Webweaver bow")).toBe(true);
        expect(firesOwnArrows("Magic shortbow")).toBe(false);
        expect(runeSaveChance("Kodai wand")).toBeCloseTo(0.15);
        expect(runeSaveChance("Staff of the Dead")).toBeCloseTo(0.125);
        expect(runeSaveChance("Staff of fire")).toBe(0);
    });
});

describe("enchanted bolts", () => {
    it("are crossbow ammunition, 10% stronger from a Zaryte crossbow", () => {
        expect(boltEffect("Ruby bolts (e)", "Rune crossbow")).toEqual({ name: "ruby", chance: 0.06, strength: 1 });
        expect(boltEffect("Diamond dragon bolts (e)", "Zaryte crossbow")).toEqual({ name: "diamond", chance: 0.1, strength: 1.1 });
        expect(boltEffect("Ruby bolts (e)", "Magic shortbow")).toBeUndefined();
        expect(boltEffect("Runite bolts", "Rune crossbow")).toBeUndefined();
    });

    it("ruby takes a fifth of the target's health, at most 100 (110 with a Zaryte crossbow)", () => {
        const plan = { ...NO_PLAN, bolt: boltEffect("Ruby bolts (e)", "Zaryte crossbow") };
        const r = rollHit(plan, 1, 1e6, 40, target({ health: 1000 }), 99, scripted(0));
        expect(r).toMatchObject({ success: true, damage: 110, selfDamageShare: 0.1, bolt: "ruby" });
        expect(rollHit(plan, 1, 1e6, 40, target({ health: 200 }), 99, scripted(0)).damage).toBe(44);
    });

    it("diamond ignores the defence and raises the max hit 15%", () => {
        const plan = { ...NO_PLAN, bolt: boltEffect("Diamond bolts (e)", "Rune crossbow") };
        const r = rollHit(plan, 1, 1e6, 40, target(), 99, scripted(0, 0.999));
        expect(r).toMatchObject({ success: true, damage: 46, bolt: "diamond" });
    });

    it("opal and pearl add a share of the Ranged level even on a miss; dragonstone not on dragons", () => {
        const opal = { ...NO_PLAN, bolt: boltEffect("Opal bolts (e)", "Rune crossbow") };
        expect(rollHit(opal, 1, 1e6, 40, target(), 99, scripted(0, 0.99, 0)).damage).toBe(1 + 9);
        const pearl = { ...NO_PLAN, bolt: boltEffect("Pearl bolts (e)", "Rune crossbow") };
        expect(rollHit(pearl, 1, 1e6, 40, target({ attributes: ["fiery"] }), 99, scripted(0, 0.99, 0)).damage).toBe(1 + 6);
        const dragonstone = { ...NO_PLAN, bolt: boltEffect("Dragonstone bolts (e)", "Rune crossbow") };
        expect(rollHit(dragonstone, 1, 1e6, 40, target({ attributes: ["dragon"] }), 99, scripted(0, 0.99)).success).toBe(false);
    });
});

describe("rolling", () => {
    it("without passives draws an accuracy roll and, on a hit, a damage roll", () => {
        let draws = 0;
        const random = () => (draws++, 0.5);
        const r = rollHit(NO_PLAN, 1000, 10, 20, target(), 99, random);
        expect(r.success).toBe(true);
        expect(draws).toBe(2);
        expect(r.damage).toBe(10);
    });

    it("applies the multipliers in turn, floored, then the flat bonus", () => {
        expect(planned({ ...NO_PLAN, accuracy: [1.5, 1.2], damage: [1.25], maxHitBonus: 10 }, 1000, 33)).toEqual({ attackRoll: 1800, maxHit: 51 });
    });

    it("expected damage follows the rolls", () => {
        const plain = expectedHit(NO_PLAN, 1e6, 0, 10, target(), 99);
        expect(plain).toBeCloseTo((1 + 55) / 11, 1);
        const scythe = hitPlan(gear({ weapon: "Scythe of Vitur" }), target({ size: 3 }));
        expect(expectedHit(scythe, 1e6, 0, 40, target({ size: 3 }), 99)).toBeGreaterThan(expectedHit(NO_PLAN, 1e6, 0, 40, target(), 99) * 1.6);
    });
});
