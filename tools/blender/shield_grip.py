"""Measures the left-hand grip of worn shield models in Blender and checks the shield up rule.

Run inside Blender with WORN_SOURCE (JSON from tools/blender/export_worn.ts) and REPO set. Works in a
new scene, ShieldGrip. Sets `result` (best grip, score and per-shield distances, each shield's face and
up) and renders shield_frames.png next to WORN_SOURCE.
"""
import json
import math
import os

import bpy
import numpy as np
from mathutils import Vector

SOURCE = globals()['WORN_SOURCE']
OUT_DIR = os.path.dirname(SOURCE)
SCIMITAR = 1333
RIGHT_GRIP = (-32, -95, -4)
LEFT_GUESS = (32, -95, -4)
U = 128.0
UP_PRIMARY = np.array([0.0, -1.0, 0.0])  # rule R1; the fallback is RS forward
UP_FALLBACK = np.array([0.0, 0.0, -1.0])


def bl(p):
    """RS units (x, y down, z) to Blender axes in tiles, as export_item.ts."""
    return Vector((p[0] / U, p[2] / U, -p[1] / U))


items = json.load(open(SOURCE))['items']

old = bpy.data.scenes.get('ShieldGrip')
if old:
    for o in list(old.collection.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    scene = old
else:
    scene = bpy.data.scenes.new('ShieldGrip')
bpy.context.window.scene = scene


def material(name, rgba):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.diffuse_color = rgba
    return m


GREY = material('sg_grey', (0.55, 0.55, 0.6, 1))
RED = material('sg_red', (0.9, 0.1, 0.1, 1))
GREEN = material('sg_green', (0.1, 0.8, 0.15, 1))
BLUE = material('sg_blue', (0.1, 0.2, 0.9, 1))


def mesh_object(name, verts, faces, mat):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.materials.append(mat)
    o = bpy.data.objects.new(name, me)
    scene.collection.objects.link(o)
    return o


objects = {}
for item in items:
    rs = item['rs']
    verts = [bl(rs[i:i + 3]) for i in range(0, len(rs), 3)]
    f = item['faces']
    faces = [(f[i], f[i + 1], f[i + 2]) for i in range(0, len(f), 3) if len({f[i], f[i + 1], f[i + 2]}) == 3]
    objects[item['id']] = mesh_object('%d_%s' % (item['id'], item['name']), verts, faces, GREY)
bpy.context.view_layer.update()
shields = [i for i in items if i['id'] != SCIMITAR]


def distances(point):
    """RS-unit distance from an RS point to each shield's surface."""
    target = bl(point)
    out = {}
    for item in shields:
        ok, loc, _n, _i = objects[item['id']].closest_point_on_mesh(target)
        out[item['id']] = (loc - target).length * U if ok else 1e9
    return out


def search(centre, span, step):
    best = None
    rng = range(-span, span + 1, step)
    for dx in rng:
        for dy in rng:
            for dz in rng:
                p = (centre[0] + dx, centre[1] + dy, centre[2] + dz)
                score = max(distances(p).values())
                if best is None or score < best[0]:
                    best = (score, p)
    return best


coarse = search(LEFT_GUESS, 24, 4)
score, grip = search(coarse[1], 4, 1)
grip = tuple(int(round(c)) for c in grip)
each = distances(grip)


def empty(name, at, kind='PLAIN_AXES', size=0.1):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = kind
    e.empty_display_size = size
    e.location = at
    scene.collection.objects.link(e)
    return e


empty('left_grip', bl(grip))
empty('right_grip', bl(RIGHT_GRIP))


def frame(item):
    """The same math as tools/world-export/ShieldFrame.ts."""
    p = np.array(item['rs'], dtype=float).reshape(-1, 3)
    c = p.mean(axis=0)
    d = p - c
    values, vectors = np.linalg.eigh(d.T @ d / len(p))
    face = vectors[:, 0] / np.linalg.norm(vectors[:, 0])
    to_centre = np.dot(c - np.array(grip), face)
    if (to_centre < 0) if abs(to_centre) > 2 else (face[0] < 0):
        face = -face
    up = UP_PRIMARY - face * np.dot(UP_PRIMARY, face)
    if np.linalg.norm(up) < 0.3:
        up = UP_FALLBACK - face * np.dot(UP_FALLBACK, face)
    return face, up / np.linalg.norm(up)


def arrow(name, start, direction_bl, mat, length=0.5):
    """A thin arrow mesh (empties do not render in Workbench)."""
    d = direction_bl.normalized()
    side = d.orthogonal().normalized() * 0.012
    side2 = d.cross(side).normalized() * 0.012
    end = start + d * length * 0.8
    tip = start + d * length
    verts = [start + side, start + side2, start - side, start - side2,
             end + side, end + side2, end - side, end - side2,
             end + side * 4, end + side2 * 4, end - side * 4, end - side2 * 4, tip]
    faces = []
    for k in range(4):
        j = (k + 1) % 4
        faces.append((k, j, j + 4, k + 4))
        faces.append((8 + k, 8 + j, 12))
    return mesh_object(name, verts, faces, mat)


frames = {}
per_row = 6
for n, item in enumerate(shields):
    face, up = frame(item)
    frames[item['id']] = {'name': item['name'], 'face': [round(float(v), 3) for v in face], 'up': [round(float(v), 3) for v in up]}
    offset = Vector((0, 1.5 * (n % per_row), -1.5 * (n // per_row)))
    o = objects[item['id']]
    o.location = offset
    at = bl(grip) + offset
    # The arrows are pushed towards the camera (+X) so the plate does not hide them.
    front = at + Vector((0.6, 0, 0))
    arrow('%d_face' % item['id'], at, Vector((face[0], face[2], -face[1])), RED)
    arrow('%d_up' % item['id'], front, Vector((up[0], up[2], -up[1])), GREEN)
    dot_ = mesh_object('%d_grip' % item['id'], [front + Vector((0, y, z)) for y, z in ((-0.03, -0.03), (0.03, -0.03), (0.03, 0.03), (-0.03, 0.03))], [(0, 1, 2, 3)], BLUE)
    label = bpy.data.curves.new('%d_label' % item['id'], 'FONT')
    label.body = item['name']
    label.size = 0.1
    label.align_x = 'CENTER'
    text = bpy.data.objects.new('%d_label' % item['id'], label)
    text.location = at + Vector((0.5, 0, -0.65))
    text.rotation_euler = (math.pi / 2, 0, math.pi / 2)
    scene.collection.objects.link(text)
for item in items:
    if item['id'] == SCIMITAR:
        objects[item['id']].hide_render = True
        objects[item['id']].hide_viewport = True

rows = (len(shields) + per_row - 1) // per_row
cam_data = bpy.data.cameras.new('ShieldCam')
cam_data.type = 'ORTHO'
cam_data.ortho_scale = 1.5 * per_row
cam = bpy.data.objects.new('ShieldCam', cam_data)
centre_y = 1.5 * (per_row - 1) / 2 + bl(grip).y
centre_z = bl(grip).z - 1.5 * (rows - 1) / 2 - 0.05
cam.location = (12, centre_y, centre_z)
cam.rotation_euler = (math.pi / 2, 0, math.pi / 2)
scene.collection.objects.link(cam)
scene.camera = cam
scene.render.engine = 'BLENDER_WORKBENCH'
scene.display.shading.light = 'STUDIO'
scene.display.shading.color_type = 'MATERIAL'
scene.display.shading.show_object_outline = True
scene.render.resolution_x = 1600
scene.render.resolution_y = int(1600 * 1.5 * rows / (1.5 * per_row))
scene.render.filepath = os.path.join(OUT_DIR, 'shield_frames.png')
bpy.ops.render.render(write_still=True, scene=scene.name)

result = {
    'left_grip': list(grip),
    'score': round(float(score), 2),
    'distances': {str(k): round(float(v), 2) for k, v in each.items()},
    'frames': {str(k): v for k, v in frames.items()},
    'render': scene.render.filepath,
}
