import type { MeleeType } from "../world/ItemFormat";
import { hitChance } from "./Osrs";

/**
 * Weapon passive effects [OSRS Wiki: Passive effect, "Weapons", "Equipment sets"; each item's page],
 * plus the weapon mechanics that go with them: powered staves' built-in spells, crystal bows that
 * need no arrows, the scythe's extra hits on big targets, and enchanted bolt effects (which the
 * Zaryte crossbow strengthens).
 *
 * Left out, because the game has nothing they act on: ancient magicks (Zuriel's staff, the ancient
 * sceptres), demonbane spells (purging staff), werewolves (Wolfbane), the Tombs of Amascut (keris
 * partisan of the sun), holy water, blackjack knock-outs, Hallowfell's cleave (every swing already
 * hits all it sweeps) and the jade, topaz and sapphire bolt effects (they bind, drain magic or drain
 * prayer, which NPCs here do not have). Revenant ether and staff charges are not tracked: those
 * weapons always count as charged.
 */

/** What a passive needs to know of the target: a monster's wiki attributes, size and Magic. */
export type PassiveTarget = {
    name: string;
    /** Tiles along one side. */
    size: number;
    /** OSRS Wiki monster attributes: "dragon", "demon", "undead", "kalphite", "rat", "golem", "fiery"... */
    attributes: readonly string[];
    magic: number;
    magicAttack: number;
    /** Current hitpoints (ruby bolts take a share of them). */
    health: number;
};

/** What a passive needs to know of the attack. */
export type PassiveGear = {
    kind: "melee" | "ranged" | "magic";
    weapon?: string;
    /** Names of everything worn. */
    worn: readonly string[];
    ammo?: string;
    meleeType?: MeleeType;
    inWilderness: boolean;
    /** The visible Ranged level (bolt effects add a share of it). */
    rangedLevel: number;
    /** A powered staff's own spell, not a spellbook one. */
    builtInSpell?: boolean;
};

export type BoltName = "opal" | "pearl" | "dragonstone" | "diamond" | "ruby" | "onyx" | "emerald";

/** An enchanted bolt's effect: its chance on a PvM attack and how strong it is (1.1 with a Zaryte crossbow). */
export type BoltEffect = { name: BoltName; chance: number; strength: number };

/** How passives change one attack on one target. */
export type HitPlan = {
    /** Multipliers on the attack roll, each floored in turn. */
    accuracy: number[];
    /** Multipliers on the max hit, each floored in turn. */
    damage: number[];
    /** Added to the max hit after the multipliers (bone weapons, the colossal blade). */
    maxHitBonus: number;
    /** Osmumten's fang on stab: accuracy rolled twice. */
    doubleAccuracy: boolean;
    /** Osmumten's fang: a successful hit deals 15% to 85% of the max hit. */
    fangDamage: boolean;
    /** Keris against kalphites: chance of triple damage. */
    tripleChance: number;
    /** Scythe of Vitur: more hits on a big target, each with half the max hit of the one before. */
    extraHits: number;
    /** Sanguinesti staff's spell: a successful hit may deal 8 more and heal. */
    lifeLeech: boolean;
    bolt?: BoltEffect;
};

/** No passive at all: the plain OSRS roll. */
export const NO_PLAN: HitPlan = {
    accuracy: [],
    damage: [],
    maxHitBonus: 0,
    doubleAccuracy: false,
    fangDamage: false,
    tripleChance: 0,
    extraHits: 0,
    lifeLeech: false,
};

const has = (worn: readonly string[], pattern: RegExp) => worn.some((n) => pattern.test(n));
const is = (name: string | undefined, pattern: RegExp) => !!name && pattern.test(name);
const charged = (name: string | undefined) => !!name && !/\((u|uncharged|inactive)\)/i.test(name);

/** Twisted bow multipliers, percent [wiki: Twisted bow, the target's Magic level or Magic accuracy, at most 250]. */
export function twistedBowPercent(magic: number): { accuracy: number; damage: number } {
    const m = Math.min(250, Math.max(0, magic));
    const t = (3 * m) / 10;
    const accuracy = 140 + Math.floor((10 * t - 10) / 100) - Math.floor((t - 100) ** 2 / 100);
    const damage = 250 + Math.floor((10 * t - 14) / 100) - Math.floor((t - 140) ** 2 / 100);
    return { accuracy: Math.min(140, Math.max(0, accuracy)), damage: Math.min(250, Math.max(0, damage)) };
}

/** The Wilderness: the surface north of the ditch, the dungeons under it, and the wilderness boss lairs. [wiki: Wilderness] */
const WILDERNESS: readonly { minX: number; maxX: number; minY: number; maxY: number }[] = [
    { minX: 2944, maxX: 3391, minY: 3520, maxY: 3967 },
    { minX: 2944, maxX: 3391, minY: 9920, maxY: 10367 },
    // The King Black Dragon's lair (map square 35,73), reached through the Wilderness.
    { minX: 2240, maxX: 2303, minY: 4672, maxY: 4735 },
    // Hunter's End (Artio) and the Skeletal Tomb (Calvar'ion): map squares 27,180 and 29,180.
    { minX: 1728, maxX: 1791, minY: 11520, maxY: 11583 },
    { minX: 1856, maxX: 1919, minY: 11520, maxY: 11583 },
];

export function inWilderness(x: number, y: number): boolean {
    return WILDERNESS.some((a) => x >= a.minX && x <= a.maxX && y >= a.minY && y <= a.maxY);
}

/** A powered staff's built-in spell: max hit from the Magic level in use [wiki: Maximum magic hit]. */
export type PoweredStaff = { pattern: RegExp; id: string; name: string; maxHit: (magic: number) => number; color: number };

export const POWERED_STAVES: readonly PoweredStaff[] = [
    { pattern: /^Trident of the Seas/, id: "trident-of-the-seas", name: "Trident of the Seas", maxHit: (m) => Math.floor(m / 3) - 5, color: 0x3fb8ff },
    { pattern: /^Trident of the Swamp/, id: "trident-of-the-swamp", name: "Trident of the Swamp", maxHit: (m) => Math.floor(m / 3) - 2, color: 0x5fd35f },
    { pattern: /sanguinesti staff$/i, id: "sanguinesti-staff", name: "Sanguinesti staff", maxHit: (m) => Math.floor(m / 3), color: 0xd02020 },
    { pattern: /tumeken's shadow$/i, id: "tumekens-shadow", name: "Tumeken's shadow", maxHit: (m) => Math.floor(m / 3) + 1, color: 0x9a5cff },
    { pattern: /^Accursed sceptre$/, id: "accursed-sceptre", name: "Accursed sceptre", maxHit: (m) => Math.floor(m / 3) - 6, color: 0xb04bd8 },
    { pattern: /^Thammaron's sceptre$/, id: "thammarons-sceptre", name: "Thammaron's sceptre", maxHit: (m) => Math.floor(m / 3) - 8, color: 0xb04bd8 },
    { pattern: /^Warped sceptre/, id: "warped-sceptre", name: "Warped sceptre", maxHit: (m) => Math.floor((8 * m + 96) / 37), color: 0x7f5fd0 },
    { pattern: /^Eye of Ayak$/, id: "eye-of-ayak", name: "Eye of Ayak", maxHit: (m) => Math.floor(m / 3) - 6, color: 0xe0c040 },
    { pattern: /^Bone staff$/, id: "bone-staff", name: "Bone staff", maxHit: (m) => Math.floor(m / 3) + 5, color: 0xe8e0c8 },
];

/** The powered staff wielded, if it is one (and charged). The sceptres' "(a)" versions cast spellbook spells. */
export function poweredStaff(weapon: string | undefined): PoweredStaff | undefined {
    if (!charged(weapon)) return undefined;
    return POWERED_STAVES.find((s) => s.pattern.test(weapon!));
}

/**
 * Bows that make their own arrows: crystal bows, the bow of Faerdhinen, and the ether and essence
 * bows (Craw's, Webweaver, Venator). No ammunition is used, and none of its bonuses count [wiki].
 */
export function firesOwnArrows(weapon: string | undefined): boolean {
    return is(weapon, /^Crystal bow|^Bow of Faerdhinen(?! \(inactive\))|^(Craw's|Webweaver|Venator) bow$/);
}

/** Chance a combat spell keeps its runes [wiki: Staff of the dead 1/8, Kodai wand 3/20]. */
export function runeSaveChance(weapon: string | undefined): number {
    if (is(weapon, /^Kodai wand/)) return 3 / 20;
    if (is(weapon, /^(Toxic )?Staff of the dead|^Staff of light/i)) return 1 / 8;
    return 0;
}

/** Enchanted bolt effects, PvM chance [wiki: Enchanted bolts, "Chances of special effects occurring"]. */
const BOLTS: readonly [RegExp, BoltName, number][] = [
    [/^Opal (dragon )?bolts \(e\)/, "opal", 0.05],
    [/^Pearl (dragon )?bolts \(e\)/, "pearl", 0.06],
    [/^Emerald (dragon )?bolts \(e\)/, "emerald", 0.55],
    [/^Ruby (dragon )?bolts \(e\)/, "ruby", 0.06],
    [/^Diamond (dragon )?bolts \(e\)/, "diamond", 0.1],
    [/^Dragonstone (dragon )?bolts \(e\)/, "dragonstone", 0.06],
    [/^Onyx (dragon )?bolts \(e\)/, "onyx", 0.11],
];

export function boltEffect(ammo: string | undefined, weapon: string | undefined): BoltEffect | undefined {
    if (!ammo || !is(weapon, /crossbow/i)) return undefined;
    const found = BOLTS.find(([pattern]) => pattern.test(ammo));
    // The Zaryte crossbow strengthens the effects by 10% [wiki].
    return found && { name: found[1], chance: found[2], strength: is(weapon, /^Zaryte crossbow/) ? 1.1 : 1 };
}

/** Obsidian weapons the set and the berserker necklace work with [wiki: Obsidian equipment, Berserker necklace]. */
const OBSIDIAN_WEAPON = /^(Toktz-xil-ak|Toktz-xil-ek|Tzhaar-ket-om|Tzhaar-ket-em)/;

/** How the passives of the gear change an attack on `target`. */
export function hitPlan(gear: PassiveGear, target: PassiveTarget): HitPlan {
    const plan: HitPlan = {
        accuracy: [],
        damage: [],
        maxHitBonus: 0,
        doubleAccuracy: false,
        fangDamage: false,
        tripleChance: 0,
        extraHits: 0,
        lifeLeech: false,
    };
    const w = gear.weapon;
    const attr = (a: string) => target.attributes.includes(a);
    const both = (m: number) => {
        plan.accuracy.push(m);
        plan.damage.push(m);
    };
    if (gear.kind === "melee") {
        // Inquisitor's armour: 0.5% (helm), 1% (hauberk), 1% (plateskirt) to crush accuracy and damage.
        if (gear.meleeType === "crush") {
            const inquisitor =
                (has(gear.worn, /^Inquisitor's great helm/) ? 0.005 : 0) +
                (has(gear.worn, /^Inquisitor's hauberk/) ? 0.01 : 0) +
                (has(gear.worn, /^Inquisitor's plateskirt/) ? 0.01 : 0);
            if (inquisitor > 0) both(1 + inquisitor);
        }
        if (is(w, OBSIDIAN_WEAPON)) {
            if (has(gear.worn, /^Obsidian helmet/) && has(gear.worn, /^Obsidian platebody/) && has(gear.worn, /^Obsidian platelegs/)) both(1.1);
            if (has(gear.worn, /^Berserker necklace/)) plan.damage.push(1.2);
        }
        if (is(w, /^Dragon hunter lance/) && attr("dragon")) both(1.2);
        if (is(w, /^(Viggora's|Ursine) chainmace/) && charged(w) && gear.inWilderness) both(1.5);
        if (is(w, /^(Silverlight|Darklight)/) && attr("demon")) plan.damage.push(1.6);
        if (is(w, /^(Arclight|Emberlight)$/) && attr("demon")) both(1.7);
        if (is(w, /^Keris/) && !is(w, /of the sun|of amascut/) && attr("kalphite")) {
            if (is(w, /of breaching/)) plan.accuracy.push(1.33);
            plan.damage.push(1.33);
            plan.tripleChance = 1 / 51;
        }
        if (is(w, /^Leaf-bladed battleaxe/) && (attr("leafy") || /turoth|kurask/i.test(target.name))) plan.damage.push(1.175);
        if (is(w, /^Barronite mace/) && attr("golem")) both(1.15);
        if (is(w, /^Granite hammer/) && attr("golem")) both(1.3);
        if (is(w, /^Colossal blade/)) plan.maxHitBonus += 2 * Math.min(5, target.size);
        if (is(w, /^Bone mace/) && attr("rat")) plan.maxHitBonus += 10;
        if (is(w, /^Osmumten's fang/)) {
            plan.doubleAccuracy = gear.meleeType === "stab";
            plan.fangDamage = true;
        }
        // Two hits on a 2x2 target, three on anything bigger [wiki: Scythe of Vitur].
        if (is(w, /Scythe of Vitur$/) && charged(w)) plan.extraHits = Math.min(2, Math.max(0, target.size - 1));
    } else if (gear.kind === "ranged") {
        if (is(w, /twisted bow$/i)) {
            const tb = twistedBowPercent(Math.max(target.magic, target.magicAttack));
            plan.accuracy.push(tb.accuracy / 100);
            plan.damage.push(tb.damage / 100);
        }
        // Crystal armour with a crystal bow: +2.5/7.5/5% damage, +5/15/10% accuracy (helm, body, legs) [wiki].
        if (firesOwnArrows(w)) {
            const helm = has(gear.worn, /^Crystal helm/);
            const body = has(gear.worn, /^Crystal body/);
            const legs = has(gear.worn, /^Crystal legs/);
            const dmg = (helm ? 0.025 : 0) + (body ? 0.075 : 0) + (legs ? 0.05 : 0);
            if (dmg > 0) {
                plan.accuracy.push(1 + 2 * dmg);
                plan.damage.push(1 + dmg);
            }
        }
        if (is(w, /^Dragon hunter crossbow/) && attr("dragon")) {
            plan.accuracy.push(1.3);
            plan.damage.push(1.25);
        }
        if (is(w, /^(Craw's|Webweaver) bow/) && charged(w) && gear.inWilderness) both(1.5);
        if (is(w, /^Scorching bow/) && attr("demon")) both(1.3);
        if (is(w, /^Bone shortbow/) && attr("rat")) plan.maxHitBonus += 10;
        plan.bolt = boltEffect(gear.ammo, w);
    } else {
        if (is(w, /^Dragon hunter wand/) && attr("dragon")) {
            plan.accuracy.push(1.75);
            plan.damage.push(1.4);
        }
        if (is(w, /^(Thammaron's|Accursed) sceptre/) && charged(w) && gear.inWilderness) both(1.5);
        if (is(w, /^Bone staff/) && attr("rat")) plan.maxHitBonus += 10;
        plan.lifeLeech = !!gear.builtInSpell && is(w, /sanguinesti staff$/i);
    }
    return plan;
}

/** One attack resolved with its passives. */
export type RolledHit = {
    success: boolean;
    damage: number;
    /** The damage roll was the (passive-raised) max hit. */
    maxHit: boolean;
    /** Health the attacker gets back (life leech, onyx bolts). */
    heal: number;
    /** Share of the attacker's current health it pays (ruby bolts: 10%). */
    selfDamageShare: number;
    /** Poison severity the hit applies (emerald bolts). */
    poison: number;
    /** The bolt effect that went off, for a message. */
    bolt?: BoltName;
};

/** The attack roll and max hit after the plan's multipliers. */
export function planned(plan: HitPlan, attackRoll: number, maxHit: number): { attackRoll: number; maxHit: number } {
    return {
        attackRoll: plan.accuracy.reduce((r, m) => Math.floor(r * m), attackRoll),
        maxHit: plan.damage.reduce((h, m) => Math.floor(h * m), maxHit) + plan.maxHitBonus,
    };
}

/**
 * Rolls one attack with its passives. Without passives it draws exactly what the plain OSRS roll
 * does: one accuracy roll, then one damage roll on a hit. A successful hit deals at least 1.
 */
export function rollHit(
    plan: HitPlan,
    attackRoll: number,
    defenceRoll: number,
    maxHit: number,
    target: PassiveTarget,
    rangedLevel: number,
    random: () => number,
): RolledHit {
    const p = planned(plan, attackRoll, maxHit);
    let max = p.maxHit;
    const chance = hitChance(p.attackRoll, defenceRoll);
    const out: RolledHit = { success: false, damage: 0, maxHit: false, heal: 0, selfDamageShare: 0, poison: 0 };
    const bolt = plan.bolt && random() < plan.bolt.chance ? plan.bolt : undefined;
    if (bolt) out.bolt = bolt.name;
    // Ruby: the bolt's own damage instead of the hit [wiki: Ruby bolts (e)].
    if (bolt?.name === "ruby") {
        out.success = true;
        out.damage = Math.min(Math.floor(100 * bolt.strength), Math.floor(target.health * 0.2 * bolt.strength));
        out.selfDamageShare = 0.1;
        return out;
    }
    if (bolt?.name === "diamond") {
        // Armour piercing: the defence is ignored and the max hit raised 15% [wiki].
        out.success = true;
        max = Math.floor(max * (1 + 0.15 * bolt.strength));
    } else {
        out.success = random() < chance || (plan.doubleAccuracy && random() < chance);
    }
    // Opal, pearl and dragonstone land even on a miss, adding to a normal damage roll [wiki: Pearl bolts (e)].
    const flat =
        bolt?.name === "opal"
            ? Math.floor(rangedLevel * 0.1 * bolt.strength)
            : bolt?.name === "pearl"
              ? Math.floor((rangedLevel / (target.attributes.includes("fiery") ? 15 : 20)) * bolt.strength)
              : bolt?.name === "dragonstone" && !target.attributes.includes("fiery") && !target.attributes.includes("dragon")
                ? Math.floor(rangedLevel * 0.2 * bolt.strength)
                : 0;
    if (flat > 0) out.success = true;
    if (out.success) {
        let roll: number;
        if (plan.fangDamage) {
            const low = Math.floor(max * 0.15);
            roll = low + Math.floor(random() * (max - 2 * low + 1));
            out.maxHit = roll === max - low;
        } else {
            // A spell with no damage (Bind) lands for 0.
            roll = max > 0 ? Math.max(1, Math.floor(random() * (max + 1))) : 0;
            out.maxHit = max > 0 && roll === max;
        }
        if (plan.tripleChance > 0 && random() < plan.tripleChance) roll *= 3;
        out.damage = roll + flat;
        if (bolt?.name === "onyx" && !target.attributes.includes("undead")) {
            out.damage = Math.floor(out.damage * (1 + 0.2 * bolt.strength));
            out.heal = Math.floor(out.damage * 0.25);
        }
        if (bolt?.name === "emerald") out.poison = 25; // "5-damage poison"
        if (plan.lifeLeech && random() < 0.2) {
            out.damage += 8;
            out.heal += Math.floor(out.damage / 2);
        }
    }
    // The scythe's further hits: each its own accuracy roll and half the previous max.
    let extraMax = max;
    for (let k = 0; k < plan.extraHits; k++) {
        extraMax = Math.floor(extraMax / 2);
        if (random() < chance) {
            out.damage += Math.max(1, Math.floor(random() * (extraMax + 1)));
            out.success = true;
        }
    }
    return out;
}

/**
 * Expected damage of one attack with its passives (for the balance estimates): the same rules as
 * rollHit, averaged.
 */
export function expectedHit(plan: HitPlan, attackRoll: number, defenceRoll: number, maxHit: number, target: PassiveTarget, rangedLevel: number): number {
    const p = planned(plan, attackRoll, maxHit);
    const max = p.maxHit;
    const chance = hitChance(p.attackRoll, defenceRoll);
    const hitChanceNow = plan.doubleAccuracy ? 1 - (1 - chance) ** 2 : chance;
    const mean = (m: number) => (m <= 0 ? 0 : (1 + (m * (m + 1)) / 2) / (m + 1));
    let normal: number;
    if (plan.fangDamage) {
        const low = Math.floor(max * 0.15);
        normal = hitChanceNow * ((low + (max - low)) / 2);
    } else {
        normal = hitChanceNow * mean(max);
    }
    normal *= 1 + plan.tripleChance * 2;
    if (plan.lifeLeech) normal += hitChanceNow * 0.2 * 8;
    let extra = 0;
    let extraMax = max;
    for (let k = 0; k < plan.extraHits; k++) {
        extraMax = Math.floor(extraMax / 2);
        extra += chance * mean(extraMax);
    }
    const bolt = plan.bolt;
    if (!bolt) return normal + extra;
    let procced: number;
    switch (bolt.name) {
        case "ruby":
            procced = Math.min(Math.floor(100 * bolt.strength), Math.floor(target.health * 0.2 * bolt.strength));
            break;
        case "diamond":
            procced = mean(Math.floor(max * (1 + 0.15 * bolt.strength)));
            break;
        case "onyx":
            procced = normal * (1 + 0.2 * bolt.strength);
            break;
        case "opal":
            procced = mean(max) + Math.floor(rangedLevel * 0.1 * bolt.strength);
            break;
        case "pearl":
            procced = mean(max) + Math.floor((rangedLevel / (target.attributes.includes("fiery") ? 15 : 20)) * bolt.strength);
            break;
        case "dragonstone":
            procced = mean(max) + (target.attributes.includes("fiery") || target.attributes.includes("dragon") ? 0 : Math.floor(rangedLevel * 0.2 * bolt.strength));
            break;
        default:
            procced = normal;
    }
    return bolt.chance * procced + (1 - bolt.chance) * normal + extra;
}
