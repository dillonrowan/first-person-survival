import type { Body, BodySource } from "../physics/Bodies";
import type { FlagsAt } from "../physics/TileColliders";
import { Combatant } from "./Combatant";
import { DamageResult, applyDamage, applyHit, hitboxMultiplier, osrsHitboxMultiplier, parryChance } from "./Damage";
import { SolidSource, pushDirection, raySign, traceRay, traceSolid } from "./SwingRay";
import { rayFor, timelineFor } from "./moves";
import { KickController, traceKick } from "./Kick";
import { MeleeController, MeleeInput } from "./MeleeController";
import type { MoveDef } from "./moves";
import { tuning } from "./tuning";
import { WEAPONS, WeaponDef } from "./weapons";
import type { AttackStyle, KnockBack } from "../npc/AttackStyle";
import { HIT_CLIP_IMPACT } from "../npc/HitClips";
import { applyDrain } from "../npc/NpcHitEffects";
import { BREATH_EFFECT_CHANCE, type DragonBreath, SHOCK_DRAIN, breathMax, dragonfireMax } from "../npc/NpcSpells";
import type { ShieldDef } from "./Shields";
import { SHIELDS, shieldNegateChance } from "./Shields";
import type { DefenceType, NpcCombatStats } from "../world/NpcFormat";
import { CombatGear, NO_GEAR, type WornShield } from "./Equipment";
import { isBlockingShield } from "../world/CacheShieldFormat";
import { MAGIC_STYLE, MELEE_STYLES, XpGains, stylesFor, xpForDamage } from "./CombatStyles";
import type { CombatStyleDef } from "./CombatStyles";
import {
    PlayerAttack,
    TICK_SECONDS,
    attackRate,
    clamp,
    fallbackCombatStats,
    hitChance,
    npcAttackRoll,
    npcDefenceRoll,
    npcMaxHit,
    playerDefenceRoll,
    playerMagicAttack,
    playerMeleeAttack,
    playerRangedAttack,
    stochasticRound,
} from "./Osrs";
import { LevelUp, PlayerSkills } from "./Skills";
import { PlayerPrayers, type ProtectedStyle } from "./Prayers";
import { NO_PLAN, type PassiveTarget, firesOwnArrows, hitPlan, inWilderness, poweredStaff, rollHit, runeSaveChance } from "./Passives";
import { sumBonuses } from "./Equipment";
import { Antifire } from "../items/Potions";
import { SPELL_TICKS, SpellDef, Spellbook } from "./Spells";
import type { XpLedger } from "./XpLedger";
import { NPC_POISON_CHANCE, WEAPON_POISON_CHANCE, weaponPoisonSeverity } from "./Poison";
import { isRepeaterCrossbow } from "../world/CacheWeaponFormat";
import { Arrow, BowController, ObstacleTop, launchArrow, rangedProfile, stepArrows } from "./Bow";
import { CrossbowController } from "./Crossbow";
import type { HitEvent } from "./moves";

/** layer_bowattack_shoot (spec 16.4): HitPow 1.5, impact along the arrow, +2 adrenaline. */
const ARROW_HIT: HitEvent = {
    hitPow: tuning.bowHitPow,
    impact: { x: 1, y: 0, z: 0 },
    adrenaline: tuning.bowAdrenaline,
    push: false,
    alwaysPush: 0,
    breaksParry: false,
    stunChance: 0,
    fallChance: 0,
};
const ARROW_MOVE: MoveDef = { id: "arrow", kind: "quick", hits: [ARROW_HIT], lunge: 0 };

/** Something the player can hit: an NPC, as far as combat is concerned. */
export interface CombatTarget {
    readonly combatant: Combatant;
    readonly attackable: boolean;
    /** True once the target is fighting; hits on targets that are not get the unaware bonus. */
    readonly inCombat: boolean;
    /** Stamina a kick on this target costs; NPCs cost stamina_kick_npc (spec 7). */
    readonly kickCost?: number;
    /** Levels, bonuses and max hits; targets without them (props) take the old damage formula. */
    readonly combatStats?: NpcCombatStats;
    /** The XP the player is owed for the damage dealt, paid out when the target dies. */
    readonly xpLedger?: XpLedger;
    /** True if the target can parry a melee blow now (a standing humanoid NPC). */
    readonly canParry?: boolean;
    /** An NPC's name and size (tiles along a side), for weapon passives. */
    readonly appearance?: { readonly name: string; readonly size: number };
    /** A binding spell landed: hold it in place for `seconds`. Returns whether the freeze took. */
    freeze?(seconds: number): boolean;
    /** The next freeze on it lands whatever the roll (Callisto's first). */
    readonly freezeSure?: boolean;
    /**
     * A hit driving the target along (dirX, dirY). `hitPow` is the move's HitPow: physics props
     * scale their push by it (spec 19), NPCs their shove and how far a killing blow throws them.
     * `height` is where the hit struck the body, 0 (feet) to 1 (top). `defence`: the blow did
     * nothing and the target guards against it or parries it.
     */
    takeHit(
        dirX: number,
        dirY: number,
        push: number,
        fromX: number,
        fromY: number,
        hitPow?: number,
        height?: number,
        defence?: "guard" | "parry",
    ): void;
    /** A kick: the target may dodge it. */
    kick(dirX: number, dirY: number, fromX: number, fromY: number): "dodged" | "hit";
}

/** The player state combat reads and pushes. */
/** Poison severity of a toxic breath from an NPC without its own: starting at 8 damage. [wiki: King Black Dragon] */
const TOXIC_BREATH_SEVERITY = 40;

export type CombatPlayer = {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    plane: number;
    eyeHeight: number;
    sprinting: boolean;
    grounded: boolean;
    verticalSpeed: number;
    stamina: { value: number; spend(amount: number): boolean };
    applyImpulse(x: number, y: number, z?: number): void;
};

export type CombatInput = {
    attackDown: boolean;
    /** True in the update the attack button went down, even if it already came up again. */
    attackPressed?: boolean;
    /** Right mouse: parry stance (spec 6, 16.8). */
    blockDown?: boolean;
    /** True in the update the kick key went down. */
    kickPressed?: boolean;
    /** True in the update a cast was asked for (G, or right click with a staff or wand). */
    castPressed?: boolean;
    /** Pitch a spell leaves the eyes along (the reticule's line in third person); the view's when absent. */
    aimPitch?: number;
    forward: number;
    strafe: number;
};

export type HitReport = {
    target: CombatTarget;
    result: DamageResult;
    move: MoveDef;
    /** Id of the spell that landed (src/combat/Spells.ts), for its impact or splash graphic. */
    spell?: string;
};
export type KickReport = { target?: CombatTarget; outcome: "dodged" | "hit" | "miss" };
/** An NPC strike that reached the player. */
export type StrikeReport = {
    outcome: "parried" | "hit" | "miss";
    damage: number;
    punch: number;
    style: AttackStyle;
    /** A shield cut the damage (dragonfire against an anti-dragon shield). */
    shielded: boolean;
    /** The matching protection prayer was on: it stopped the blow, or all but what gets through it. */
    prayed?: boolean;
    /** The strike was rolled and missed: 0 damage, but the player still flinches. */
    missed: boolean;
    /** The strike poisoned the player. */
    poisoned?: boolean;
    /** It was a spell (as IncomingStrike.spell): a miss is a splash, shown with no hitsplat. */
    spell?: "damaging" | "curse";
    /** The blow knocked the player back, or back and down (IncomingStrike.knockBack). */
    knocked?: "back" | "down";
    /** The dragon breath it was (IncomingStrike.breath), and the effect its hit brought. */
    breath?: DragonBreath;
    breathEffect?: NonNullable<DragonBreath["effect"]>;
    /**
     * A raised shield took it (outcome "parried"): whether it negated the blow outright, the negate chance it
     * had, the attack type that chance was for, and, when not negated, the damage before the block cut.
     */
    shield?: { negated: boolean; chance: number; type: DefenceType; rolled?: number };
};

/** What the player needs to know about an incoming NPC strike. */
export type IncomingStrike = {
    fromX: number;
    fromY: number;
    /** Gap between the bodies' edges, tiles. */
    gap: number;
    range: number;
    hitPow: number;
    push: boolean;
    breaksParry: boolean;
    style: AttackStyle;
    /** An arrow, spell or breath tick that already reached the player: no gap or cone test. */
    direct?: boolean;
    /** The attacker levels, bonuses and max hits; a level 1 NPC without any if absent. */
    attacker?: NpcCombatStats;
    /** 0..1: how much of the NPC attack interval had passed since its previous attack. */
    rate?: number;
    /** Share of the style max hit this impact carries (a breath splits its hit over its ticks). */
    share?: number;
    /**
     * A spell from an NPC's spell list. A curse (Confuse, Weaken) is rolled for accuracy but deals
     * no damage and does not poison.
     */
    spell?: "damaging" | "curse";
    /** A blow that can knock the player back and down; a parried one cannot. */
    knockBack?: KnockBack;
    /** Least damage a successful roll deals (Callisto's melee: 35 to 55). */
    minHit?: number;
    /**
     * A set damage instead of an accuracy and damage roll; it always lands (Callisto's knockback,
     * which hurts by how close the wall behind the player is).
     */
    damage?: number;
    /** One of a dragon's breaths: its own max hits, and an effect its successful hit may bring. */
    breath?: DragonBreath;
    /**
     * The protection prayer that guards against it, when not its style's own (Callisto's knockback
     * orb: Protect from Magic), or "none" for an attack no prayer stops.
     */
    protectedBy?: ProtectedStyle | "none";
    /**
     * What still gets through the protection prayer: `share` of the rolled damage (0 when absent, so
     * the prayer blocks it all), at most `max`. Callisto's swipe: half [wiki: "reduces the damage by
     * ~50%"]; Obor's throw: half; Scurrius's rats: 0 to 1.
     */
    throughPrayer?: { share?: number; max?: number };
};

/** The protection prayer that guards against an NPC attack style by default. */
export function protectionFor(style: AttackStyle): ProtectedStyle | "none" {
    return style === "melee" ? "melee" : style === "ranged" ? "ranged" : style === "magic" ? "magic" : "none";
}

/**
 * The player's side of melee: owns the weapon and melee controller, sweeps swings against NPCs
 * and applies damage, push, lunge and adrenaline.
 */
export class PlayerCombat {
    readonly combatant: Combatant;
    readonly melee: MeleeController;
    readonly kick = new KickController();
    weaponIndex = 0;
    /** Seconds left in which the player cannot attack (disarm). */
    disarmedFor = 0;
    /** Called for every hit, for hit markers and sounds. */
    onHit?: (report: HitReport) => void;
    /**
     * Share of the damage a target takes, 0 to 1: 0 for one the player cannot hurt yet (Slayer level
     * too low, a boss shielded by its minions), whose hits do 0.
     */
    damageTaken?: (target: CombatTarget) => number;
    /** Solid things a swing stops on besides NPCs (trees and rocks to chop and mine). */
    solids?: SolidSource;
    /** The blade struck one of `solids` and lodged there (an axe in a tree chops it). */
    onSolidHit?: (ref: unknown) => void;
    /** Called when a kick lands, misses or is dodged. */
    onKick?: (report: KickReport) => void;
    /** Called for every NPC strike that reaches the player. */
    onStruck?: (report: StrikeReport) => void;
    /** Called when an NPC's parry shoves the player and stuns them. */
    onStunned?: () => void;
    /** True while holding the parry stance. */
    blocking = false;
    /** Seconds since the player last attacked (NPCs go berserk after 2 s, spec 10.1). */
    sinceAttack = Infinity;
    /** Called when a spell is cast, and when one cannot be (level or runes). */
    onCast?: (spell: SpellDef) => void;
    onCastFailed?: (message: string) => void;
    /** XP was granted straight away (a spell that did damage), with any levels it gained. */
    onXp?: (gains: XpGains, levelUps: LevelUp[]) => void;
    /** Index into `styles` of the attack style in use. */
    styleIndex = 0;
    private shieldOverride: ShieldDef | undefined = undefined;
    private time = 0;
    private lastAttackAt = -Infinity;
    private castCooldown = 0;
    private regenTimer = 0;
    private swingAttack: PlayerAttack | undefined = undefined;
    /** Seconds until a parry's blow back lands and stuns the player; negative while none is coming. */
    private parryStunIn = -1;
    /** When the player's melee blows reached each target (this.time), oldest first: a flurry it may read. */
    private readonly blowsOn = new WeakMap<CombatTarget, number[]>();
    /** Where the NPC that parried stands, for whether the player's guard faces its blow back. */
    private readonly parriedBy = { x: 0, y: 0 };

    /** The shield worn (the shield slot item) or set directly; tests and dev tools set it. */
    get shield(): ShieldDef | undefined {
        if (this.shieldOverride) {
            return this.shieldOverride;
        }
        const id = this.gear.wornShield()?.id;
        return id === undefined ? undefined : SHIELDS.find((s) => s.cacheId === id);
    }

    set shield(shield: ShieldDef | undefined) {
        this.shieldOverride = shield;
    }

    readonly bow = new BowController();
    readonly crossbow = new CrossbowController();
    /** Arrows in flight or stuck in the world. */
    readonly arrows: Arrow[] = [];
    /** Ground height for arrows; without it they only stop at walls. */
    groundHeight?: (plane: number, x: number, y: number) => number;
    /** How tall the walls and fences are; without it arrows treat every wall as reaching the sky. */
    obstacleTop?: ObstacleTop;

    private readonly hitThisSwing: Set<Body<CombatTarget>>[] = [];
    private clock = 0;

    constructor(
        private readonly bodies: BodySource<CombatTarget>,
        private readonly flagsAt: FlagsAt,
        private readonly random: () => number = Math.random,
        readonly skills: PlayerSkills = new PlayerSkills(),
        readonly spellbook: Spellbook = new Spellbook(),
        private readonly gear: CombatGear = NO_GEAR,
    ) {
        this.combatant = new Combatant(skills.level("hitpoints"));
        this.melee = new MeleeController(WEAPONS[0]);
        this.prayers = new PlayerPrayers(skills);
    }

    /** The prayer book: what is switched on, and the drain on the prayer points. The game replaces it with one that saves its quick prayers. */
    prayers: PlayerPrayers;
    /** Dragonfire protection from an antifire potion. */
    readonly antifire = new Antifire();

    /** The attack styles of the weapon held, and the one in use. */
    get styles(): readonly CombatStyleDef[] {
        return stylesFor(this.weapon.family);
    }

    get style(): CombatStyleDef {
        return this.styles[this.styleIndex % this.styles.length] ?? MELEE_STYLES[0];
    }

    cycleStyle(): void {
        this.styleIndex = (this.styleIndex + 1) % this.styles.length;
    }

    /** A staff or wand is held: right click casts instead of parrying. */
    get holdsCaster(): boolean {
        return this.weapon.family === "staff";
    }

    private get equipmentBonuses() {
        return this.gear.bonuses();
    }

    /** Max health follows the Hitpoints level; a level gained also heals by the same amount. */
    syncMaxHealth(): void {
        const max = this.skills.level("hitpoints");
        if (max > this.combatant.maxHealth) {
            this.combatant.health += max - this.combatant.maxHealth;
        }
        this.combatant.maxHealth = max;
    }

    /**
     * One health per minute, twice as often with Rapid Heal [OSRS]; health boosted above the maximum
     * (a Saradomin brew) falls back by one a minute instead.
     */
    private regen(dt: number): void {
        const c = this.combatant;
        if (c.dead || c.health === c.maxHealth) {
            this.regenTimer = 0;
            return;
        }
        const over = c.health > c.maxHealth;
        const interval = over || !this.prayers.isOn("rapidHeal") ? tuning.playerRegenInterval : tuning.playerRegenInterval / 2;
        this.regenTimer += dt;
        if (this.regenTimer >= interval) {
            this.regenTimer -= interval;
            c.health = over ? c.health - 1 : Math.min(c.maxHealth, c.health + 1);
        }
    }

    /**
     * Redemption: falling below a tenth of the maximum health (alive) heals a quarter of the Prayer
     * level and uses up every prayer point [wiki]. Returns the health it gave.
     */
    private redeem(): number {
        const c = this.combatant;
        if (!this.prayers.isOn("redemption") || c.dead || c.health >= c.maxHealth / 10) return 0;
        const heal = Math.floor(this.skills.level("prayer") / 4);
        c.health = Math.min(c.maxHealth, c.health + heal);
        this.skills.drain("prayer", this.skills.current("prayer"));
        this.prayers.deactivateAll();
        this.onRedemption?.(heal);
        return heal;
    }

    /** Redemption healed the player. */
    onRedemption?: (heal: number) => void;

    /**
     * Back from death: full health, prayers off and prayer points full, every boost and drain gone,
     * no poison or antifire [wiki: Death].
     */
    resetAfterDeath(): void {
        this.prayers.deactivateAll();
        this.prayers.resetCounter();
        this.skills.resetTemporary();
        this.antifire.clear();
        this.combatant.reset();
        this.combatant.poison.immuneFor = 0;
    }

    /**
     * Rolls an attack of the player when it starts: attack roll, max hit and how much of the
     * weapon OSRS interval passed since the previous attack (melee, ranged and magic share one
     * timer, as in OSRS), so quick swings add up to the same damage per second as OSRS.
     */
    private snapshot(kind: "melee" | "ranged" | "magic", spell?: SpellDef): PlayerAttack {
        const style = kind === "magic" ? MAGIC_STYLE : this.style;
        const weaponName = this.gear.weaponName();
        const staff = kind === "magic" ? poweredStaff(weaponName) : undefined;
        let bonuses = this.equipmentBonuses;
        if (kind === "ranged" && firesOwnArrows(weaponName)) {
            // A crystal bow makes its own arrows: whatever is in the ammo slot adds nothing.
            const ammo = this.gear.ammoBonuses();
            bonuses = sumBonuses(bonuses, Object.fromEntries(Object.entries(ammo).map(([k, v]) => [k, -v])) as typeof ammo);
        }
        if (staff && /tumeken's shadow$/i.test(weaponName ?? "")) {
            // Tumeken's shadow triples the magic accuracy and damage of the gear, damage at most 100% [wiki].
            bonuses = { ...bonuses, magic: bonuses.magic * 3, magicDamage: Math.min(100, bonuses.magicDamage * 3) };
        }
        const prayer = this.prayers.boosts;
        // A powered staff attacks at its own speed; spellbook spells take 5 ticks.
        const ticks =
            kind === "magic"
                ? staff
                    ? this.gear.weaponSpeedTicks()
                    : SPELL_TICKS
                : this.gear.weaponSpeedTicks() - (this.style.rapid ? 1 : 0);
        const rate = attackRate(this.time - this.lastAttackAt, ticks * TICK_SECONDS);
        this.lastAttackAt = this.time;
        const rolls =
            kind === "melee"
                ? playerMeleeAttack(this.skills.attackLevel(), this.skills.strengthLevel(), style, bonuses, prayer)
                : kind === "ranged"
                  ? playerRangedAttack(this.skills.current("ranged"), style, bonuses, this.weapon.family === "crossbow", prayer)
                  : playerMagicAttack(this.skills.current("magic"), bonuses, spell ?? this.spellbook.equipped, prayer);
        const poisonSeverity =
            kind === "melee"
                ? weaponPoisonSeverity(this.gear.weaponName(), "melee")
                : kind === "ranged"
                  ? weaponPoisonSeverity(this.gear.ammoName(), "ranged")
                  : 0;
        return {
            kind,
            ...rolls,
            rate,
            style,
            passive: {
                kind,
                weapon: weaponName,
                worn: this.gear.wornNames(),
                ammo: this.gear.ammoName(),
                meleeType: kind === "melee" ? (rolls.defenceType as "stab" | "slash" | "crush") : undefined,
                inWilderness: inWilderness(this.where.x, this.where.y),
                rangedLevel: this.skills.current("ranged"),
                builtInSpell: !!staff,
            },
            ...(spell ? { spellXp: spell.xp } : {}),
            ...(spell?.freezeTicks ? { freezeSeconds: spell.freezeTicks * TICK_SECONDS, magicBonus: bonuses.magic } : {}),
            ...(poisonSeverity > 0
                ? { poisonSeverity, poisonChance: kind === "melee" ? WEAPON_POISON_CHANCE.melee : WEAPON_POISON_CHANCE.ranged }
                : {}),
        };
    }

    /**
     * Resolves one player attack against a target with stats: the accuracy roll (a miss deals 0 but
     * the target still flinches), a damage roll from 0 to the max hit (a hit is at least 1), then the
     * swing rate and the move, hit zone and awareness factor (`extra`). The damage dealt goes into
     * the target XP ledger. The random calls are in that order.
     */
    private resolveOsrsHit(target: CombatTarget, attack: PlayerAttack, extra: number, hit: HitEvent): DamageResult {
        const stats = target.combatStats!;
        const victim: PassiveTarget = {
            name: target.appearance?.name ?? "",
            size: target.appearance?.size ?? 1,
            attributes: stats.attributes ?? [],
            magic: stats.magic,
            magicAttack: stats.magicAttack,
            health: target.combatant.health,
        };
        const plan = attack.passive ? hitPlan(attack.passive, victim) : NO_PLAN;
        const rolled = rollHit(
            plan,
            attack.attackRoll,
            npcDefenceRoll(stats, attack.defenceType),
            attack.maxHit,
            victim,
            attack.passive?.rangedLevel ?? 0,
            this.random,
        );
        // A binding spell on a target whose freeze always lands (Callisto's first, Artio's) cannot
        // splash, if the gear's magic attack bonus is 0 or more [wiki].
        if (attack.freezeSeconds && target.freezeSure && (attack.magicBonus ?? 0) >= 0 && !rolled.success) {
            rolled.success = true;
            rolled.damage = attack.maxHit > 0 ? Math.max(1, Math.floor(this.random() * (attack.maxHit + 1))) : 0;
        }
        const success = rolled.success;
        const base = rolled.damage;
        const multiplier = clamp(attack.rate * extra, 0, tuning.osrsMaxDamageMultiplier);
        const taken = this.damageTaken?.(target) ?? 1;
        const amount = success && taken > 0 ? stochasticRound(base * multiplier * taken, this.random) : 0;
        const before = target.combatant.health;
        const result = applyDamage(target.combatant, amount, hit, this.weapon.stunMultiplier, this.random, {
            minReaction: "flinch",
            missed: !success,
        });
        if (success && rolled.maxHit && amount > 0) {
            result.maxHit = true;
        }
        // What the passives give back or take: life leech and onyx bolts heal, ruby bolts cost health.
        const own = this.combatant;
        if (rolled.heal > 0 && amount > 0) own.health = Math.min(own.maxHealth, own.health + Math.round(rolled.heal * (amount / Math.max(1, base))));
        if (rolled.selfDamageShare > 0) own.health = Math.max(1, own.health - Math.floor(own.health * rolled.selfDamageShare));
        if (rolled.bolt) result.bolt = rolled.bolt;
        if (rolled.poison > 0 && amount > 0 && !stats.poisonImmune && !target.combatant.dead && target.combatant.poison.apply(rolled.poison)) {
            result.poisoned = true;
        }
        // Weapon poison: only a successful hit that deals damage, and not on immune monsters.
        if (
            amount > 0 &&
            attack.poisonSeverity &&
            !stats.poisonImmune &&
            !target.combatant.dead &&
            this.random() < (attack.poisonChance ?? 0) &&
            target.combatant.poison.apply(attack.poisonSeverity)
        ) {
            result.poisoned = true;
        }
        // A binding spell that lands holds the target (not one already frozen, immune or unfreezable).
        if (attack.freezeSeconds && success && !target.combatant.dead && target.freeze?.(attack.freezeSeconds)) {
            result.frozen = true;
        }
        const dealt = Math.min(amount, before);
        if (attack.kind === "magic") {
            // Magic XP comes from the cast as soon as the spell does damage, or a binding spell lands;
            // a splash gives none.
            if (dealt > 0 || (success && attack.freezeSeconds)) {
                const gains = xpForDamage(attack.style, dealt, attack.spellXp);
                // Granted whether or not anything listens (onXp?.(…, addXp()) would skip addXp).
                const ups = this.skills.addXp(gains);
                this.onXp?.(gains, ups);
            }
        } else {
            // Melee and ranged XP is banked on the target and paid when it dies, for the damage dealt.
            target.xpLedger?.add(xpForDamage(attack.style, dealt, attack.spellXp));
        }
        return result;
    }

    /**
     * How a target with stats meets a blow that did nothing: on its guard, or (a melee blow) with a
     * parry, by parryChance of the player's Melee against its Defence and the `flurry` of earlier
     * blows that reached it moments ago. A target stunned or
     * otherwise incapacitated (by this blow's stun roll too, which comes first) cannot parry.
     * Undefined for a blow that did damage, and for targets without stats. Draws one random number
     * only for a parry roll.
     */
    private defenceAgainst(target: CombatTarget, result: DamageResult, melee: boolean, flurry = 0): "guard" | "parry" | undefined {
        const stats = target.combatStats;
        if (!stats || result.amount > 0 || result.killed) {
            return undefined;
        }
        const parry =
            melee &&
            !!target.canParry &&
            !target.combatant.incapacitated &&
            this.random() < parryChance(this.skills.attackLevel(), stats.defence, flurry);
        return parry ? "parry" : "guard";
    }

    /** Earlier melee blows that reached `target` within tuning.parryFlurryWindow; then notes this one. */
    private flurryOn(target: CombatTarget): number {
        const times = (this.blowsOn.get(target) ?? []).filter((t) => this.time - t <= tuning.parryFlurryWindow);
        const earlier = times.length;
        times.push(this.time);
        this.blowsOn.set(target, times);
        return earlier;
    }

    /** Casts the equipped spell as a projectile along the view, if the level and runes allow. */
    private tryCast(player: CombatPlayer, input: CombatInput): void {
        if (
            !input.castPressed ||
            this.castCooldown > 0 ||
            this.combatant.incapacitated ||
            this.melee.busy ||
            this.kick.active ||
            this.bow.state === "shooting" ||
            this.crossbow.state === "recoil"
        ) {
            return;
        }
        const spell = this.activeSpell;
        if (!spell) {
            this.onCastFailed?.("You need a higher Magic level to cast that spell.");
            return;
        }
        if (!this.gear.hasRunes(spell.runes)) {
            this.onCastFailed?.("You do not have enough runes to cast this spell.");
            return;
        }
        // The staff of the dead and the kodai wand sometimes keep the runes [wiki].
        const save = runeSaveChance(this.gear.weaponName());
        if (spell.runes.length > 0 && !(save > 0 && this.random() < save)) this.gear.useRunes(spell.runes);
        this.melee.cancel();
        this.bow.cancel();
        const cast = launchArrow(
            { x: player.x, y: player.y, z: player.z + player.eyeHeight, plane: player.plane },
            player.yaw,
            input.aimPitch ?? player.pitch,
            { speed: tuning.spellSpeed, gravity: 0 },
        );
        cast.spell = { color: spell.color, id: spell.id };
        this.where.x = player.x;
        this.where.y = player.y;
        cast.attack = this.snapshot("magic", spell);
        this.arrows.push(cast);
        this.castCooldown = tuning.spellCastCooldown;
        this.sinceAttack = 0;
        this.onCast?.(spell);
    }

    /**
     * The spell a cast uses: a powered staff's own (its max hit from the Magic level in use, no runes;
     * the staff's wield requirement is its level requirement), else the spellbook's if the level allows.
     */
    get activeSpell(): SpellDef | undefined {
        const staff = poweredStaff(this.gear.weaponName());
        if (staff) {
            const maxHit = Math.max(1, staff.maxHit(this.skills.current("magic")));
            return { id: staff.id, name: staff.name, level: 1, maxHit, xp: 0, color: staff.color, runes: [] };
        }
        return this.spellbook.castable(this.skills.current("magic"));
    }

    /** Where the player stood at the last update (the Wilderness weapons check it). */
    private readonly where = { x: 0, y: 0 };

    /** The weapon arrows and bolts hit with: the held bow or crossbow, else the plain bow. */
    private get bowWeapon(): WeaponDef {
        return this.ranged ? this.weapon : WEAPONS.find((w) => w.family === "bow")!;
    }

    /**
     * Stops the player attacking, kicking and casting for `seconds` (Vet'ion's shield bash); they
     * can still move and parry. A swing being charged is dropped.
     */
    disarm(seconds: number): void {
        this.disarmedFor = Math.max(this.disarmedFor, seconds);
        this.melee.cancel();
        this.kick.cancel();
    }

    /** Stunned by an NPC's parry: no moving or fighting until it wears off. */
    get stunned(): boolean {
        return this.combatant.reaction === "stun" && this.combatant.reactionTime > 0;
    }

    /** A bow or crossbow is held: no melee, no parry. */
    get ranged(): boolean {
        return this.weapon.family === "bow" || this.weapon.family === "crossbow";
    }

    get weapon(): WeaponDef {
        return this.melee.weapon;
    }

    /** A shield protects only with a free off hand: not with a bow, which takes both. */
    get shieldActive(): boolean {
        return !!this.shield && this.weapon.family !== "bow";
    }

    /** The worn shield-slot item when it is a shield that blocks (isBlockingShield), with its own bonuses. */
    get wornShield(): WornShield | undefined {
        const worn = this.gear.wornShield();
        return worn && isBlockingShield(worn.name) ? worn : undefined;
    }

    /** A shield is on the off hand: one is worn and the weapon leaves a hand free (not a bow). */
    get holdsShield(): boolean {
        return !!this.wornShield && this.weapon.family !== "bow";
    }

    /** Cycles weapons by `step` (mouse wheel). Drops any swing in progress. */
    switchWeapon(step: number): void {
        if (step === 0) {
            return;
        }
        this.weaponIndex = (((this.weaponIndex + Math.sign(step)) % WEAPONS.length) + WEAPONS.length) % WEAPONS.length;
        this.melee.weapon = WEAPONS[this.weaponIndex];
        this.styleIndex = 0;
        this.melee.cancel();
        this.bow.cancel();
        this.bow.profile = rangedProfile(this.weapon);
    }

    equipWeapon(weapon: WeaponDef): void {
        const index = WEAPONS.indexOf(weapon);
        if (index >= 0) {
            this.weaponIndex = index;
        }
        this.melee.weapon = weapon;
        this.styleIndex = 0;
        this.melee.cancel();
        this.bow.cancel();
        this.bow.profile = rangedProfile(weapon);
    }

    /**
     * An NPC strike's impact (spec 16.5, 16.8). It lands if the player is within its range in front
     * of the attacker (`inCone`); a parry stance facing the attacker inside the weapon's parry cone
     * stops a melee blow unless it breaks parries (a raised shield also takes arrows and spells, and
     * first rolls to negate the blow outright, shieldNegateChance). Then OSRS decides: the attacker's attack roll against the
     * player's defence roll for the style (a miss deals 0 but still shoves and flinches), a damage
     * roll from 0 to the attacker's max hit for the style, scaled by how much of its attack
     * interval has passed. The anti-dragon shield cuts the max hit of dragonfire. The hit pushes the
     * player 250 u/s away from the attacker; a blow with a knock back may throw them further and
     * hold them a moment, or knock them down for longer.
     */
    receiveStrike(player: CombatPlayer, strike: IncomingStrike, inCone: boolean): StrikeReport {
        const none = { damage: 0, punch: 0, style: strike.style, shielded: false, missed: false };
        if (this.combatant.dead || (!strike.direct && (strike.gap > strike.range || !inCone))) {
            return { outcome: "miss", ...none };
        }
        const dx = player.x - strike.fromX;
        const dy = player.y - strike.fromY;
        const d = Math.hypot(dx, dy) || 1;
        // A raised weapon takes only melee blows. A raised shield also takes arrows and spells, but not
        // breath, a curse (it still drains) or a set damage (Callisto's knockback).
        const shield = this.holdsShield ? this.wornShield : undefined;
        const meleeGuardable = strike.style === "melee" && !strike.breaksParry;
        const shieldable =
            !!shield &&
            (meleeGuardable ||
                ((strike.style === "ranged" || strike.style === "magic") && strike.spell !== "curse" && strike.damage === undefined));
        const guarded = (shield ? shieldable : meleeGuardable) && this.guardsAgainst(player, strike.fromX, strike.fromY);
        const npc = strike.attacker ?? fallbackCombatStats(1);
        // Breath is rolled as magic, against the player's magic defence.
        const accuracy: "melee" | "ranged" | "magic" =
            strike.style === "melee" || strike.style === "ranged" ? strike.style : "magic";
        const defenceType: DefenceType =
            accuracy === "melee" ? npc.meleeType : accuracy === "ranged" ? "standard" : "magic";
        // A raised shield may negate the blow before it is rolled at all.
        const negateChance = guarded && shield ? shieldNegateChance(shield.bonuses, defenceType) : 0;
        if (guarded && shield && this.random() < negateChance) {
            const report: StrikeReport = {
                ...none,
                outcome: "parried",
                punch: tuning.punchParrying,
                shield: { negated: true, chance: negateChance, type: defenceType },
            };
            this.onStruck?.(report);
            return report;
        }
        const chance = hitChance(
            npcAttackRoll(npc, accuracy),
            playerDefenceRoll(
                this.skills.current("defence"),
                this.skills.current("magic"),
                this.equipmentBonuses,
                defenceType,
                this.style.defence,
                this.prayers.boosts,
            ),
        );
        // A set damage is not rolled: it always lands.
        const fixed = strike.damage;
        const success = fixed !== undefined || this.random() < chance;
        if (strike.spell === "curse") {
            const report: StrikeReport = { ...none, outcome: "hit", missed: !success, spell: "curse" };
            this.onStruck?.(report);
            return report;
        }
        const shielded = strike.style === "dragonfire" && this.shieldActive;
        const breath = strike.breath;
        // Ordinary dragonfire always burns: winning the roll only lowers the max hit ("You manage to
        // resist some of the dragon fire!"). A breath (the King Black Dragon's) is a hit or a miss.
        const plainDragonfire = strike.style === "dragonfire" && !breath;
        let max: number;
        if (strike.style === "dragonfire") {
            const protection = { shield: this.shieldActive, prayer: this.prayers.protecting === "magic", antifire: this.antifire.active };
            max = breath ? breathMax(breath, protection) : (dragonfireMax(protection, success) * npcMaxHit(npc, "dragonfire")) / 50;
        } else {
            max = npcMaxHit(npc, strike.style);
        }
        max = Math.ceil(max * (strike.share ?? 1));
        const min = Math.min(max, Math.ceil((strike.minHit ?? 0) * (strike.share ?? 1)));
        let damage = fixed ?? 0;
        if (fixed === undefined && (success || plainDragonfire) && max > 0) {
            const base = min + Math.floor(this.random() * (max - min + 1));
            // A min hit holds however soon the attack came.
            damage = Math.max(min, stochasticRound(base * clamp(strike.rate ?? 1, 0, 1), this.random));
        }
        // The matching protection prayer stops the blow, or all but what gets through it.
        const guard = strike.protectedBy ?? protectionFor(strike.style);
        const prayed = guard !== "none" && this.prayers.protecting === guard;
        const blocked = prayed && !(strike.throughPrayer?.share ?? 0);
        if (prayed) {
            damage = Math.min(strike.throughPrayer?.max ?? Infinity, Math.floor(damage * (strike.throughPrayer?.share ?? 0)));
        }
        if (guarded) {
            // The weapon takes the blow, but one that would have landed still gets some through.
            const through = damage > 0 ? Math.max(1, Math.round(damage * tuning.blockDamageShare)) : 0;
            this.combatant.hurt(through, "none");
            const report: StrikeReport = {
                ...none,
                outcome: "parried",
                damage: through,
                punch: tuning.punchParrying,
                ...(shield ? { shield: { negated: false, chance: negateChance, type: defenceType, rolled: damage } } : {}),
            };
            this.onStruck?.(report);
            return report;
        }
        this.combatant.hurt(damage, "flinch");
        this.redeem();
        // A poisonous monster can poison with any strike that reaches the player, hit or miss [wiki];
        // breath does not poison, nor a blow the prayer stopped.
        const severity = npc.poisonSeverity ?? 0;
        let poisoned =
            severity > 0 &&
            !blocked &&
            (strike.style === "melee" || strike.style === "ranged" || strike.style === "magic") &&
            this.random() < NPC_POISON_CHANCE &&
            this.combatant.poison.apply(severity);
        // A special breath's effect: half its successful hits, one in eight behind a shield or Protect
        // from Magic ("protection that reduces the damage, such as shields or the prayer") [wiki].
        let breathEffect: StrikeReport["breathEffect"];
        const effect = breath?.effect;
        const breathGuarded = shielded || this.prayers.protecting === "magic";
        if (effect && success && this.random() < (breathGuarded ? BREATH_EFFECT_CHANCE.shielded : BREATH_EFFECT_CHANCE.unprotected)) {
            if (effect === "poison") {
                // Toxic breath poisons "starting at 8" [wiki]: the dragon's poison severity.
                if (this.combatant.poison.apply(severity > 0 ? severity : TOXIC_BREATH_SEVERITY)) {
                    poisoned = true;
                    breathEffect = effect;
                }
            } else {
                if (effect === "shock") applyDrain(this.skills, SHOCK_DRAIN);
                breathEffect = effect;
            }
        }
        // A melee blow shoves hard, an arrow or spell a little, breath not at all.
        const push =
            strike.style === "melee"
                ? tuning.playerPushOnHit
                : strike.style === "ranged" || strike.style === "magic"
                  ? tuning.playerPushOnHit * tuning.npcProjectilePush
                  : 0;
        if (push > 0) {
            player.applyImpulse((dx / d) * push, (dy / d) * push);
        }
        let knocked: StrikeReport["knocked"];
        // A blow the prayer stopped throws no one (Protect from Magic "negates" Callisto's knockback [wiki]).
        const knockBack = blocked ? undefined : strike.knockBack;
        if (knockBack && !this.combatant.dead && this.random() < knockBack.chance) {
            knocked = this.random() < knockBack.downChance ? "down" : "back";
            // Thrown up and away: a short hop that carries the knock back's tiles unless a wall stops it.
            const tiles = knockBack.tiles ?? tuning.knockBackTiles;
            if (tiles > 0) {
                const speed = tiles / tuning.knockBackAir;
                player.applyImpulse((dx / d) * speed, (dy / d) * speed, (tuning.gravity * tuning.knockBackAir) / 2);
            }
            // Knocked down, the player lies there a while; knocked back, only their next move waits.
            const stun = knocked === "down" ? tuning.knockdownDuration : (knockBack.stun ?? tuning.knockBackStun);
            if (stun > 0) this.combatant.stun(stun);
        }
        if (this.combatant.reaction !== "flinch") {
            this.melee.cancel();
        }
        const report: StrikeReport = {
            outcome: "hit",
            damage,
            punch: tuning.punch,
            style: strike.style,
            shielded,
            missed: !success && !plainDragonfire,
            ...(prayed ? { prayed: true } : {}),
            ...(poisoned ? { poisoned: true } : {}),
            ...(strike.spell ? { spell: strike.spell } : {}),
            ...(knocked ? { knocked } : {}),
            ...(breath ? { breath } : {}),
            ...(breathEffect ? { breathEffect } : {}),
        };
        this.onStruck?.(report);
        return report;
    }

    /**
     * True while the parry stance faces a blow from (fromX, fromY): it must come from the front
     * within acos(parry_cos) (spec 6).
     */
    private guardsAgainst(player: CombatPlayer, fromX: number, fromY: number): boolean {
        if (!this.blocking) {
            return false;
        }
        const dx = player.x - fromX;
        const dy = player.y - fromY;
        const d = Math.hypot(dx, dy) || 1;
        const facing = (-Math.sin(player.yaw) * -dx + Math.cos(player.yaw) * -dy) / d;
        // The held weapon's parry cone; with none (fists), a held shield's. [data: spec 6, "the factor comes
        // from the held weapon first. If there is no weapon, it comes from the shield"]
        const cos = this.weapon.parryCos <= 1 || !this.holdsShield ? this.weapon.parryCos : tuning.shieldParryCos;
        return facing >= cos;
    }

    update(dt: number, player: CombatPlayer, input: CombatInput): HitReport[] {
        // Read every update so it can be switched live (window.game.tuning).
        this.combatant.unlimitedHealth = tuning.playerUnlimitedHealth;
        this.combatant.update(dt);
        this.sinceAttack += dt;
        this.time += dt;
        this.castCooldown = Math.max(0, this.castCooldown - dt);
        this.disarmedFor = Math.max(0, this.disarmedFor - dt);
        if (this.disarmedFor > 0) {
            input = { ...input, attackDown: false, attackPressed: false, kickPressed: false, castPressed: false };
        }
        this.regen(dt);
        this.antifire.update(dt);
        if (this.combatant.dead) {
            this.prayers.deactivateAll();
        } else {
            this.prayers.update(dt);
            // Damage from the world (rubble, traps, lightning) lands outside receiveStrike.
            this.redeem();
        }
        if (this.parryStunIn >= 0) {
            this.parryStunIn -= dt;
            if (this.parryStunIn < 0 && !this.combatant.dead && this.guardsAgainst(player, this.parriedBy.x, this.parriedBy.y)) {
                // The blow back is taken on the parry stance, like any blocked strike.
                this.onStruck?.({ outcome: "parried", damage: 0, punch: tuning.punchParrying, style: "melee", shielded: false, missed: false });
            } else if (this.parryStunIn < 0 && !this.combatant.dead) {
                // Stunned where the player stands: the blow staggers, it does not throw.
                this.combatant.stun(tuning.parryStunTime);
                this.melee.cancel();
                this.kick.cancel();
                this.onStunned?.();
            }
        }
        this.where.x = player.x;
        this.where.y = player.y;
        // Arrows and bolts come from the ammo slot; a crystal bow makes its own.
        const ownArrows = firesOwnArrows(this.gear.weaponName());
        this.bow.arrows = ownArrows ? tuning.arrowsMax : this.gear.ammoCount("arrow");
        this.crossbow.bolts = this.gear.ammoCount("bolt");
        const reports: HitReport[] = [];
        if (this.combatant.dead) {
            this.melee.cancel();
            this.kick.cancel();
            this.blocking = false;
            return reports;
        }
        this.tryCast(player, input);
        // Parry stance: only between swings, and never with a bow or a staff or wand (they cast).
        this.blocking =
            !!input.blockDown && !this.melee.busy && !this.kick.active && !this.ranged && !this.holdsCaster;
        if (this.blocking) {
            this.melee.cancel();
            return reports;
        }
        if (this.melee.busy || this.kick.active || this.bow.state === "shooting" || this.crossbow.state === "recoil") {
            this.sinceAttack = 0;
        }
        this.updateArrows(dt, player);
        if (this.weapon.family === "crossbow") {
            this.melee.cancel();
            this.bow.cancel();
            // A repeater (Karil's) shoots from its magazine; any other crossbow loads bolt by bolt.
            this.crossbow.setMagazine(isRepeaterCrossbow(this.weapon.name) ? tuning.repeaterMagazine : 0);
            if (input.kickPressed && player.grounded && this.crossbow.state !== "recoil") {
                this.kick.tryStart(player.stamina.value, player.pitch);
            }
            if (this.kick.active) {
                if (this.kick.update(dt)) {
                    this.resolveKick(player);
                }
                return reports;
            }
            // Right mouse, the melee block, zooms ranged weapons.
            const aimDown = !!input.blockDown;
            if (this.crossbow.update(dt, { attackDown: input.attackDown && !this.combatant.incapacitated, aimDown })) {
                const bolt = launchArrow(
                    { x: player.x, y: player.y, z: player.z + player.eyeHeight, plane: player.plane },
                    player.yaw,
                    player.pitch,
                    rangedProfile(this.weapon),
                );
                bolt.bolt = true;
                bolt.attack = this.snapshot("ranged");
                this.gear.useAmmo();
                this.arrows.push(bolt);
            }
            return reports;
        }
        // Not held: the next time it is, the crossbow starts with a reload.
        this.crossbow.reset();
        if (this.weapon.family === "bow") {
            this.melee.cancel();
            // The bow's kick (layer_bow_kick_*) works like the melee kick (spec 7).
            if (input.kickPressed && player.grounded && this.bow.state === "idle") {
                this.kick.tryStart(player.stamina.value, player.pitch);
            }
            if (this.kick.active) {
                if (this.kick.update(dt)) {
                    this.resolveKick(player);
                }
                return reports;
            }
            const aimDown = !!input.blockDown;
            if (this.bow.update(dt, { attackDown: input.attackDown && !this.combatant.incapacitated, aimDown })) {
                const [swayYaw, swayPitch] = this.bow.sway(this.clock);
                const shot = launchArrow(
                    { x: player.x, y: player.y, z: player.z + player.eyeHeight, plane: player.plane },
                    player.yaw + swayYaw,
                    player.pitch + swayPitch,
                    this.bow.profile,
                );
                shot.attack = this.snapshot("ranged");
                if (!ownArrows) this.gear.useAmmo();
                this.arrows.push(shot);
            }
            return reports;
        }
        this.bow.cancel();
        // F kicks (spec 7): only between swings, on the ground, with enough stamina.
        if (
            input.kickPressed &&
            !this.melee.busy &&
            !this.melee.isCharging &&
            player.grounded &&
            !this.combatant.incapacitated &&
            this.kick.tryStart(player.stamina.value, player.pitch)
        ) {
            this.melee.cancel();
        }
        if (this.kick.active) {
            if (this.kick.update(dt)) {
                this.resolveKick(player);
            }
            return reports;
        }
        const meleeInput: MeleeInput = {
            attackDown: input.attackDown && !this.combatant.incapacitated,
            attackPressed: !!input.attackPressed && !this.combatant.incapacitated,
            forward: input.forward,
            strafe: input.strafe,
            pitch: player.pitch,
            megasprinting: player.sprinting,
            airborne: !player.grounded,
            fallSpeed: Math.max(0, -player.verticalSpeed),
            aimingAtKnockedDown: this.aimingAtKnockedDown(player),
        };
        const events = this.melee.update(dt, meleeInput);
        const swing = this.melee.swing;
        if (events.started) {
            this.swingAttack = this.snapshot("melee");
            this.hitThisSwing.length = 0;
            for (let i = 0; i < events.started.hits.length; i++) {
                this.hitThisSwing.push(new Set());
            }
            if (events.started.lunge > 0) {
                player.applyImpulse(-Math.sin(player.yaw) * events.started.lunge, Math.cos(player.yaw) * events.started.lunge);
            }
        }
        const move = swing?.move ?? events.started;
        if (!move) {
            return reports;
        }
        const attacker = {
            x: player.x,
            y: player.y,
            eyeZ: player.z + player.eyeHeight,
            yaw: player.yaw,
            pitch: player.pitch,
            plane: player.plane,
        };
        const timeline = swing?.timeline ?? timelineFor(move, this.weapon.speed);
        for (const slice of events.active) {
            const hit = move.hits[slice.hitIndex];
            const seen = this.hitThisSwing[slice.hitIndex] ?? new Set();
            // The attack ray (spec 17.2): lines from the eye sweeping the move's 90° fan.
            const ray = rayFor(timeline, slice.hitIndex);
            const sign = raySign(ray, hit.impact);
            // A tree or rock in the blade's path stops it: nothing past that line is hit.
            const solid = this.solids && traceSolid(attacker, this.weapon.reach, ray, sign, slice.from, slice.to, this.solids, this.flagsAt);
            for (const arcHit of traceRay(
                attacker,
                this.weapon.reach,
                ray,
                sign,
                slice.from,
                solid?.at ?? slice.to,
                this.bodies,
                this.flagsAt,
                seen,
            )) {
                const target = arcHit.body.owner;
                if (!target.attackable) {
                    continue;
                }
                const result =
                    target.combatStats && this.swingAttack
                        ? this.resolveOsrsHit(
                              target,
                              this.swingAttack,
                              tuning.osrsMoveFactor[move.kind] *
                                  (hit.share ?? 1) *
                                  osrsHitboxMultiplier(arcHit.height) *
                                  (target.inCombat ? 1 : tuning.osrsUnawareMultiplier),
                              hit,
                          )
                        : applyHit(
                              target.combatant,
                              this.weapon,
                              hit,
                              { unaware: !target.inCombat, hitbox: hitboxMultiplier(arcHit.height) },
                              this.random,
                          );
                result.defence = this.defenceAgainst(target, result, true, this.flurryOn(target));
                // Driven the way the blade was moving, not only away from the player.
                const push = pushDirection(arcHit);
                target.takeHit(push.x, push.y, result.push, player.x, player.y, hit.hitPow, arcHit.height, result.defence);
                this.melee.addAdrenaline(hit.adrenaline);
                const report = { target, result, move };
                reports.push(report);
                this.onHit?.(report);
                if (result.defence === "parry") {
                    // The blade is caught and swept aside; the shove lands with the parry clip's blow.
                    this.melee.stopSwing();
                    this.parryStunIn = HIT_CLIP_IMPACT.parry ?? 0;
                    // Having read the flurry and answered it, the NPC starts counting afresh.
                    this.blowsOn.delete(target);
                    this.parriedBy.x = arcHit.body.x;
                    this.parriedBy.y = arcHit.body.y;
                    return reports;
                }
                if (result.defence === "guard") {
                    // A blow of 0 is blocked: the blade stops dead on the guard, hitting nothing past it.
                    this.melee.lodge(slice.hitIndex, arcHit.at, "guard");
                    return reports;
                }
            }
            if (solid) {
                this.melee.lodge(slice.hitIndex, solid.at);
                this.onSolidHit?.(solid.ref);
                break;
            }
        }
        return reports;
    }

    /**
     * Arrows in flight (spec 16.4): an arrow hit does (0 + bow WDmg) × HitPow 1.5, ×3 on an unaware
     * target (the same damage path as melee), and gives 2 adrenaline.
     */
    private updateArrows(dt: number, player: CombatPlayer): void {
        this.clock += dt;
        if (this.arrows.length === 0) {
            return;
        }
        const ground = this.groundHeight ?? (() => -Infinity);
        const hits = stepArrows(this.arrows, dt, this.bodies, this.flagsAt, ground, this.obstacleTop);
        // Spells vanish on a wall or the ground instead of sticking.
        for (let i = this.arrows.length - 1; i >= 0; i--) {
            if (this.arrows[i].spell && this.arrows[i].stuck) {
                this.arrows.splice(i, 1);
            }
        }
        for (const hit of hits) {
            const target = hit.body.owner;
            if (!target.attackable) {
                continue;
            }
            const b = hit.body;
            const height = b.height > 0 ? (hit.arrow.z - b.z) / b.height : 0.5;
            const attack = hit.arrow.attack;
            const result =
                attack && target.combatStats
                    ? this.resolveOsrsHit(
                          target,
                          attack,
                          osrsHitboxMultiplier(height) * (target.inCombat ? 1 : tuning.osrsUnawareMultiplier),
                          ARROW_HIT,
                      )
                    : applyHit(
                          target.combatant,
                          this.bowWeapon,
                          ARROW_HIT,
                          { unaware: !target.inCombat, hitbox: hitboxMultiplier(height) },
                          this.random,
                      );
            result.defence = this.defenceAgainst(target, result, false);
            target.takeHit(hit.dirX, hit.dirY, result.push, player.x, player.y, ARROW_HIT.hitPow, height, result.defence);
            this.melee.addAdrenaline(ARROW_HIT.adrenaline);
            const report: HitReport = { target, result, move: ARROW_MOVE, spell: hit.arrow.spell?.id };
            this.onHit?.(report);
        }
    }

    /** The kick's hit event: trace, then push, dodge or miss; stamina 3 on an NPC, 1 otherwise. */
    private resolveKick(player: CombatPlayer): void {
        const trace = traceKick(
            { x: player.x, y: player.y, eyeZ: player.z + player.eyeHeight, yaw: player.yaw, pitch: player.pitch, plane: player.plane },
            this.bodies,
            this.flagsAt,
        );
        const target = trace?.body.owner;
        if (!trace || !target || !target.attackable) {
            player.stamina.spend(Math.min(player.stamina.value, tuning.kickStaminaOther));
            this.onKick?.({ outcome: "miss" });
            return;
        }
        player.stamina.spend(Math.min(player.stamina.value, target.kickCost ?? tuning.kickStaminaNpc));
        const outcome = target.kick(trace.dirX, trace.dirY, player.x, player.y);
        this.onKick?.({ target, outcome });
    }

    /** True if a knocked-down target lies within reach in front of the player. */
    private aimingAtKnockedDown(player: CombatPlayer): boolean {
        const found: Body<CombatTarget>[] = [];
        const r = this.weapon.reach;
        this.bodies.collectBodies(player.plane, player.x - r - 1, player.y - r - 1, player.x + r + 1, player.y + r + 1, found);
        const fx = -Math.sin(player.yaw);
        const fy = Math.cos(player.yaw);
        return found.some((b) => {
            const dx = b.x - player.x;
            const dy = b.y - player.y;
            const d = Math.hypot(dx, dy);
            return (
                b.owner.combatant.knockedDown &&
                d - b.radius <= r &&
                (d < 1e-6 || (dx * fx + dy * fy) / d > Math.cos(tuning.sideArc / 2))
            );
        });
    }
}
