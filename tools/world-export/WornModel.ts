import { ObjType } from "./rs/config/objtype/ObjType";
import { ModelData } from "./rs/model/ModelData";
import { createWorldLoaders } from "./WorldLoaders";

/** The models the client merges into a player for this item. */
export function wornModel(obj: ObjType, loaders: ReturnType<typeof createWorldLoaders>): ModelData | undefined {
    const parts: ModelData[] = [];
    for (const id of [obj.maleModel0, obj.maleModel1, obj.maleModel2]) {
        const model = id !== -1 ? loaders.modelLoader.getModel(id) : undefined;
        if (model) parts.push(model);
    }
    if (parts.length === 0) return undefined;
    const model = ModelData.merge(parts, parts.length);
    if (obj.maleOffset !== 0) model.translate(0, obj.maleOffset, 0);
    obj.recolorFrom?.forEach((from, i) => model.recolor(from, obj.recolorTo![i]));
    obj.retextureFrom?.forEach((from, i) => model.retexture(from, obj.retextureTo![i]));
    return model;
}
