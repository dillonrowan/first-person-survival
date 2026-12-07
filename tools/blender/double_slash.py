"""Shows the sword family's standing power attack (two slashes) in Blender, for swords and axes.

Dump the swing first (the game's MeleeController and WeaponView, both views, 30 fps from release):

    npx tsx tools/blender/export_double_slash.ts <out.json> [cacheId ...]

then run this inside Blender with SLASH_SOURCE set to the JSON (execute_blender_code can do this):

    SLASH_SOURCE = 'C:/path/to/out.json'
    exec(open('C:/path/to/tools/blender/double_slash.py').read())
    render_all('C:/path/to/renders')

It builds a "DoubleSlash" scene with one filmstrip per weapon: the held weapon at key moments of the
swing, left to right, seen from just behind the player's head. The top row is first person (the
pose relative to the eyes), the bottom row third person (the body's pose in the same eye frame).
Each panel has a stand-in head and shoulders, and the weapon is grey before and between the hits,
red in the first hit's window and blue in the second's, with a line along that moment's attack ray.
render_all(dir) writes <dir>/<cacheId>.png per weapon. The open scene is left as it was.
"""
import json
import os

import bpy
from mathutils import Quaternion, Vector

SOURCE = globals().get('SLASH_SOURCE')
if not SOURCE:
    raise RuntimeError('Set SLASH_SOURCE to the JSON written by export_double_slash.ts')
# Seconds after the release shown, one panel each: the slash, the turn, the backhand, the guard.
MOMENTS = [0.0, 0.1, 0.17, 0.23, 0.33, 0.47, 0.57, 0.63, 0.73, 1.0]
PANEL = 1.5  # tiles between panels
ROW = 1.6  # tiles between the first- and third-person rows
RAY_LENGTH = 0.9


def b(v):
    """three.js (Y up, -Z ahead) to Blender (Z up, +Y ahead)."""
    return Vector((v[0], -v[2], v[1]))


def b_quat(q):
    """A three.js rotation in Blender's axes (the same change of basis as b)."""
    x, y, z, w = q
    return Quaternion((w, x, -z, y))


def material(name, rgba):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = rgba
    m.diffuse_color = rgba
    return m


def link(scene, obj):
    scene.collection.objects.link(obj)
    return obj


def stand_in(scene, at, mat):
    """A head at the eyes and the shoulders below it, so the swing reads against a body."""
    import bmesh
    head = bpy.data.meshes.get('slash_head')
    if not head:
        head = bpy.data.meshes.new('slash_head')
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=0.11)
        bm.to_mesh(head)
        bm.free()
        head.materials.append(mat)
    torso = bpy.data.meshes.get('slash_torso')
    if not torso:
        torso = bpy.data.meshes.new('slash_torso')
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, vec=(0.46, 0.22, 0.6), verts=bm.verts)
        bm.to_mesh(torso)
        bm.free()
        torso.materials.append(mat)
    h = link(scene, bpy.data.objects.new('head', head))
    h.location = at + Vector((0, 0.04, 0.02))
    t = link(scene, bpy.data.objects.new('torso', torso))
    t.location = at + Vector((0, 0.06, -0.5))


def nearest(frames, t):
    return min(frames, key=lambda f: abs(f['t'] - t))


def build():
    data = json.load(open(SOURCE))
    scene = bpy.data.scenes.get('DoubleSlash') or bpy.data.scenes.new('DoubleSlash')
    for o in list(scene.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x, scene.render.resolution_y = 2000, 520
    world = bpy.data.worlds.get('DoubleSlashWorld') or bpy.data.worlds.new('DoubleSlashWorld')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.55, 0.6, 0.66, 1)
    world.node_tree.nodes['Background'].inputs[1].default_value = 1.0
    scene.world = world
    body = material('SlashBody', (0.85, 0.72, 0.6, 1))
    mats = {None: material('SlashIdle', (0.35, 0.35, 0.38, 1)),
            0: material('SlashHit1', (0.9, 0.12, 0.08, 1)),
            1: material('SlashHit2', (0.1, 0.3, 0.95, 1))}
    sun = link(scene, bpy.data.objects.new('slash_sun', bpy.data.lights.new('slash_sun', 'SUN')))
    sun.data.energy = 3
    sun.rotation_euler = (0.7, 0.3, 0.5)
    for wi, weapon in enumerate(data):
        mesh = bpy.data.meshes.get(f"slash_{weapon['id']}")
        if mesh:
            bpy.data.meshes.remove(mesh)
        mesh = bpy.data.meshes.new(f"slash_{weapon['id']}")
        v = weapon['verts']
        f = weapon['faces']
        mesh.from_pydata([b(v[i:i + 3]) for i in range(0, len(v), 3)], [], [f[i:i + 3] for i in range(0, len(f), 3)])
        mesh.materials.append(mats[None])
        base = Vector((0, wi * 20.0, 0))  # each weapon's strip well apart from the others
        for row, view in enumerate(('first', 'third')):
            for k, t in enumerate(MOMENTS):
                frame = nearest(weapon[view], t)
                eye = base + Vector((k * PANEL, 0, -row * ROW))
                stand_in(scene, eye, body)
                o = link(scene, bpy.data.objects.new(f"{weapon['id']}_{view}_{k}", mesh))
                o.rotation_mode = 'QUATERNION'
                o.location = eye + b(frame['pos'])
                o.rotation_quaternion = b_quat(frame['quat'])
                o.material_slots[0].link = 'OBJECT'
                o.material_slots[0].material = mats[frame.get('hit')]
                if frame.get('ray'):
                    curve = bpy.data.curves.new(f"ray_{weapon['id']}_{view}_{k}", 'CURVE')
                    curve.dimensions = '3D'
                    curve.bevel_depth = 0.006
                    spline = curve.splines.new('POLY')
                    spline.points.add(1)
                    spline.points[0].co = (*eye, 1)
                    spline.points[1].co = (*(eye + b(frame['ray']) * RAY_LENGTH), 1)
                    curve.materials.append(mats[frame['hit']])
                    link(scene, bpy.data.objects.new(curve.name, curve))
        cam_data = bpy.data.cameras.new(f"cam_{weapon['id']}")
        cam_data.type = 'ORTHO'
        cam_data.ortho_scale = PANEL * len(MOMENTS) + 0.3
        cam = link(scene, bpy.data.objects.new(cam_data.name, cam_data))
        center = base + Vector(((len(MOMENTS) - 1) * PANEL / 2, 0, -ROW / 2 + 0.05))
        # From behind and a little above the player, looking ahead.
        cam.location = center + Vector((0, -6, 1.6))
        cam.rotation_euler = (center + Vector((0, 0.4, 0)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    return scene, data


def render_all(directory):
    scene = bpy.data.scenes['DoubleSlash']
    written = []
    for cam in [o for o in scene.objects if o.type == 'CAMERA']:
        scene.camera = cam
        scene.render.filepath = os.path.join(directory, cam.name[4:] + '.png')
        bpy.ops.render.render(write_still=True, scene=scene.name)
        written.append(scene.render.filepath)
    return written


SCENE, DATA = build()
