import { expect, test } from "@playwright/test";

type Game = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

declare global {
    interface Window {
        game?: Game;
    }
}

test.setTimeout(300_000);
test.use({ launchOptions: { args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] } });

test("the worn shield follows the left hand in first and third person", async ({ page }, info) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    page.on("console", (message) => {
        if (message.type() === "warning" || message.type() === "error") errors.push(message.text());
    });
    await page.goto("/");
    await page.waitForFunction(() => !!window.game?.npcs && window.game.player.ready, undefined, { timeout: 180_000, polling: 1000 });
    await page.evaluate(() => {
        const g = window.game!;
        g.setLevel("melee", 40);
        g.setLevel("defence", 40);
        g.items.depositAll();
        g.items.depositWorn();
        for (const name of ["Rune kiteshield", "Rune scimitar"]) {
            const id = g.give(name);
            if (id === undefined) throw new Error(`Missing item: ${name}`);
            const slot = g.items.inventory.slots.findIndex((stack: any) => stack?.id === id);
            const problem = g.items.wield(slot);
            if (problem) throw new Error(`${name}: ${problem}`);
        }
        g.input.locked = true;
    });
    await page.waitForFunction(() => window.game!.shieldView.shownId === 1201, undefined, { timeout: 60_000 }).catch(async (error) => {
        const state = await page.evaluate(() => {
            const view = window.game!.shieldView;
            return { shownId: view.shownId, currentId: view.currentId, failed: [...view.failed], loading: [...view.loading], modelIds: [...view.models.keys()] };
        });
        throw new Error(`${error}; shield state: ${JSON.stringify(state)}; console: ${errors.join(" | ")}`);
    });

    for (const view of ["first", "third"] as const) {
        for (const pose of ["guard", "block", "relaxed"] as const) {
            await page.evaluate(
                ({ view, pose }) => {
                    const g = window.game!;
                    g.input.down.clear();
                    g.input.pressed.clear();
                    if (view === "third" && g.cameraRig.mode === "first") g.cameraRig.zoomBy(10);
                    if (view === "first" && g.cameraRig.mode === "third") g.cameraRig.zoomBy(-10);
                    if (pose === "block") g.input.down.add("Mouse2");
                    if (pose === "guard") g.input.down.add("Mouse0");
                },
                { view, pose },
            );
            if (pose === "guard") {
                await page.waitForTimeout(300);
                await page.evaluate(() => window.game!.input.down.delete("Mouse0"));
                await page.waitForTimeout(500);
            }
            await page.waitForFunction((expected) => window.game!.shieldView.pose === expected, pose, { timeout: 30_000 });
            if (pose === "relaxed") {
                await page.waitForFunction(() => window.game!.shieldView.pose === "relaxed", undefined, { timeout: 30_000 });
            }

            const measurements = await page.evaluate(({ view, pose }) => {
                const g = window.game!;
                const V = g.camera.position.constructor;
                const shieldView = g.shieldView;
                const holder = shieldView.holder;
                const model = holder.children[0];
                if (!model) throw new Error("The shield model is not attached");
                const hand = g.avatar.asset.sockets.handL ?? g.avatar.asset.bones.hand_l;
                if (!hand) throw new Error("The avatar has no left-hand socket or bone");
                const handPosition = hand.getWorldPosition(new V());
                const grip = shieldView.gripPoint(new V());
                if (!grip) throw new Error("The shield has no visible grip point");
                let torsoOutside: boolean | undefined;
                if (view === "third") {
                    const box = model.userData.box.clone().expandByScalar(0.03);
                    const bones = ["chest", "spine", "hips", "neck", "head"]
                        .map((name) => g.avatar.asset.bones[name])
                        .filter(Boolean);
                    torsoOutside = bones.every((bone: any) => {
                        const local = model.worldToLocal(bone.getWorldPosition(new V()));
                        return !box.containsPoint(local);
                    });
                }
                let topY: number | undefined;
                if (view === "first" && pose === "block") {
                    const top = model.userData.top.clone();
                    topY = model.localToWorld(top).project(g.camera).y;
                }
                return {
                    gripDistance: handPosition.distanceTo(grip),
                    torsoOutside,
                    topY,
                    pose: shieldView.pose,
                };
            }, { view, pose });

            await page.screenshot({ path: info.outputPath(`shield-${view}-${pose}.png`) });
            expect(measurements.pose).toBe(pose);
            expect(measurements.gripDistance).toBeLessThan(0.08);
            if (view === "third") expect(measurements.torsoOutside).toBe(true);
            if (view === "first" && pose === "block") expect(measurements.topY).toBeLessThan(-0.03);
        }
    }
    expect(errors).toEqual([]);
});
