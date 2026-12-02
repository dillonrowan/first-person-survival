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

import { expect, test } from "@playwright/test";

import { BOSS_SETUPS, type Tier } from "../src/combat/BalanceSetups";

import { MAX_SECONDS, STARTS, equip, fight, start, type FightResult } from "./bossBot";

test.skip(!process.env.BOSS_BALANCE, "Set BOSS_BALANCE=1 to fight the bosses (several minutes each)");
// The GPU where there is one: software rendering runs the game at 1-2 frames a second.
test.use({ launchOptions: { args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] } });

const pickBosses = process.env.BOSS?.split(",").map((s) => s.trim().toLowerCase());
const pickTiers = (process.env.TIERS?.split(",").map((s) => s.trim()) ?? ["starter", "recommended", "max"]) as Tier[];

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
                    `, blocked ${r.blocks} (${r.negates} negated, ${r.blockedDamage} through)` +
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
