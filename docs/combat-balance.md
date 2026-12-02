# Combat balance

How levels, gear and stats decide a fight, where every number lives, and how to change one without
breaking the progression. The formulas themselves are in `combat-movement-spec.md` section 5.2;
this file is about tuning them.

## The rules

1. **OSRS is the source of the numbers.** Item bonuses, attack speeds, NPC levels, NPC bonuses
   and max hits come from the OSRS cache and the OSRS Wiki. Combat uses the OSRS formulas
   (`src/combat/Osrs.ts`). Don't balance by editing an item's or an NPC's stats. If a fight feels
   wrong, look for an OSRS rule the fight is missing: a passive, a prayer rule, a special attack or
   a phase.
2. **Levels and gear decide a fight more than aim does.** Aim, move and awareness multipliers are
   kept small, and the total is capped at ×3. A missed OSRS rule should be fixed as that rule, not
   by raising these multipliers.
3. **Each boss is balanced against its OSRS Wiki strategy page.** The wiki's recommended levels and
   gear should win, a step below should struggle badly, and maxed should be much easier.
   `balance.test.ts` enforces this with the model, and `tests/boss-balance.spec.ts` checks it in
   game.
4. **Cite the source.** Every number written by hand carries its source in a comment: `[wiki: Page]`,
   `[cache: ...]`, or `[design]` when it is our own choice. `combat-movement-spec.md` uses the same
   tags.

## Where each number comes from

| What | Source | Where it ends up | How to change it |
| --- | --- | --- | --- |
| Item bonuses (attack, defence, strength, ranged strength, magic damage, prayer) and attack speed | Cache item params 0-12, 14, 189, 299 (`bonusesFromParams` in `src/world/ItemFormat.ts`) | `public/world/items.json` | `npm run export-items`. Ask first (`cache-export-guard` skill). Never hand-edit `items.json`: the next export overwrites it. |
| Item level requirements | Cache item params (`REQUIREMENT_PARAMS` in `tools/world-export/ItemExport.ts`, `SKILL_CODE` in `ItemFormat.ts`) | `items.json` `requirements` | Same export |
| Food heals | Wiki, `tools/world-export/data/wiki-food.json` (`npm run fetch-wiki-items`) | `items.json` `heal` | Edit the JSON or refetch, then `export-items` |
| How a weapon fights (moves, reach, bow or crossbow) | Its name: `cacheWeaponFamily` in `src/world/CacheWeaponFormat.ts` (dagger, staff or wand, crossbow, bow, else sword); each family's moves are in `src/combat/weapons.ts` | Runtime | Edit those two files |
| Weapon and set passives, bolt effects, powered staves, bows that need no ammo, rune saving | Wiki "Passive effect" page and each item's page | `src/combat/Passives.ts` | Edit the file; see "Adding or changing gear" |
| Combat styles (+3 accurate, aggressive or defensive; rapid; longrange) | Wiki | `src/combat/CombatStyles.ts` | Edit the file |
| Prayers: boosts, drain, levels | Wiki | `src/combat/Prayers.ts` `PRAYERS` | Edit the file |
| Potions: boosts, restores, antifire | Wiki | `src/items/Potions.ts` `POTIONS` | Edit the file |
| Shield negate chance and damage cut | `[design]`: 25% maximum at +80 relevant shield defence `[wiki: Armour/Highest bonuses]` | `src/combat/tuning.ts`: `shieldNegateMax`, `shieldNegateFullBonus`, `blockDamageShare` | Change only with the shield tests |
| Spells: max hit, level, runes, freeze length | Wiki | `src/combat/Spells.ts` | Edit the file |
| NPC levels, bonuses, max hits, attack speed, attributes (dragon, demon...), freeze resistance | Cache NPC stats and params, with gaps filled from the wiki's Bucket data, `tools/world-export/data/npc-attacks-wiki.json` (`npm run fetch-wiki-attacks`; combined by `tools/world-export/NpcCombatStats.ts`) | `public/world/npcs.json` `appearances[].combat` | `npm run export-world -- --npc-data-only`. Ask first. |
| NPC attack rules the wiki data doesn't encode (pick weights, ranges, projectiles) | `tools/world-export/data/npc-attack-overrides.ts` | `npcs.json` `attackStyles` | Same NPC export |
| A boss's own rules: what gets through a protection prayer, minimum hits, specials, hazards, phases | Its wiki page | `src/npc/<Boss>.ts` (`Scurrius.ts`, `Callisto.ts`, `Vetion.ts`, `Obor.ts`, `Bryophyta.ts`, `KingBlackDragon.ts`) | Edit the fight file, then update its `BossSpec` (below) to match |
| Our multipliers on a rolled hit | `[design]` | `src/combat/tuning.ts`: `osrsHitbox` (head ×1.5, chest ×0.9, stomach ×1, legs ×1.1), `osrsMoveFactor`, `osrsUnawareMultiplier` (×2), `osrsMaxDamageMultiplier` (cap ×3) | Rarely: these change every fight in the game |

## How one hit is worked out

The rules are in `combat-movement-spec.md` 5.2. In outline, and with the code that does each step:

1. The bonuses of all 11 worn slots are added up (`sumBonuses` in `src/combat/Equipment.ts`).
2. The effective level is the level with the potion boost applied, times the prayer multiplier, plus
   the style bonus and 8. Together with the bonuses this gives an attack roll and a max hit
   (`playerMeleeAttack`, `playerRangedAttack`, `playerMagicAttack` in `Osrs.ts`).
3. Passives multiply the roll and the max hit against this target (`hitPlan` in `Passives.ts`).
4. The attack roll is compared with the NPC's defence roll for the attack type to get the hit
   chance (`hitChance`, `npcDefenceRoll`).
5. Damage is rolled from 0 to the max hit, with 0 raised to 1 (`rollHit`).
6. `PlayerCombat.ts` scales the roll by rate × move × hit zone × awareness, capped at
   `osrsMaxDamageMultiplier`. The rate (`attackRate`) is the share of the weapon's OSRS attack
   interval that has passed since the last attack, so faster swings don't raise damage per
   second.

Incoming damage works the same way. The NPC's attack roll (`npcAttackRoll`) is compared with the
player's defence roll (`playerDefenceRoll`: the Defence level and the defence bonuses; against
magic, 70% Magic and 30% Defence), and the max hit comes from `npcMaxHit`. A protection prayer blocks the hit unless the
attack's `throughPrayer` lets part of it through. Dragonfire uses the shield, Protect from Magic and
antifire table in `src/npc/NpcSpells.ts`.

## The balance checks

### The model: `src/combat/Balance.ts`

`estimateFight(loadout, bossSpec, npcOf, items)` works out the expected damage per second in both
directions from the same functions the game uses: `Osrs.ts`, `Passives.ts`, `Prayers.ts`,
`Potions.ts`, and `NpcAttacker`'s attack timing. It returns:

| Field | Meaning |
| --- | --- |
| `dps`, `ttk` | Player damage per second, and seconds to kill (including `extraHp`) |
| `incomingDps`, `damageTaken` | Boss damage per second after prayers, and the expected total over the kill |
| `sustain` | Hitpoints plus everything the food heals |
| `margin` | `sustain / damageTaken`. Above 1, the player outlasts the boss on average. |
| `prayerLasts` | Seconds the prayer points (and prayer potions) last |

What the model assumes:
- Average aim, with a hit-zone factor of 1.
- The player never dodges projectiles or blocks a blow.
- Shield blocking is outside the model; it is tested in game by `tests/shield-block.spec.ts`.
- The player steps off 75% of marked tiles (`HAZARD_DODGE`).
- When the prayer points run out, the rest of the fight is unprotected.

A real player who dodges does better than the model.

`Loadout` is the player's side: levels, style, worn items (weapon first, ammunition in the list),
spell, boost prayers, whether protection prayers are allowed, potion, antifire, food, prayer
potions and a freeze spell.

`BossSpec` covers what the fight adds on top of the NPC's exported stats. Each field has to match
what the fight file does:

| Field | What it models | Example |
| --- | --- | --- |
| `extraHp` | Health beyond the NPC's own: heals, a second form, minions you must kill | Vet'ion `255 + 4 * 30` (second form plus four hounds) |
| `damageShare` | Share of the player's damage that counts | Vet'ion 0.9 (immune at half health until the hounds die) |
| `pace` | Attack-rate multiplier for faster phases | |
| `prayerCoverage` | Share of the time the right protection prayer is up against a style-switching boss (default 0.75) | Scurrius 0.75 |
| `throughPrayer` | Per style: what gets through the protection prayer. Must equal the fight file's constant. | Callisto melee `{ share: 0.5 }` = `PRAYED_SWIPE_SHARE` |
| `minHit` | Least damage of a landed hit | Callisto melee 35 |
| `fieryShare` | Share of fiery breath among the dragonfire attacks | King Black Dragon 0.5 |
| `hazardDps` | Damage per second from marked tiles on a player who never moves; the model applies `HAZARD_DODGE` | Vet'ion 2.8, Scurrius 2 |
| `styles` | Styles the boss hits with itself (`[]` = marked tiles only) | Vet'ion `[]` |
| `sureFreezes` | Freezes that always land with a magic attack bonus of 0 or more | Callisto `"first"`, Artio `"every"` |
| `wilderness` | Turns on the Wilderness weapon bonuses | |
| `minions` | Minion NPC id, how many, share of the fight alive, and what gets through prayer | Bryophyta's growthlings |

`hazardDps` is the one number to estimate rather than read from a source. Estimate it as
(average damage of one hazard) × (hazards per second that land on or next to the player).

### The setups: `src/combat/BalanceSetups.ts`

Each boss is fought with five tiers: `starter` (level 1 in bronze), `below`, `recommended`,
`above` and `max`. The recommended tier uses the levels from the wiki strategy page's
"Recommendations" section and the gear from its "Equipment" table. The base sets are `MELEE` and
`RANGED`. `scaled(base, change)` makes a boss's own variant: `CRUSH` for Vet'ion,
`DRAGON_SLAYING` for the King Black Dragon, `WILDY_RANGED` with freezes and the freeze kit for
Callisto and Artio. Levels are all-round (`lv(...)`), so the player's magic defence is fair.

### The unit test: `src/combat/balance.test.ts`

It runs on the committed `public/world` exports, so it uses the numbers the game uses. For every
boss:
- The starter tier has a margin below 0.05: it can't win.
- Each tier up kills faster, takes no more damage, and has a higher margin.
- The recommended tier kills in under 5 minutes with a margin of at least 1. The tier below has
  less than half the recommended margin.
- Max kills in under 0.7× the recommended time, takes under 0.6× the damage, and has a margin
  above 1.

Run it with `npx vitest run src/combat/balance.test.ts`. It takes seconds, so run it after any
combat change.

Baseline from 2026-11-30. Each cell is model kill time / margin:

| Boss | starter | below | recommended | above | max |
| --- | --- | --- | --- | --- | --- |
| Scurrius | 26672 s / 0.00 | 948 s / 0.12 | 244 s / 1.42 | 82 s / 6.85 | 46 s / 14.67 |
| Bryophyta | 10744 s / 0.00 | 382 s / 0.54 | 88 s / 15.70 | 31 s / 108.24 | 20 s / 219.22 |
| Obor | 6469 s / 0.00 | 230 s / 0.50 | 52 s / 7.18 | 18 s / 49.77 | 12 s / 167.74 |
| King Black Dragon | 69133 s / 0.00 | 2458 s / 0.06 | 86 s / 8.42 | 54 s / 19.35 | 33 s / 34.09 |
| Callisto | 128564 s / 0.00 | 2670 s / 0.01 | 208 s / 1.12 | 144 s / 2.12 | 130 s / 3.08 |
| Artio | 35863 s / 0.00 | 567 s / 0.28 | 70 s / 11.04 | 49 s / 18.96 | 46 s / 24.99 |
| Vet'ion | 116357 s / 0.00 | 4263 s / 0.03 | 107 s / 4.37 | 84 s / 7.59 | 57 s / 12.41 |
| Calvar'ion | 44932 s / 0.00 | 1646 s / 0.15 | 63 s / 11.01 | 47 s / 19.93 | 33 s / 31.17 |

Scurrius (1.42) and Callisto (1.12) are the tightest recommended fights. A change that pushes
either below 1 makes the wiki's setup a losing fight.

### In game: `tests/boss-balance.spec.ts`

A Playwright bot fights each boss in the real game, through the `window.game` dev hooks.
- It equips the tier's loadout and drinks its potions.
- It keeps the boost and protection prayers up, switching protection a tick after it sees the
  boss's attack style.
- It eats below 60% health and steps off marked tiles.
- It kills minions first and follows a boss into its next form.
- With a freeze spell, it freezes the boss and steps out of its reach while the boss is held.

```
BOSS_BALANCE=1 npx playwright test tests/boss-balance.spec.ts --reporter=list > out.txt 2>&1
BOSS_BALANCE=1 BOSS=callisto,vet TIERS=recommended,max npx playwright test tests/boss-balance.spec.ts
```

`BOSS` matches the start of the boss name. `TIERS` defaults to starter, recommended and max. All 8
bosses take about 25 minutes. Send the output to a file: each fight's result line is a console log,
for example
`Callisto recommended (85s with Craw's bow): win after 273 s, took 438 damage (375 from attacks), ate 18, ...`.

Checks:
- The starter tier dies.
- The recommended and max tiers win.
- Max kills in under 1.25× the recommended time.
- Max loses no larger a share of its hitpoints to attacks than the recommended tier does.

"From attacks" leaves out marked-tile damage, which hits everyone the same and so measures the
bot's footwork. Each tier fights once, so times and damage vary from run to run. Rerun the one boss
before reading anything into a near miss.

To add a boss to the bot, add these entries to the spec:
- `STARTS`: where the player starts, and which protection prayer it begins with.
- `FORMS`: every NPC id the boss becomes.
- `MINIONS`: minion NPC ids.

### Shield block bot: `tests/shield-block.spec.ts`

The shield bot exercises real strikes in the game. `MODE=duel` compares an unraised Elysian control
with bronze and Elysian blocks against each tested attack phase; it checks the negate probability,
30% damage cut, front-facing coverage, expected attack types, tile damage and the observed negate
rate. `MODE=fight` compares starter-with-block, shielded-without-block and shielded-with-block
fights; the starter must not win, shielded setups marked `mustWin` must win, and blocking must lower
attack damage per second.

```
SHIELD_BLOCK=1 MODE=duel npx playwright test tests/shield-block.spec.ts --reporter=list > shield-duel.txt 2>&1
SHIELD_BLOCK=1 MODE=fight npx playwright test tests/shield-block.spec.ts --reporter=list > shield-fight.txt 2>&1
```

`BOSS=` filters by name prefix; `MODE=duel,fight` runs both. The full duel run takes about 40
minutes and the fight run about 90 minutes. Run them separately; each segment and fight prints a
result line. A failure in the formula, damage cut or excluded knockback checks is a code bug. A
miss in the rate, coverage or fight comparisons is noisy: rerun that boss alone before changing
anything. Do not tune the constants or relax thresholds to make a run pass.

## Recipes

### Adding or changing gear

1. **Check the item exists.** Every OSRS item with an inventory model is already in
   `public/world/items.json` with its cache bonuses and speed. Look it up by name. Several items
   can share a name (charged and uncharged versions, for example). The balance test takes the first
   one with bonuses; the game prefers the lowest id unless `PREFERRED_ITEM_IDS` says otherwise.
2. **Nothing to do for plain stats.** The formulas pick them up.
3. **A passive goes in `Passives.ts`.**
   - An accuracy or damage multiplier: push it onto `plan.accuracy` or `plan.damage` in `hitPlan`.
   - Flat max-hit bonuses, extra hits and bolt procs have their own `HitPlan` fields.
   - A new kind of mechanic: handle it in both `rollHit` (the game) and `expectedHit` (the model),
     so the two agree.
   - Ammunition rules: `firesOwnArrows`, `boltEffect`, `poweredStaff`, `runeSaveChance`.
   - Add a test to `passives.test.ts`, and add the item to the passives paragraph of
     `combat-movement-spec.md` 5.2.
4. **A weapon that fights like the wrong family** (a hasta swung like a sword, for example): change
   `cacheWeaponFamily`.
5. **Put it in a tier.** If the item is a step in a wiki recommendation, add it to
   `BalanceSetups.ts` and run `balance.test.ts`. If a boss's numbers moved, run that boss in the
   Playwright bot.
6. **Non-weapon passives** (Salve amulet, Void, Slayer helmet) aren't implemented. Add them to
   `hitPlan` like the set effects already there (obsidian, Inquisitor's). The target is known, so
   undead and slayer-task checks fit there.

There is no file of custom item stats. An item that isn't in OSRS would need a source added to
`tools/world-export/ItemExport.ts`, not a hand edit of `items.json`.

### Adding a boss to the checks

1. Read the boss's wiki page and its "/Strategies" page: recommended levels, gear, prayers and
   mechanics.
2. Make sure the fight file implements the mechanics. Anything deferred until multiplayer or other
   missing systems is listed in the file's top doc comment (see `CLAUDE.md`).
3. Add a `BOSS_SETUPS` entry: a `BossSpec` with the fields its fight needs (table above), and tiers
   from a base set or `scaled(...)` that match the wiki's gear.
4. Run `balance.test.ts`. If the recommended setup doesn't win, first look for a missing fight rule
   or a wrong `BossSpec` field. Only then question the tier.
5. Add `STARTS` (and `FORMS` and `MINIONS` if it has them) to the Playwright spec, and run that boss.

### Making a fight harder or easier

Try these in order:
1. **A missing or wrong OSRS rule.** Prayer leaks (`throughPrayer`), minimum hits, specials,
   phases, minion counts, heals. These are fixed in the fight file, with `BossSpec` updated to
   match.
2. **Hazard pacing** (`[design]` values in the fight file): how often tiles are marked and how
   long the warning lasts. Update `hazardDps` to match.
3. **The tuning multipliers in `tuning.ts`.** They change every fight. Rerun `balance.test.ts` and
   all 8 bosses in the bot.

Don't change item or NPC stats, and don't loosen a test threshold to make a fight pass. A
threshold that is wrong for every boss is a design question for the user.

### When a check fails

- **`balance.test.ts`:** the failure names the tier and the condition, for example
  `above kills faster than recommended`. Print `estimateFight` for that boss's five tiers and
  compare with the baseline table. The usual causes:
  - A tier's gear is worse than the tier below it against this boss's defence type, for example a
    slash weapon against a high slash defence.
  - A `BossSpec` field no longer matches the fight file.
  - The prayer points run out before the kill: check `prayerLasts`.
- **The Playwright bot:**
  - Compare the attack damage with the total. A gap between them is hazard or poison damage.
  - The bot doesn't dodge projectiles or block, and steps off a tile only once it is marked.
  - Rerun the boss alone before changing anything.

## Known gaps

- Bind, Snare and Entangle fly as a green orb; their cache graphics aren't exported.
- Charges aren't tracked on powered staves or on the Wilderness weapons that use ether: they always
  count as charged.
- NPCs chase at 5 tiles per second, so OSRS-style kiting (walking a boss around) doesn't work. A
  freeze is the way to fight a melee boss from range.
- The Salve amulet, Void and Slayer helmet effects aren't implemented.
