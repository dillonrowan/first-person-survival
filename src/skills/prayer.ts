import { itemName, type SkillContext } from "./SkillContext";

/**
 * Prayer XP for burying bones and scattering demonic ashes [OSRS Wiki: Prayer training, the burying
 * column; Demonic ashes].
 */
export const BONE_XP: Readonly<Record<string, number>> = {
    Bones: 4.5,
    "Wolf bones": 4.5,
    "Burnt bones": 4.5,
    "Monkey bones": 5,
    "Bat bones": 5.3,
    "Big bones": 15,
    "Jogre bones": 15,
    "Zogre bones": 22.5,
    "Shaikahan bones": 25,
    "Babydragon bones": 30,
    "Wyrm bones": 50,
    "Strykewyrm bones": 60,
    "Dragon bones": 72,
    "Wyvern bones": 72,
    "Drake bones": 80,
    "Fayrg bones": 84,
    "Lava dragon bones": 85,
    "Raurg bones": 96,
    "Frost dragon bones": 100,
    "Hydra bones": 110,
    "Dagannoth bones": 125,
    "Ourg bones": 140,
    "Superior dragon bones": 150,
    "Fiendish ashes": 10,
    "Vile ashes": 25,
    "Malicious ashes": 65,
    "Abyssal ashes": 85,
    "Infernal ashes": 110,
};

/** Burying takes two game ticks; another bone waits until then [wiki: Bones]. */
export const BURY_SECONDS = 2 * 0.6;

/** Burying bones and scattering ashes for Prayer XP. */
export class Burying {
    private readyAt = 0;
    private now = 0;

    constructor(private readonly ctx: SkillContext) {}

    update(dt: number): void {
        this.now += dt;
    }

    /** "Bury" or "Scatter" on an inventory item; true when it is bones or ashes. */
    bury(slot: number, item: number): boolean {
        const name = itemName(this.ctx, item);
        const xp = BONE_XP[name];
        if (xp === undefined) return false;
        if (this.now < this.readyAt) return true;
        const stack = this.ctx.items.inventory.slots[slot];
        if (!stack || stack.id !== item) return true;
        this.ctx.items.removeItem(item, 1);
        this.ctx.gainXp("prayer", xp);
        this.readyAt = this.now + BURY_SECONDS;
        this.ctx.log(/ashes$/i.test(name) ? "You scatter the ashes." : "You bury the bones.");
        return true;
    }
}
