import type { Page } from "@playwright/test";
import type { Loadout } from "../src/combat/Balance";
import type { DefenceType } from "../src/world/NpcFormat";

export type Game = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

declare global {
    interface Window {
        game?: Game;
        __fight?: FightResult;
        __duel?: DuelResult;
    }
}

export type FightResult = {
    done: boolean;
    outcome?: "win" | "died" | "timeout";
    seconds: number;
    damageTaken: number;
    ate: number;
    drank: number;
    bossHealth: number;
    /** Damage from the attacks of the boss and its minions; the rest came from marked tiles and poison. */
    struck: number;
    blocks: number;
    negates: number;
    blockedDamage: number;
    log: string[];
};

/** Where the player starts: inside each lair, a few tiles from the boss (npcs.json spawns, the fights' arenas). */
export const STARTS: Record<number, { x: number; y: number; plane: number; protect: "melee" | "ranged" | "magic" }> = {
    7222: { x: 3295, y: 9867, plane: 0, protect: "melee" }, // Scurrius: phase one is all tail swipes
    8195: { x: 3224, y: 9934, plane: 0, protect: "magic" }, // Bryophyta: the wiki prays magic
    7416: { x: 3088, y: 9801, plane: 0, protect: "ranged" }, // Obor: the wiki prays missiles
    239: { x: 2271, y: 4691, plane: 0, protect: "melee" }, // King Black Dragon: shield and antifire take the fire
    6609: { x: 3359, y: 10322, plane: 0, protect: "melee" }, // Callisto
    11992: { x: 1759, y: 11538, plane: 0, protect: "melee" }, // Artio
    6611: { x: 3295, y: 10199, plane: 1, protect: "melee" }, // Vet'ion: the hounds
    11993: { x: 1887, y: 11543, plane: 1, protect: "melee" }, // Calvar'ion
};

/** Every form of a boss (Vet'ion and Calvar'ion rise again as another NPC), the last one last. */
export const FORMS: Record<number, number[]> = { 6611: [6611, 6612], 11993: [11993, 11994] };
/** Minions the boss cannot be hurt while they live (or that are better dead first): hounds, rats, growthlings. */
export const MINIONS: Record<number, number[]> = { 6611: [6613, 6614], 11993: [12107, 12108], 7222: [7223], 8195: [8194] };

/** Game seconds a fight may last before it counts as a timeout. */
export const MAX_SECONDS = 420;


export type DuelResult = {
    done: boolean;
    reports: Array<{
        segment: string;
        style: string;
        outcome: string;
        damage: number;
        spell?: string;
        knocked?: string;
        blocking: boolean;
        shieldable: boolean;
        guarded: boolean;
        shield?: { chance: number; negated: boolean; type: DefenceType; rolled?: number };
        wornName?: string;
    }>;
    segments: Array<{ name: string; phase: string; reports: number[]; tileDamage: number; seconds: number }>;
    log: string[];
    hurtTotal: number;
};
export async function start(page: Page, x: number, y: number, plane: number): Promise<void> {
    await page.goto(`/?x=${x}&y=${y}&plane=${plane}`);
    await page.waitForFunction(() => !!window.game?.npcs && window.game.player.ready, undefined, { timeout: 180_000, polling: 1000 });
}

/** Sets the levels, empties the inventory and equipment, and wears and packs the loadout. */
export async function equip(page: Page, loadout: Loadout): Promise<string[]> {
    return page.evaluate((l) => {
        const g = window.game!;
        const problems: string[] = [];
        g.tuning.playerUnlimitedHealth = false;
        for (const [skill, level] of Object.entries(l.levels)) g.setLevel(skill === "melee" ? "melee" : skill, level);
        g.items.depositAll();
        g.items.depositWorn();
        for (const name of l.gear) {
            // Ammunition comes in a stack (the equipment slot says which items are ammunition).
            const id = g.give(name, g.db.byName(name)?.slot === "ammo" ? 500 : 1);
            if (id === undefined) {
                problems.push(`no item ${name}`);
                continue;
            }
            const slot = g.items.inventory.slots.findIndex((s: any) => s?.id === id);
            const why = g.items.wield(slot);
            if (why) problems.push(`${name}: ${why}`);
        }
        g.give(l.food.name, l.food.count);
        if (l.prayerPotions) g.give("Prayer potion(4)", l.prayerPotions);
        if (l.potion) g.give(l.potion, 1);
        if (l.antifire) g.give(l.antifire === "super" ? "Extended super antifire(4)" : "Extended antifire(4)", 1);
        if (l.freeze) {
            // The binding spell and its runes (nature, earth and water).
            g.give("Nature rune", 200);
            g.give("Earth rune", 300);
            g.give("Water rune", 300);
            if (!g.spellbook.equip(l.freeze, l.levels.magic)) problems.push(`cannot equip ${l.freeze}`);
        }
        g.combat.resetAfterDeath();
        g.combat.syncMaxHealth();
        g.combat.combatant.health = g.combat.combatant.maxHealth;
        return problems;
    }, loadout);
}

/** Runs the fight bot in the page until the boss or the player dies, or time runs out. */
export async function fight(page: Page, bossId: number, loadout: Loadout, protect: string, opts: { block?: boolean } = {}): Promise<FightResult> {
    await page.evaluate(
        ({ forms, minions, loadout, protect, maxSeconds, block }) => {
            const g = window.game!;
            const c = g.combat;
            const p = g.player;
            const input = g.input;
            const skills = g.skills;
            const result: FightResult = {
                done: false,
                seconds: 0,
                damageTaken: 0,
                ate: 0,
                drank: 0,
                bossHealth: 1,
                struck: 0,
                blocks: 0,
                negates: 0,
                blockedDamage: 0,
                log: [],
            };
            window.__fight = result;
            const onStruck = c.onStruck;
            c.onStruck = (report: any) => {
                result.struck += report.damage;
                if (report.shield) {
                    result.blocks++;
                    result.negates += report.shield.negated ? 1 : 0;
                    result.blockedDamage += report.damage;
                }
                onStruck?.(report);
            };
            let missingFor = 0;
            const tally = { casts: 0, failed: new Set<string>(), freezes: 0, wasHeld: false };
            const onCast = c.onCast;
            const onCastFailed = c.onCastFailed;
            c.onCast = (spell: any) => {
                tally.casts++;
                onCast?.(spell);
            };
            c.onCastFailed = (m: string) => {
                tally.failed.add(m);
                onCastFailed?.(m);
            };
            let lastTime = c.time;
            const PROTECT: Record<string, string> = { melee: "protectFromMelee", ranged: "protectFromMissiles", magic: "protectFromMagic" };
            const slotOf = (test: (name: string) => boolean) =>
                g.items.inventory.slots.findIndex((s: any) => s && test(g.db.get(s.id)?.name ?? ""));
            let last = c.combatant.health;
            let begun = c.time;
            let guard = protect;
            let switchAt = Infinity;
            let fire = 0;
            let lastCast = -Infinity;
            let centre: { x: number; y: number } | undefined;
            let retreatFrom: { x: number; y: number; at: number } | undefined;
            let retreatTurn = 0;
            const boost = () => (loadout.style === "melee" ? skills.attackLevel() : skills.current(loadout.style)) - skills.level(loadout.style === "melee" ? "melee" : loadout.style);
            let fullBoost = 0;
            const drinkFirst = (pattern: RegExp) => {
                const slot = slotOf((n) => pattern.test(n));
                if (slot >= 0) {
                    g.drink(slot);
                    result.drank++;
                }
                return slot >= 0;
            };
            // Before the fight: the boost potion and antifire.
            if (loadout.potion) drinkFirst(new RegExp(`^${loadout.potion.replace(/\(\d\)$/, "").replace(/[()]/g, "\\$&")}`));
            fullBoost = boost();
            if (loadout.antifire) setTimeout(() => drinkFirst(/antifire/i), 2000);
            const release = () => {
                for (const key of ["Mouse0", "Mouse2", "KeyW", "KeyS"]) input.down.delete(key);
            };
            const finish = (outcome: FightResult["outcome"]) => {
                release();
                result.outcome = outcome;
                result.done = true;
                c.prayers.deactivateAll();
                c.onStruck = onStruck;
                c.onCast = onCast;
                c.onCastFailed = onCastFailed;
                if (loadout.freeze) result.log.push(`${tally.casts} casts, ${tally.freezes} freezes${tally.failed.size ? `, failed: ${[...tally.failed].join(" / ")}` : ""}`);
            };
            const step = () => {
                if (result.done) return;
                input.locked = true;
                const now = c.time - begun;
                result.seconds = now;
                const dt = c.time - lastTime;
                lastTime = c.time;
                const all = g.npcs.all();
                const boss = all.find((n: any) => forms.includes(n.appearance.id) && !n.gone);
                const health = c.combatant.health;
                if (health < last) result.damageTaken += last - health;
                last = health;
                if (c.combatant.dead) return finish("died");
                // Killed in its last form, or gone for good (a form changing leaves a moment with none).
                if (boss?.combatant.dead && boss.appearance.id === forms[forms.length - 1]) return finish("win");
                missingFor = boss ? 0 : missingFor + dt;
                if (missingFor > 6) return finish("win");
                if (!boss) return;
                result.bossHealth = boss.combatant.healthFraction;
                if (now > maxSeconds) return finish("timeout");

                // Minions first (the boss may be immune while they live), then the boss: aim at the chest.
                const minion = all
                    .filter((n: any) => minions.includes(n.appearance.id) && !n.gone && !n.combatant.dead && n.plane === p.plane)
                    .sort((a: any, b: any) => Math.hypot(a.body.x - p.x, a.body.y - p.y) - Math.hypot(b.body.x - p.x, b.body.y - p.y))[0];
                const target = minion && Math.hypot(minion.body.x - p.x, minion.body.y - p.y) < 15 ? minion : boss;
                const dx = target.body.x - p.x;
                const dy = target.body.y - p.y;
                const dist = Math.hypot(dx, dy);
                p.yaw = Math.atan2(-dx, dy);
                const eye = p.z + p.eyeHeight;
                p.pitch = Math.atan2(target.body.z + target.body.height * 0.55 - eye, Math.max(0.5, dist));
                const gap = dist - target.body.radius - 0.3;

                // A marked tile (lightning, a bash, rubble, a trap): walk to the nearest clear one first,
                // as a player who watches the floor does.
                const marked = (tx: number, ty: number) =>
                    g.groundStrikes.pending.some((s: any) => s.plane === p.plane && s.tiles.some((t: any) => t.x === tx && t.y === ty)) ||
                    g.fallingBricks.falling.some((b: any) => b.plane === p.plane && b.x === tx && b.y === ty) ||
                    g.bearTraps.traps.some((t: any) => t.plane === p.plane && t.x === tx && t.y === ty);
                const px = Math.floor(p.x);
                const py = Math.floor(p.y);
                let dodging = false;
                if (marked(px, py)) {
                    let best: [number, number] | undefined;
                    let bestScore = Infinity;
                    for (let ox = -3; ox <= 3; ox++) {
                        for (let oy = -3; oy <= 3; oy++) {
                            const tx = px + ox;
                            const ty = py + oy;
                            if (marked(tx, ty) || g.world.collisionFlags(p.plane, tx, ty) !== 0) continue;
                            const score = Math.hypot(ox, oy) + 0.3 * Math.hypot(tx + 0.5 - target.body.x, ty + 0.5 - target.body.y);
                            if (score < bestScore) {
                                bestScore = score;
                                best = [tx, ty];
                            }
                        }
                    }
                    if (best) {
                        p.yaw = Math.atan2(-(best[0] + 0.5 - p.x), best[1] + 0.5 - p.y);
                        input.down.add("KeyW");
                        input.down.delete("Mouse0");
                        dodging = true;
                    }
                }

                // With a binding spell (the wiki's way against Callisto): freeze the boss when it can be
                // frozen, keep out of its reach while it is held, and shoot from there.
                centre ??= { x: boss.body.x, y: boss.body.y };
                if (boss.frozenFor > 0 && !tally.wasHeld) tally.freezes++;
                tally.wasHeld = boss.frozenFor > 0;
                if (!dodging && loadout.freeze && target === boss) {
                    const held = boss.frozenFor > 0;
                    if (!held && boss.freezeImmuneFor <= 0 && now - lastCast > 3.2 && !boss.attacker.current?.special) {
                        input.pressed.add("KeyG");
                        input.down.delete("Mouse0");
                        lastCast = now;
                        dodging = true;
                    } else if (held && gap < 2.5) {
                        // Frozen, it hits only what is next to it: step just out of its reach, straight
                        // away, turning along a wall that stops the step.
                        if (retreatFrom && Math.hypot(p.x - retreatFrom.x, p.y - retreatFrom.y) < 0.2 && now - retreatFrom.at > 0.4) {
                            retreatTurn += Math.PI / 2;
                            retreatFrom = { x: p.x, y: p.y, at: now };
                        }
                        retreatFrom ??= { x: p.x, y: p.y, at: now };
                        p.yaw = Math.atan2(-(p.x - boss.body.x), p.y - boss.body.y) + retreatTurn;
                        input.down.add("KeyW");
                        input.down.delete("Mouse0");
                        dodging = true;
                    } else {
                        input.down.delete("KeyW");
                        retreatFrom = undefined;
                        retreatTurn = 0;
                    }
                }

                let holdOffThreat = false;
                let blockThreat = false;
                if (block && c.holdsShield && !dodging) {
                    const threats: Array<{ time: number; fromX: number; fromY: number }> = [];
                    for (const npc of all) {
                        const attack = npc.attacker.current;
                        if (
                            npc.gone ||
                            npc.combatant.dead ||
                            npc.plane !== p.plane ||
                            !attack ||
                            attack.special ||
                            attack.style !== "melee" ||
                            attack.hitTimes.length === 0 ||
                            npc.attacker.elapsed >= attack.hitTimes[attack.hitTimes.length - 1]
                        ) {
                            continue;
                        }
                        const edgeDistance = Math.hypot(npc.body.x - p.x, npc.body.y - p.y) - npc.body.radius;
                        if (edgeDistance <= attack.range + attack.lunge + 0.3) {
                            threats.push({ time: npc.attacker.untilHit, fromX: npc.body.x, fromY: npc.body.y });
                        }
                    }
                    for (const projectile of g.npcProjectiles) {
                        if (
                            projectile.plane !== p.plane ||
                            (projectile.style !== "ranged" && projectile.style !== "magic") ||
                            (projectile.npcSpell && !projectile.npcSpell.damaging)
                        ) {
                            continue;
                        }
                        const dx = p.x - projectile.x;
                        const dy = p.y - projectile.y;
                        const speed = Math.hypot(projectile.vx, projectile.vy);
                        if (dx * projectile.vx + dy * projectile.vy <= 0 || speed === 0) continue;
                        threats.push({
                            time: Math.hypot(dx, dy) / speed,
                            fromX: projectile.fromX,
                            fromY: projectile.fromY,
                        });
                    }
                    const soonest = threats.sort((a, b) => a.time - b.time)[0];
                    holdOffThreat = !!soonest && soonest.time <= 0.5;
                    blockThreat = holdOffThreat;
                    if (blockThreat && soonest) {
                        const dx = soonest.fromX - p.x;
                        const dy = soonest.fromY - p.y;
                        p.yaw = Math.atan2(-dx, dy);
                        input.down.add("Mouse2");
                    } else {
                        input.down.delete("Mouse2");
                    }
                    if (holdOffThreat) {
                        input.down.delete("Mouse0");
                        input.pressed.delete("Mouse0");
                    }
                } else {
                    input.down.delete("Mouse2");
                }

                // Melee walks into reach and swings; ranged stands and shoots.
                if (dodging || blockThreat) {
                    // A threat is about to land; hold the shield instead of starting an attack.
                } else if (loadout.style === "melee") {
                    if (gap > c.weapon.reach * 0.8) input.down.add("KeyW");
                    else input.down.delete("KeyW");
                    if (gap <= c.weapon.reach && !holdOffThreat) {
                        input.down.add("Mouse0");
                        input.pressed.add("Mouse0");
                    } else {
                        input.down.delete("Mouse0");
                    }
                } else {
                    fire += 1;
                    const crossbow = c.weapon.family === "crossbow";
                    if (!holdOffThreat && (crossbow ? fire % 6 < 3 : c.bow.state !== "drawn" || fire % 4 !== 0)) {
                        input.down.add("Mouse0");
                        if (crossbow) input.pressed.add("Mouse0");
                    } else {
                        input.down.delete("Mouse0");
                    }
                }

                // Prayers: the boost prayers, and the protection against the attack it sees coming
                // (a tick to react).
                for (const id of loadout.prayers ?? []) if (!c.prayers.isOn(id) && !c.prayers.blocked(id)) c.prayers.activate(id);
                const coming = boss.attacker.current?.style;
                if (coming && PROTECT[coming] && coming !== guard && switchAt === Infinity) switchAt = now + 0.6;
                if (now >= switchAt) {
                    guard = boss.attacker.current?.style && PROTECT[boss.attacker.current.style] ? boss.attacker.current.style : guard;
                    switchAt = Infinity;
                }
                if (loadout.protect && !c.prayers.isOn(PROTECT[guard]) && !c.prayers.blocked(PROTECT[guard])) c.prayers.activate(PROTECT[guard]);

                // Eat below 60% when a whole fish fits; prayer potion below a quarter; top up boosts.
                const food = slotOf((n) => n === loadout.food.name);
                const heal = g.db.byName(loadout.food.name)?.heal ?? 10;
                if (food >= 0 && health < c.combatant.maxHealth * 0.6 && health <= c.combatant.maxHealth - heal) {
                    const before = g.items.count(g.items.inventory.slots[food].id);
                    g.eat(food);
                    if (g.items.count(g.items.inventory.slots[food]?.id ?? -1) < before || !g.items.inventory.slots[food]) result.ate++;
                }
                if (skills.current("prayer") < skills.level("prayer") * 0.25) drinkFirst(/^Prayer potion|^Super restore/);
                if (loadout.potion && fullBoost > 0 && boost() < fullBoost / 2) drinkFirst(new RegExp(`^${loadout.potion.replace(/\(\d\)$/, "").replace(/[()]/g, "\\$&")}`));
                if (loadout.antifire && c.antifire.left < 20 && now > 3) drinkFirst(/antifire/i);
            };
            const timer = setInterval(() => {
                try {
                    step();
                } catch (e) {
                    result.log.push(String(e));
                    finish("died");
                }
                if (result.done) clearInterval(timer);
            }, 30);
        },
        { forms: FORMS[bossId] ?? [bossId], minions: MINIONS[bossId] ?? [], loadout, protect, maxSeconds: MAX_SECONDS, block: opts.block ?? false },
    );
    await page.waitForFunction(() => window.__fight?.done, undefined, { timeout: (MAX_SECONDS + 120) * 1000 * 4, polling: 1000 });
    return page.evaluate(() => window.__fight!);
}

