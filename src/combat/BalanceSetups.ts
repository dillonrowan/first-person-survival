import type { BossSpec, Levels, Loadout } from "./Balance";

/**
 * The setups the balance checks fight each boss with: a fresh account in bronze, a step below the
 * OSRS Wiki's recommendation, the recommendation itself (levels from each "Recommendations" or
 * "Suggested skills" section, gear from the "Equipment" tables at those levels), a step above, and
 * maxed. Levels are all-round (Ranged and Magic follow the tier) so magic defence is fair.
 * [OSRS Wiki: Scurrius/Strategies, Bryophyta and Obor "Strategy", King Black Dragon/Strategies,
 * Callisto/Strategies, Artio/Strategies, Vet'ion/Strategies, Calvar'ion/Strategies]
 */

export type Tier = "starter" | "below" | "recommended" | "above" | "max";
export const TIERS: readonly Tier[] = ["starter", "below", "recommended", "above", "max"];

const lv = (combat: number, hitpoints: number, prayer: number, defence = combat): Levels => ({
    melee: combat,
    defence,
    ranged: combat,
    magic: combat,
    hitpoints,
    prayer,
});

/** Inventory: four prayer potions and a boost potion leave this much room for food. */
const FOOD = 18;

const BRONZE = ["Bronze scimitar", "Bronze full helm", "Bronze platebody", "Bronze platelegs", "Bronze kiteshield"];
const ADAMANT = ["Adamant scimitar", "Adamant full helm", "Adamant platebody", "Adamant platelegs", "Adamant kiteshield", "Amulet of strength", "Climbing boots"];
const RUNE = ["Rune scimitar", "Rune full helm", "Amulet of glory", "Rune platebody", "Rune plateskirt", "Rune defender", "Combat bracelet", "Rune boots"];
const DRAGON = ["Dragon scimitar", "Helm of Neitiznot", "Amulet of glory", "Fire cape", "Fighter torso", "Dragon platelegs", "Dragon defender", "Barrows gloves", "Dragon boots", "Berserker ring (i)"];
const WHIP = ["Abyssal whip", ...DRAGON.slice(1)];
const TORVA = ["Abyssal tentacle", "Torva full helm", "Amulet of torture", "Infernal cape", "Torva platebody", "Torva platelegs", "Avernic defender", "Ferocious gloves", "Primordial boots", "Ultor ring"];
/** Two-handed: no defender. Three hits on anything 3x3 or bigger. */
const SCYTHE = ["Scythe of Vitur", ...TORVA.slice(1).filter((item) => item !== "Avernic defender")];
/** The same armour with another weapon (crush against Vet'ion, stab against the King Black Dragon). */
const wielding = (weapon: string, set: string[]) => [weapon, ...set.slice(1)];
const shielded = (shield: string, set: string[]) => set.map((item) => (/defender|kiteshield/i.test(item) ? shield : item));

const MELEE: Record<Tier, Loadout> = {
    starter: { name: "1s in bronze", levels: lv(1, 10, 1), style: "melee", gear: BRONZE, food: { name: "Shrimps", count: FOOD } },
    below: {
        name: "30s in adamant",
        levels: lv(30, 30, 25),
        style: "melee",
        gear: ADAMANT,
        prayers: ["superhumanStrength", "improvedReflexes"],
        potion: "Combat potion(4)",
        food: { name: "Lobster", count: FOOD },
        prayerPotions: 4,
    },
    recommended: {
        name: "50s in rune",
        levels: lv(50, 50, 43),
        style: "melee",
        gear: RUNE,
        prayers: ["ultimateStrength", "incredibleReflexes"],
        protect: true,
        potion: "Super combat potion(4)",
        food: { name: "Swordfish", count: FOOD },
        prayerPotions: 4,
    },
    above: {
        name: "75s in dragon",
        levels: lv(75, 75, 70),
        style: "melee",
        gear: WHIP,
        prayers: ["piety"],
        protect: true,
        potion: "Super combat potion(4)",
        food: { name: "Shark", count: FOOD },
        prayerPotions: 4,
    },
    max: {
        name: "99s in Torva",
        levels: lv(99, 99, 99),
        style: "melee",
        gear: TORVA,
        prayers: ["piety"],
        protect: true,
        potion: "Super combat potion(4)",
        food: { name: "Manta ray", count: FOOD },
        prayerPotions: 4,
    },
};

const RANGED: Record<Tier, Loadout> = {
    starter: {
        name: "1s with a shortbow",
        levels: lv(1, 10, 1),
        style: "ranged",
        gear: ["Shortbow", "Bronze arrow", "Leather cowl", "Leather body", "Leather chaps", "Leather vambraces"],
        food: { name: "Shrimps", count: FOOD },
    },
    below: {
        name: "60s with a magic shortbow",
        levels: lv(60, 60, 44),
        style: "ranged",
        gear: ["Magic shortbow", "Rune arrow", "Coif", "Amulet of power", "Green d'hide body", "Green d'hide chaps", "Green d'hide vambraces", "Snakeskin boots"],
        prayers: ["eagleEye"],
        protect: true,
        potion: "Ranging potion(4)",
        food: { name: "Monkfish", count: FOOD },
        prayerPotions: 4,
    },
    recommended: {
        name: "85s with an Armadyl crossbow",
        levels: lv(85, 85, 74, 70),
        style: "ranged",
        gear: ["Armadyl crossbow", "Runite bolts", "Archer helm", "Amulet of fury", "Ava's accumulator", "Black d'hide body", "Black d'hide chaps", "Black d'hide vambraces", "Book of Law", "Mixed hide boots", "Archers ring (i)"],
        prayers: ["rigour"],
        protect: true,
        potion: "Ranging potion(4)",
        food: { name: "Shark", count: FOOD },
        prayerPotions: 4,
    },
    // Crossbows at the top: the game has no crystal bow without arrows, nor the twisted bow's passive.
    above: {
        name: "92s in Masori",
        levels: lv(92, 92, 85, 80),
        style: "ranged",
        gear: ["Armadyl crossbow", "Dragon bolts", "Masori mask (f)", "Necklace of anguish", "Ava's accumulator", "Masori body (f)", "Masori chaps (f)", "Barrows gloves", "Mixed hide boots", "Archers ring (i)"],
        prayers: ["rigour"],
        protect: true,
        potion: "Ranging potion(4)",
        food: { name: "Shark", count: FOOD },
        prayerPotions: 4,
    },
    max: {
        name: "99s with a zaryte crossbow",
        levels: lv(99, 99, 99),
        style: "ranged",
        gear: ["Zaryte crossbow", "Dragon bolts", "Masori mask (f)", "Necklace of anguish", "Ava's accumulator", "Masori body (f)", "Masori chaps (f)", "Zaryte vambraces", "Pegasian boots", "Venator ring"],
        prayers: ["rigour"],
        protect: true,
        potion: "Ranging potion(4)",
        food: { name: "Manta ray", count: FOOD },
        prayerPotions: 4,
    },
};

/** Level and gear tiers whose "recommended" step is the wiki's for this boss. */
const scaled = (base: Record<Tier, Loadout>, change: (l: Loadout, t: Tier) => Partial<Loadout>): Record<Tier, Loadout> =>
    Object.fromEntries(TIERS.map((t) => [t, { ...base[t], ...change(base[t], t) }])) as Record<Tier, Loadout>;

/**
 * In the Wilderness the wiki's bows are the ether bows: Craw's (60) and the Webweaver (70), with no
 * arrows. Against Callisto and Artio the wiki freezes the boss and shoots from range ("a method of
 * freezing the boss in place is strongly recommended"): Entangle from 79 Magic, Snare below. The
 * wiki keeps the magic attack bonus at 0 or more for sure freezes ("bloodbark boots, barrows gloves,
 * imbued god capes ... and ring of shadows"), so from the recommended step those replace the cape,
 * gloves, boots and ring.
 */
const FREEZE_KIT: Readonly<Record<string, string>> = {
    "Ava's accumulator": "Imbued Saradomin cape",
    "Black d'hide vambraces": "Barrows gloves",
    "Zaryte vambraces": "Barrows gloves",
    "Mixed hide boots": "Bloodbark boots",
    "Pegasian boots": "Bloodbark boots",
    "Archers ring (i)": "Ring of shadows",
    "Venator ring": "Ring of shadows",
};
const withFreezeKit = (gear: string[]) => gear.map((item) => FREEZE_KIT[item] ?? item);
const WILDY_RANGED: Record<Tier, Loadout> = scaled(RANGED, (l, t) =>
    t === "below"
        ? { freeze: "snare" }
        : t === "recommended"
          ? {
                name: "85s with Craw's bow",
                gear: withFreezeKit(["Craw's bow", ...l.gear.slice(2).filter((item) => item !== "Book of Law")]),
                freeze: "entangle",
            }
          : t === "above"
            ? { name: "92s with a Webweaver bow", gear: withFreezeKit(["Webweaver bow", ...l.gear.slice(2)]), freeze: "entangle" }
            : t === "max"
              ? { name: "99s with a Webweaver bow", gear: withFreezeKit(["Webweaver bow", ...l.gear.slice(2)]), freeze: "entangle" }
              : {},
);

/** Vet'ion and Calvar'ion take crush: the wiki's weapons are maces and hammers. */
const CRUSH: Record<Tier, Loadout> = scaled(MELEE, (l, t) => ({
    gear:
        t === "starter"
            ? wielding("Bronze mace", l.gear)
            : t === "below"
              ? wielding("Adamant mace", l.gear)
              : t === "recommended"
                ? wielding("Ursine chainmace", DRAGON)
                : t === "above"
                  ? wielding("Ursine chainmace", DRAGON)
                  : wielding("Ursine chainmace", l.gear),
    ...(t === "recommended" ? { name: "75s with an ursine chainmace", levels: lv(75, 75, 70) } : {}),
    ...(t === "above" ? { name: "85s with an ursine chainmace", levels: lv(85, 85, 77) } : {}),
    ...(t === "max" ? { name: "99s in Torva, ursine chainmace" } : {}),
}));

/** The King Black Dragon: stab against his weak stab defence, an anti-dragon shield and antifire. */
const DRAGON_SLAYING: Record<Tier, Loadout> = scaled(MELEE, (l, t) => ({
    gear: shielded(
        "Anti-dragon shield",
        t === "recommended"
            ? wielding("Zamorakian hasta", DRAGON)
            : t === "above"
              ? wielding("Ghrazi rapier", DRAGON)
              : t === "max"
                ? wielding("Dragon hunter lance", l.gear)
                : l.gear,
    ),
    antifire: t === "starter" ? undefined : "regular",
    ...(t === "recommended" ? { name: "80s with a hasta", levels: lv(80, 70, 70, 70) } : {}),
    ...(t === "above" ? { name: "88s with a rapier", levels: lv(88, 85, 77, 80) } : {}),
}));

/** The bosses the game has and how each fight changes the numbers beyond the NPC's own stats. */
export type BossSetup = {
    spec: BossSpec;
    /** The style the wiki recommends, with its five tiers. */
    tiers: Record<Tier, Loadout>;
};

export const BOSS_SETUPS: readonly BossSetup[] = [
    {
        // Phase one melee, then fur and lightning while he eats and at the end; he heals 5 or 10 five
        // times at each of up to three piles. One brick always aims at the player's tile.
        tiers: scaled(MELEE, (l, t) =>
            t === "above" ? { name: "75s with a bone mace", gear: wielding("Bone mace", l.gear) } : t === "max" ? { name: "99s with a scythe", gear: SCYTHE } : {},
        ),
        spec: {
            id: 7222,
            name: "Scurrius",
            extraHp: 3 * 5 * 7.5,
            prayerCoverage: 0.75,
            hazardDps: 2,
            minions: { id: 7223, count: 6, share: 0.1, throughPrayer: { share: 1, max: 1 } },
        },
    },
    {
        // Three growthlings (10 health each) in about three batches; she clubs and casts.
        spec: { id: 8195, name: "Bryophyta", extraHp: 3 * 3 * 10, prayerCoverage: 0.75, minions: { id: 8194, count: 3, share: 0.15 } },
        tiers: MELEE,
    },
    {
        spec: { id: 7416, name: "Obor", throughPrayer: { ranged: { share: 0.5 } }, prayerCoverage: 0.75 },
        tiers: MELEE,
    },
    {
        // Half his breaths are fiery; next to him one attack in three is melee.
        spec: { id: 239, name: "King Black Dragon", fieryShare: 0.5, wilderness: true },
        tiers: DRAGON_SLAYING,
    },
    {
        // The swipe is 35-55, halved by the prayer; traps after each roar; the knockback orb.
        spec: { id: 6609, name: "Callisto", wilderness: true, sureFreezes: "first", minHit: { melee: 35 }, throughPrayer: { melee: { share: 0.5 } }, hazardDps: 1 },
        tiers: WILDY_RANGED,
    },
    {
        spec: { id: 11992, name: "Artio", wilderness: true, sureFreezes: "every", minHit: { melee: 15 }, throughPrayer: { melee: { share: 0.5 } }, hazardDps: 0.7 },
        tiers: scaled(WILDY_RANGED, (_, t) => (t === "recommended" ? { name: "80s with Craw's bow", levels: lv(80, 80, 74, 70) } : {})),
    },
    {
        // Two forms (full health again), two hounds per form, and a tenth of the damage counts from
        // half health until the hounds come. He hits only with lightning and his shield bash.
        spec: { id: 6611, name: "Vet'ion", wilderness: true, extraHp: 255 + 4 * 30, damageShare: 0.9, hazardDps: 2.8, styles: [], minions: { id: 6613, count: 2, share: 0.15 } },
        tiers: CRUSH,
    },
    {
        spec: { id: 11993, name: "Calvar'ion", wilderness: true, extraHp: 150 + 4 * 30, damageShare: 0.9, hazardDps: 1.9, styles: [], minions: { id: 12107, count: 2, share: 0.15 } },
        tiers: scaled(CRUSH, (l, t) => (t === "recommended" ? { name: "70s with an ursine chainmace", levels: lv(70, 75, 70) } : {})),
    },
];

/**
 * Melee setups with a shield for the shield-block bot (tests/shield-block.spec.ts): the boss's
 * starter tier with its bronze kiteshield, and a tier that wins with a shield in place of the
 * defender. Shields by Defence level: rune kiteshield (40), dragon kiteshield (60), Elysian spirit
 * shield (75 Defence, 75 Prayer) [wiki: each item]. Callisto and Artio are fought in melee here (the
 * wiki's way is ranged with freezes), so only their block numbers are compared, not the outcome.
 */
export type ShieldBlockSetup = { id: number; name: string; starter: Loadout; shielded: Loadout; mustWin: boolean };
export const SHIELD_BLOCK_SETUPS: readonly ShieldBlockSetup[] = [
    {
        id: 7222,
        name: "Scurrius",
        starter: MELEE.starter,
        mustWin: true,
        shielded: { ...MELEE.recommended, name: "50s in rune, rune kiteshield", gear: shielded("Rune kiteshield", RUNE) },
    },
    {
        id: 8195,
        name: "Bryophyta",
        starter: MELEE.starter,
        mustWin: true,
        shielded: { ...MELEE.recommended, name: "50s in rune, rune kiteshield", gear: shielded("Rune kiteshield", RUNE) },
    },
    {
        id: 6611,
        name: "Vet'ion",
        starter: CRUSH.starter,
        mustWin: true,
        shielded: {
            ...CRUSH.recommended,
            name: "75s with an ursine chainmace, dragon kiteshield",
            gear: shielded("Dragon kiteshield", wielding("Ursine chainmace", DRAGON)),
        },
    },
    {
        id: 11993,
        name: "Calvar'ion",
        starter: CRUSH.starter,
        mustWin: true,
        shielded: {
            ...CRUSH.recommended,
            name: "70s with an ursine chainmace, dragon kiteshield",
            levels: lv(70, 75, 70),
            gear: shielded("Dragon kiteshield", wielding("Ursine chainmace", DRAGON)),
        },
    },
    {
        id: 6609,
        name: "Callisto",
        starter: CRUSH.starter,
        mustWin: false,
        shielded: {
            ...CRUSH.max,
            name: "99s in Torva, ursine chainmace, Elysian spirit shield",
            gear: shielded("Elysian spirit shield", wielding("Ursine chainmace", TORVA)),
        },
    },
    {
        id: 11992,
        name: "Artio",
        starter: CRUSH.starter,
        mustWin: false,
        shielded: {
            ...CRUSH.max,
            name: "99s in Torva, ursine chainmace, Elysian spirit shield",
            gear: shielded("Elysian spirit shield", wielding("Ursine chainmace", TORVA)),
        },
    },
];
