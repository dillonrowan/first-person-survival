import { describe, expect, it } from "vitest";

import { shieldFrame } from "./ShieldFrame";

type Vec = [number, number, number];
const GRIP: Vec = [32, -95, -4];

/** A grid of points spanning a 60 (z) by 80 (y) plate in the plane x = 40, centred on (40, -100, 0). */
function plate(map: (y: number, z: number) => Vec = (y, z) => [40, -100 + y, z]): Vec[] {
    const points: Vec[] = [];
    for (let y = -40; y <= 40; y += 10) for (let z = -30; z <= 30; z += 10) points.push(map(y, z));
    return points;
}

describe("shield frame", () => {
    it("faces out of the plate, away from the grip, with up towards RS up", () => {
        expect(shieldFrame(plate(), GRIP)).toEqual({ face: [1, 0, 0], up: [0, -1, 0] });
    });

    it("still faces outwards when the plate is tilted", () => {
        const angle = (15 * Math.PI) / 180;
        const tilted = plate((y, z) => [40 - y * Math.sin(angle), -100 + y * Math.cos(angle), z]);

        expect(shieldFrame(tilted, GRIP).face[0]).toBeGreaterThan(0.95);
    });

    it("uses RS forward for up when the plate lies flat", () => {
        const flat: Vec[] = [];
        for (let x = -30; x <= 30; x += 10) for (let z = -40; z <= 40; z += 10) flat.push([32 + x, -80, -4 + z]);

        expect(shieldFrame(flat, GRIP).up).toEqual([0, 0, -1]);
    });
});
