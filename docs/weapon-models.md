# Melee weapons: art contract

Each weapon class has a model at `public/models/weapons/<id>.glb`. When a file is missing, or fails
to load, the game uses a placeholder built in code (`src/combat/PlaceholderWeapons.ts`). Add or
replace a file and it shows up the next time that weapon is drawn, with no code change. Make the
models yourself or commission them. Do not extract them from other games: the combat design
borrows behaviour and numbers only, never assets.

The weapon ids live in `src/combat/weapons.ts`:

| id | Class | Suggested length (tiles) |
| --- | --- | --- |
| `sword` | one-handed sword | 0.75 |
| `daggers` | dagger (drawn in the right hand) | 0.35 |
| `club` | club or mace | 0.6 |
| `staff` | two-handed staff | 1.4 |

## File

- glTF 2.0 binary (`.glb`), exported "+Y Up", transforms applied.
- **Units are tiles.** The game does not rescale weapons; the player's eyes are 1.25 tiles above
  the ground, so a sword of about 0.75 tiles reads right.
- **Origin** at the centre of the grip, where the hand closes.
- **Orientation:** the blade or head points along **+Y**. The cutting edge faces **+Z**, and the
  flat of the blade lies in the YZ plane.
- At most 1,500 triangles and one 512 px texture (or vertex colours), so it sits with the low-poly
  world.

## How the game uses it

- **First person.** The model hangs off the camera and is posed by code from the swing timeline
  (wind-up, strike, recovery) in `src/combat/WeaponView.ts`. It needs no animations, and any
  animations in the file are ignored.
  The character's right hand is put on the grip (see [player-model.md](player-model.md)). While a
  power attack is wound up, the grip is kept at least `GRIP_CLEAR_DISTANCE` from the eyes and
  `GRIP_CLEAR_ANGLE` off the line of sight, so the hand does not block the view. Below
  `HELD_PITCH_MIN` the pose follows only a share of the view's further pitch (`heldPitch`), so looking
  down the item stays out in front of the chest, turned as the hand holds it. No part comes nearer the
  eyes than `EYE_CLEARANCE`: the item moves out ahead of them as far as the arm follows
  (`EYE_MAX_SHIFT`), and a long one (a big axe drawn back by the face) then tilts about its grip.
  Last, the part within `GRIP_ZONE` of the grip that is still in the torso moves level ahead of the
  body, and a long weapon's far end still in it (a polearm's butt by the legs) tilts clear about the
  grip, so the hand stays on the grip (`src/combat/TorsoClearance.ts`; checked in Blender with
  `tools/blender/export_fp_hold.ts` and `fp_hold.py`, and for every weapon with
  `tools/blender/sweep_fp_weapons.ts`). Bows and crossbows aim along the line of sight and get only
  the torso clearance.
  Cache melee weapons with a haft (axes, battleaxes, pickaxes, warhammers, staves) are stood upright
  at load: the straight run of thin slices through the grip is fitted with a line and the model turned
  so it runs along +Y (`shaftLean` in `src/combat/CacheWeaponModel.ts`), so the haft, not the line to
  the farthest point of the head, sits in the hand.
- **Third person.** The model is parented to the character's `socket_hand_r` empty (see
  [player-model.md](player-model.md)), rotated so +Y points along the forearm. The character has no
  attack clips yet, so in third person the weapon is held still.
- Reach, damage and parry come from `src/combat/weapons.ts`, not from the model's size.
- **Bows from the cache** have no string in their models. At load the game strings them and nocks
  an arrow (`src/combat/BowString.ts`): from the nock the string runs to each limb tip along the
  archer side (+Z) of the limb's outline, so it lies over recurves and flared tips instead of
  passing through them, and the arrow passes beside the widest part of the grip. The nock is pulled
  toward +Z as the bow is drawn. Only the model's opaque faces shape the string.
- **Effect faces on cache weapons** (the alpha-blended faces, such as the scrolling sparkle panels
  on the magic shortbow (i)) are drawn with the world's `overlay` material
  (`src/world/WorldMaterials.ts`). It has no depth test or depth write and draws after every other
  transparent object, so the weapon, its string and nearby walls never cut into the effect. Its
  texture scrolls with the world clock, like other animated textures.
- **Crossbows from the cache** are their own family. Their worn models all lie the same way (prod
  toward -Y, limbs along X, stock above the hand), so they are turned a half turn about Z, not by
  their exported blade direction, into a crossbow contract: muzzle +Y, rail on top +Z. Their models
  carry a string already drawn back in a V; at load the game drops those triangles and adds its own
  string and bolt (`src/combat/CrossbowRig.ts`): straight from tip to tip when spent, back on the
  latch (where the model's V met the stock) when cocked, with the bolt in the groove at string
  height, ending short of the prod block or sights. A crossbow model without a drawn string (a pair
  of crossbows, say) gets no string or bolt.
- **Repeating crossbows** (Karil's crossbow, `isRepeaterCrossbow`) carry a magazine box over the
  rail. At load, the parts of the model that stand clear above the drawn string and lie over the
  stock (not out along the prod) are split off as the magazine (`magazineFaces`) and handed to the
  rig (`CrossbowRig.attachMagazine`). The rig adds a fork under the magazine's back end that holds the
  string on the latch, a loading slot on top, and a lever (laid out against Karil's model in
  Blender): two arms pivoted on the stock under the magazine's front, through pins near its back
  end, joined by a handle behind it. In each lever stroke the magazine slides forward until the fork
  reaches the spent string, then back to the latch, and the next   bolt drops out of it onto the rail.

## Shields from the cache

`npm run export-cache-shields` writes `public/world/cache-shields.json` and one compressed model per
distinct worn shield to `public/world/cache-shields/`. `CacheShieldInfo` records each item's cache
id, model file, grip, face and up vectors. The model contract puts the grip at the origin, the top
edge toward +Y and the outer face toward +Z; the game uses the vectors to orient it in the player's
left hand.

The shared left-hand base-pose grip is `LEFT_GRIP = [32, -95, -4]` RS units. `ShieldFrame` derives
each shield's outward face from its mesh and lays RS up into the plate (R1), falling back to RS
forward for flat models. `tools/blender/export_worn.ts` dumps worn cache models for measurement;
`tools/blender/shield_grip.py` searches the common grip and previews the frames, and
`tools/blender/shield_contract.py` previews the exported orientation in front and side views.

### Upright at load time, and held by the handle

`ShieldFrame`'s R1 up (RS up laid into the plate) is only the seed: in the base pose most elongated
shields lie with their long axis front to back, so held by that up they would be on their side.
`createCacheShieldModel` therefore rolls each plate about its face by `ShieldUp.shieldRoll`. The plate's
shape is measured by area, each triangle weighted by its area seen face on, so painted patterns (which
crowd vertices into one part of a plate) do not tip it. Plates whose aspect is at least
`SHIELD_LONG_ASPECT` (1.1) get their long axis as up: lying across, as the base pose lays kites, the top
is the end towards contract -X (RS -Z), a kite's wide end; already up and down, the top stays at +Y.
Rounder plates (the wards, round shields and the Twisted buckler) keep the seed. `SHIELD_UP_OVERRIDES`
is there for exceptions; none are needed.

In the base pose the left forearm hangs straight down through each shield's handle, so the model records
where the forearm crosses the plate: `userData.forearmPhi` (`ShieldUp.forearmPhi`), its angle in the
plate. On 211 of the 234 models it lies across the long axis, within 20 degrees of `ACROSS_PHI`
(-168 degrees, the models' median); OSRS NPCs holding elongated shields keep their forearm across the
plate the same way (a median 77 degrees from its long axis over 113 of them). Those keep their own
angle, so the fist stays in the handle; the rest (round plates, whose handle runs up and down, and a few
odd models) are held across at `ACROSS_PHI`. `userData.gripDepth` (`ShieldUp.gripDepth`) is how far the
plate sits out from the fist so that, along the forearm from just past the handle to the elbow, the
plate's front-most surface is at least `FOREARM_RADIUS` (0.07) out: the forearm may pass behind the face,
through the shield's straps, but never shows in front of it (kite wings fold back towards the arm).
Most plates need none; the most is 0.063. `ShieldView` sets it as the model's z offset. No export is
needed for any of this.

`tools/blender/export_shield_contracts.ts` dumps every shield as the game builds it and
`tools/blender/shield_up_grid.py` renders them all in pages of 48 (check that each is upright after a
change to the up rule). `tools/blender/export_shield_hold.ts` poses the player's body with a shield (or
`all`: one of every model) in each third-person pose exactly as `main.ts` does, the weapon held as
`BodySwings` holds it beside a shield; `VIEW_YAW` (radians) turns the view from the body first, to check
that looking around leaves the shield in place.
`tools/blender/shield_hold.py` measures every hold: body vertices showing through the plate's face, by
bone (only the left forearm may, and by little), mesh contact by bone, how far the plate is from upright,
the forearm against the plate, how low the shield reaches and the shoulder slide; with `RENDER` it also
renders front and side views beside the Guard of `hit_reactions.blend`.
`tools/blender/shield_hold_views.py` renders the holds as the third-person camera sees them, or from the
front, the left or close behind the shoulder, in pages for the whole catalogue. After changing the poses
or the shield rules, run the export with `all`, the measurements, and the front pages, and look at
every shield.

