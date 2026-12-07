import * as THREE from "three";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { damageAmount } from "./Damage";
import { DOUBLE_SLASH_CLIP, DOUBLE_SLASH_TIME } from "./DoubleSlash";
import { DM_CLIPS } from "./DmKeyframes";
import { MeleeController } from "./MeleeController";
import { MOVE_SETS, rayFor } from "./moves";
import { WeaponView } from "./WeaponView";
import { cacheWeaponDef, weaponById, type WeaponDef } from "./weapons";

/**
 * The sword family's standing power attack (charge without moving, release) is two slashes, there
 * and back, in both views, with swords and axes alike (DoubleSlash.ts, moves.ts).
 */
const DT = 1 / 240;
const CHARGE = 1;
const AFTER = 1.6;

/** Every sword-family weapon kind: the built-in ones and cache swords and axes. */
const WEAPONS: WeaponDef[] = [
    weaponById("sword"),
    weaponById("shortsword"),
    weaponById("club"),
    cacheWeaponDef({ id: "cache-1303", name: "Rune longsword", family: "sword" }),
    cacheWeaponDef({ id: "cache-1333", name: "Rune scimitar", family: "sword" }),
    cacheWeaponDef({ id: "cache-1359", name: "Rune axe", family: "sword" }),
    cacheWeaponDef({ id: "cache-1373", name: "Rune battleaxe", family: "sword" }),
    cacheWeaponDef({ id: "cache-6739", name: "Dragon axe", family: "sword" }),
];

type Sample = { t: number; move?: string; hit?: number; grip: THREE.Vector3; tip: THREE.Vector3; quat: THREE.Quaternion };

/**
 * Charges a power attack standing still for CHARGE seconds, releases it, and samples the drawn
 * weapon in `mode` on every update (camera space in first person, the body's view frame in third).
 * `t` is seconds since the release; `hit` the hit whose window the swing is in.
 */
function standingPower(weapon: WeaponDef, mode: "first" | "third"): Sample[] {
    const camera = new THREE.PerspectiveCamera();
    const aim = new THREE.Object3D();
    const view = new WeaponView(camera, "/", aim, () => Promise.resolve(new THREE.Group()));
    const holder = (mode === "first" ? camera : aim).children;
    const melee = new MeleeController(weapon);
    const samples: Sample[] = [];
    for (let t = 0; t < CHARGE + AFTER; t += DT) {
        melee.update(DT, {
            attackDown: t < CHARGE,
            forward: 0,
            strafe: 0,
            pitch: 0,
            megasprinting: false,
            airborne: false,
            fallSpeed: 0,
            aimingAtKnockedDown: false,
        });
        view.update(melee, mode, true, undefined, { dt: DT });
        const group = holder.find((c) => c.type === "Group")!;
        group.updateMatrix();
        const swing = melee.swing;
        let hit: number | undefined;
        if (swing) {
            for (let i = 0; i < swing.move.hits.length; i++) {
                const ray = rayFor(swing.timeline, i);
                if (swing.elapsed >= ray.on && swing.elapsed <= ray.off) hit = i;
            }
        }
        if (t < CHARGE) continue;
        samples.push({
            t: t - CHARGE,
            move: swing?.move.id,
            hit,
            grip: group.position.clone(),
            tip: new THREE.Vector3(0, 0.6, 0).applyMatrix4(group.matrix),
            quat: group.quaternion.clone(),
        });
    }
    return samples;
}

beforeAll(() => {
    // No weapon models in tests: every fetch misses and the placeholders stay.
    vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});

describe("the sword family's standing power attack", () => {
    it("is one power blow split over two hits: a slash to the left, then one back to the right", () => {
        const move = MOVE_SETS.sword.power.default;
        expect(move.hits).toHaveLength(2);
        expect(move.time!.rays).toHaveLength(2);
        expect(move.hits[0].impact.y).toBe(1);
        expect(move.hits[1].impact.y).toBe(-1);
        expect(move.hits.reduce((sum, h) => sum + (h.share ?? 1), 0)).toBeCloseTo(1, 9);
        // Together they deal what a sideways power slash does, and give as much adrenaline.
        const side = MOVE_SETS.sword.power.R;
        const both = move.hits.reduce((sum, h) => sum + damageAmount(weaponById("sword"), h, { armour: 0 }), 0);
        expect(both).toBeCloseTo(damageAmount(weaponById("sword"), side.hits[0], { armour: 0 }), 9);
        expect(move.hits.reduce((sum, h) => sum + h.adrenaline, 0)).toBe(3);
        // Only the standing attack of the sword family changed.
        for (const dir of ["L", "R", "B", "T"] as const) expect(MOVE_SETS.sword.power[dir].hits).toHaveLength(1);
    });

    it("times its rays to the first-person clip's two contact windows", () => {
        const [slash, back] = MOVE_SETS.sword.power.default.time!.rays;
        expect(MOVE_SETS.sword.power.default.time!.total).toBeCloseTo(DOUBLE_SLASH_TIME.total, 9);
        expect(back.on).toBeCloseTo(DOUBLE_SLASH_TIME.backOn, 9);
        expect(back.off).toBeCloseTo(DOUBLE_SLASH_TIME.backOff, 9);
        expect(slash.off).toBeLessThan(back.on - 0.2);
        // The clip starts where the charged hold is and ends at the guard, so neither end jumps.
        const at = (clip: typeof DOUBLE_SLASH_CLIP, f: number) => new THREE.Vector3(...clip.data.slice(f * 7, f * 7 + 3));
        const charged = DM_CLIPS.sword.charged.default;
        expect(at(DOUBLE_SLASH_CLIP, 0).distanceTo(at(charged, 0))).toBeLessThan(1e-3);
        expect(at(DOUBLE_SLASH_CLIP, DOUBLE_SLASH_CLIP.frames - 1).distanceTo(at(DM_CLIPS.sword.idle, 0))).toBeLessThan(1e-3);
    });

    for (const mode of ["first", "third"] as const) {
        describe(`in ${mode} person`, () => {
            it("swings twice, swords and axes alike: right to left, then left to right", () => {
                for (const weapon of WEAPONS) {
                    const samples = standingPower(weapon, mode);
                    expect(samples[0].move, weapon.name).toBe("power");
                    const first = samples.filter((s) => s.hit === 0);
                    const second = samples.filter((s) => s.hit === 1);
                    expect(first.length, weapon.name).toBeGreaterThan(5);
                    expect(second.length, weapon.name).toBeGreaterThan(5);
                    expect(first.at(-1)!.tip.x - first[0].tip.x, `${weapon.name} first slash`).toBeLessThan(-0.1);
                    expect(second.at(-1)!.tip.x - second[0].tip.x, `${weapon.name} second slash`).toBeGreaterThan(0.1);
                    // Between them the blade is drawn back to the left to start the backhand.
                    const between = samples.filter((s) => s.t > first.at(-1)!.t && s.t < second[0].t);
                    expect(Math.min(...between.map((s) => s.tip.x)), weapon.name).toBeLessThan(second[0].tip.x + 1e-6);
                }
            });

            it("moves without jumps from the release to the guard", () => {
                for (const weapon of WEAPONS) {
                    const samples = standingPower(weapon, mode);
                    const steps = samples.slice(1).map((s, i) => s.grip.distanceTo(samples[i].grip));
                    const turns = samples.slice(1).map((s, i) => s.quat.angleTo(samples[i].quat));
                    // At 240 updates a second: never more than a few centimetres or about 15°.
                    expect(Math.max(...steps), weapon.name).toBeLessThan(0.05);
                    expect(Math.max(...turns), weapon.name).toBeLessThan(0.26);
                    for (let i = 1; i < steps.length - 1; i++) {
                        // A jump: one update moving the hand far more than the updates around it.
                        const around = Math.max(steps[i - 1], steps[i + 1], 0.004);
                        expect(steps[i], `${weapon.name} at ${samples[i + 1].t.toFixed(3)}s`).toBeLessThan(2.5 * around);
                    }
                    // Done: the swing is over and the weapon has settled back at the guard.
                    const end = samples.at(-1)!;
                    expect(end.move, weapon.name).toBeUndefined();
                    expect(end.grip.distanceTo(samples.at(-2)!.grip), weapon.name).toBeLessThan(1e-4);
                }
            });

            it("keeps the hand off the eye and never round behind the body", () => {
                for (const weapon of WEAPONS) {
                    for (const s of standingPower(weapon, mode)) {
                        const at = `${weapon.name} at ${s.t.toFixed(3)}s`;
                        // +z is back from the eyes; the shoulders are about 0.17 behind them.
                        if (mode === "first") {
                            expect(s.grip.z, at).toBeLessThan(-0.1);
                        } else {
                            // Drawn back over its own (right) shoulder for the slash, but the
                            // backhand's wind-up stays at the front of the left side of the chest.
                            expect(s.grip.z, at).toBeLessThan(0.25);
                            if (s.grip.x < 0) expect(s.grip.z, at).toBeLessThan(0.1);
                        }
                    }
                }
            });
        });
    }
});
