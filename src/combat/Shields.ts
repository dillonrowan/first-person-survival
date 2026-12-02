import type { EquipmentBonuses } from "../world/ItemFormat";
import type { DefenceType } from "../world/NpcFormat";
import { tuning } from "./tuning";

/** A shield's dragonfire protection only; any shield's block is in shieldNegateChance and PlayerCombat.receiveStrike. */
export type ShieldDef = {
    id: string;
    /** Item id in the cache. */
    cacheId: number;
    name: string;
    /** Fraction of dragonfire damage that gets through. */
    dragonfireFactor: number;
};

/** Cuts dragonfire to a tenth (OSRS: 90% of the damage). */
export const ANTI_DRAGON_SHIELD: ShieldDef = {
    id: "cache-1540",
    cacheId: 1540,
    name: "Anti-dragon shield",
    dragonfireFactor: 0.1,
};

export const SHIELDS: readonly ShieldDef[] = [ANTI_DRAGON_SHIELD];

/** A shield's own defence bonus against an attack type; every ranged type uses the ranged defence. */
export function shieldDefenceBonus(b: EquipmentBonuses, type: DefenceType): number {
    switch (type) {
        case "stab":
            return b.defStab;
        case "slash":
            return b.defSlash;
        case "crush":
            return b.defCrush;
        case "magic":
            return b.defMagic;
        default:
            return b.defRanged; // light, standard, heavy
    }
}

/**
 * Chance a raised shield negates a blow of `type` outright, rolled before the attack's accuracy: in a
 * straight line from 0 at a bonus of 0 (or less) to tuning.shieldNegateMax at tuning.shieldNegateFullBonus.
 * [design: the user's choice; wiki: Armour/Highest bonuses for the +80]
 */
export function shieldNegateChance(b: EquipmentBonuses, type: DefenceType): number {
    const share = shieldDefenceBonus(b, type) / tuning.shieldNegateFullBonus;
    return tuning.shieldNegateMax * Math.min(1, Math.max(0, share));
}
