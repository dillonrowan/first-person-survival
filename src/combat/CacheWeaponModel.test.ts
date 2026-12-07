import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { cacheWeaponFamily } from "../world/CacheWeaponFormat";
import { cacheWeaponOrientation, shaftLean } from "./CacheWeaponModel";
import { cacheWeaponDef, weaponById } from "./weapons";

describe("cache weapons", () => {
    it("picks the family from the name", () => {
        expect(cacheWeaponFamily("Dragon dagger(p++)")).toBe("daggers");
        expect(cacheWeaponFamily("Staff of air")).toBe("staff");
        expect(cacheWeaponFamily("Magic shortbow")).toBe("bow");
        expect(cacheWeaponFamily("Rune crossbow")).toBe("crossbow");
        expect(cacheWeaponFamily("Abyssal whip")).toBe("sword");
        expect(cacheWeaponFamily("Granite maul")).toBe("sword");
    });

    it("fights like its family's weapon, with its own id and name", () => {
        const def = cacheWeaponDef({ id: "cache-4151", name: "Abyssal whip", family: "sword" });
        expect(def).toEqual({ ...weaponById("sword"), id: "cache-4151", name: "Abyssal whip" });
        expect(cacheWeaponDef({ id: "cache-861", name: "Magic shortbow", family: "bow" }).family).toBe("bow");
    });

    it("turns the blade to +Y and the model's down (its cutting edge) to +Z", () => {
        // RS -z is three.js +z: a blade held forward from the grip, as worn models are.
        const q = cacheWeaponOrientation({ blade: [0, 0, -116], family: "sword" });
        const blade = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
        const down = new THREE.Vector3(0, -1, 0).applyQuaternion(q);
        expect(blade.distanceTo(new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-6);
        expect(down.distanceTo(new THREE.Vector3(0, 0, 1))).toBeLessThan(1e-6);
    });

    it("turns a bow's curve (the model's up) to +Z, toward the archer", () => {
        const q = cacheWeaponOrientation({ blade: [0, 0, -116], family: "bow" });
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
        expect(up.distanceTo(new THREE.Vector3(0, 0, 1))).toBeLessThan(1e-6);
    });

    it("handles a blade hanging straight down", () => {
        const q = cacheWeaponOrientation({ blade: [0, 95, 0], family: "sword" });
        const blade = new THREE.Vector3(0, -1, 0).applyQuaternion(q);
        expect(blade.distanceTo(new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-6);
    });
});

describe("shaftLean", () => {
    /** Points along a line from the butt up `length`, leaning `lean` radians towards +Z, `width` thick front to back. */
    const rod = (from: number, length: number, lean: number, width: number) => {
        const points: THREE.Vector3[] = [];
        for (let y = from; y <= from + length; y += 0.005) {
            const z = Math.tan(lean) * y;
            points.push(new THREE.Vector3(0, y, z - width / 2), new THREE.Vector3(0, y, z + width / 2));
        }
        return points;
    };

    it("finds how far an axe's haft leans, not where its head's corner is", () => {
        const lean = 0.3;
        // Haft from below the grip to the head, the head wide and off to the edge side at the top.
        const head = rod(0.3, 0.1, lean, 0.04).map((p) => p.setZ(p.z + 0.12));
        const points = [...rod(-0.1, 0.4, lean, 0.03), ...head, ...rod(0.3, 0.1, lean, 0.25)];
        expect(shaftLean(points)).toBeCloseTo(lean, 1);
    });

    it("leaves a sword alone: its hilt stops at the guard", () => {
        // Short thin hilt, then a wide blade curving away.
        const hilt = rod(-0.1, 0.15, 0.4, 0.03);
        const blade: THREE.Vector3[] = [];
        for (let y = 0.05; y <= 0.8; y += 0.005) blade.push(new THREE.Vector3(0, y, 0.2 * y * y - 0.04), new THREE.Vector3(0, y, 0.2 * y * y + 0.06));
        expect(shaftLean([...hilt, ...blade])).toBe(0);
    });
});
