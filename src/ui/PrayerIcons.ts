import type { PrayerId } from "../combat/Prayers";

/** public/ui/prayers.json: where each prayer's icon sits in prayers.png (npm run export-prayer-icons). */
export type PrayerIconAtlas = {
    image: string;
    /** Square cell of each icon, pixels. */
    cell: number;
    icons: Record<PrayerId, { x: number; y: number }>;
};
