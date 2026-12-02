"""Render cache shields in the exported grip/up/face contract.

Run inside Blender with CONTRACT_SOURCE (the directory containing contract_<id>.json files) and
REPO set. Writes shield_contract_front.png and shield_contract_side.png beside those JSON files.
"""
import json
import os

import bpy
from mathutils import Matrix, Vector

SOURCE_DIR = globals()["CONTRACT_SOURCE"]
REPO = globals()["REPO"]
IDS = [1171, 1189, 1201, 1540, 6524, 11283, 12817, 23991, 21000]
manifest = json.load(open(os.path.join(REPO, "public", "world", "cache-shields.json")))
by_id = {entry["cacheId"]: entry for entry in manifest}

old = bpy.data.scenes.get("ShieldContract")
if old:
    for obj in list(old.collection.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    scene = old
else:
    scene = bpy.data.scenes.new("ShieldContract")
bpy.context.window.scene = scene


def rs_vector(value):
    """Convert RS axes (x east, y down, z north) to Blender axes in tiles."""
    return Vector((value[0] / 128, value[2] / 128, -value[1] / 128))


def material_for(rgb):
    color = tuple(component / 255 for component in rgb) + (1,)
    key = "shield_" + "_".join(str(component) for component in rgb)
    material = bpy.data.materials.get(key) or bpy.data.materials.new(key)
    material.diffuse_color = color
    return material


def model_object(name, data, info, offset):
    grip = rs_vector(info["grip"])
    face = rs_vector(info["face"]).normalized()
    up = rs_vector(info["up"]).normalized()
    side = up.cross(face).normalized()
    source_basis = Matrix((side, up, face)).transposed()
    target_basis = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0))).transposed()
    rotation = target_basis @ source_basis.transposed()

    vertices = data["base"]
    points = []
    for i in range(0, len(vertices), 3):
        points.append(rotation @ (Vector(vertices[i : i + 3]) - grip) + offset)

    mesh = bpy.data.meshes.new(name)
    faces = []
    colors = []
    for source in data["meshes"]:
        indices = source["indices"]
        face_colors = source["colors"]
        for i in range(0, len(indices), 3):
            faces.append((indices[i], indices[i + 1], indices[i + 2]))
            colors.append(tuple(face_colors[i : i + 3]))
    mesh.from_pydata(points, [], faces)
    mesh.update()
    slots = {}
    for polygon, rgb in zip(mesh.polygons, colors):
        if rgb not in slots:
            mesh.materials.append(material_for(rgb))
            slots[rgb] = len(mesh.materials) - 1
        polygon.material_index = slots[rgb]
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return obj, offset


def empty(name, at):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_type = "PLAIN_AXES"
    obj.empty_display_size = 0.1
    obj.location = at
    scene.collection.objects.link(obj)


def camera(name, location, target, scale, filepath):
    data = bpy.data.cameras.new(name)
    data.type = "ORTHO"
    data.ortho_scale = scale
    obj = bpy.data.objects.new(name, data)
    obj.location = location
    obj.rotation_euler = (Vector(target) - Vector(location)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(obj)
    scene.camera = obj
    scene.render.filepath = filepath


models = []
for index, cache_id in enumerate(IDS):
    if cache_id not in by_id:
        raise ValueError("Cache shield manifest has no item %s" % cache_id)
    info = by_id[cache_id]
    source = os.path.join(SOURCE_DIR, "contract_%s.json" % cache_id)
    with open(source, encoding="utf-8") as file:
        data = json.load(file)
    offset = Vector((index * 1.5, 0, 0))
    obj, grip = model_object("%s_%s" % (cache_id, info["name"]), data, info, offset)
    empty("%s_grip" % cache_id, grip)
    models.append((obj, info, index))

scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "MATERIAL"
scene.display.shading.show_object_outline = True
scene.render.resolution_x = 1800
scene.render.resolution_y = 600
scene.render.image_settings.file_format = "PNG"
scene.render.film_transparent = False

centre = (len(models) - 1) * 1.5 / 2
camera(
    "ShieldContractFront",
    (centre, -12, 1),
    (centre, 0, 0),
    len(models) * 1.5 + 1,
    os.path.join(SOURCE_DIR, "shield_contract_front.png"),
)
bpy.ops.render.render(write_still=True, scene=scene.name)

# Spread along +Y for the side render so every grip is visible from the +X camera.
for obj, _info, index in models:
    for vertex in obj.data.vertices:
        vertex.co.x -= index * 1.5
        vertex.co.y += index * 1.5
for obj in list(scene.objects):
    if obj.name.endswith("_grip"):
        index = int(obj.name.split("_", 1)[0])
        obj.location.x = 0
        obj.location.y = index * 1.5

centre = (len(models) - 1) * 1.5 / 2
camera(
    "ShieldContractSide",
    (12, centre, 1),
    (0, centre, 0),
    len(models) * 1.5 + 1,
    os.path.join(SOURCE_DIR, "shield_contract_side.png"),
)
bpy.ops.render.render(write_still=True, scene=scene.name)

result = {
    "ids": IDS,
    "front": os.path.join(SOURCE_DIR, "shield_contract_front.png"),
    "side": os.path.join(SOURCE_DIR, "shield_contract_side.png"),
}
