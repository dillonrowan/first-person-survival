// Fights every boss in the real game at the balance tiers of src/combat/BalanceSetups.ts (a fresh
// account in bronze, the OSRS Wiki's recommended levels and gear, and maxed), with a bot that stands
// and fights: it keeps its prayers on, switches its protection prayer to the attack it sees coming,
// eats, drinks prayer, boost and antifire potions, and never dodges or blocks. It checks that the
// progression holds: the fresh account loses, the recommended setup wins, maxed wins faster and
// takes less damage.
//
// Long (each fight runs in game time, up to several minutes): opt in with BOSS_BALANCE=1, and pick
// bosses with BOSS=Scurrius,Obor and tiers with TIERS=recommended,max.
//
//   BOSS_BALANCE=1 npx playwright test tests/boss-balance.spec.ts

import { expect, test, type Page } from "@playwright/test";

import type { Loadout } from "../src/combat/Balance";
import { BOSS_SETUPS, type Tier } from "../src/combat/BalanceSetups";

type Game = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

declare global {
    interface Window {
        game?: Game;
        __fight?: FightResult;
    }
}

type FightResult = {
    done: boolean;
    outcome?: "win" | "died" | "timeout";
    seconds: number;
    damageTaken: number;
    ate: number;
    drank: number;
    bossHealth: number;
    /** Damage from the attacks of the boss and its minions; the rest came from marked tiles and poison. */
    struck: number;
    log: string[];
};

test.skip(!process.env.BOSS_BALANCE, "Set BOSS_BALANCE=1 to fight the bosses (several minutes each)");
// The GPU where there is one: software rendering runs the game at 1-2 frames a second.
test.use({ launchOptions: { args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] } });

/** Where the player starts: inside each lair, a few tiles from the boss (npcs.json spawns, the fights' arenas). */
const STARTS: Record<number, { x: number; y: number; plane: number; protect: "melee" | "ranged" | "magic" }> = {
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
const FORMS: Record<number, number[]> = { 6611: [6611, 6612], 11993: [11993, 11994] };
/** Minions the boss cannot be hurt while they live (or that are better dead first): hounds, rats, growthlings. */
const MINIONS: Record<number, number[]> = { 6611: [6613, 6614], 11993: [12107, 12108], 7222: [7223], 8195: [8194] };

/** Game seconds a fight may last before it counts as a timeout. */
const MAX_SECONDS = 420;

const pickBosses = process.env.BOSS?.split(",").map((s) => s.trim().toLowerCase());
const pickTiers = (process.env.TIERS?.split(",").map((s) => s.trim()) ?? ["starter", "recommended", "max"]) as Tier[];

async function start(page: Page, x: number, y: number, plane: number): Promise<void> {
    await page.goto(`/?x=${x}&y=${y}&plane=${plane}`);
    await page.waitForFunction(() => !!window.game?.npcs && window.game.player.ready, undefined, { timeout: 180_000, polling: 1000 });
}

/** Sets the levels, empties the inventory and equipment, and wears and packs the loadout. */
async function equip(page: Page, loadout: Loadout): Promise<string[]> {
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
async function fight(page: Page, bossId: number, loadout: Loadout, protect: string): Promise<FightResult> {
    await page.evaluate(
        ({ forms, minions, loadout, protect, maxSeconds }) => {
            const g = window.game!;
            const c = g.combat;
            const p = g.player;
            const input = g.input;
            const skills = g.skills;
            const result: FightResult = { done: false, seconds: 0, damageTaken: 0, ate: 0, drank: 0, bossHealth: 1, struck: 0, log: [] };
            window.__fight = result;
            const onStruck = c.onStruck;
            c.onStruck = (report: any) => {
                result.struck += report.damage;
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
                for (const key of ["Mouse0", "KeyW", "KeyS"]) input.down.delete(key);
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

                // Melee walks into reach and swings; ranged stands and shoots.
                if (dodging) {
                    // Stepping off the marked tile: no attack this frame.
                } else if (loadout.style === "melee") {
                    if (gap > c.weapon.reach * 0.8) input.down.add("KeyW");
                    else input.down.delete("KeyW");
                    if (gap <= c.weapon.reach) {
                        input.down.add("Mouse0");
                        input.pressed.add("Mouse0");
                    } else {
                        input.down.delete("Mouse0");
                    }
                } else {
                    fire += 1;
                    const crossbow = c.weapon.family === "crossbow";
                    if (crossbow ? fire % 6 < 3 : c.bow.state !== "drawn" || fire % 4 !== 0) {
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
        { forms: FORMS[bossId] ?? [bossId], minions: MINIONS[bossId] ?? [], loadout, protect, maxSeconds: MAX_SECONDS },
    );
    await page.waitForFunction(() => window.__fight?.done, undefined, { timeout: (MAX_SECONDS + 120) * 1000 * 4, polling: 1000 });
    return page.evaluate(() => window.__fight!);
}

for (const setup of BOSS_SETUPS) {
    if (pickBosses && !pickBosses.some((b) => setup.spec.name.toLowerCase().startsWith(b))) continue;
    test(`${setup.spec.name}: levels and gear decide the fight`, async ({ page }) => {
        test.setTimeout((MAX_SECONDS + 300) * 1000 * 4 * pickTiers.length);
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        const where = STARTS[setup.spec.id];
        await start(page, where.x, where.y, where.plane);
        const results: Partial<Record<Tier, FightResult>> = {};
        for (const tier of pickTiers) {
            const loadout = setup.tiers[tier];
            // A fresh page for each fight: the boss at full health, the lair reset.
            await start(page, where.x, where.y, where.plane);
            await page.waitForFunction((id) => window.game!.npcs.all().some((n: any) => n.appearance.id === id), setup.spec.id, {
                timeout: 120_000,
                polling: 500,
            });
            const problems = await equip(page, loadout);
            expect(problems, `${tier}: ${loadout.name}`).toEqual([]);
            const r = await fight(page, setup.spec.id, loadout, where.protect);
            results[tier] = r;
            console.log(
                `${setup.spec.name} ${tier} (${loadout.name}): ${r.outcome} after ${r.seconds.toFixed(0)} s, ` +
                    `took ${r.damageTaken} damage (${r.struck} from attacks), ate ${r.ate}, drank ${r.drank}, boss at ${(r.bossHealth * 100).toFixed(0)}%` +
                    (r.log.length ? ` [${r.log.join("; ")}]` : ""),
            );
        }
        expect(errors).toEqual([]);
        if (results.starter) expect(results.starter.outcome, "a fresh account in bronze loses").not.toBe("win");
        if (results.recommended) expect(results.recommended.outcome, "the wiki's recommended setup wins").toBe("win");
        if (results.max) expect(results.max.outcome, "maxed wins").toBe("win");
        if (results.recommended?.outcome === "win" && results.max?.outcome === "win") {
            // One fight each is noisy (freezes that splash, a roar at the wrong time): maxed must not be
            // much slower here; balance.test.ts holds the strict order on expected values.
            expect(results.max.seconds, "maxed kills about as fast or faster").toBeLessThan(results.recommended.seconds * 1.25);
            // As a share of its own health (a maxed account has more to lose), and only to attacks: levels
            // and gear decide those. A marked tile (lightning, a bash, rubble, a trap) hits anyone on it
            // just as hard, so with one fight each it measures the bot's footwork, not the setup.
            const lost = (tier: Tier) => results[tier]!.struck / setup.tiers[tier].levels.hitpoints;
            expect(lost("max"), "maxed loses a smaller share of its health to attacks").toBeLessThanOrEqual(lost("recommended"));
        }
    });
}
