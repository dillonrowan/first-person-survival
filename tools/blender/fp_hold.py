"""Measures held items cutting into the player's body in first person (run inside Blender).

Set FP_SOURCE (JSON from tools/blender/export_fp_hold.ts) and OUT_DIR; RENDER (True, the default, or a
list of case keys) renders fp_<state>_<pitch>.png from the game's first-person camera and
side_<state>_<pitch>.png from the body's right. Works in a new scene, FpHold, and never saves. `result` maps each case ("guard -65") to, for the weapon and the shield: faces crossing the
torso and legs (arms excluded: they hold the items), and item vertices inside the body with the deepest
(tiles, by the nearest body face's normal).
"""
import json
import math
import os

import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

SOURCE = globals()['FP_SOURCE']
OUT_DIR = globals()['OUT_DIR']
RENDER = globals().get('RENDER', True)
# Body parts an item must not pass through; the arms hold the items and are left out.
TORSO = ('hips', 'spine', 'chest', 'neck', 'thigh', 'shin', 'foot')
# Deeper than this behind the nearest face counts as across the body, not inside it.
MAX_DEPTH = 0.2

cases = json.load(open(SOURCE))['cases']
scene = bpy.data.scenes.get('FpHold') or bpy.data.scenes.new('FpHold')
for o in list(scene.collection.objects):
    bpy.data.objects.remove(o, do_unlink=True)
if bpy.context.window:
    bpy.context.window.scene = scene
world = bpy.data.worlds.get('FpHoldWorld') or bpy.data.worlds.new('FpHoldWorld')
world.color = (0.55, 0.62, 0.72)
scene.world = world


def to_blender(x, y, z):
    """three.js (Y up, -Z ahead) to Blender (Z up)."""
    return Vector((x, -z, y))


AXES = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def build(name, mesh, keep=None):
    verts = [to_blender(*mesh['verts'][i:i + 3]) for i in range(0, len(mesh['verts']), 3)]
    faces = [tuple(mesh['faces'][i:i + 3]) for i in range(0, len(mesh['faces']), 3)]
    if keep is not None:
        faces = [f for k, f in enumerate(faces) if keep(k)]
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    data.update()
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    cols = mesh['cols']
    if cols and keep is None:
        attr = data.color_attributes.new('col', 'BYTE_COLOR', 'CORNER')
        for poly in data.polygons:
            c = cols[poly.index * 3:poly.index * 3 + 3]
            for li in poly.loop_indices:
                attr.data[li].color = (c[0] / 255, c[1] / 255, c[2] / 255, 1)
        mat = bpy.data.materials.get('fp_vcol') or bpy.data.materials.new('fp_vcol')
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        if 'vcol' not in nodes:
            vc = nodes.new('ShaderNodeVertexColor')
            vc.name = 'vcol'
            vc.layer_name = 'col'
            mat.node_tree.links.new(vc.outputs['Color'], nodes['Principled BSDF'].inputs['Base Color'])
        data.materials.append(mat)
    return obj, verts, faces


def bvh(verts, faces):
    return BVHTree.FromPolygons(verts, faces) if faces else None


def measure(item_mesh, body_tree, body_verts, body_faces, body_bones, eye):
    verts = [to_blender(*item_mesh['verts'][i:i + 3]) for i in range(0, len(item_mesh['verts']), 3)]
    faces = [tuple(item_mesh['faces'][i:i + 3]) for i in range(0, len(item_mesh['faces']), 3)]
    tree = bvh(verts, faces)
    pairs = tree.overlap(body_tree) if tree and body_tree else []
    crossing = len({a for a, _ in pairs})
    # Where the body is crossed: its bones, and the extent of the crossed body faces from the eyes
    # (three axes: +X right, +Y up, +Z behind, as the body frame of TorsoClearance).
    hit = [body_faces[b] for _, b in pairs]
    where = [[(body_verts[i] - eye)[0], (body_verts[i] - eye)[2], -(body_verts[i] - eye)[1]] for f in hit for i in f]
    extent = [[round(min(p[k] for p in where), 2), round(max(p[k] for p in where), 2)] for k in range(3)] if where else []
    inside = 0
    deepest = 0.0
    for p in verts:
        hit = body_tree.find_nearest(p)
        if hit[0] is None:
            continue
        loc, normal, _, dist = hit
        if (p - loc).dot(normal) < 0 and dist < MAX_DEPTH:
            inside += 1
            deepest = max(deepest, dist)
    return {
        'facesCrossing': crossing,
        'vertsInside': inside,
        'deepest': round(deepest, 3),
        'verts': len(verts),
        'bones': sorted({body_bones[b] for _, b in pairs}),
        'extent': extent,
    }


result = {}
if RENDER:
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.color_type = 'VERTEX'
    scene.display.shading.light = 'STUDIO'
    scene.render.resolution_x = 640
    scene.render.resolution_y = 360
for c in cases:
    key = '%s %d' % (c['state'], c['pitch'])
    for o in list(scene.collection.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    bones = c['body']['bones']
    build('body', c['body'])
    keep = [k for k in range(len(bones)) if bones[k].split('_')[0] in TORSO]
    kept = set(keep)
    torso_obj, tv, tf = build('torso', c['body'], keep=lambda k: k in kept)
    torso_bones = [bones[k] for k in keep]
    m = c['camera']
    eye = to_blender(m[12], m[13], m[14])
    torso_obj.hide_render = True
    torso_tree = bvh(tv, tf)
    build('weapon', c['weapon'])
    build('shield', c['shield'])
    result[key] = {
        'weapon': measure(c['weapon'], torso_tree, tv, tf, torso_bones, eye),
        'shield': measure(c['shield'], torso_tree, tv, tf, torso_bones, eye),
    }
    if RENDER is True or (RENDER and key in RENDER):
        cam_data = bpy.data.cameras.new('fp_cam')
        cam_data.sensor_fit = 'VERTICAL'
        cam_data.angle_y = math.radians(c['fov'])
        cam_data.clip_start = 0.01
        cam = bpy.data.objects.new('fp_cam', cam_data)
        scene.collection.objects.link(cam)
        m = Matrix([c['camera'][i::4] for i in range(4)])  # three.js stores column-major
        cam.matrix_world = AXES @ m
        scene.camera = cam
        scene.render.filepath = os.path.join(OUT_DIR, 'fp_%s_%d.png' % (c['state'], -c['pitch']))
        bpy.ops.render.render(write_still=True)
        # From the body's right side (three +X; Blender +X), square on, to see the items against the torso.
        side_data = bpy.data.cameras.new('side_cam')
        side_data.type = 'ORTHO'
        side_data.ortho_scale = 1.4
        side = bpy.data.objects.new('side_cam', side_data)
        scene.collection.objects.link(side)
        side.location = Vector((3, 0.1, 0.95))
        side.rotation_euler = (math.pi / 2, 0, math.pi / 2)
        scene.camera = side
        scene.render.filepath = os.path.join(OUT_DIR, 'side_%s_%d.png' % (c['state'], -c['pitch']))
        bpy.ops.render.render(write_still=True)
