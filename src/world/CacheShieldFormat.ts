// File format of the shields exported from the cache. Written by tools/world-export/export-cache-shields.ts,
// read by the game.
//
// public/world/
//   cache-shields.json           CacheShieldInfo[]: every shield-slot item that blocks (isBlockingShield), sorted by name
//   cache-shields/{cacheId}.bin  gzip-compressed NpcModelData (see NpcFormat) without clips: the item's worn
//                                model, lit like a player's, in RS units. Look-alike items share one file.

export type CacheShieldInfo = {
    id: string;
    /** Item (obj) id in the cache. */
    cacheId: number;
    name: string;
    /** Model file relative to public/world/. */
    file: string;
    /** Where the left hand closes on the model, RS units (x, y down, z): the base pose's left hand. */
    grip: [number, number, number];
    /** Unit vector, RS axes: out of the shield's outer face (towards an enemy when it is raised). */
    face: [number, number, number];
    /** Unit vector, RS axes, square to `face`: towards the shield's top edge. */
    up: [number, number, number];
};

/**
 * Off-hand items that are shields and so block: shields, kiteshields, square shields, spirit shields, wards,
 * bucklers, the Toktz-ket-xil, the rondache and the antler guard. Not defenders, books, tomes, lanterns or
 * other off-hand items (they are worn for their bonuses only). [design]
 */
export function isBlockingShield(name: string): boolean {
    return /shield|buckler|\bward\b|toktz-ket-xil|rondache|antler guard/i.test(name);
}
