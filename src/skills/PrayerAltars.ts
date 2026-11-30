import * as THREE from "three";

import type { SkillLocInstance } from "../world/SkillLocs";
import type { SkillContext } from "./SkillContext";
import type { PrayerAltar } from "./PrayerAltarFormat";
import ALTARS from "./prayer-altars.json";

export type { PrayerAltar };

/**
 * Altars recharge prayer points [OSRS Wiki: Prayer, "Recharging points"]. The map export has no
 * interactive kind for them, so each becomes a game-placed target over its drawn scenery, as the
 * runecraft ruins do.
 */
export class PrayerAltars {
    private readonly placed = new Set<SkillLocInstance>();

    constructor(
        private readonly ctx: SkillContext,
        altars: readonly PrayerAltar[] = ALTARS as PrayerAltar[],
    ) {
        for (const a of altars) {
            const loc = { id: a.id, name: a.name, actions: [a.action], plane: a.plane, tileX: a.x, tileY: a.y, sizeX: a.sizeX, sizeY: a.sizeY, height: 1.2 };
            this.placed.add(ctx.skillLocs.addRuntime(loc, new THREE.Group()));
        }
    }

    /** "Pray-at" on an altar: prayer points back to full. True when `instance` is an altar. */
    locAction(instance: SkillLocInstance): boolean {
        if (!this.placed.has(instance)) return false;
        const recharged = this.ctx.rechargePrayer?.() ?? false;
        this.ctx.log(recharged ? "You recharge your Prayer points." : "You already have full Prayer points.");
        return true;
    }
}
