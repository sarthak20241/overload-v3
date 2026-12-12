# Spinning hologram body with one muscle area lit.
#
# Builds a body from simple rounded blocks (no outside model file), gives it a
# see-through glow look, lights the blocks of the chosen areas, and renders one
# full turn as PNG frames.
#
# Run (Blender 5.x):
#   /Applications/Blender.app/Contents/MacOS/Blender -b -P scripts/body-hologram/render.py -- \
#       --lit chest,shoulders --out /path/to/frames [--frames 96] [--still 12] [--size 400x520]
#
# Areas: chest back shoulders arms core glutes legs calves (none = nothing lit)
# Girl body: --body-object GEO-body_female_realistic
# Look: --base 6aa0ff --glow dff2ff (hex colours), --see-through
# --scan 260 --scan-min 0.55: how many scan lines, and how dark the dark ones are.
# --still N renders only frame N (a quick look). --no-rings leaves the floor empty
# (the widget pictures, render-widget.sh, crop the body at any height).
# Frames -> clip:
#   ffmpeg -framerate 24 -i frames/%04d.png -c:v libx264 -pix_fmt yuv420p -crf 20 out.mp4
import math
import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []


def arg(name, default):
    return argv[argv.index(name) + 1] if name in argv else default


LIT = {a for a in arg("--lit", "chest").split(",") if a}
# --mask a,b,c renders an area MAP, not the body: area a is red, b is green,
# c is blue ("-" leaves a colour empty), solid skin, black stage, no rings.
# render-all.sh puts the maps beside the plain body in one clip, and the app
# lights any mix of areas from them (components/workout/BodyHologram).
MASK = [a for a in arg("--mask", "").split(",") if a][:3]
if MASK:
    LIT = set()
OUT = arg("--out", "/tmp/body-hologram")
FRAMES = int(arg("--frames", "96"))
STILL = arg("--still", None)
W, H = (int(v) for v in arg("--size", "400x520").split("x"))


def rgb(text, default):
    """--base 6aa0ff -> linear colour. The look can change with no code edit."""
    if not text:
        return default
    c = [int(text[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


BASE = rgb(arg("--base", ""), (0.42, 0.62, 1.0))   # the body's dim glow
GLOW = rgb(arg("--glow", ""), (0.86, 0.95, 1.0))   # a lit area
# The app shows the clip with black as clear (components/workout/BodyHologram),
# so the stage is pure black. --bg 1d1d1f gives a visible stage for a look test.
BG = rgb(arg("--bg", ""), (0.0, 0.0, 0.0))
SEE = "--see-through" in argv                      # both sides of the skin show

# (name, area or None, centre x y z, half-size x y z). The body faces -Y, Z is
# up, metres. A name ending in "*" is made on both sides (x mirrored).
PARTS = [
    ("head", None, (0, 0, 1.69), (0.092, 0.105, 0.118)),
    ("neck", None, (0, 0.005, 1.555), (0.052, 0.055, 0.075)),
    ("ribs", None, (0, 0.0, 1.30), (0.150, 0.092, 0.200)),
    ("waist", None, (0, 0.0, 1.10), (0.128, 0.082, 0.130)),
    ("pelvis", None, (0, 0.0, 0.975), (0.158, 0.098, 0.095)),
    ("traps*", "back", (0.085, 0.035, 1.495), (0.092, 0.058, 0.050)),
    ("chest*", "chest", (0.082, -0.068, 1.375), (0.092, 0.050, 0.072)),
    ("delt*", "shoulders", (0.212, 0.0, 1.430), (0.070, 0.078, 0.078)),
    ("lat*", "back", (0.098, 0.062, 1.290), (0.100, 0.052, 0.150)),
    ("lowback", "back", (0, 0.062, 1.085), (0.085, 0.040, 0.085)),
    ("abs", "core", (0, -0.066, 1.160), (0.082, 0.040, 0.135)),
    ("oblique*", "core", (0.118, -0.020, 1.130), (0.040, 0.070, 0.110)),
    ("glute*", "glutes", (0.082, 0.070, 0.945), (0.084, 0.070, 0.090)),
    ("bicep*", "arms", (0.262, -0.022, 1.250), (0.043, 0.046, 0.115)),
    ("tricep*", "arms", (0.268, 0.030, 1.245), (0.043, 0.046, 0.125)),
    ("forearm*", "arms", (0.292, -0.005, 1.000), (0.038, 0.042, 0.130)),
    ("hand*", None, (0.302, -0.010, 0.830), (0.026, 0.040, 0.062)),
    ("quad*", "legs", (0.094, -0.030, 0.690), (0.072, 0.070, 0.215)),
    ("ham*", "legs", (0.094, 0.046, 0.690), (0.066, 0.060, 0.200)),
    ("knee*", None, (0.094, -0.005, 0.470), (0.052, 0.054, 0.060)),
    ("shin*", None, (0.094, -0.018, 0.270), (0.040, 0.042, 0.175)),
    ("calf*", "calves", (0.094, 0.034, 0.300), (0.052, 0.054, 0.150)),
    ("foot*", None, (0.094, -0.062, 0.040), (0.044, 0.110, 0.040)),
]

# The lit areas on the real body (A-pose, 1.80 m tall, measured with --probe).
REAL_PARTS = [
    ("traps*", "back", (0.08, 0.10, 1.50), (0.10, 0.07, 0.06)),
    ("chest*", "chest", (0.085, -0.085, 1.32), (0.10, 0.07, 0.085)),
    ("delt*", "shoulders", (0.215, 0.03, 1.45), (0.075, 0.09, 0.08)),
    ("lat*", "back", (0.11, 0.11, 1.25), (0.11, 0.07, 0.15)),
    ("lowback", "back", (0, 0.10, 1.07), (0.09, 0.05, 0.09)),
    ("abs", "core", (0, -0.09, 1.10), (0.085, 0.05, 0.14)),
    ("oblique*", "core", (0.14, -0.03, 1.08), (0.04, 0.08, 0.11)),
    ("glute*", "glutes", (0.09, 0.11, 0.92), (0.09, 0.07, 0.09)),
    ("bicep*", "arms", (0.27, 0.02, 1.25), (0.05, 0.045, 0.11)),
    ("tricep*", "arms", (0.28, 0.09, 1.25), (0.05, 0.045, 0.12)),
    ("forearm*", "arms", (0.375, -0.01, 0.99), (0.05, 0.055, 0.13)),
    ("quad*", "legs", (0.115, -0.03, 0.62), (0.085, 0.06, 0.20)),
    ("ham*", "legs", (0.115, 0.07, 0.62), (0.08, 0.055, 0.19)),
    ("calf*", "calves", (0.17, 0.11, 0.27), (0.06, 0.055, 0.14)),
]


def hologram(name, color, strength, rim_power, lit_gain=0.0, lit_fill=0.0):
    """See-through glow: bright at the edges, faint in the middle, thin scan lines."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    for attr, value in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
        try:
            setattr(m, attr, value)
        except Exception:
            pass
    try:
        m.use_backface_culling = False
        m.show_transparent_back = True
    except Exception:
        pass
    nt = m.node_tree
    nt.nodes.clear()
    n = nt.nodes.new
    out = n("ShaderNodeOutputMaterial")
    add = n("ShaderNodeAddShader")
    transp = n("ShaderNodeBsdfTransparent")
    emit = n("ShaderNodeEmission")
    layer = n("ShaderNodeLayerWeight")
    layer.inputs["Blend"].default_value = rim_power
    geo = n("ShaderNodeNewGeometry")
    sep = n("ShaderNodeSeparateXYZ")
    scan = n("ShaderNodeMath"); scan.operation = "MULTIPLY"; scan.inputs[1].default_value = float(arg("--scan", "260"))
    sine = n("ShaderNodeMath"); sine.operation = "SINE"
    lines = n("ShaderNodeMapRange")
    lines.inputs["From Min"].default_value = -1.0
    lines.inputs["From Max"].default_value = 1.0
    lines.inputs["To Min"].default_value = float(arg("--scan-min", "0.55"))
    lines.inputs["To Max"].default_value = 1.0
    rim = n("ShaderNodeMath"); rim.operation = "ADD"; rim.inputs[1].default_value = 0.10
    mul = n("ShaderNodeMath"); mul.operation = "MULTIPLY"
    amt = n("ShaderNodeMath"); amt.operation = "MULTIPLY"; amt.inputs[1].default_value = strength
    emit.inputs["Color"].default_value = (*color, 1)
    # "lit" is painted on the skin (0 to 1): a lit area is brighter, whiter,
    # and glows in the middle too, not only at the edge.
    att = n("ShaderNodeAttribute"); att.attribute_name = "lit"
    boost = n("ShaderNodeMath"); boost.operation = "MULTIPLY_ADD"
    boost.inputs[1].default_value = lit_gain; boost.inputs[2].default_value = 1.0
    fill = n("ShaderNodeMath"); fill.operation = "MULTIPLY"; fill.inputs[1].default_value = lit_fill
    lit_mul = n("ShaderNodeMath"); lit_mul.operation = "MULTIPLY"
    lit_add = n("ShaderNodeMath"); lit_add.operation = "ADD"
    tint = n("ShaderNodeMix"); tint.data_type = "RGBA"
    tint.inputs["A"].default_value = (*color, 1)
    tint.inputs["B"].default_value = (*GLOW, 1)
    L = nt.links.new
    L(geo.outputs["Position"], sep.inputs[0])
    L(sep.outputs["Z"], scan.inputs[0])
    L(scan.outputs[0], sine.inputs[0])
    L(sine.outputs[0], lines.inputs["Value"])
    L(layer.outputs["Facing"], rim.inputs[0])
    L(rim.outputs[0], mul.inputs[0])
    L(lines.outputs["Result"], mul.inputs[1])
    L(mul.outputs[0], amt.inputs[0])
    front = n("ShaderNodeMath"); front.operation = "SUBTRACT"; front.inputs[0].default_value = 1.0
    seen = n("ShaderNodeMath"); seen.operation = "MULTIPLY"
    L(geo.outputs["Backfacing"], front.inputs[1])
    L(att.outputs["Fac"], seen.inputs[0])
    L(front.outputs[0], seen.inputs[1])
    L(seen.outputs[0], boost.inputs[0])
    L(seen.outputs[0], fill.inputs[0])
    L(amt.outputs[0], lit_mul.inputs[0])
    L(boost.outputs[0], lit_mul.inputs[1])
    L(lit_mul.outputs[0], lit_add.inputs[0])
    L(fill.outputs[0], lit_add.inputs[1])
    L(lit_add.outputs[0], emit.inputs["Strength"])
    L(seen.outputs[0], tint.inputs["Factor"])
    L(tint.outputs["Result"], emit.inputs["Color"])
    L(transp.outputs[0], add.inputs[0])
    L(emit.outputs[0], add.inputs[1])
    L(add.outputs[0], out.inputs["Surface"])
    return m


def mask_material():
    """Solid skin whose colour is the three painted areas: m0 red, m1 green, m2 blue."""
    m = bpy.data.materials.new("mask")
    m.use_nodes = True
    try:
        m.use_backface_culling = True
    except Exception:
        pass
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emit = nt.nodes.new("ShaderNodeEmission")
    comb = nt.nodes.new("ShaderNodeCombineColor")
    for i in range(3):
        att = nt.nodes.new("ShaderNodeAttribute")
        att.attribute_name = f"m{i}"
        nt.links.new(att.outputs["Fac"], comb.inputs[i])
    nt.links.new(comb.outputs[0], emit.inputs["Color"])
    nt.links.new(emit.outputs[0], out.inputs["Surface"])
    return m


def block(name, loc, half, mat, parent):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=40, ring_count=20, radius=1.0, location=loc)
    o = bpy.context.object
    o.name = name
    o.scale = half
    bpy.ops.object.shade_smooth()
    o.data.materials.append(mat)
    o.parent = parent
    return o


# ---- scene
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
for engine in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
    try:
        scene.render.engine = engine
        break
    except Exception:
        continue
world = bpy.data.worlds.new("w")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (*BG, 1)
scene.world = world
scene.render.resolution_x, scene.render.resolution_y = W, H
scene.render.resolution_percentage = 100
scene.render.film_transparent = False
scene.render.image_settings.file_format = "PNG"
scene.view_settings.view_transform = "Standard"
scene.frame_start, scene.frame_end = 1, FRAMES

dim = hologram("dim", BASE, 1.1, 0.36, lit_gain=0.9, lit_fill=0.10)
core = hologram("core", BASE, 0.35, 0.50)     # the inner filler shapes, fainter
lit = hologram("lit", GLOW, 2.6, 0.22)

spin = bpy.data.objects.new("spin", None)
scene.collection.objects.link(spin)

# The body. With --body (the Blender Studio human base meshes file, CC0) it is
# a real human shape. Without it, simple blocks melt into one skin (metaballs).
import os
BODY = os.path.expanduser(arg("--body", "~/.config/overload/body-hologram/human-base-meshes/human-base-meshes-bundle-v1.4.1/human_base_meshes_bundle.blend"))
BODY_OBJECT = arg("--body-object", "GEO-body_male_realistic")
REAL = os.path.exists(BODY)
if REAL:
    with bpy.data.libraries.load(BODY, link=False) as (src, dst):
        dst.objects = [BODY_OBJECT]
    body = dst.objects[0]
    scene.collection.objects.link(body)
    for md in body.modifiers:
        if md.type == "MULTIRES":
            md.levels = md.render_levels = md.total_levels
else:
    mb = bpy.data.metaballs.new("body")
    mb.resolution = 0.012
    mb.render_resolution = 0.012
    mb.threshold = 0.6
    body = bpy.data.objects.new("body", mb)
    scene.collection.objects.link(body)
    mb.materials.append(dim)
    GROW = 1.75  # a metaball's skin sits inside its size, so each block is made bigger
    for name, area, (x, y, z), half in PARTS:
        both = name.endswith("*")
        for side in ((1, -1) if both else (1,)):
            el = mb.elements.new(type="ELLIPSOID")
            el.co = (x * side, y, z)
            el.radius = 1.0
            el.size_x, el.size_y, el.size_z = (h * GROW for h in half)

# Turn the skin into one plain mesh and paint "lit" on it: 1 inside a chosen
# block, fading to 0 just outside, so an area glows with a soft edge.
bpy.context.view_layer.update()
deps = bpy.context.evaluated_depsgraph_get()
skin_mesh = bpy.data.meshes.new_from_object(body.evaluated_get(deps))
skin_mesh.transform(body.matrix_world)
bpy.data.objects.remove(body)
if REAL:
    # Stand it on the floor, centred, and 1.80 m tall like the block body.
    xs = [v.co.x for v in skin_mesh.vertices]; ys = [v.co.y for v in skin_mesh.vertices]; zs = [v.co.z for v in skin_mesh.vertices]
    k = 1.80 / (max(zs) - min(zs))
    cx, cy, z0 = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2, min(zs)
    for v in skin_mesh.vertices:
        v.co = ((v.co.x - cx) * k, (v.co.y - cy) * k, (v.co.z - z0) * k)
    PARTS = REAL_PARTS
    if "--probe" in argv:
        for lo, hi, xm, xM in ((1.25, 1.40, 0, .15), (1.0, 1.15, 0, .15), (0.85, 0.98, 0, .2), (0.5, 0.7, 0, .3), (0.2, 0.3, 0, .3), (1.2, 1.3, .2, .5), (0.95, 1.02, .25, .6), (1.4, 1.48, .15, .4)):
            pts = [v.co for v in skin_mesh.vertices if lo < v.co.z < hi and xm <= v.co.x <= xM]
            print("PROBE z", lo, hi, "x", round(min(q.x for q in pts), 3), round(max(q.x for q in pts), 3), "y", round(min(q.y for q in pts), 3), round(max(q.y for q in pts), 3))
if REAL and not SEE:
    # A real body has a mouth and eye sockets inside. Show only the nearest
    # skin, so the inside does not shine through.
    for attr, value in (("use_backface_culling", True), ("show_transparent_back", False), ("use_transparency_overlap", False)):
        try:
            setattr(dim, attr, value)
        except Exception:
            pass
skin_mesh.materials.clear()
skin_mesh.materials.append(mask_material() if MASK else dim)
skin = bpy.data.objects.new("skin", skin_mesh)
scene.collection.objects.link(skin)
skin.parent = spin
for poly in skin_mesh.polygons:
    poly.use_smooth = True
lit_blocks = []
for name, area, (x, y, z), half in PARTS:
    if area in LIT:
        for side in ((1, -1) if name.endswith("*") else (1,)):
            lit_blocks.append(((x * side, y, z), half))
REACH = 1.45   # how far past a block the glow still reaches


def paint(attribute, blocks):
    layer = skin_mesh.attributes.new(attribute, "FLOAT", "POINT")
    for i, v in enumerate(skin_mesh.vertices):
        best = 0.0
        for (cx, cy, cz), (hx, hy, hz) in blocks:
            d = math.sqrt(((v.co.x - cx) / hx) ** 2 + ((v.co.y - cy) / hy) ** 2 + ((v.co.z - cz) / hz) ** 2)
            t = max(0.0, min(1.0, (REACH - d) / (REACH - 0.9)))
            best = max(best, t * t * (3 - 2 * t))
        layer.data[i].value = best


paint("lit", lit_blocks)
for n in range(3):
    wanted = MASK[n] if n < len(MASK) else "-"
    paint(f"m{n}", [((x * side, y, z), half) for name, area, (x, y, z), half in PARTS if area == wanted
                    for side in ((1, -1) if name.endswith("*") else (1,))])

# The projector: two thin rings on the floor (not in an area map).
for radius, strength in (() if MASK or "--no-rings" in argv else ((0.46, 0.22), (0.34, 0.10))):
    bpy.ops.mesh.primitive_torus_add(major_radius=radius, minor_radius=0.006, major_segments=96, location=(0, 0, 0.0))
    ring = bpy.context.object
    ring.data.materials.append(hologram(f"ring{radius}", BASE, strength * 4, 0.9))

# One full turn, steady speed, so the clip loops with no jump.
spin.rotation_euler = (0, 0, 0)
spin.keyframe_insert("rotation_euler", frame=1)
spin.rotation_euler = (0, 0, math.radians(360))
spin.keyframe_insert("rotation_euler", frame=FRAMES + 1)
try:
    for fc in spin.animation_data.action.fcurves:
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR"
except Exception:
    # Newer Blender keeps curves in action slots: set the default instead.
    bpy.context.preferences.edit.keyframe_new_interpolation_type = "LINEAR"
    spin.animation_data_clear()
    spin.rotation_euler = (0, 0, 0)
    spin.keyframe_insert("rotation_euler", frame=1)
    spin.rotation_euler = (0, 0, math.radians(360))
    spin.keyframe_insert("rotation_euler", frame=FRAMES + 1)

cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 85
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
cam.location = (0, -5.0, 0.93)
cam.rotation_euler = (math.radians(90), 0, 0)
scene.camera = cam

if STILL:
    scene.frame_set(int(STILL))
    scene.render.filepath = f"{OUT}/still_{int(STILL):04d}.png"
    bpy.ops.render.render(write_still=True)
else:
    scene.render.filepath = f"{OUT}/"
    bpy.ops.render.render(animation=True)
print("DONE", OUT)
