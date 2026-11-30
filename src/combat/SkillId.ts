/** The player's skills (Attack and Strength are one skill, Melee). No imports, so tools can use it. */
export type CombatSkillId = "melee" | "defence" | "ranged" | "prayer" | "magic" | "hitpoints";
/** The non-combat skills (no Agility, Firemaking, Construction or Sailing). */
export type NonCombatSkillId =
    | "mining"
    | "smithing"
    | "herblore"
    | "fishing"
    | "thieving"
    | "cooking"
    | "crafting"
    | "fletching"
    | "woodcutting"
    | "runecraft"
    | "slayer"
    | "farming"
    | "hunter";
export type SkillId = CombatSkillId | NonCombatSkillId;
