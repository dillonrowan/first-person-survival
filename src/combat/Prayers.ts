import { SERVER_TICK_SECONDS as TICK_SECONDS } from "../npc/NpcMovement";

/**
 * The OSRS standard prayer book [OSRS Wiki: Prayer, "Prayers list", "Conflicting prayers",
 * "Prayer drain mechanics"]. Deadeye, Mystic Vigour and Zeal are left out: in OSRS they only replace
 * Eagle Eye, Mystic Might and Piety once a rare scroll or item unlocks them, and the game has no
 * such unlocks. Chivalry, Piety, Rigour, Augury and Preserve need only their levels here (OSRS also
 * asks for Knight Waves or a Chambers of Xeric scroll).
 */
export type PrayerId =
    | "thickSkin"
    | "burstOfStrength"
    | "clarityOfThought"
    | "sharpEye"
    | "mysticWill"
    | "rockSkin"
    | "superhumanStrength"
    | "improvedReflexes"
    | "rapidRestore"
    | "rapidHeal"
    | "protectItem"
    | "hawkEye"
    | "mysticLore"
    | "steelSkin"
    | "ultimateStrength"
    | "incredibleReflexes"
    | "protectFromMagic"
    | "protectFromMissiles"
    | "protectFromMelee"
    | "eagleEye"
    | "mysticMight"
    | "retribution"
    | "redemption"
    | "smite"
    | "preserve"
    | "chivalry"
    | "piety"
    | "rigour"
    | "augury";

/** A style a protection prayer guards against. */
export type ProtectedStyle = "magic" | "ranged" | "melee";

/**
 * Which other prayers a prayer turns off: two prayers that share a slot cannot be on together.
 * Ranged and magic prayers take both offence slots, so they turn off attack and strength prayers
 * and each other; the big three-stat prayers take every boost slot. [wiki: Conflicting prayers]
 */
type Slot = "attack" | "strength" | "defence" | "overhead";

export type PrayerDef = {
    id: PrayerId;
    name: string;
    level: number;
    /** Defence level needed as well (Chivalry 65; Piety, Rigour and Augury 70). [wiki] */
    defenceLevel?: number;
    /** Drain effect per tick, added to the drain counter. [wiki: drain effect column] */
    drain: number;
    slots: readonly Slot[];
    /** Level multipliers, as fractions above 1 (0.2 is +20%). */
    attack?: number;
    strength?: number;
    defence?: number;
    rangedAttack?: number;
    rangedStrength?: number;
    /** Magic attack and magic defence. */
    magic?: number;
    /** Magic damage, percent. */
    magicDamage?: number;
    protect?: ProtectedStyle;
    /** Members' prayers in OSRS (Retribution onwards); every prayer is open here. */
    members?: boolean;
};

const OFFENCE: readonly Slot[] = ["attack", "strength"];
const ALL_BOOSTS: readonly Slot[] = ["attack", "strength", "defence"];

export const PRAYERS: readonly PrayerDef[] = [
    { id: "thickSkin", name: "Thick Skin", level: 1, drain: 1, slots: ["defence"], defence: 0.05 },
    { id: "burstOfStrength", name: "Burst of Strength", level: 4, drain: 1, slots: ["strength"], strength: 0.05 },
    { id: "clarityOfThought", name: "Clarity of Thought", level: 7, drain: 1, slots: ["attack"], attack: 0.05 },
    { id: "sharpEye", name: "Sharp Eye", level: 8, drain: 1, slots: OFFENCE, rangedAttack: 0.05, rangedStrength: 0.05 },
    { id: "mysticWill", name: "Mystic Will", level: 9, drain: 1, slots: OFFENCE, magic: 0.05 },
    { id: "rockSkin", name: "Rock Skin", level: 10, drain: 6, slots: ["defence"], defence: 0.1 },
    { id: "superhumanStrength", name: "Superhuman Strength", level: 13, drain: 6, slots: ["strength"], strength: 0.1 },
    { id: "improvedReflexes", name: "Improved Reflexes", level: 16, drain: 6, slots: ["attack"], attack: 0.1 },
    { id: "rapidRestore", name: "Rapid Restore", level: 19, drain: 1, slots: [] },
    { id: "rapidHeal", name: "Rapid Heal", level: 22, drain: 2, slots: [] },
    { id: "protectItem", name: "Protect Item", level: 25, drain: 2, slots: [] },
    { id: "hawkEye", name: "Hawk Eye", level: 26, drain: 6, slots: OFFENCE, rangedAttack: 0.1, rangedStrength: 0.1 },
    { id: "mysticLore", name: "Mystic Lore", level: 27, drain: 6, slots: OFFENCE, magic: 0.1, magicDamage: 1 },
    { id: "steelSkin", name: "Steel Skin", level: 28, drain: 12, slots: ["defence"], defence: 0.15 },
    { id: "ultimateStrength", name: "Ultimate Strength", level: 31, drain: 12, slots: ["strength"], strength: 0.15 },
    { id: "incredibleReflexes", name: "Incredible Reflexes", level: 34, drain: 12, slots: ["attack"], attack: 0.15 },
    { id: "protectFromMagic", name: "Protect from Magic", level: 37, drain: 12, slots: ["overhead"], protect: "magic" },
    { id: "protectFromMissiles", name: "Protect from Missiles", level: 40, drain: 12, slots: ["overhead"], protect: "ranged" },
    { id: "protectFromMelee", name: "Protect from Melee", level: 43, drain: 12, slots: ["overhead"], protect: "melee" },
    { id: "eagleEye", name: "Eagle Eye", level: 44, drain: 12, slots: OFFENCE, rangedAttack: 0.15, rangedStrength: 0.15 },
    { id: "mysticMight", name: "Mystic Might", level: 45, drain: 12, slots: OFFENCE, magic: 0.15, magicDamage: 2 },
    { id: "retribution", name: "Retribution", level: 46, drain: 3, slots: ["overhead"], members: true },
    { id: "redemption", name: "Redemption", level: 49, drain: 6, slots: ["overhead"], members: true },
    { id: "smite", name: "Smite", level: 52, drain: 18, slots: ["overhead"], members: true },
    { id: "preserve", name: "Preserve", level: 55, drain: 2, slots: [], members: true },
    {
        id: "chivalry",
        name: "Chivalry",
        level: 60,
        defenceLevel: 65,
        drain: 12,
        slots: ALL_BOOSTS,
        attack: 0.15,
        strength: 0.18,
        defence: 0.2,
        members: true,
    },
    {
        id: "piety",
        name: "Piety",
        level: 70,
        defenceLevel: 70,
        drain: 24,
        slots: ALL_BOOSTS,
        attack: 0.2,
        strength: 0.23,
        defence: 0.25,
        members: true,
    },
    {
        id: "rigour",
        name: "Rigour",
        level: 74,
        defenceLevel: 70,
        drain: 24,
        slots: ALL_BOOSTS,
        rangedAttack: 0.2,
        rangedStrength: 0.23,
        defence: 0.25,
        members: true,
    },
    {
        id: "augury",
        name: "Augury",
        level: 77,
        defenceLevel: 70,
        drain: 24,
        slots: ALL_BOOSTS,
        magic: 0.25,
        magicDamage: 4,
        defence: 0.25,
        members: true,
    },
];

const BY_ID = new Map(PRAYERS.map((p) => [p.id, p]));

export function prayerById(id: PrayerId): PrayerDef {
    return BY_ID.get(id)!;
}

/** Prayer drain resistance: 60, and 2 more per point of prayer bonus. [wiki] */
export function drainResistance(prayerBonus: number): number {
    return 60 + 2 * prayerBonus;
}

/** Seconds one prayer point lasts with `drain` total drain effect. [wiki: 0.6 x resistance / effect] */
export function secondsPerPoint(drain: number, prayerBonus: number): number {
    return drain > 0 ? (TICK_SECONDS * drainResistance(prayerBonus)) / drain : Infinity;
}

/** The multipliers the active prayers give, each 1 with none. */
export type PrayerBoosts = {
    attack: number;
    strength: number;
    defence: number;
    rangedAttack: number;
    rangedStrength: number;
    magic: number;
    /** Percent added to the magic damage bonus. */
    magicDamage: number;
};

export const NO_PRAYER_BOOSTS: PrayerBoosts = {
    attack: 1,
    strength: 1,
    defence: 1,
    rangedAttack: 1,
    rangedStrength: 1,
    magic: 1,
    magicDamage: 0,
};

/** What the prayers need of the player: the Prayer and Defence levels and the prayer points. */
export type PrayerSkills = {
    level(id: "prayer" | "defence"): number;
    current(id: "prayer"): number;
    drain(id: "prayer", amount: number): number;
};

type PrayerStorage = Pick<Storage, "getItem" | "setItem">;
const QUICK_KEY = "first-person-survival.quick-prayers.v1";
/** The quick prayers before the player picks any: the best melee boost and Protect from Melee. [design] */
const DEFAULT_QUICK: readonly PrayerId[] = ["piety", "protectFromMelee"];

/**
 * The prayers switched on, the drain that wears the prayer points down tick by tick, and the
 * quick-prayer set. Prayer points are the Prayer skill's current level (PlayerSkills).
 */
export class PlayerPrayers {
    private readonly on = new Set<PrayerId>();
    /** Drain counter [wiki: "prayer drain counter"]. */
    private counter = 0;
    private tickTimer = 0;
    private quick: PrayerId[] = [...DEFAULT_QUICK];
    /** Prayer bonus of the worn items; set by the game whenever the equipment changes. */
    prayerBonus: () => number = () => 0;
    /** The prayers changed (switched, or all off because the points ran out). */
    onChange?: () => void;
    /** A message for the player. */
    onMessage?: (text: string) => void;

    constructor(
        private readonly skills: PrayerSkills,
        private readonly storage?: PrayerStorage,
    ) {
        try {
            const saved = JSON.parse(storage?.getItem(QUICK_KEY) ?? "null") as unknown;
            if (Array.isArray(saved)) {
                this.quick = saved.filter((id): id is PrayerId => typeof id === "string" && BY_ID.has(id as PrayerId));
            }
        } catch {
            // Keep the default quick prayers.
        }
    }

    isOn(id: PrayerId): boolean {
        return this.on.has(id);
    }

    get active(): readonly PrayerId[] {
        return PRAYERS.filter((p) => this.on.has(p.id)).map((p) => p.id);
    }

    get points(): number {
        return this.skills.current("prayer");
    }

    /** Why `id` cannot be switched on now, or undefined if it can. */
    blocked(id: PrayerId): string | undefined {
        const p = prayerById(id);
        if (this.skills.level("prayer") < p.level) {
            return `You need a Prayer level of ${p.level} to use ${p.name}.`;
        }
        if (p.defenceLevel !== undefined && this.skills.level("defence") < p.defenceLevel) {
            return `You need a Defence level of ${p.defenceLevel} to use ${p.name}.`;
        }
        if (this.points <= 0) {
            return "You need to recharge your Prayer at an altar.";
        }
        return undefined;
    }

    /** Switches a prayer on (turning off those it conflicts with) or off. Returns whether it is on. */
    toggle(id: PrayerId): boolean {
        if (this.on.has(id)) {
            this.on.delete(id);
            this.onChange?.();
            return false;
        }
        return this.activate(id);
    }

    activate(id: PrayerId): boolean {
        if (this.on.has(id)) return true;
        const problem = this.blocked(id);
        if (problem) {
            this.onMessage?.(problem);
            return false;
        }
        const slots = prayerById(id).slots;
        for (const other of [...this.on]) {
            if (prayerById(other).slots.some((s) => slots.includes(s))) this.on.delete(other);
        }
        this.on.add(id);
        this.onChange?.();
        return true;
    }

    deactivate(id: PrayerId): void {
        if (this.on.delete(id)) this.onChange?.();
    }

    deactivateAll(): void {
        if (this.on.size === 0) return;
        this.on.clear();
        this.onChange?.();
    }

    /** The quick-prayer set, in prayer-book order. */
    get quickPrayers(): readonly PrayerId[] {
        return PRAYERS.filter((p) => this.quick.includes(p.id)).map((p) => p.id);
    }

    /** Adds or removes a prayer from the quick prayers, dropping any it conflicts with. */
    toggleQuick(id: PrayerId): void {
        if (this.quick.includes(id)) {
            this.quick = this.quick.filter((q) => q !== id);
        } else {
            const slots = prayerById(id).slots;
            this.quick = [...this.quick.filter((q) => !prayerById(q).slots.some((s) => slots.includes(s))), id];
        }
        try {
            this.storage?.setItem(QUICK_KEY, JSON.stringify(this.quick));
        } catch {
            // Not saved this time.
        }
    }

    /** True while every quick prayer the player can use is on (and at least one is). */
    get quickOn(): boolean {
        const usable = this.quickPrayers.filter((id) => !this.blockedByLevel(id));
        return usable.length > 0 && usable.every((id) => this.on.has(id));
    }

    /** Quick prayers: all on, or all off if they already are. Prayers the levels do not allow are skipped. */
    toggleQuickPrayers(): void {
        if (this.quickOn) {
            for (const id of this.quickPrayers) this.on.delete(id);
            this.onChange?.();
            return;
        }
        const usable = this.quickPrayers.filter((id) => !this.blockedByLevel(id));
        if (usable.length === 0) {
            this.onMessage?.("You have no quick prayers you can use.");
            return;
        }
        for (const id of usable) this.activate(id);
    }

    private blockedByLevel(id: PrayerId): boolean {
        const p = prayerById(id);
        return this.skills.level("prayer") < p.level || (p.defenceLevel !== undefined && this.skills.level("defence") < p.defenceLevel);
    }

    /** The protection prayer on, if any. */
    get protecting(): ProtectedStyle | undefined {
        for (const id of this.on) {
            const p = prayerById(id).protect;
            if (p) return p;
        }
        return undefined;
    }

    get boosts(): PrayerBoosts {
        const b = { ...NO_PRAYER_BOOSTS };
        for (const id of this.on) {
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

    /** Total drain effect of the prayers on. */
    get drainEffect(): number {
        let sum = 0;
        for (const id of this.on) sum += prayerById(id).drain;
        return sum;
    }

    /**
     * Drains the prayer points once a game tick: the drain effects go into the counter, and each time
     * it passes the drain resistance a point is lost. At 0 points every prayer goes off. [wiki]
     */
    update(dt: number): void {
        if (this.on.size === 0) {
            this.tickTimer = 0;
            return;
        }
        this.tickTimer += dt;
        while (this.tickTimer >= TICK_SECONDS) {
            this.tickTimer -= TICK_SECONDS;
            this.counter += this.drainEffect;
            const resistance = drainResistance(this.prayerBonus());
            while (this.counter >= resistance && this.points > 0) {
                this.counter -= resistance;
                this.skills.drain("prayer", 1);
            }
            if (this.points <= 0) {
                this.counter = 0;
                this.on.clear();
                this.onMessage?.("You have run out of Prayer points, you can recharge at an altar.");
                this.onChange?.();
                return;
            }
        }
    }

    /** Death and a full recharge clear the fraction of a point the counter holds. [wiki: Prayer points] */
    resetCounter(): void {
        this.counter = 0;
    }
}
