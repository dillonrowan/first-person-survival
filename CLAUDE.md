# Notes for Claude

## Combat balance

Before changing gear, combat stats, prayers, potions, passives or a boss fight, read
`docs/combat-balance.md`. It says where each number comes from, which numbers not to edit (item
and NPC stats come from OSRS), and which checks to run (`src/combat/balance.test.ts`, then
`tests/boss-balance.spec.ts` for the bosses a change touches).

## Planned systems: multiplayer

The game will eventually get multiplayer. Until then, OSRS boss rules that depend on it are
deferred, not dropped. (Protection prayers exist: `src/combat/Prayers.ts`; a boss's attack sets
what gets through them with `NpcAttack.throughPrayer`. Freezes exist: the binding spells in
`src/combat/Spells.ts`, `Npc.freeze`/`unfreeze`, and `NpcBehaviour.freezeSure`/`frozen` for a
fight's own rules.) Each boss file lists what it deferred in its top doc comment under "Deferred until the
game has them". Don't build hooks for these systems ahead of time.

When porting a new boss, add any rule it skips for these reasons to that doc comment and to the
list below.

### When multiplayer lands

Revisit these bosses:

- **Callisto and Artio** (`src/npc/Callisto.ts`): the swipe and the knockback splash onto
  players around the target.
- **Vet'ion and Calvar'ion** (`src/npc/Vetion.ts`): one lightning bolt per player in the chamber,
  up to seven, instead of the fixed 5; fewer hounds for groups. Check the wiki for the numbers.

These are single-player assumptions in the code:

- NPC fight hooks get one player: `NpcBehaviour.special(npc, attack, when, player)` in
  `src/npc/Npc.ts`, and each fight's `update` aggros on and targets that one player.
- Area attacks are resolved against one player: `GroundStrikes.update(dt, player)` and
  `FallingBricks.update(dt, player)`. They need to hit every player on the tiles.
- `src/main.ts` wires each boss to the local player: arena checks, the strike loop (damage,
  disarm, messages), and respawn clearing `groundStrikes`.
- An NPC's `xpLedger` (carried over by `Npcs.transform`) credits damage to the one player. Kill
  credit, drops and boss chests need a rule for who gets them.
- A boss fight resets when "the player" leaves its arena. With a group, it should reset only
  when everyone has left.
