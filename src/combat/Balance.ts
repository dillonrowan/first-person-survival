import type { AttackStyle, NpcStyledAttackInfo } from "../npc/AttackStyle";
import { NpcAttacker, attacksFromStyles } from "../npc/NpcAttacks";
import { breathMax, dragonfireMax, type DragonfireProtection } from "../npc/NpcSpells";
import type { EquipmentBonuses, ItemInfo } from "../world/ItemFormat";
import type { NpcCombatStats } from "../world/NpcFormat";
import { MELEE_STYLES, RANGED_STYLES } from "./CombatStyles";
import { sumBonuses } from "./Equipment";
import {
    TICK_SECONDS,
    hitChance,
    npcAttackRoll,
    npcDefenceRoll,
    npcMaxHit,
    playerDefenceRoll,
    playerMagicAttack,
    playerMeleeAttack,
    playerRangedAttack,
} from "./Osrs";
import { FREEZE_IMMUNITY_SECONDS } from "../npc/Npc";
import { NO_PRAYER_BOOSTS, type PrayerBoosts, type PrayerId, type ProtectedStyle, prayerById, secondsPerPoint } from "./Prayers";
import { amountFor, potionEffect } from "../items/Potions";
import { SPELLS, SPELL_TICKS } from "./Spells";
import { type PassiveTarget, expectedHit, firesOwnArrows, hitPlan, poweredStaff } from "./Passives";

/**
 * A fight estimate for balancing: expected damage per second both ways from the game's own OSRS
 * formulas (Osrs.ts), the game's NPC attack rhythm (NpcAttacker), prayers and potions, and the
 * player's food and prayer points. It assumes average aim (hit-zone factor 1), a player who neither
 * dodges projectiles nor blocks blows, and who steps off most marked tiles (HAZARD_DODGE): a
 * better player has an easier fight than this. Used by balance.test.ts.
 */

export type Levels = { melee: number; defence: number; ranged: number; magic: number; hitpoints: number; prayer: number };

export type Loadout = {
    name: string;
    levels: Levels;
    style: "melee" | "ranged" | "magic";
    /** Worn item names (weapon first). Ammunition goes in the list too. */
    gear: string[];
    /** Spell id for magic (Spells.ts). */
    spell?: string;
    /** Boost prayers kept on for the whole fight (Piety, Rigour...). */
    prayers?: PrayerId[];
    /** Protection prayers allowed (the Prayer level decides which exist). */
    protect?: boolean;
    /** Boost potion drunk before the fight and kept topped up. */
    potion?: string;
    /** Anti-dragon shield is part of `gear`; antifire potion kind when brought. */
    antifire?: "regular" | "super";
    food: { name: string; count: number };
    prayerPotions?: number;
    /** A binding spell (Spells.ts id) cast to hold the boss while shooting from range. */
    freeze?: string;
};

/** What a boss fight adds to the NPC's own stats. */
export type BossSpec = {
    id: number;
    name: string;
    /** Health it gets back or brings along: Scurrius eating, Vet'ion's second form, minions to kill. */
    extraHp?: number;
    /** Share of the fight the player's damage counts (Vet'ion's 90% resistance until the hounds die). */
    damageShare?: number;
    /** Attacks per second multiplier of a phase-weighted fight (Scurrius's faster last phase). */
    pace?: number;
    /**
     * Share of the time the player has the right protection prayer up against a boss that switches
     * styles (1 for a single protectable style). [design: a player who reads the attacks]
     */
    prayerCoverage?: number;
    /** Per style: what gets through the matching prayer (NpcAttack.throughPrayer). */
    throughPrayer?: Partial<Record<AttackStyle, { share?: number; max?: number }>>;
    /** Per style: least damage of a landed hit (Callisto's swipe). */
    minHit?: Partial<Record<AttackStyle, number>>;
    /** Breath split: share of fiery breath among the dragonfire attacks (King Black Dragon: 0.5). */
    fieryShare?: number;
    /**
     * Damage per second of the attacks that hit tiles (falling bricks, lightning, a shield bash, bear
     * traps) on a player who never steps off a marked tile. No prayer stops them.
     */
    hazardDps?: number;
    /** The styles it hits the player with itself; absent: all of its exported styles (Vet'ion: none, only tiles). */
    styles?: readonly AttackStyle[];
    /** Which freezes land whatever the roll with a magic attack bonus of 0 or more (Callisto's first, Artio's every one). */
    sureFreezes?: "first" | "every";
    /** In the Wilderness: Craw's bow, the chainmaces and the sceptres get their bonus. */
    wilderness?: boolean;
    /** Minions that fight alongside it: how many, and the share of the fight they are alive. */
    minions?: { id: number; count: number; share: number; throughPrayer?: { share?: number; max?: number } };
};

/** Seconds a boss takes to close in again after a freeze wears off. [design] */
export const FREEZE_APPROACH_SECONDS = 1.5;

/**
 * Share of tile attacks an average player steps away from in time: lightning glows 1.2 s and rubble
 * casts its shadow 1.8 s before it lands, time enough to walk clear of a 3x3. [design]
 */
export const HAZARD_DODGE = 0.75;

export type NpcInfo = { stats: NpcCombatStats; styles: readonly NpcStyledAttackInfo[]; name?: string; size?: number };

export type FightEstimate = {
    accuracy: number;
    maxHit: number;
    /** Player damage per second on the boss. */
    dps: number;
    /** Seconds to kill, extra health included. */
    ttk: number;
    /** Boss damage per second on the player, after prayers. */
    incomingDps: number;
    /** Expected damage taken over the kill. */
    damageTaken: number;
    /** Hitpoints plus everything the food heals. */
    sustain: number;
    /** sustain / damageTaken: above 1 the player outlasts the boss on average. */
    margin: number;
    /** Seconds the prayer points (and prayer potions) last with the prayers in use. */
    prayerLasts: number;
};

const NO_PRAYERS: PrayerId[] = [];

/** Expected damage of a successful player hit, 0..max with 0 raised to 1. */
const expectedPlayerHit = (max: number) => (max <= 0 ? 0 : (1 + (max * (max + 1)) / 2) / (max + 1));

/** Attacks per second of each style, weighted by each attack's rate as the game resolves them. */
export function npcCadence(npc: NpcInfo, seconds = 3000): Partial<Record<AttackStyle, number>> {
    let seed = 12345;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const attacker = new NpcAttacker(random, attacksFromStyles(npc.styles, [], 2), npc.stats.speedTicks);
    const out: Partial<Record<AttackStyle, number>> = {};
    const dt = 1 / 30;
    for (let t = 0; t < seconds; t += dt) {
        for (const e of attacker.update(dt, 0, 0.5, true)) {
            if (e.hitIndex !== 0) continue;
            out[e.attack.style] = (out[e.attack.style] ?? 0) + e.rate / seconds;
        }
    }
    return out;
}

export function loadoutBonuses(gear: readonly string[], items: ReadonlyMap<string, ItemInfo>): { bonuses: EquipmentBonuses; speedTicks: number } {
    const infos = gear.map((name) => {
        const info = items.get(name);
        if (!info?.bonuses) throw new Error(`No item "${name}" with bonuses`);
        return info;
    });
    return { bonuses: sumBonuses(...infos.map((i) => i.bonuses!)), speedTicks: infos[0].speedTicks ?? 4 };
}

/** Boosted levels after the loadout's potion (one dose; the fight keeps it topped up). */
function boostedLevels(l: Loadout): { attack: number; strength: number; defence: number; ranged: number; magic: number } {
    const out = { attack: l.levels.melee, strength: l.levels.melee, defence: l.levels.defence, ranged: l.levels.ranged, magic: l.levels.magic };
    const effect = l.potion ? potionEffect(l.potion) : undefined;
    for (const [stat, amount] of Object.entries(effect?.boost ?? {})) {
        const base = stat === "attack" || stat === "strength" ? l.levels.melee : l.levels[stat as "defence" | "ranged" | "magic"];
        out[stat as keyof typeof out] = Math.max(out[stat as keyof typeof out], base + amountFor(amount!, base));
    }
    return out;
}

function boostsOf(prayers: readonly PrayerId[]): PrayerBoosts {
    const b = { ...NO_PRAYER_BOOSTS };
    for (const id of prayers) {
        const p = prayerById(id);
        b.attack += p.attack ?? 0;
        b.strength += p.strength ?? 0;
        b.defence += p.defence ?? 0;
        b.rangedAttack += p.rangedAttack ?? 0;
        b.rangedStrength += p.rangedStrength ?? 0;
        b.magic += p.magic ?? 0;
        b.magicDamage += p.magicDamage ?? 0;
    }
    return b;
}

const PROTECTION: Record<ProtectedStyle, PrayerId> = {
    magic: "protectFromMagic",
    ranged: "protectFromMissiles",
    melee: "protectFromMelee",
};

export function estimateFight(
    loadout: Loadout,
    boss: BossSpec,
    npcOf: (id: number) => NpcInfo,
    items: ReadonlyMap<string, ItemInfo>,
): FightEstimate {
    const loaded = loadoutBonuses(loadout.gear, items);
    let bonuses = loaded.bonuses;
    const speedTicks = loaded.speedTicks;
    const weapon = loadout.gear[0];
    const ammo = loadout.gear.find((name) => items.get(name)?.slot === "ammo");
    if (loadout.style === "ranged" && firesOwnArrows(weapon) && ammo) {
        const a = items.get(ammo)!.bonuses!;
        bonuses = { ...bonuses, ranged: bonuses.ranged - a.ranged, rangedStrength: bonuses.rangedStrength - a.rangedStrength };
    }
    const lv = boostedLevels(loadout);
    const usable = (id: PrayerId) => {
        const p = prayerById(id);
        return loadout.levels.prayer >= p.level && (p.defenceLevel === undefined || loadout.levels.defence >= p.defenceLevel);
    };
    const prayers = (loadout.prayers ?? NO_PRAYERS).filter(usable);
    const boosts = boostsOf(prayers);
    const npc = npcOf(boss.id);
    const s = npc.stats;

    // --- The player's damage, with the gear's passive effects (Passives.ts).
    let rolls: { attackRoll: number; maxHit: number; defenceType: import("../world/NpcFormat").DefenceType };
    let interval: number;
    const staff = loadout.style === "magic" ? poweredStaff(weapon) : undefined;
    if (loadout.style === "melee") {
        rolls = playerMeleeAttack(lv.attack, lv.strength, MELEE_STYLES[1], bonuses, boosts);
        interval = speedTicks * TICK_SECONDS;
    } else if (loadout.style === "ranged") {
        rolls = playerRangedAttack(lv.ranged, RANGED_STYLES[1], bonuses, /crossbow/i.test(weapon), boosts);
        interval = (speedTicks - 1) * TICK_SECONDS; // rapid
    } else {
        if (staff && /tumeken's shadow$/i.test(weapon)) {
            bonuses = { ...bonuses, magic: bonuses.magic * 3, magicDamage: Math.min(100, bonuses.magicDamage * 3) };
        }
        const spell = staff ? { maxHit: Math.max(1, staff.maxHit(lv.magic)) } : (SPELLS.find((sp) => sp.id === loadout.spell) ?? SPELLS[0]);
        rolls = playerMagicAttack(lv.magic, bonuses, spell, boosts);
        interval = (staff ? speedTicks : SPELL_TICKS) * TICK_SECONDS;
    }
    const victim: PassiveTarget = {
        name: npc.name ?? boss.name,
        size: npc.size ?? 1,
        attributes: s.attributes ?? [],
        magic: s.magic,
        magicAttack: s.magicAttack,
        health: s.hitpoints / 2,
    };
    const plan = hitPlan(
        {
            kind: loadout.style,
            weapon,
            worn: loadout.gear,
            ammo,
            meleeType: loadout.style === "melee" ? (rolls.defenceType as "stab" | "slash" | "crush") : undefined,
            inWilderness: !!boss.wilderness,
            rangedLevel: lv.ranged,
            builtInSpell: !!staff,
        },
        victim,
    );
    const defenceRoll = npcDefenceRoll(s, rolls.defenceType);
    const accuracy = hitChance(rolls.attackRoll, defenceRoll);
    const maxHit = rolls.maxHit;
    const perAttack = expectedHit(plan, rolls.attackRoll, defenceRoll, rolls.maxHit, victim, lv.ranged);
    // A ranged or magic player who freezes the boss keeps out of its reach while the freeze holds:
    // it reaches them only in the immunity after a freeze and while it closes in, and the cast costs
    // an attack (FREEZE_APPROACH_SECONDS is the closing in). [design]
    const freezeSpell = loadout.freeze && loadout.style !== "melee" ? SPELLS.find((sp) => sp.id === loadout.freeze) : undefined;
    const resistance = s.freezeResistance ?? 0;
    const freezes = !!freezeSpell?.freezeTicks && loadout.levels.magic >= freezeSpell.level && resistance < 100;
    const hold = freezes ? freezeSpell!.freezeTicks! * TICK_SECONDS * (1 - resistance / 100) : 0;
    // A freeze is rolled like any spell (the player's Magic and magic attack bonus against the boss's
    // magic defence) unless the fight makes it sure; each splash costs another cast while it can reach.
    const sure = boss.sureFreezes === "every" && bonuses.magic >= 0;
    const lands = sure ? 1 : Math.max(0.05, hitChance((Math.floor(lv.magic * boosts.magic) + 9) * (bonuses.magic + 64), npcDefenceRoll(s, "magic")));
    const castTime = SPELL_TICKS * TICK_SECONDS;
    const exposed = FREEZE_IMMUNITY_SECONDS + FREEZE_APPROACH_SECONDS + castTime * (1 / lands - 1);
    const cycle = hold + exposed + castTime;
    const reachShare = freezes ? exposed / cycle : 1;
    const dps = (perAttack / interval) * (boss.damageShare ?? 1) * (freezes ? 1 - castTime / lands / cycle : 1);
    const hp = s.hitpoints + (boss.extraHp ?? 0);
    const ttk = dps > 0 ? hp / dps : Infinity;

    // --- Damage on the player, per attacker.
    const dragonShield = loadout.gear.includes("Anti-dragon shield") || loadout.gear.includes("Dragonfire shield");
    /** Expected damage of one attack of `style` from `stats`, with `prayed` the protection prayer on. */
    const styleDamage = (
        stats: NpcCombatStats,
        style: AttackStyle,
        prayed: ProtectedStyle | undefined,
        through?: { share?: number; max?: number },
    ): number => {
        const accuracyStyle: "melee" | "ranged" | "magic" = style === "melee" || style === "ranged" ? style : "magic";
        const type = accuracyStyle === "melee" ? stats.meleeType : accuracyStyle === "ranged" ? "standard" : "magic";
        const p = hitChance(npcAttackRoll(stats, accuracyStyle), playerDefenceRoll(loadout.levels.defence, lv.magic, bonuses, type, 0, boosts));
        if (style === "dragonfire") {
            const protection: DragonfireProtection = { shield: dragonShield, prayer: prayed === "magic", antifire: loadout.antifire };
            const fiery = boss.fieryShare;
            if (fiery !== undefined) {
                const max = fiery * breathMax({ name: "fiery" }, protection) + (1 - fiery) * breathMax({ name: "toxic" }, protection);
                return (p * max) / 2;
            }
            const scale = npcMaxHit(stats, "dragonfire") / 50;
            return ((p * dragonfireMax(protection, true) + (1 - p) * dragonfireMax(protection, false)) * scale) / 2;
        }
        const max = npcMaxHit(stats, style);
        const min = Math.min(max, stats === s ? (boss.minHit?.[style] ?? 0) : 0);
        let mean = (min + max) / 2;
        if (prayed === style) {
            // Through the prayer: a share of the roll, capped (a cap of 1 averages about a half).
            mean *= through?.share ?? 0;
            if (through?.max !== undefined) mean = Math.min(mean, through.max / 2);
        }
        return p * mean;
    };
    // Dragonfire is guarded by the shield and antifire (the table above); the prayer goes on the
    // blows. Against several protectable styles the player switches prayers by what is thrown, and
    // is right `prayerCoverage` of the time.
    const guardOf = (st: AttackStyle): ProtectedStyle | undefined =>
        loadout.protect && (st === "melee" || st === "ranged" || st === "magic") && usable(PROTECTION[st]) ? st : undefined;
    const bossCadence = npcCadence(npc);
    // Held at range, its blows become its ranged attacks (Callisto's crescents), if it has any.
    if (freezes && bossCadence.melee) {
        const held = bossCadence.melee * (1 - reachShare);
        bossCadence.melee *= reachShare;
        if (bossCadence.ranged !== undefined) bossCadence.ranged += held;
    }
    const bossStyles = (Object.keys(bossCadence) as AttackStyle[]).filter((st) => !boss.styles || boss.styles.includes(st));
    const minion = boss.minions && npcOf(boss.minions.id);
    const minionCadence = minion ? npcCadence(minion) : {};
    const allGuarded = new Set([...bossStyles, ...(Object.keys(minionCadence) as AttackStyle[])].filter((st) => guardOf(st)));
    const coverage = allGuarded.size > 1 ? (boss.prayerCoverage ?? 0.75) : 1;
    const attackerDps = (
        stats: NpcCombatStats,
        cadence: Partial<Record<AttackStyle, number>>,
        styles: readonly AttackStyle[],
        through: (st: AttackStyle) => { share?: number; max?: number } | undefined,
    ) => {
        let sum = 0;
        for (const st of styles) {
            const rate = cadence[st] ?? 0;
            const bare = styleDamage(stats, st, undefined);
            const guard = guardOf(st);
            sum += rate * (guard ? coverage * styleDamage(stats, st, guard, through(st)) + (1 - coverage) * bare : bare);
        }
        return sum;
    };
    let incomingDps = attackerDps(s, bossCadence, bossStyles, (st) => boss.throughPrayer?.[st]) * (boss.pace ?? 1);
    if (minion && boss.minions) {
        const m = boss.minions;
        const styles = Object.keys(minionCadence) as AttackStyle[];
        incomingDps += m.count * m.share * attackerDps(minion.stats, minionCadence, styles, () => m.throughPrayer);
    }
    incomingDps += (boss.hazardDps ?? 0) * (1 - HAZARD_DODGE);

    // --- Prayer points: the boost prayers and one protection prayer.
    const drain = prayers.reduce((sum, id) => sum + prayerById(id).drain, 0) + (allGuarded.size > 0 ? 12 : 0);
    const points = loadout.levels.prayer + (loadout.prayerPotions ?? 0) * 4 * (7 + Math.floor(loadout.levels.prayer / 4));
    const prayerLasts = drain > 0 ? points * secondsPerPoint(drain, bonuses.prayer ?? 0) : Infinity;
    // Once the points run out the prayers stop: the rest of the fight is unprotected and unboosted.
    let damageTaken = incomingDps * Math.min(ttk, prayerLasts);
    if (ttk > prayerLasts) {
        const bare = estimateFight({ ...loadout, prayers: [], protect: false, prayerPotions: 0 }, boss, npcOf, items);
        damageTaken += bare.incomingDps * bare.ttk * (1 - prayerLasts / ttk);
    }
    const food = items.get(loadout.food.name)?.heal ?? 0;
    const sustain = loadout.levels.hitpoints + food * loadout.food.count;
    return {
        accuracy,
        maxHit,
        dps,
        ttk,
        incomingDps,
        damageTaken,
        sustain,
        margin: damageTaken > 0 ? sustain / damageTaken : Infinity,
        prayerLasts,
    };
}
