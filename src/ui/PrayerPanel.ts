import { PRAYERS, type PlayerPrayers, type PrayerDef, type PrayerId, secondsPerPoint } from "../combat/Prayers";
import type { PlayerSkills } from "../combat/Skills";
import type { PrayerIconAtlas } from "./PrayerIcons";

/** What the prayer tab shows of one prayer; the panel renders from this alone. */
export type PrayerRow = {
    id: PrayerId;
    name: string;
    level: number;
    /** "+20% Attack, +23% Strength, +25% Defence" */
    effect: string;
    locked: boolean;
    on: boolean;
    quick: boolean;
};

const pct = (f: number | undefined, what: string) => (f ? `+${Math.round(f * 100)}% ${what}` : "");

/** The prayer's effect in a few words. [wiki: Prayer, "Prayers list"] */
export function effectText(p: PrayerDef): string {
    if (p.protect) return `Blocks ${p.protect === "ranged" ? "ranged" : p.protect} attacks from monsters`;
    const ranged =
        p.rangedAttack !== undefined && p.rangedAttack === p.rangedStrength
            ? pct(p.rangedAttack, "Ranged")
            : [pct(p.rangedAttack, "Ranged attack"), pct(p.rangedStrength, "Ranged strength")].filter(Boolean).join(", ");
    const parts = [
        pct(p.attack, "Attack"),
        pct(p.strength, "Strength"),
        ranged,
        pct(p.magic, "Magic"),
        p.magicDamage ? `+${p.magicDamage}% magic damage` : "",
        pct(p.defence, "Defence"),
    ].filter(Boolean);
    if (parts.length > 0) return parts.join(", ");
    switch (p.id) {
        case "rapidRestore":
            return "Lowered stats come back twice as fast";
        case "rapidHeal":
            return "Hitpoints come back twice as fast";
        case "protectItem":
            return "Keep one more item on death (nothing is lost on death here)";
        case "retribution":
            return "On death, hurts monsters next to you";
        case "redemption":
            return "Below 10% health, heals a quarter of your Prayer level";
        case "smite":
            return "Drains an opponent's prayer (no monster uses prayer)";
        case "preserve":
            return "Boosts last 50% longer";
        default:
            return "";
    }
}

export function prayerRows(prayers: PlayerPrayers, skills: Pick<PlayerSkills, "level">): PrayerRow[] {
    const quick = prayers.quickPrayers;
    return PRAYERS.map((p) => ({
        id: p.id,
        name: p.name,
        level: p.level,
        effect: effectText(p),
        locked: skills.level("prayer") < p.level || (p.defenceLevel !== undefined && skills.level("defence") < p.defenceLevel),
        on: prayers.isOn(p.id),
        quick: quick.includes(p.id),
    }));
}

/**
 * The prayer tab: the 29 prayers as OSRS icons. Left click switches one on or off, right click adds
 * it to or takes it from the quick prayers (key 4). The heading shows the prayer points and how fast
 * they drain.
 */
export class PrayerPanel {
    private atlas: PrayerIconAtlas | undefined;

    constructor(
        private readonly element: HTMLElement,
        private readonly prayers: PlayerPrayers,
        private readonly skills: PlayerSkills,
        private readonly baseUrl: string,
    ) {
        fetch(`${baseUrl}ui/prayers.json`)
            .then((r) => (r.ok ? (r.json() as Promise<PrayerIconAtlas>) : undefined))
            .then((atlas) => {
                this.atlas = atlas;
                this.refresh();
            })
            .catch(() => undefined);
        this.refresh();
    }

    refresh(): void {
        const points = this.prayers.points;
        const drain = this.prayers.drainEffect;
        const bonus = this.prayers.prayerBonus();
        const heading = document.createElement("div");
        heading.className = "prayer-heading";
        const lasts = drain > 0 ? ` · 1 point per ${secondsPerPoint(drain, bonus).toFixed(1)} s` : "";
        heading.textContent = `Prayer ${points} / ${this.skills.level("prayer")}${lasts} · Prayer bonus ${bonus >= 0 ? "+" : ""}${bonus}`;
        const grid = document.createElement("div");
        grid.className = "prayer-grid";
        for (const row of prayerRows(this.prayers, this.skills)) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = `prayer-icon${row.locked ? " locked" : ""}${row.on ? " on" : ""}${row.quick ? " quick" : ""}`;
            button.title = `${row.name} (level ${row.level})\n${row.effect}${row.quick ? "\nIn your quick prayers" : ""}`;
            const icon = this.atlas?.icons[row.id];
            if (icon && this.atlas) {
                const img = document.createElement("i");
                img.style.backgroundImage = `url(${this.baseUrl}ui/${this.atlas.image})`;
                img.style.backgroundPosition = `-${icon.x}px -${icon.y}px`;
                img.style.width = img.style.height = `${this.atlas.cell}px`;
                button.append(img);
            } else {
                button.textContent = row.name.split(" ").map((w) => w[0]).join("");
            }
            button.addEventListener("click", () => {
                this.prayers.toggle(row.id);
                this.refresh();
            });
            button.addEventListener("contextmenu", (e) => {
                e.preventDefault();
                this.prayers.toggleQuick(row.id);
                this.refresh();
            });
            grid.append(button);
        }
        const quick = document.createElement("button");
        quick.type = "button";
        quick.className = `prayer-quick${this.prayers.quickOn ? " on" : ""}`;
        const names = this.prayers.quickPrayers.map((id) => PRAYERS.find((p) => p.id === id)!.name);
        quick.textContent = `Quick prayers [4]: ${names.join(", ") || "none (right click a prayer)"}`;
        quick.addEventListener("click", () => {
            this.prayers.toggleQuickPrayers();
            this.refresh();
        });
        const keys = document.createElement("small");
        keys.className = "prayer-keys";
        keys.textContent = "Keys while playing: 1 Protect from Magic · 2 Missiles · 3 Melee · 4 quick prayers · P this tab";
        this.element.replaceChildren(heading, grid, quick, keys);
    }
}
