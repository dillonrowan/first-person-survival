/** An altar a player can pray at, from the cache (npm run find-prayer-altars writes prayer-altars.json). */
export type PrayerAltar = {
    id: number;
    name: string;
    /** "Pray-at" or "Pray". */
    action: string;
    x: number;
    y: number;
    plane: number;
    sizeX: number;
    sizeY: number;
};
