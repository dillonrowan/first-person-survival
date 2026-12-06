"""Checks how worn shields are held (the player's body and the game's own ShieldView, third person).

Run inside Blender with HOLD_SOURCE (JSON from tools/blender/export_shield_hold.ts), OUT_DIR and REPO
set. Works in a new scene, ShieldHold: three shields (rows) in the relaxed, guard and block poses
(columns), with the Guard of tools/blender/hit_reactions.blend at rest beside them for reference (it is
appended, the file is never changed). Renders shield_hold_front.png (from the front) and
shield_hold_left.png (from the body's left), and sets `result` with the measurements the pass criteria
read: body vertices showing through the plate's face (by bone, with the deepest), body/shield mesh
overlaps (all, and those of bones other than the left hand and forearm,
which hold the handle), how low the shield reaches, how far the plate is from upright, the forearm against the plate, the
carried face, the elbow's height and the shoulder slide.
"""
import json
import math
import os

import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SOURCE = globals()['HOLD_SOURCE']
OUT_DIR = globals()['OUT_DIR']
REPO = globals()['REPO']
# False: only measure (for the whole catalogue, export_shield_hold.ts ... all).
RENDER = globals().get('RENDER', True)
GAP = 1.5
POSES = ['relaxed', 'guard', 'block']

cases = json.load(open(SOURCE))['cases']
old = bpy.data.scenes.get('ShieldHold')
if old:
    for o in list(old.collection.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    scene = old
else:
    scene = bpy.data.scenes.new('ShieldHold')
if bpy.context.window:
    bpy.context.window.scene = scene
world = bpy.data.worlds.get('ShieldHoldWorld') or bpy.data.worlds.new('ShieldHoldWorld')
world.color = (0.62, 0.64, 0.68)
scene.world = world


def material(rgb):
    key = 'sh_%d_%d_%d' % tuple(rgb)
    m = bpy.data.materials.get(key) or bpy.data.materials.new(key)
    m.diffuse_color = (rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, 1)
    return m


def to_blender(v):
    """three.js axes (x right, y up, -z ahead) to Blender (the body then faces +Y)."""
    return Vector((v[0], -v[2], v[1]))


def mesh_object(name, data, offset):
    v = data['verts']
    verts = [to_blender(v[i:i + 3]) + offset for i in range(0, len(v), 3)]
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


def build(layout):
    for o in list(scene.collection.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    shield_ids = sorted({c['id'] for c in cases}, key=lambda i: [c['id'] for c in cases].index(i))
    objects = {}
    for c in cases:
        row = shield_ids.index(c['id'])
        col = POSES.index(c['pose'])
        # front: poses along +X; left: poses along +Y (seen from -X, the body's left)
        offset = Vector((col * GAP, 0, -row * 1.8)) if layout == 'front' else Vector((0, col * GAP, -row * 1.8))
        b = mesh_object('body_%d_%s' % (c['id'], c['pose']), c['body'], offset)
        s = mesh_object('shield_%d_%s' % (c['id'], c['pose']), c['shield'], offset)
        objects[(c['id'], c['pose'])] = (b, s)
    return objects, shield_ids


def append_guard(layout):
    path = os.path.join(REPO, 'tools', 'blender', 'hit_reactions.blend')
    with bpy.data.libraries.load(path, link=False) as (src, dst):
        dst.objects = [n for n in ('Guard', 'GuardRig') if n in src.objects]
    rig = None
    for o in dst.objects:
        if o is None:
            continue
        scene.collection.objects.link(o)
        if o.name.startswith('GuardRig'):
            rig = o
    for o in dst.objects:
        if o is not None and o.parent is None:
            # The Guard faces -Y; the players face +Y. Left of the grid.
            o.rotation_euler = (0, 0, math.pi)
            o.location = (-1.5, 0, 0) if layout == 'front' else (0, -1.5, 0)
    if rig:
        if rig.animation_data:
            rig.animation_data.action = None
        for pb in rig.pose.bones:
            pb.rotation_mode = 'XYZ'
            pb.rotation_euler = (0, 0, 0)
            pb.location = (0, 0, 0)


def render(layout, name):
    objects, shield_ids = build(layout)
    append_guard(layout)
    bpy.context.view_layer.update()
    cam_data = bpy.data.cameras.new('ShieldHoldCam')
    cam_data.type = 'ORTHO'
    rows = len(shield_ids)
    cam_data.ortho_scale = max(4 * GAP, rows * 1.8) + 0.4
    cam = bpy.data.objects.new('ShieldHoldCam', cam_data)
    mid_z = 0.7 - (rows - 1) * 1.8 / 2
    if layout == 'front':
        cam.location = (GAP * 0.5, 10, mid_z)  # in front of the faces, looking back along -Y
        cam.rotation_euler = (math.pi / 2, 0, math.pi)
    else:
        cam.location = (-10, GAP * 0.5, mid_z)  # at the body's left, looking along +X
        cam.rotation_euler = (math.pi / 2, 0, -math.pi / 2)
    scene.collection.objects.link(cam)
    scene.camera = cam
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'FLAT'
    scene.display.shading.color_type = 'MATERIAL'
    scene.render.resolution_x = 1800
    scene.render.resolution_y = int(1800 * max(1.0, rows * 1.8 / (4 * GAP)))
    scene.render.filepath = os.path.join(OUT_DIR, name)
    bpy.ops.render.render(write_still=True, scene=scene.name)
    return objects


renders = []
if RENDER:
    render('left', 'shield_hold_left.png')
    render('front', 'shield_hold_front.png')
    renders = [os.path.join(OUT_DIR, 'shield_hold_front.png'), os.path.join(OUT_DIR, 'shield_hold_left.png')]
for o in list(scene.collection.objects):
    bpy.data.objects.remove(o, do_unlink=True)


def tree(data):
    v = data['verts']
    f = data['faces']
    verts = [to_blender(v[i:i + 3]) for i in range(0, len(v), 3)]
    polys = [(f[k], f[k + 1], f[k + 2]) for k in range(0, len(f), 3) if len({f[k], f[k + 1], f[k + 2]}) == 3]
    return BVHTree.FromPolygons(verts, polys)


measurements = {}
for c in cases:
    key = '%d_%s' % (c['id'], c['pose'])
    tb = tree(c['body'])
    ts = tree(c['shield'])
    pairs = tb.overlap(ts)
    overlaps = len(pairs)
    # The fist sits in the handle and the forearm crosses the back of the plate: those may touch it.
    # Anything else (torso, legs, head, upper arm, the other arm) must not.
    bones = c['body'].get('bones')
    f = c['body']['faces']
    kept = [k // 3 for k in range(0, len(f), 3) if len({f[k], f[k + 1], f[k + 2]}) == 3]
    hits = {}
    if bones:
        for bi, _si in pairs:
            name = bones[kept[bi]]
            hits[name] = hits.get(name, 0) + 1
    body_hits = sum(n for name, n in hits.items() if name not in ('hand_l', 'forearm_l'))
    shield_low = min(c['shield']['verts'][1::3])
    # Showing through: a body vertex over the plate (the plate is behind it along -face) with nothing
    # in front of it along +face is outside the plate's face, in view. Contact behind the face is fine.
    n = to_blender(c['face']).normalized()
    owner = {}
    if bones:
        for t, k in enumerate(kept):
            for j in range(3):
                owner.setdefault(f[k * 3 + j], bones[k])
    pokes = {}
    bv = c['body']['verts']
    for i in range(len(bv) // 3):
        p = to_blender(bv[i * 3:i * 3 + 3])
        if ts.ray_cast(p + n * 1e-4, n, 2.0)[0] is not None:
            continue
        hit = ts.ray_cast(p, -n, 0.5)
        if hit[0] is None:
            continue
        name = owner.get(i, '?')
        count, deepest = pokes.get(name, (0, 0.0))
        pokes[name] = (count + 1, max(deepest, round(hit[3], 3)))
    up = Vector(c['up'])
    face = Vector(c['face'])
    elbow, fist, shoulder = Vector(c['elbow']), Vector(c['fist']), Vector(c['shoulder'])
    forearm = (fist - elbow).normalized()
    measurements[key] = {
        'overlaps': overlaps,
        'body_hits': body_hits,
        'pokes': pokes,
        'hits_by_bone': hits,
        'shield_lowest': round(shield_low, 3),
        'up_off_vertical_deg': round(math.degrees(math.acos(max(-1, min(1, up.y)))), 1),
        'forearm_dot_face': round(abs(forearm.dot(face)), 3),
        'face': [round(x, 3) for x in c['face']],
        'face_vs_left_deg': round(math.degrees(math.acos(max(-1, min(1, -face.x)))), 1),
        'elbow_below_shoulder': bool(elbow.y < shoulder.y),
        'elbow_above_fist': bool(elbow.y > fist.y),
        'slide': round(c['slide'], 3),
    }

result = {'cases': measurements, 'renders': renders}
