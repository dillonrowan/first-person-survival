"""Renders every exported shield in the game's contract frame, to check that each stands upright.

Run inside Blender with CONTRACTS (JSON from tools/blender/export_shield_contracts.ts) and OUT_DIR set.
Works in a new scene, ShieldUpGrid. The grip is a red square; the top edge, kite point down and emblem
should read upright. Writes shield_up_grid_<n>.png (48 shields a page) and sets `result` to the pages.
"""
import json
import os

import bpy
from mathutils import Vector

SOURCE = globals()['CONTRACTS']
OUT_DIR = globals()['OUT_DIR']
PER_ROW = 12
PER_PAGE = 48
GAP = 1.2

items = json.load(open(SOURCE))
old = bpy.data.scenes.get('ShieldUpGrid')
if old:
    for o in list(old.collection.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    scene = old
else:
    scene = bpy.data.scenes.new('ShieldUpGrid')
if bpy.context.window:
    bpy.context.window.scene = scene


def material(rgb):
    key = 'sug_%d_%d_%d' % tuple(rgb)
    m = bpy.data.materials.get(key) or bpy.data.materials.new(key)
    m.diffuse_color = (rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, 1)
    return m


RED = material((230, 30, 30))
BLACK = material((0, 0, 0))
world = bpy.data.worlds.get('ShieldUpGridWorld') or bpy.data.worlds.new('ShieldUpGridWorld')
world.color = (0.62, 0.64, 0.68)
scene.world = world


def three_to_blender(x, y, z):
    return Vector((x, -z, y))


pages = []
for page_start in range(0, len(items), PER_PAGE):
    for o in list(scene.collection.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    page = items[page_start:page_start + PER_PAGE]
    rows = (len(page) + PER_ROW - 1) // PER_ROW
    for n, item in enumerate(page):
        offset = Vector(((n % PER_ROW) * GAP, 0, -(n // PER_ROW) * GAP))
        v = item['verts']
        verts = [three_to_blender(v[i], v[i + 1], v[i + 2]) + offset for i in range(0, len(v), 3)]
        f = item['faces']
        keep = [k for k in range(0, len(f), 3) if len({f[k], f[k + 1], f[k + 2]}) == 3]
        me = bpy.data.meshes.new('s%d' % item['id'])
        me.from_pydata(verts, [], [(f[k], f[k + 1], f[k + 2]) for k in keep])
        me.update()
        slots = {}
        for poly, k in zip(me.polygons, keep):
            rgb = tuple(item['cols'][k:k + 3])
            if rgb not in slots:
                me.materials.append(material(rgb))
                slots[rgb] = len(me.materials) - 1
            poly.material_index = slots[rgb]
        scene.collection.objects.link(bpy.data.objects.new('%d_%s' % (item['id'], item['name']), me))
        grip = bpy.data.meshes.new('g%d' % item['id'])
        corners = [(-0.03, -0.03), (0.03, -0.03), (0.03, 0.03), (-0.03, 0.03)]
        grip.from_pydata([offset + Vector((x, -0.6, z)) for x, z in corners], [], [(0, 1, 2, 3)])
        grip.materials.append(RED)
        scene.collection.objects.link(bpy.data.objects.new('grip%d' % item['id'], grip))
        label = bpy.data.curves.new('l%d' % item['id'], 'FONT')
        label.body = '%d %s' % (item['id'], item['name'])
        label.size = 0.07
        label.align_x = 'CENTER'
        label.materials.append(BLACK)
        text = bpy.data.objects.new('l%d' % item['id'], label)
        text.location = offset + Vector((0, -0.7, -0.42))
        text.rotation_euler = (1.5708, 0, 0)
        scene.collection.objects.link(text)
    cam_data = bpy.data.cameras.new('ShieldUpCam')
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = PER_ROW * GAP
    cam = bpy.data.objects.new('ShieldUpCam', cam_data)
    cam.location = ((PER_ROW - 1) * GAP / 2, -10, -(rows - 1) * GAP / 2)
    cam.rotation_euler = (1.5708, 0, 0)
    scene.collection.objects.link(cam)
    scene.camera = cam
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'FLAT'
    scene.display.shading.color_type = 'MATERIAL'
    scene.render.resolution_x = 2400
    scene.render.resolution_y = int(2400 * rows / PER_ROW)
    scene.render.filepath = os.path.join(OUT_DIR, 'shield_up_grid_%d.png' % len(pages))
    bpy.ops.render.render(write_still=True, scene=scene.name)
    pages.append(scene.render.filepath)

result = {'pages': pages}
