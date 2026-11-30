import type { BoostStat, PlayerSkills, SkillId } from "../combat/Skills";
import type { Combatant } from "../combat/Combatant";

/**
 * Potion effects [OSRS Wiki: each potion's page; Temporary skill boost]. Boosts are "flat + percent of
 * the base level", rounded down; restores never go above the base level. Barbarian mixes work like
 * their potion and also heal. Potions not listed here (skilling potions, Relicym's balm...) only use
 * up a dose.
 */

type Amount = { flat: number; percent: number };
const of = (flat: number, percent = 0): Amount => ({ flat, percent });
/** floor(level x percent / 100) + flat. */
export const amountFor = (a: Amount, level: number) => Math.floor((level * a.percent) / 100) + a.flat;

export type AntifireKind = "regular" | "super";

export type PotionEffect = {
    /** Raised to base + amount (from the base level). */
    boost?: Partial<Record<BoostStat, Amount>>;
    /** Lowered by an amount of the current level (brews). */
    lower?: Partial<Record<BoostStat, Amount>>;
    /** Drained skills restored by an amount of the base level. */
    restore?: { skills: readonly SkillId[]; amount: Amount };
    /** Prayer points restored, by an amount of the Prayer level. */
    prayer?: Amount;
    /** Hitpoints healed by an amount of the Hitpoints level; `over` lets it go that far above the maximum. */
    heal?: Amount & { over?: boolean };
    /** Hitpoints lost: `flat`, or `percent` of the current hitpoints, never below 1. */
    damage?: Amount;
    /** Hitpoints the player must have more than to drink it (divine potions: 10). */
    needsHealth?: number;
    /** Cures poison, with this many seconds of immunity. */
    antipoison?: number;
    /** Dragonfire protection for this many seconds. */
    antifire?: { kind: AntifireKind; seconds: number };
    /** Share of the stamina bar refilled, percent. */
    energy?: number;
    /** Poison severity taken off (Guthix rest lowers poison damage by 1). */
    poisonEase?: number;
    /** Seconds a divine potion keeps its boosts from wearing off. */
    hold?: number;
};

const MELEE_RESTORE: readonly SkillId[] = ["melee", "defence", "ranged", "magic"];
const ALL_RESTORE: readonly SkillId[] = ["melee", "defence", "ranged", "magic", "prayer"];
/** Divine potions: the boost holds for 5 minutes and costs 10 hitpoints [wiki]. */
const DIVINE = { hold: 300, damage: of(10), needsHealth: 10 } as const;

const superCombat: PotionEffect = { boost: { attack: of(5, 15), strength: of(5, 15), defence: of(5, 15) } };
const ranging: PotionEffect = { boost: { ranged: of(4, 10) } };
const magic: PotionEffect = { boost: { magic: of(4) } };
const bastion: PotionEffect = { boost: { ranged: of(4, 10), defence: of(5, 15) } };
const battlemage: PotionEffect = { boost: { magic: of(4), defence: of(5, 15) } };

/** By the potion's name without its dose count. */
export const POTIONS: Readonly<Record<string, PotionEffect>> = {
    "Attack potion": { boost: { attack: of(3, 10) } },
    "Strength potion": { boost: { strength: of(3, 10) } },
    "Defence potion": { boost: { defence: of(3, 10) } },
    "Super attack": { boost: { attack: of(5, 15) } },
    "Super strength": { boost: { strength: of(5, 15) } },
    "Super defence": { boost: { defence: of(5, 15) } },
    "Combat potion": { boost: { attack: of(3, 10), strength: of(3, 10) } },
    "Super combat potion": superCombat,
    "Ranging potion": ranging,
    "Magic potion": magic,
    "Bastion potion": bastion,
    "Battlemage potion": battlemage,
    "Divine super combat potion": { ...superCombat, ...DIVINE },
    "Divine super attack potion": { boost: { attack: of(5, 15) }, ...DIVINE },
    "Divine super strength potion": { boost: { strength: of(5, 15) }, ...DIVINE },
    "Divine super defence potion": { boost: { defence: of(5, 15) }, ...DIVINE },
    "Divine ranging potion": { ...ranging, ...DIVINE },
    "Divine magic potion": { ...magic, ...DIVINE },
    "Divine bastion potion": { ...bastion, ...DIVINE },
    "Divine battlemage potion": { ...battlemage, ...DIVINE },
    "Prayer potion": { prayer: of(7, 25) },
    "Super restore": { restore: { skills: ALL_RESTORE, amount: of(8, 25) } },
    "Restore potion": { restore: { skills: MELEE_RESTORE, amount: of(10, 30) } },
    "Sanfew serum": { restore: { skills: ALL_RESTORE, amount: of(4, 30) }, antipoison: 360 },
    "Saradomin brew": {
        heal: { ...of(2, 15), over: true },
        boost: { defence: of(2, 20) },
        lower: { attack: of(2, 10), strength: of(2, 10), ranged: of(2, 10), magic: of(2, 10) },
    },
    "Zamorak brew": {
        boost: { attack: of(2, 20), strength: of(2, 12) },
        lower: { defence: of(2, 10) },
        damage: of(0, 12),
        prayer: of(0, 10),
    },
    "Ancient brew": {
        boost: { magic: of(2, 5) },
        prayer: of(2, 10),
        lower: { attack: of(2, 10), strength: of(2, 10), defence: of(2, 10) },
    },
    Antipoison: { antipoison: 90 },
    "Antipoison potion": { antipoison: 90 },
    Superantipoison: { antipoison: 360 },
    "Antidote+": { antipoison: 540 },
    "Antidote++": { antipoison: 720 },
    "Antifire potion": { antifire: { kind: "regular", seconds: 360 } },
    "Extended antifire": { antifire: { kind: "regular", seconds: 720 } },
    "Super antifire potion": { antifire: { kind: "super", seconds: 180 } },
    "Extended super antifire": { antifire: { kind: "super", seconds: 360 } },
    "Energy potion": { energy: 15 },
    "Super energy": { energy: 20 },
    "Stamina potion": { energy: 20 },
    "Guthix rest": { heal: { ...of(5), over: true }, energy: 5, poisonEase: 5 },
};

/** Barbarian mixes: the potion they are made from and what each dose heals [wiki: Barbarian Herblore]. */
const MIXES: Readonly<Record<string, [string, number]>> = {
    "Attack mix": ["Attack potion", 3],
    "Strength mix": ["Strength potion", 3],
    "Defence mix": ["Defence potion", 6],
    "Combat mix": ["Combat potion", 6],
    "Superattack mix": ["Super attack", 6],
    "Super str. mix": ["Super strength", 6],
    "Super def. mix": ["Super defence", 6],
    "Ranging mix": ["Ranging potion", 6],
    "Magic mix": ["Magic potion", 6],
    "Prayer mix": ["Prayer potion", 6],
    "Restore mix": ["Restore potion", 3],
    "Super restore mix": ["Super restore", 6],
    "Antipoison mix": ["Antipoison", 3],
    "Anti-poison supermix": ["Superantipoison", 6],
    "Antidote+ mix": ["Antidote+", 6],
    "Antifire mix": ["Antifire potion", 6],
    "Extended antifire mix": ["Extended antifire", 6],
    "Super antifire mix": ["Super antifire potion", 6],
    "Extended super antifire mix": ["Extended super antifire", 6],
    "Zamorak mix": ["Zamorak brew", 6],
    "Ancient mix": ["Ancient brew", 6],
    "Energy mix": ["Energy potion", 3],
    "Super energy mix": ["Super energy", 6],
    "Stamina mix": ["Stamina potion", 6],
};

/** The name without the dose count: "Super restore(3)" and "Antipoison potion (4)" both lose it. */
export function potionBaseName(itemName: string): string {
    return itemName.replace(/\s*\(\d\)\s*$/, "").trim();
}

/** The effect of drinking a dose of `itemName`, if it has one. */
export function potionEffect(itemName: string): PotionEffect | undefined {
    const base = potionBaseName(itemName);
    const own = POTIONS[base];
    if (own) return own;
    const mix = MIXES[base];
    if (!mix) return undefined;
    const potion = POTIONS[mix[0]];
    const heal = potion.heal ? { ...potion.heal, flat: potion.heal.flat + mix[1] } : of(mix[1]);
    return { ...potion, heal };
}

/** Dragonfire protection from a potion, counting down. */
export class Antifire {
    kind: AntifireKind | undefined = undefined;
    left = 0;
    private warned = false;
    /** "Your antifire potion is about to expire." / "...has expired." [wiki: about 15 s before] */
    onMessage?: (text: string) => void;

    start(kind: AntifireKind, seconds: number): void {
        // A super antifire is never replaced by a regular one still running; a fresh dose renews the time.
        if (this.kind === "super" && kind === "regular" && this.left > 0) return;
        this.kind = kind;
        this.left = seconds;
        this.warned = false;
    }

    /** The protection now: none once it has run out. */
    get active(): AntifireKind | undefined {
        return this.left > 0 ? this.kind : undefined;
    }

    update(dt: number): void {
        if (this.left <= 0) return;
        this.left -= dt;
        const name = this.kind === "super" ? "super antifire potion" : "antifire potion";
        if (!this.warned && this.left <= 15 && this.left > 0) {
            this.warned = true;
            this.onMessage?.(`Your ${name} is about to expire.`);
        }
        if (this.left <= 0) {
            this.left = 0;
            this.kind = undefined;
            this.onMessage?.(`Your ${name} has expired.`);
        }
    }

    clear(): void {
        this.kind = undefined;
        this.left = 0;
        this.warned = false;
    }
}

/** What a dose acts on. */
export type PotionTarget = {
    skills: PlayerSkills;
    combatant: Pick<Combatant, "health" | "maxHealth" | "poison">;
    antifire: Antifire;
    stamina?: { value: number; max: number };
};

/**
 * Applies one dose. Returns a reason it cannot be drunk (a divine potion with 10 hitpoints or less),
 * or undefined once the effects are applied. Order: boosts, then lowers (so a brew's lowering counts
 * from the boosted level, as when sipped after a super combat), restores, healing and damage.
 */
export function applyPotion(effect: PotionEffect, t: PotionTarget): string | undefined {
    const c = t.combatant;
    if (effect.needsHealth !== undefined && c.health <= effect.needsHealth) {
        return `You need more than ${effect.needsHealth} hitpoints to survive the power of a divine potion.`;
    }
    const s = t.skills;
    for (const [stat, amount] of Object.entries(effect.boost ?? {}) as [BoostStat, Amount][]) {
        const base = s.level(stat === "attack" || stat === "strength" ? "melee" : stat);
        s.boost(stat, amountFor(amount, base), effect.hold ?? 0);
    }
    for (const [stat, amount] of Object.entries(effect.lower ?? {}) as [BoostStat, Amount][]) {
        s.lower(stat, amountFor(amount, s.stat(stat)));
    }
    if (effect.restore) {
        for (const id of effect.restore.skills) s.restore(id, amountFor(effect.restore.amount, s.level(id)));
    }
    if (effect.prayer) s.restore("prayer", amountFor(effect.prayer, s.level("prayer")));
    if (effect.heal) {
        const heal = amountFor(effect.heal, c.maxHealth);
        const cap = effect.heal.over ? c.maxHealth + heal : c.maxHealth;
        if (c.health < cap) c.health = Math.min(cap, c.health + heal);
    }
    if (effect.damage) {
        const lose = effect.damage.flat + Math.floor((c.health * effect.damage.percent) / 100);
        c.health = Math.max(1, c.health - lose);
    }
    if (effect.antipoison !== undefined) c.poison.protect(effect.antipoison);
    if (effect.poisonEase) c.poison.severity = Math.max(0, c.poison.severity - effect.poisonEase);
    if (effect.antifire) t.antifire.start(effect.antifire.kind, effect.antifire.seconds);
    if (effect.energy && t.stamina) {
        t.stamina.value = Math.min(t.stamina.max, t.stamina.value + (t.stamina.max * effect.energy) / 100);
    }
    return undefined;
}
