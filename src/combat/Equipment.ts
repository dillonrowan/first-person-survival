import { EquipmentBonuses, MeleeType, NO_BONUSES } from "../world/ItemFormat";

/** An item and how many are needed (item id from the cache). */
export type RuneCost = { item: number; count: number };

/** The shield-slot item and its own bonuses. */
export type WornShield = { id: number; name: string; bonuses: EquipmentBonuses };

/** What combat reads of the player's items: bonuses, weapon speed, ammunition and runes. */
export interface CombatGear {
    /** Sum over all worn items. */
    bonuses(): EquipmentBonuses;
    /** The wielded item's attack speed in ticks; 4 unarmed. */
    weaponSpeedTicks(): number;
    ammoCount(kind: "arrow" | "bolt"): number;
    /** Removes one from the ammo slot. */
    useAmmo(): void;
    hasRunes(cost: readonly RuneCost[]): boolean;
    useRunes(cost: readonly RuneCost[]): void;
    /** Names of the wielded weapon and the ammunition, for weapon poison. */
    weaponName(): string | undefined;
    ammoName(): string | undefined;
    /** Names of everything worn, for set effects (Passives.ts). */
    wornNames(): string[];
    /** The ammunition slot's own bonuses (a crystal bow ignores them). */
    ammoBonuses(): EquipmentBonuses;
    /** The shield-slot item (a shield, defender, book...) with its own bonuses; undefined when the slot is empty. */
    wornShield(): WornShield | undefined;
}

/** No items at all: no bonuses, plenty of ammunition and runes (tests, and before items load). */
export const NO_GEAR: CombatGear = {
    bonuses: () => NO_BONUSES,
    weaponSpeedTicks: () => 4,
    ammoCount: () => 999,
    useAmmo: () => undefined,
    hasRunes: () => true,
    useRunes: () => undefined,
    weaponName: () => undefined,
    ammoName: () => undefined,
    wornNames: () => [],
    ammoBonuses: () => NO_BONUSES,
    wornShield: () => undefined,
};

export function sumBonuses(...list: readonly EquipmentBonuses[]): EquipmentBonuses {
    const out = { ...NO_BONUSES };
    for (const b of list) {
        for (const key of Object.keys(out) as (keyof EquipmentBonuses)[]) {
            out[key] += b[key] ?? 0;
        }
    }
    return out;
}

/** The melee attack type of a weapon: its largest attack bonus; ties go slash, stab, crush. */
export function meleeType(b: EquipmentBonuses): MeleeType {
    if (b.slash >= b.stab && b.slash >= b.crush) return "slash";
    if (b.stab >= b.crush) return "stab";
    return "crush";
}
