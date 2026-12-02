// Real-game shield tests: the duel checks each block independently; the fight compares a shield
// against the same setup without it. Opt in because the boss encounters take a long time.
//
//   SHIELD_BLOCK=1 npx playwright test tests/shield-block.spec.ts
//   SHIELD_BLOCK=1 BOSS=scurrius MODE=duel npx playwright test tests/shield-block.spec.ts

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

import type { Loadout } from "../src/combat/Balance";
import { shieldNegateChance } from "../src/combat/Shields";
import { SHIELD_BLOCK_SETUPS } from "../src/combat/BalanceSetups";
import type { ItemInfo } from "../src/world/ItemFormat";
import { isBlockingShield } from "../src/world/CacheShieldFormat";
import { FORMS, MAX_SECONDS, MINIONS, STARTS, equip, fight, start, type DuelResult, type FightResult } from "./bossBot";

test.skip(!process.env.SHIELD_BLOCK, "Set SHIELD_BLOCK=1 to run the shield block tests");
test.use({ launchOptions: { args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] } });

const ORDER = [8195, 7222, 6611, 11993, 11992, 6609];
const SETUPS = ORDER.map((id) => SHIELD_BLOCK_SETUPS.find((setup) => setup.id === id)!);
const picked = process.env.BOSS?.split(",").map((name) => name.trim().toLowerCase());
const modes = process.env.MODE?.split(",").map((mode) => mode.trim()) ?? ["duel", "fight"];
const selected = SETUPS.filter((setup) => !picked || picked.some((name) => setup.name.toLowerCase().startsWith(name)));
const itemList = JSON.parse(readFileSync(fileURLToPath(new URL("../public/world/items.json", import.meta.url)), "utf8")).items as ItemInfo[];
const itemByName = new Map<string, ItemInfo>();
for (const item of itemList) {
    const previous = itemByName.get(item.name);
    if (!previous || (item.bonuses && !previous.bonuses)) itemByName.set(item.name, item);
}

type DuelPhase = { name: string; health: number; expected: string[]; reposition?: "three" | "enrage" | "four" };
type DuelSegment = { name: string; shield: string; block: boolean; limit: number; seconds: number };
const SEGMENTS: DuelSegment[] = [
    { name: "control", shield: "Elysian spirit shield", block: false, limit: 12, seconds: 120 },
    { name: "bronze", shield: "Bronze kiteshield", block: true, limit: 20, seconds: 180 },
    { name: "elysian", shield: "Elysian spirit shield", block: true, limit: 20, seconds: 180 },
];

function phasesFor(id: number): DuelPhase[] {
    if (id === 8195) return [{ name: "A", health: 1, expected: ["magic"] }, { name: "B", health: 1, expected: ["magic"], reposition: "three" }];
    if (id === 7222) return [{ name: "A", health: 1, expected: ["slash"] }];
    if (id === 6611 || id === 11993) return [{ name: "A", health: 0.45, expected: ["crush"] }];
    if (id === 6609 || id === 11992) return [{ name: "A", health: 1, expected: ["crush"] }];
    return [{ name: "A", health: 1, expected: ["crush"] }, { name: "B", health: 1, expected: ["standard"], reposition: "four" }];
}

function isBlockable(report: DuelResult["reports"][number]): boolean {
    return (report.style === "melee" || report.style === "ranged" || report.style === "magic") && report.spell !== "curse" && !report.knocked;
}

function formatSegment(result: DuelResult, segment: DuelResult["segments"][number]): string {
    const reports = segment.reports.map((index) => result.reports[index]);
    const taken = reports.filter((report) => report.shield);
    const types = [...new Set(taken.map((report) => report.shield!.type))].map(
        (type) => `${type} ${taken.filter((report) => report.shield!.type === type).length}`,
    );
    const negated = taken.filter((report) => report.shield!.negated).length;
    const expected = taken.reduce((sum, report) => sum + report.shield!.chance, 0);
    const through = taken.reduce((sum, report) => sum + report.damage, 0);
    const avg = taken.length ? through / taken.length : 0;
    const facing = reports.filter((report) => report.shieldable && report.guarded).length;
    return `${segment.name}: ${reports.length} reports, ${facing} shieldable/facing, ${taken.length} taken (${types.join(", ")}), ${negated} negated (expected ${expected.toFixed(1)}), ${through} through avg ${avg.toFixed(1)}; tiles ${segment.tileDamage}`;
}

async function duel(page: Parameters<typeof start>[0], id: number, loadout: Loadout): Promise<DuelResult> {
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
        if (message.type() === "warning" || message.type() === "error") consoleErrors.push(message.text());
    });
    const where = STARTS[id];
    await start(page, where.x, where.y, where.plane);
    await page
        .waitForFunction((bossId) => window.game!.npcs.all().some((npc: any) => npc.appearance.id === bossId), id, {
            timeout: 180_000,
            polling: 500,
        })
        .catch(async (error) => {
            const state = await page.evaluate(() => {
                const g = window.game!;
                return {
                    player: { x: g.player.x, y: g.player.y, plane: g.player.plane },
                    npcCount: g.npcs.count,
                    loadedModels: g.npcs.loadedModelCount,
                    nearby: g.npcs.all().map((npc: any) => ({
                        id: npc.appearance.id,
                        name: npc.appearance.name,
                        x: npc.body.x,
                        y: npc.body.y,
                        plane: npc.plane,
                    })),
                };
            });
            throw new Error(`${error}; NPC state: ${JSON.stringify(state)}; console: ${consoleErrors.join(" | ")}`);
        });
    expect(await equip(page, loadout)).toEqual([]);
    const phases = phasesFor(id);
    await page.evaluate(
        ({ id, forms, minions, phases, segments }) => {
            const g = window.game!;
            const c = g.combat;
            const p = g.player;
            const input = g.input;
            const result: DuelResult = { done: false, reports: [], segments: [], log: [], hurtTotal: 0 };
            window.__duel = result;
            g.tuning.playerUnlimitedHealth = true;
            c.prayers.deactivateAll();
            let incoming: { shieldable: boolean; guarded: boolean } | undefined;
            const guardsAgainst = c.guardsAgainst.bind(c);
            c.guardsAgainst = (player: any, fromX: number, fromY: number) => {
                const guarded = guardsAgainst(player, fromX, fromY);
                if (incoming) incoming.guarded = guarded;
                return guarded;
            };
            const receiveStrike = c.receiveStrike.bind(c);
            c.receiveStrike = (player: any, strike: any, inCone: boolean) => {
                const previous = incoming;
                incoming = {
                    shieldable:
                        (strike.style === "melee" && !strike.breaksParry) ||
                        ((strike.style === "ranged" || strike.style === "magic") &&
                            strike.spell !== "curse" &&
                            strike.damage === undefined),
                    guarded: false,
                };
                try {
                    return receiveStrike(player, strike, inCone);
                } finally {
                    incoming = previous;
                }
            };
            const onStruck = c.onStruck;
            c.onStruck = (report: any) => {
                if (activeSegment) {
                    result.reports.push({
                        segment: `${phases[phaseIndex].name} ${segments[segmentIndex].name}`,
                        style: report.style,
                        outcome: report.outcome,
                        damage: report.damage,
                        ...(report.spell ? { spell: report.spell } : {}),
                        ...(report.knocked ? { knocked: report.knocked } : {}),
                        blocking: c.blocking,
                        shieldable: incoming?.shieldable ?? false,
                        guarded: incoming?.guarded ?? false,
                        ...(report.shield ? { shield: { ...report.shield } } : {}),
                        wornName: c.wornShield?.name,
                    });
                    activeSegment.reports.push(result.reports.length - 1);
                    activeSegment.reportDamage += report.damage;
                }
                onStruck?.(report);
            };
            const hurt = c.combatant.hurt.bind(c.combatant);
            c.combatant.hurt = (damage: number, ...args: any[]) => {
                result.hurtTotal += damage;
                return hurt(damage, ...args);
            };
            let phaseIndex = 0;
            let segmentIndex = 0;
            let activeSegment: { reports: number[]; reportDamage: number; startHurt: number; startTime: number } | undefined;
            let openingAttackAt: number | undefined;
            let opening = true;
            let lastTime = c.time;
            let missingBossFor = 0;
            const setShield = (name: string) => {
                const id = g.give(name);
                if (id === undefined) throw new Error(`Missing item ${name}`);
                const slot = g.items.inventory.slots.findIndex((stack: any) => stack?.id === id);
                if (slot < 0) throw new Error(`${name} did not fit in the inventory`);
                const problem = g.items.wield(slot);
                if (problem) throw new Error(`${name}: ${problem}`);
            };
            const activeNpcs = () => g.npcs.all().filter((npc: any) => !npc.gone && !npc.combatant.dead && npc.plane === p.plane);
            const bossOf = () => g.npcs.all().find((npc: any) => forms.includes(npc.appearance.id) && !npc.gone);
            const targetOf = (boss: any) => {
                const minion = activeNpcs()
                    .filter((npc: any) => minions.includes(npc.appearance.id))
                    .sort((a: any, b: any) => Math.hypot(a.body.x - p.x, a.body.y - p.y) - Math.hypot(b.body.x - p.x, b.body.y - p.y))[0];
                return minion ?? boss;
            };
            const teleportFrom = (boss: any, distance: number) => {
                const dx = p.x - boss.body.x;
                const dy = p.y - boss.body.y;
                const angle = Math.atan2(dy, dx);
                for (let turn = 0; turn < 8; turn++) {
                    const a = angle + (turn * Math.PI) / 4;
                    const x = Math.floor(boss.body.x + Math.cos(a) * distance);
                    const y = Math.floor(boss.body.y + Math.sin(a) * distance);
                    if (g.world.collisionFlags(p.plane, x, y) === 0) {
                        g.tp(x, y, p.plane);
                        return;
                    }
                }
                throw new Error(`No walkable tile ${distance} tiles from ${boss.appearance.name}`);
            };
            const preparePhase = () => {
                const phase = phases[phaseIndex];
                const boss = bossOf();
                if (!boss) throw new Error(`Boss ${id} is not present`);
                boss.combatant.health = Math.floor(boss.combatant.maxHealth * phase.health);
                if (phase.reposition === "three") teleportFrom(boss, 3);
                if (phase.reposition === "four") {
                    boss.freeze(600);
                    teleportFrom(boss, 4);
                }
            };
            const startSegment = () => {
                const segment = segments[segmentIndex];
                setShield(segment.shield);
                input.down.delete("Mouse0");
                input.down.delete("Mouse2");
                if (segment.block) input.down.add("Mouse2");
                activeSegment = { reports: [], reportDamage: 0, startHurt: result.hurtTotal, startTime: c.time };
            };
            const finishSegment = () => {
                const segment = segments[segmentIndex];
                const current = activeSegment!;
                const elapsed = c.time - current.startTime;
                result.segments.push({
                    name: segment.name,
                    phase: phases[phaseIndex].name,
                    reports: current.reports,
                    tileDamage: Math.max(0, Math.round(result.hurtTotal - current.startHurt - current.reportDamage)),
                    seconds: elapsed,
                });
                activeSegment = undefined;
                segmentIndex++;
                if (segmentIndex >= segments.length) {
                    segmentIndex = 0;
                    phaseIndex++;
                    if (phaseIndex >= phases.length) return finish();
                    preparePhase();
                }
                startSegment();
            };
            const finish = () => {
                input.down.clear();
                c.onStruck = onStruck;
                c.combatant.hurt = hurt;
                result.done = true;
            };
            preparePhase();

            const step = () => {
                if (result.done) return;
                input.locked = true;
                const dt = c.time - lastTime;
                lastTime = c.time;
                const boss = bossOf();
                if (!boss) {
                    missingBossFor += dt;
                    if (missingBossFor > 6) {
                        result.log.push(`Boss ${id} disappeared`);
                        finish();
                    }
                    return;
                }
                missingBossFor = 0;
                const target = targetOf(boss);
                const dx = target.body.x - p.x;
                const dy = target.body.y - p.y;
                const distance = Math.hypot(dx, dy);
                const gap = distance - target.body.radius - p.radius;
                if (opening) {
                    p.yaw = Math.atan2(-dx, dy);
                    if (gap > c.weapon.reach * 0.8) {
                        input.down.add("KeyW");
                        input.down.delete("Mouse0");
                    } else {
                        input.down.delete("KeyW");
                        input.down.add("Mouse0");
                        if (openingAttackAt === undefined) input.pressed.add("Mouse0");
                        openingAttackAt ??= c.time;
                        if (openingAttackAt !== undefined && c.time - openingAttackAt >= 0.3) {
                            opening = false;
                            startSegment();
                        }
                    }
                    return;
                }

                const segment = segments[segmentIndex];
                const phase = phases[phaseIndex];
                const threats: Array<{ time: number; x: number; y: number }> = [];
                for (const npc of activeNpcs()) {
                    const attack = npc.attacker.current;
                    if (
                        !attack ||
                        attack.special ||
                        attack.style !== "melee" ||
                        !attack.hitTimes.length ||
                        npc.attacker.elapsed >= attack.hitTimes[attack.hitTimes.length - 1]
                    ) {
                        continue;
                    }
                    const edge = Math.hypot(npc.body.x - p.x, npc.body.y - p.y) - npc.body.radius;
                    if (edge <= attack.range + attack.lunge + 0.3) threats.push({ time: npc.attacker.untilHit, x: npc.body.x, y: npc.body.y });
                }
                for (const projectile of g.npcProjectiles) {
                    if (
                        projectile.plane !== p.plane ||
                        (projectile.style !== "ranged" && projectile.style !== "magic") ||
                        (projectile.npcSpell && !projectile.npcSpell.damaging)
                    ) continue;
                    const tx = p.x - projectile.x;
                    const ty = p.y - projectile.y;
                    const speed = Math.hypot(projectile.vx, projectile.vy);
                    if (speed && tx * projectile.vx + ty * projectile.vy > 0) {
                        threats.push({ time: Math.hypot(tx, ty) / speed, x: projectile.fromX, y: projectile.fromY });
                    }
                }
                const soonest = threats.sort((a, b) => a.time - b.time)[0];
                if (soonest) {
                    p.yaw = Math.atan2(-(soonest.x - p.x), soonest.y - p.y);
                } else {
                    p.yaw = Math.atan2(-dx, dy);
                }

                const bossDistance = Math.hypot(boss.body.x - p.x, boss.body.y - p.y);
                if (phase.reposition === "enrage" && phaseIndex > 0 && bossDistance < 3.5) {
                    p.yaw = Math.atan2(-(p.x - boss.body.x), p.y - boss.body.y);
                    input.down.add("KeyW");
                } else {
                    input.down.delete("KeyW");
                }
                if (segment.block) input.down.add("Mouse2");
                else input.down.delete("Mouse2");
                input.down.delete("Mouse0");

                const currentReports = activeSegment!.reports.map((index) => result.reports[index]);
                const blockable = currentReports.filter((report) => isBlockableReport(report));
                const shieldTaken = currentReports.filter((report) => report.shield);
                const expectedCount = (type: string) => shieldTaken.filter((report) => report.shield!.type === type).length;
                const complete = segment.block
                    ? shieldTaken.length >= segment.limit && phase.expected.every((type) => expectedCount(type) >= 5)
                    : blockable.length >= segment.limit;
                if (complete || c.time - activeSegment!.startTime >= segment.seconds) finishSegment();
            };
            const isBlockableReport = (report: any) =>
                (report.style === "melee" || report.style === "ranged" || report.style === "magic") && report.spell !== "curse" && !report.knocked;
            const timer = setInterval(() => {
                try {
                    step();
                } catch (error) {
                    result.log.push(String(error));
                    finish();
                }
                if (result.done) clearInterval(timer);
            }, 30);
        },
        { id, forms: FORMS[id] ?? [id], minions: MINIONS[id] ?? [], phases, segments: SEGMENTS },
    );
    await page.waitForFunction(() => window.__duel?.done, undefined, { timeout: 15 * 60_000, polling: 1000 });
    return page.evaluate(() => window.__duel!);
}

async function assertDuel(setup: (typeof SETUPS)[number], result: DuelResult): Promise<void> {
    expect(result.log, `${setup.name} duel log`).toEqual([]);
    for (const report of result.reports) {
        if (report.knocked) expect(report.shield, `${setup.name} knockback is not shielded`).toBeUndefined();
        if (!report.shield) continue;
        const info = report.wornName ? itemByName.get(report.wornName) : undefined;
        expect(info, `${setup.name} uses exported item ${report.wornName}`).toBeDefined();
        expect(report.shield.chance).toBeCloseTo(shieldNegateChance(info!.bonuses!, report.shield.type), 9);
        if (report.shield.negated) {
            expect(report.damage).toBe(0);
        } else {
            const rolled = report.shield.rolled ?? 0;
            expect(report.damage).toBe(rolled > 0 ? Math.max(1, Math.round(rolled * 0.3)) : 0);
        }
    }

    for (const phase of phasesFor(setup.id)) {
        const phaseSegments = result.segments.filter((segment) => segment.phase === phase.name);
        const control = phaseSegments.find((segment) => segment.name === "control")!;
        const bronze = phaseSegments.find((segment) => segment.name === "bronze")!;
        const elysian = phaseSegments.find((segment) => segment.name === "elysian")!;
        for (const segment of [control, bronze, elysian]) {
            console.log(`${setup.name} ${phase.name} ${formatSegment(result, segment)}`);
        }
        for (const segment of [bronze, elysian]) {
            const reports = segment.reports.map((index) => result.reports[index]);
            const taken = reports.filter((report) => report.shield);
            const k = taken.filter((report) => report.shield!.negated).length;
            const sum = taken.reduce((value, report) => value + report.shield!.chance, 0);
            const variance = taken.reduce((value, report) => value + report.shield!.chance * (1 - report.shield!.chance), 0);
            expect(Math.abs(k - sum), `${setup.name} ${phase.name} ${segment.name} negate rate`).toBeLessThanOrEqual(3 * Math.sqrt(variance) + 1);
            const guarded = reports.filter((report) => report.blocking && report.shieldable && report.guarded && isBlockable(report));
            expect(taken.length, `${setup.name} ${phase.name} ${segment.name} blocks at least 90%`).toBeGreaterThanOrEqual(guarded.length * 0.9);
            for (const type of phase.expected) {
                expect(taken.filter((report) => report.shield!.type === type).length, `${setup.name} ${phase.name} ${segment.name} receives ${type}`).toBeGreaterThanOrEqual(5);
            }
        }
        const controlReports = control.reports.map((index) => result.reports[index]).filter(isBlockable);
        const shieldReports = elysian.reports.map((index) => result.reports[index]).filter(isBlockable);
        const controlMean = controlReports.reduce((sum, report) => sum + report.damage, 0) / controlReports.length;
        const elysianMean = shieldReports.reduce((sum, report) => sum + report.damage, 0) / shieldReports.length;
        if (controlMean >= 1) expect(elysianMean, `${setup.name} ${phase.name} Elysian cuts mean damage`).toBeLessThanOrEqual(controlMean * 0.6);
    }
    if (setup.id === 6611 || setup.id === 11993) {
        expect(result.segments.some((segment) => segment.tileDamage > 0), `${setup.name} tile damage remains`).toBe(true);
    }
}

async function runFight(page: Parameters<typeof start>[0], setup: (typeof SETUPS)[number], loadout: Loadout, block: boolean): Promise<FightResult> {
    const where = STARTS[setup.id];
    await start(page, where.x, where.y, where.plane);
    await page.waitForFunction((id) => window.game!.npcs.all().some((npc: any) => npc.appearance.id === id), setup.id, { timeout: 120_000, polling: 500 });
    expect(await equip(page, loadout), loadout.name).toEqual([]);
    return fight(page, setup.id, loadout, where.protect, { block });
}

for (const mode of modes) {
    if (mode !== "duel" && mode !== "fight") continue;
    for (const setup of selected) {
        test(`${setup.name}: ${mode === "duel" ? "shield block duel" : "shield block fight"}`, async ({ page }) => {
            if (mode === "duel") {
                test.setTimeout(15 * 60_000);
                const loadout: Loadout = {
                    name: "99 melee, Rune scimitar and Elysian spirit shield",
                    levels: { melee: 99, defence: 75, hitpoints: 99, prayer: 75, ranged: 1, magic: 1 },
                    style: "melee",
                    gear: ["Rune scimitar", "Elysian spirit shield"],
                    food: { name: "Shrimps", count: 0 },
                };
                const result = await duel(page, setup.id, loadout);
                await assertDuel(setup, result);
                return;
            }

            test.setTimeout((MAX_SECONDS + 300) * 1000 * 4 * 3);
            const errors: string[] = [];
            page.on("pageerror", (error) => errors.push(String(error)));
            const starter = await runFight(page, setup, setup.starter, true);
            const unblocked = await runFight(page, setup, setup.shielded, false);
            const blocked = await runFight(page, setup, setup.shielded, true);
            const line = (name: string, result: FightResult) =>
                `${setup.name} ${name} (${result.outcome}) after ${result.seconds.toFixed(0)} s, took ${result.damageTaken} (${result.struck} from attacks), ` +
                `blocked ${result.blocks} (${result.negates} negated, ${result.blockedDamage} through), ate ${result.ate}, drank ${result.drank}`;
            console.log(line("starter + block", starter));
            console.log(line("shielded, no block", unblocked));
            console.log(line("shielded + block", blocked));
            expect(errors).toEqual([]);
            expect(starter.outcome, `${setup.name} bronze starter does not win by blocking`).not.toBe("win");
            if (setup.mustWin) expect(blocked.outcome, `${setup.name} shielded setup wins while blocking`).toBe("win");
            expect(blocked.struck / blocked.seconds, `${setup.name} blocking reduces attack damage`).toBeLessThanOrEqual(
                (unblocked.struck / unblocked.seconds) * 0.85 + 0.05,
            );
        });
    }
}
