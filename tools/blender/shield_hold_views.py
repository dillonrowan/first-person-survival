"""Renders shield holds as the game's third-person camera sees them, one tile per case, in a montage.

Run inside Blender with HOLD_SOURCE (JSON from tools/blender/export_shield_hold.ts) and OUT_DIR set;
optionally IDS (cache ids to show; default all in the file), POSES (default relaxed, guard, block),
VIEW ("game": 1.5 tiles behind the eyes and 0.3 above, looking at them, as CameraRig's first notch;
"front"; "left"; "closeup": behind the left shoulder, close to the arm) and NAME (the output file name).
PER_ROW (shields side by side in a row, default 1), PAGE (shields a page, default all) and TILE (pixels,
default 360) lay out the whole catalogue in pages: NAME gets _<page> before .png when there is more than
one. Works in a new scene, ShieldHoldViews. Sets `result` to the montage paths.
"""
import json
import math
import os

import bpy
import numpy as np
from mathutils import Matrix, Vector

SOURCE = globals()['HOLD_SOURCE']
OUT_DIR = globals()['OUT_DIR']
IDS = globals().get('IDS')
POSES = globals().get('POSES') or ['relaxed', 'guard', 'block']
VIEW = globals().get('VIEW') or 'game'
NAME = globals().get('NAME') or 'shield_hold_%s.png' % VIEW
TILE = globals().get('TILE') or 360
PER_ROW = globals().get('PER_ROW') or 1
FOV = math.radians(70)

cases = [c for c in json.load(open(SOURCE))['cases'] if (IDS is None or c['id'] in IDS) and c['pose'] in POSES]
order = []
for c in cases:
    if c['id'] not in order:
        order.append(c['id'])

scene = bpy.data.scenes.get('ShieldHoldViews') or bpy.data.scenes.new('ShieldHoldViews')
for o in list(scene.collection.objects):
    bpy.data.objects.remove(o, do_unlink=True)
if bpy.context.window:
    bpy.context.window.scene = scene
world = bpy.data.worlds.get('ShieldHoldWorld') or bpy.data.worlds.new('ShieldHoldWorld')
world.color = (0.62, 0.64, 0.68)
scene.world = world
scene.render.engine = 'BLENDER_WORKBENCH'
scene.display.shading.light = 'STUDIO'
scene.display.shading.color_type = 'MATERIAL'
scene.display.shading.show_object_outline = True
scene.render.resolution_x = TILE
scene.render.resolution_y = TILE
scene.render.image_settings.file_format = 'PNG'


def material(rgb):
    key = 'sh_%d_%d_%d' % tuple(rgb)
    m = bpy.data.materials.get(key) or bpy.data.materials.new(key)
    m.diffuse_color = (rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, 1)
    return m


def to_blender(v):
    return Vector((v[0], -v[2], v[1]))


def mesh_object(name, data):
    v = data['verts']
    verts = [to_blender(v[i:i + 3]) for i in range(0, len(v), 3)]
    f = data['faces']
    keep = [k for k in range(0, len(f), 3) if len({f[k], f[k + 1], f[k + 2]}) == 3]
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], [(f[k], f[k + 1], f[k + 2]) for k in keep])
    me.update()
    slots = {}
    for poly, k in zip(me.polygons, keep):
        rgb = tuple(data['cols'][k:k + 3])
        if rgb not in slots:
            me.materials.append(material(rgb))
            slots[rgb] = len(me.materials) - 1
        poly.material_index = slots[rgb]
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    return o


# Ground: a flat plane at the feet.
ground = bpy.data.meshes.new('ground')
ground.from_pydata([(-3, -3, 0), (3, -3, 0), (3, 3, 0), (-3, 3, 0)], [], [(0, 1, 2, 3)])
ground.materials.append(material((96, 120, 70)))
scene.collection.objects.link(bpy.data.objects.new('ground', ground))

cam_data = bpy.data.cameras.new('ShieldHoldViewCam')
cam_data.sensor_fit = 'VERTICAL'
cam_data.angle_y = FOV
cam = bpy.data.objects.new('ShieldHoldViewCam', cam_data)
scene.collection.objects.link(cam)
scene.camera = cam


def place_camera(eye, shoulder, view_yaw=0.0):
    # The body faces +Y here; behind is -Y. The game camera sits behind the view, which the player may
    # have turned from the body (view_yaw, + to the left: about +Z here too).
    if VIEW == 'game':
        at = eye
        cam.location = eye + Matrix.Rotation(view_yaw, 3, 'Z') @ Vector((0, -1.5, 0.3))
        cam_data.type = 'PERSP'
    elif VIEW == 'closeup':
        at = shoulder + Vector((0, 0.15, -0.25))
        cam.location = shoulder + Vector((-0.5, -0.75, 0.25))
        cam_data.type = 'PERSP'
    elif VIEW == 'front':
        at = eye + Vector((0, 0, -0.5))
        cam.location = at + Vector((0, 4, 0))
        cam_data.type = 'ORTHO'
        cam_data.ortho_scale = 2.0
    else:  # left: from the body's left (-X)
        at = eye + Vector((0, 0, -0.5))
        cam.location = at + Vector((-4, 0, 0))
        cam_data.type = 'ORTHO'
        cam_data.ortho_scale = 2.0
    cam.rotation_euler = (at - cam.location).to_track_quat('-Z', 'Y').to_euler()


cols = len(POSES) * PER_ROW
PAGE = globals().get('PAGE') or len(order)
pages = [order[i:i + PAGE] for i in range(0, len(order), PAGE)]
tmp = os.path.join(OUT_DIR, '_tile.png')
paths = []
for number, page in enumerate(pages):
    rows = (len(page) + PER_ROW - 1) // PER_ROW
    sheet = np.ones((rows * TILE, cols * TILE, 4), dtype=np.float32)
    for c in cases:
        if c['id'] not in page:
            continue
        body = mesh_object('body', c['body'])
        shield = mesh_object('shield', c['shield'])
        place_camera(to_blender(c['eye']), to_blender(c['shoulder']), c.get('viewYaw', 0.0))
        scene.render.filepath = tmp
        bpy.ops.render.render(write_still=True, scene=scene.name)
        img = bpy.data.images.load(tmp, check_existing=False)
        px = np.array(img.pixels[:], dtype=np.float32).reshape(TILE, TILE, 4)
        bpy.data.images.remove(img)
        index = page.index(c['id'])
        r = index // PER_ROW
        k = (index % PER_ROW) * len(POSES) + POSES.index(c['pose'])
        # Image rows run bottom-up; the page's first shield goes at the top.
        sheet[(rows - 1 - r) * TILE:(rows - r) * TILE, k * TILE:(k + 1) * TILE] = px
        for o in (body, shield):
            me = o.data
            bpy.data.objects.remove(o, do_unlink=True)
            bpy.data.meshes.remove(me)
    name = NAME if len(pages) == 1 else NAME.replace('.png', '_%d.png' % number)
    out = bpy.data.images.new('ShieldHoldMontage', cols * TILE, rows * TILE, alpha=True)
    out.pixels = sheet.ravel()
    out.filepath_raw = os.path.join(OUT_DIR, name)
    out.file_format = 'PNG'
    out.save()
    bpy.data.images.remove(out)
    paths.append(os.path.join(OUT_DIR, name))
if os.path.exists(tmp):
    os.remove(tmp)
result = {'montages': paths, 'pages': [[str(i) for i in page] for page in pages], 'cols': POSES}
