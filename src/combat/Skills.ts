import type { XpGains } from "./CombatStyles";
import { MAX_XP, combatLevel, levelForXp, xpForLevel } from "./Osrs";

import type { SkillId } from "./SkillId";

export type { SkillId };
export const COMBAT_SKILLS: SkillId[] = ["melee", "defence", "ranged", "prayer", "magic", "hitpoints"];
/** The non-combat skills in OSRS stats-tab order. */
export const NON_COMBAT_SKILLS: SkillId[] = [
    "mining",
    "smithing",
    "herblore",
    "fishing",
    "thieving",
    "cooking",
    "crafting",
    "fletching",
    "woodcutting",
    "runecraft",
    "slayer",
    "farming",
    "hunter",
];
export const SKILLS: SkillId[] = [...COMBAT_SKILLS, ...NON_COMBAT_SKILLS];
export const SKILL_NAMES: Record<SkillId, string> = {
    melee: "Melee",
    defence: "Defence",
    ranged: "Ranged",
    prayer: "Prayer",
    magic: "Magic",
    hitpoints: "Hitpoints",
    mining: "Mining",
    smithing: "Smithing",
    herblore: "Herblore",
    fishing: "Fishing",
    thieving: "Thieving",
    cooking: "Cooking",
    crafting: "Crafting",
    fletching: "Fletching",
    woodcutting: "Woodcutting",
    runecraft: "Runecraft",
    slayer: "Slayer",
    farming: "Farming",
    hunter: "Hunter",
};

export type LevelUp = { skill: SkillId; level: number };

const STORAGE_KEY = "first-person-survival.skills.v1";
/**
 * Temporary changes (current level minus base level per skill, and the Attack and Strength boosts on
 * top of Melee), saved apart from the XP.
 */
const DRAIN_KEY = "first-person-survival.drains.v1";
/** Skills a drain can lower: Hitpoints is health, which damage lowers instead. Prayer's are the prayer points. */
export const DRAINABLE: SkillId[] = ["melee", "defence", "ranged", "magic", "prayer"];
/** Skills that move back towards their base level over time; prayer points never come back on their own [wiki]. */
const RESTORING: SkillId[] = ["melee", "defence", "ranged", "magic"];
/** A drained (or boosted) level moves back one level towards its base every 60 seconds [wiki: Temporary skill drain]. */
export const RESTORE_INTERVAL = 60;
type SkillStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * A stat a potion boosts. Melee is Attack and Strength in one skill, so an Attack boost raises only
 * the accuracy level and a Strength boost only the max-hit level, as in OSRS.
 */
export type BoostStat = "attack" | "strength" | "defence" | "ranged" | "magic";

/** How the restore timer runs: Rapid Restore restores drains twice as fast, Preserve makes boosts last 50% longer [wiki]. */
export type RestoreRates = { rapidRestore?: boolean; preserve?: boolean };

/** Hitpoints start at level 10, every other skill at level 1. */
const START_XP = Object.fromEntries(SKILLS.map((id) => [id, id === "hitpoints" ? xpForLevel(10) : 0])) as Record<SkillId, number>;

/** The player skills: XP per skill, saved to storage after every gain. */
export class PlayerSkills {
    private readonly xpOf: Record<SkillId, number> = { ...START_XP };
    /** Current level minus base level: below 0 while drained, above while boosted. */
    private readonly offsetOf = Object.fromEntries(SKILLS.map((id) => [id, 0])) as Record<SkillId, number>;
    /**
     * Attack and Strength apart from Melee's current level: above 0 while a potion boosts one, below
     * while a brew lowered one (a drain of Melee itself lowers both).
     */
    private readonly meleeBoost = { attack: 0, strength: 0 };
    /** Seconds a divine potion still holds each boost up. */
    private readonly holdFor: Partial<Record<BoostStat, number>> = {};
    /** Drained levels coming back up, and boosted ones wearing off, on timers of their own. */
    private restoreTimer = 0;
    private decayTimer = 0;

    constructor(private readonly storage?: SkillStorage) {
        try {
            const saved = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "null") as Partial<Record<SkillId, unknown>> | null;
            for (const id of SKILLS) {
                const v = saved?.[id];
                if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
                    this.xpOf[id] = Math.min(MAX_XP, v);
                }
            }
        } catch {
            // Unreadable or corrupt save: start fresh.
        }
        try {
            const saved = JSON.parse(storage?.getItem(DRAIN_KEY) ?? "null") as Record<string, unknown> | null;
            for (const id of DRAINABLE) {
                const v = saved?.[id];
                if (typeof v === "number" && Number.isInteger(v) && v !== 0) {
                    // Prayer points never go above the Prayer level here.
                    this.offsetOf[id] = id === "prayer" ? Math.min(0, Math.max(-this.level(id), v)) : Math.max(-this.level(id), v);
                }
            }
            for (const key of ["attack", "strength"] as const) {
                const v = saved?.[`boost.${key}`];
                if (typeof v === "number" && Number.isInteger(v)) this.meleeBoost[key] = Math.max(-this.level("melee"), v);
            }
        } catch {
            // No drains then.
        }
    }

    /** The level in use: the base level with any drain or boost. Combat rolls and spell casting use it. */
    current(id: SkillId): number {
        return Math.max(0, this.level(id) + this.offsetOf[id]);
    }

    /** Melee's accuracy level: its current level with any Attack boost or lowering. */
    attackLevel(): number {
        return Math.max(0, this.current("melee") + this.meleeBoost.attack);
    }

    /** Melee's max-hit level: its current level with any Strength boost or lowering. */
    strengthLevel(): number {
        return Math.max(0, this.current("melee") + this.meleeBoost.strength);
    }

    /** The current level of a boostable stat. */
    stat(stat: BoostStat): number {
        return stat === "attack" ? this.attackLevel() : stat === "strength" ? this.strengthLevel() : this.current(stat);
    }

    /** True while the skill (or for Melee, its Attack or Strength) is below its base level. */
    drained(id: SkillId): boolean {
        return this.offsetOf[id] < 0 || (id === "melee" && (this.meleeBoost.attack < 0 || this.meleeBoost.strength < 0));
    }

    /** True while the skill (or for Melee, its Attack or Strength) is above its base level. */
    boosted(id: SkillId): boolean {
        return this.offsetOf[id] > 0 || (id === "melee" && (this.meleeBoost.attack > 0 || this.meleeBoost.strength > 0));
    }

    /** Lowers a skill's current level by `amount` (not below 0). Returns the levels taken. */
    drain(id: SkillId, amount: number): number {
        if (!DRAINABLE.includes(id) || !(amount > 0)) return 0;
        const take = Math.min(Math.floor(amount), this.current(id));
        if (take <= 0) return 0;
        this.offsetOf[id] -= take;
        this.saveDrains();
        return take;
    }

    /** Lowers a skill's current level to `level` if it is above it (the Mourner's vial). */
    drainTo(id: SkillId, level: number): number {
        return this.drain(id, this.current(id) - level);
    }

    /**
     * A potion boost: raises the stat to its base level plus `amount`, if it is below that (a boost
     * is counted from the base level and never stacks on another) [wiki: Temporary skill boost].
     * `holdSeconds` keeps it from wearing off for that long (divine potions).
     */
    boost(stat: BoostStat, amount: number, holdSeconds = 0): void {
        const base = this.level(stat === "attack" || stat === "strength" ? "melee" : stat);
        const target = base + Math.floor(amount);
        if (stat === "attack" || stat === "strength") {
            this.meleeBoost[stat] = Math.max(this.meleeBoost[stat], target - this.current("melee"));
        } else if (this.current(stat) < target) {
            this.offsetOf[stat] = target - base;
        }
        if (holdSeconds > 0) this.holdFor[stat] = Math.max(this.holdFor[stat] ?? 0, holdSeconds);
        this.saveDrains();
    }

    /**
     * Restores a drained skill by `amount`, never above its base level (prayer points: never above
     * the Prayer level). Returns the levels restored.
     */
    restore(id: SkillId, amount: number): number {
        if (!DRAINABLE.includes(id) || !(amount > 0)) return 0;
        const n = Math.floor(amount);
        let add = 0;
        if (this.offsetOf[id] < 0) {
            add = Math.min(n, -this.offsetOf[id]);
            this.offsetOf[id] += add;
        }
        // Melee's Attack and Strength restore apart, each by the full amount.
        if (id === "melee") {
            for (const key of ["attack", "strength"] as const) {
                if (this.meleeBoost[key] < 0) this.meleeBoost[key] = Math.min(0, this.meleeBoost[key] + n);
            }
        }
        this.saveDrains();
        return add;
    }

    /**
     * Lowers a stat from its current level (a Saradomin or Zamorak brew). For Attack or Strength only
     * that half of Melee goes down.
     */
    lower(stat: BoostStat, amount: number): void {
        const take = Math.min(Math.floor(amount), this.stat(stat));
        if (take <= 0) return;
        if (stat === "attack" || stat === "strength") {
            this.meleeBoost[stat] -= take;
        } else {
            this.drain(stat, take);
        }
        this.saveDrains();
    }

    /** Every drain and boost gone, prayer points full (death, and the dev tools). */
    resetTemporary(): void {
        for (const id of DRAINABLE) this.offsetOf[id] = 0;
        this.meleeBoost.attack = this.meleeBoost.strength = 0;
        for (const key of Object.keys(this.holdFor) as BoostStat[]) delete this.holdFor[key];
        this.restoreTimer = this.decayTimer = 0;
        this.saveDrains();
    }

    /**
     * Ticks the restore timers: each drained skill gains a level back every RESTORE_INTERVAL seconds
     * (half that with Rapid Restore), and each boost loses one (1.5 times that with Preserve), unless
     * a divine potion holds it. Prayer points are left alone. Returns true when a level moved.
     */
    update(dt: number, rates: RestoreRates = {}): boolean {
        for (const key of Object.keys(this.holdFor) as BoostStat[]) {
            const left = (this.holdFor[key] ?? 0) - dt;
            if (left > 0) this.holdFor[key] = left;
            else delete this.holdFor[key];
        }
        let moved = false;
        const anyDrained = RESTORING.some((id) => this.offsetOf[id] < 0) || this.meleeBoost.attack < 0 || this.meleeBoost.strength < 0;
        if (anyDrained) {
            this.restoreTimer += dt;
            const interval = RESTORE_INTERVAL / (rates.rapidRestore ? 2 : 1);
            while (this.restoreTimer >= interval) {
                this.restoreTimer -= interval;
                for (const id of RESTORING) if (this.offsetOf[id] < 0) this.offsetOf[id]++;
                for (const key of ["attack", "strength"] as const) if (this.meleeBoost[key] < 0) this.meleeBoost[key]++;
                moved = true;
            }
        } else {
            this.restoreTimer = 0;
        }
        const held = (stat: BoostStat) => (this.holdFor[stat] ?? 0) > 0;
        const anyBoosted =
            (["defence", "ranged", "magic"] as const).some((id) => this.offsetOf[id] > 0 && !held(id)) ||
            (this.meleeBoost.attack > 0 && !held("attack")) ||
            (this.meleeBoost.strength > 0 && !held("strength")) ||
            (this.offsetOf.melee > 0 && !held("attack") && !held("strength"));
        if (anyBoosted) {
            this.decayTimer += dt;
            const interval = RESTORE_INTERVAL * (rates.preserve ? 1.5 : 1);
            while (this.decayTimer >= interval) {
                this.decayTimer -= interval;
                for (const id of ["defence", "ranged", "magic"] as const) if (this.offsetOf[id] > 0 && !held(id)) this.offsetOf[id]--;
                for (const key of ["attack", "strength"] as const) if (this.meleeBoost[key] > 0 && !held(key)) this.meleeBoost[key]--;
                if (this.offsetOf.melee > 0 && !held("attack") && !held("strength")) this.offsetOf.melee--;
                moved = true;
            }
        } else {
            this.decayTimer = 0;
        }
        if (moved) this.saveDrains();
        return moved;
    }

    private saveDrains(): void {
        try {
            this.storage?.setItem(
                DRAIN_KEY,
                JSON.stringify({ ...this.offsetOf, "boost.attack": this.meleeBoost.attack, "boost.strength": this.meleeBoost.strength }),
            );
        } catch {
            // Not saved this time.
        }
    }

    xp(id: SkillId): number {
        return this.xpOf[id];
    }

    level(id: SkillId): number {
        return levelForXp(this.xpOf[id]);
    }

    /** The combat skills' levels, for the combat level. */
    levels(): Record<"melee" | "defence" | "ranged" | "prayer" | "magic" | "hitpoints", number> {
        return {
            melee: this.level("melee"),
            defence: this.level("defence"),
            ranged: this.level("ranged"),
            prayer: this.level("prayer"),
            magic: this.level("magic"),
            hitpoints: this.level("hitpoints"),
        };
    }

    combatLevel(): number {
        return combatLevel(this.levels());
    }

    /** Sets a skill's XP (the dev console's game.setLevel). */
    setXp(id: SkillId, xp: number): void {
        const before = this.level(id);
        this.xpOf[id] = Math.max(0, Math.min(MAX_XP, xp));
        // Prayer points follow a changed Prayer level, as after a level-up.
        if (id === "prayer" && this.level(id) !== before) this.offsetOf.prayer = 0;
        try {
            this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.xpOf));
        } catch {
            // Not saved this time.
        }
    }

    /** Adds XP and returns the levels gained. */
    addXp(gains: XpGains): LevelUp[] {
        const ups: LevelUp[] = [];
        for (const id of SKILLS) {
            const gain = gains[id];
            if (gain === undefined || !Number.isFinite(gain) || gain <= 0) continue;
            const before = this.level(id);
            this.xpOf[id] = Math.min(MAX_XP, this.xpOf[id] + gain);
            const after = this.level(id);
            if (after > before) ups.push({ skill: id, level: after });
        }
        try {
            this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.xpOf));
        } catch {
            // Not saved this time.
        }
        return ups;
    }
}
