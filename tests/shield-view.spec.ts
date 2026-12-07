import { expect, test } from "@playwright/test";

type Game = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

declare global {
    interface Window {
        game?: Game;
    }
}

test.setTimeout(300_000);
test.use({ launchOptions: { args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] } });

const SHIELDS: { name: string; id: number }[] = [
    { name: "Rune kiteshield", id: 1201 },
    { name: "Anti-dragon shield", id: 1540 },
    { name: "Twisted buckler", id: 21000 },
];

test("the worn shield rides the left forearm, upright, in first and third person", async ({ page }, info) => {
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
        g.setLevel("ranged", 75);
        g.setLevel("defence", 75); // the Twisted buckler asks for Defence and Ranged 75
        g.items.depositAll();
        g.items.depositWorn();
        g.input.locked = true;
        // The controls panel covers the view in screenshots when the pointer is not locked.
        document.getElementById("overlay")?.style.setProperty("display", "none");
        // The run is long and the spawn is not safe: keep the player alive so the poses stay reachable.
        setInterval(() => {
            g.combat.combatant.health = g.combat.combatant.maxHealth;
        }, 100);
    });

    for (const shield of SHIELDS) {
        await page.evaluate((name) => {
            const g = window.game!;
            for (const item of [name, "Rune scimitar"]) {
                const id = g.give(item);
                if (id === undefined) throw new Error(`Missing item: ${item}`);
                const slot = g.items.inventory.slots.findIndex((stack: any) => stack?.id === id);
                const problem = g.items.wield(slot);
                if (problem) throw new Error(`${item}: ${problem}`);
            }
        }, shield.name);
        await page.waitForFunction((id) => window.game!.shieldView.shownId === id, shield.id, { timeout: 60_000 }).catch(async (error) => {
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
                        g.player.pitch = 0;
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
                // Let the blend finish.
                await page.waitForTimeout(800);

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
                    const gripDistance = handPosition.distanceTo(holder.getWorldPosition(new V()));
                    // The plate's own up in the world: standing upright means +Y.
                    const q = holder.getWorldQuaternion(new g.camera.quaternion.constructor());
                    const upY = new V(0, 1, 0).applyQuaternion(q).y;
                    let torsoOutside: boolean | undefined;
                    if (view === "third") {
                        // The box is in the holder's frame, the plate pushed out by gripDepth.
                        const box = model.userData.box.clone().expandByScalar(0.03);
                        const depth = model.userData.gripDepth ?? 0;
                        const bones = ["chest", "spine", "hips", "neck", "head"]
                            .map((name) => g.avatar.asset.bones[name])
                            .filter(Boolean);
                        torsoOutside = bones.every((bone: any) => {
                            const local = holder.worldToLocal(bone.getWorldPosition(new V()));
                            local.z -= depth;
                            return !box.containsPoint(local);
                        });
                    }
                    let topY: number | undefined;
                    if (view === "first" && pose === "block") {
                        const top = model.userData.top.clone();
                        top.z += model.userData.gripDepth ?? 0;
                        topY = holder.localToWorld(top).project(g.camera).y;
                    }
                    return { gripDistance, upY, torsoOutside, topY, slide: g.avatar.lastLeftSlide, pose: shieldView.pose };
                }, { view, pose });

                await page.screenshot({ path: info.outputPath(`shield-${shield.id}-${view}-${pose}.png`) });
                if (view === "third" && pose === "relaxed") {
                    // Turning the view to the left while idle (the body follows only past 50 degrees):
                    // the carried shield stays at the body's side, clear of the torso.
                    const turned = await page.evaluate(() => {
                        const g = window.game!;
                        const V = g.camera.position.constructor;
                        const holder = g.shieldView.holder;
                        const root = g.avatar.root;
                        const before = root.worldToLocal(holder.getWorldPosition(new V()));
                        g.player.yaw += 0.8;
                        return { before: before.toArray() };
                    });
                    await page.waitForTimeout(500);
                    const after = await page.evaluate((before) => {
                        const g = window.game!;
                        const V = g.camera.position.constructor;
                        const holder = g.shieldView.holder;
                        const model = holder.children[0];
                        const box = model.userData.box.clone().expandByScalar(0.03);
                        const depth = model.userData.gripDepth ?? 0;
                        const bones = ["chest", "spine", "hips", "neck", "head"].map((name) => g.avatar.asset.bones[name]).filter(Boolean);
                        const torsoOutside = bones.every((bone: any) => {
                            const local = holder.worldToLocal(bone.getWorldPosition(new V()));
                            local.z -= depth;
                            return !box.containsPoint(local);
                        });
                        const moved = g.avatar.root.worldToLocal(holder.getWorldPosition(new V())).distanceTo(new V(...before));
                        g.player.yaw -= 0.8;
                        return { torsoOutside, moved, pose: g.shieldView.pose };
                    }, turned.before);
                    await page.screenshot({ path: info.outputPath(`shield-${shield.id}-third-relaxed-turned.png`) });
                    expect(after.pose, `${shield.name} turned`).toBe("relaxed");
                    expect(after.torsoOutside, `${shield.name} turned`).toBe(true);
                    // Against the body it has not moved (a little breathing from the idle clip).
                    expect(after.moved, `${shield.name} turned`).toBeLessThan(0.03);
                }
                if (view === "first" && pose === "guard") {
                    // Looking down: the arm and the shield come in from the lower left.
                    await page.evaluate(() => {
                        window.game!.player.pitch = -0.7;
                    });
                    await page.waitForTimeout(400);
                    await page.screenshot({ path: info.outputPath(`shield-${shield.id}-first-guard-down.png`) });
                    await page.evaluate(() => {
                        window.game!.player.pitch = 0;
                    });
                }
                const label = `${shield.name} ${view} ${pose}`;
                expect(measurements.pose, label).toBe(pose);
                // The plate is laid on the hand socket, so the fist is on the grip.
                expect(measurements.gripDistance, label).toBeLessThan(0.01);
                expect(measurements.slide, label).toBeLessThanOrEqual((view === "first" ? 0.6 : 0.05) + 1e-6);
                if (pose !== "relaxed" || view === "third") expect(measurements.upY, label).toBeGreaterThan(0.9);
                if (view === "third") expect(measurements.torsoOutside, label).toBe(true);
                if (view === "first" && pose === "block") expect(measurements.topY, label).toBeLessThan(-0.03);
            }
        }
    }
    expect(errors).toEqual([]);
});
