"""Draw the cartoon Orphbot used on the Waypoint homepage.

Renders flat data passes (material, normal, depth, sunlight) from Orphbot.blend
and inks them in the style of the Heidi and Dozer artwork: thick dark outlines,
a few flat tones per color, and slightly wobbly lines. Orphbot.blend itself is
never modified.

    blender -b extras/Orphbot/CAD/Orphbot.blend -P extras/Orphbot/Renders/render_homepage.py -- [output.png] [width]
"""
import os
import sys
import tempfile

import bpy
import numpy as np
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_OUTPUT = os.path.join(HERE, "../../../website/src/assets/waypoint/hero-orphbot.png")
OUTPUT = os.path.abspath(args[0] if args else DEFAULT_OUTPUT)
WIDTH = int(args[1]) if len(args) > 1 else 1600
SUPERSAMPLE = 2

# Line widths and wobble in pixels at a 1600px wide image.
OUTLINE, CONTOUR, CREASE, WHEEL_LINE, WOBBLE = 30, 17, 12, 7.5, 3.2
LINE_SOFTNESS = 2.5

# 1 keeps the palette below as written, 0 is greyscale.
SATURATION = 0.68

# Lit, sloped, mid and shadow tones, then the ink that outlines that part.
PALETTE = {
    "shell white": ("#FBE0C8", "#EBC8AE", "#D9B096", "#B98B76", "#4B2A1D"),  # Matte skin PLA
    "main red": ("#EE6A3E", "#E65F36", "#DB522E", "#B23C24", "#4F170D"),
    "lift arm": ("#C3C6CB", "#ADB1B8", "#94989F", "#74787F", "#36383D"),
    "wheel": ("#77747A", "#6C696F", "#5A575D", "#48454B", "#1C1A1D"),
    "oled": ("#8A5BE0", "#8A5BE0", "#6A3FC0", "#4C2A93", "#24143F"),
    "screw": ("#D9D6D1", "#D9D6D1", "#B4B0AC", "#9A9693", "#4B2A1D"),
}
OTHER = ("#4A464A", "#4A464A", "#393639", "#2B292C", "#19181A")

scene = bpy.context.scene
robot = bpy.data.objects["Orphbot Assembly"]
for obj in bpy.data.objects:
    if obj.type == "LIGHT" or obj.name == "Plane":
        obj.hide_render = True

# Front three-quarter view, forks pointing down and to the left at Heidi.
corners = [robot.matrix_world @ Vector(c) for c in robot.bound_box]
center = sum(corners, Vector()) / 8
toward_camera = Vector((-0.62, 0.78, 0.62)).normalized()
camera = scene.camera
camera.data.lens = 60
camera.rotation_euler = toward_camera.to_track_quat("Z", "Y").to_euler()
right = Vector((-toward_camera.y, toward_camera.x, 0)).normalized()
front = Vector((toward_camera.x, toward_camera.y, 0)).normalized()
to_sun = (right * 0.75 + front * 0.35 + Vector((0, 0, 1.5))).normalized()

sun_data = bpy.data.lights.new("Toon sun", "SUN")
sun_data.energy, sun_data.angle = np.pi, 0.04
sun = bpy.data.objects.new("Toon sun", sun_data)
sun.rotation_euler = to_sun.to_track_quat("Z", "Y").to_euler()
scene.collection.objects.link(sun)
for node in scene.world.node_tree.nodes:
    if node.type == "BACKGROUND":
        node.inputs["Strength"].default_value = 0

render = scene.render
render.film_transparent = True
render.use_compositing = False
render.resolution_x = WIDTH * SUPERSAMPLE
render.resolution_y = round(render.resolution_x * 0.62)
render.resolution_percentage = 100
render.image_settings.file_format = "OPEN_EXR"
render.image_settings.color_mode = "RGBA"
render.image_settings.color_depth = "32"
scene.cycles.use_adaptive_sampling = False
scene.cycles.pixel_filter_type = "BOX"
bpy.context.view_layer.update()
points = [c for v in robot.data.vertices for c in robot.matrix_world @ v.co]
camera.location, _ = camera.camera_fit_coords(bpy.context.evaluated_depsgraph_get(), points)

materials = [slot.material for slot in robot.material_slots]


def render_pass(name, build, samples=1):
    """Render with every material's surface replaced by build(nodes, links, index)."""
    for index, material in enumerate(materials):
        if material is None:
            continue
        nodes, links = material.node_tree.nodes, material.node_tree.links
        output = next(n for n in nodes if n.type == "OUTPUT_MATERIAL")
        links.new(build(nodes, links, index), output.inputs["Surface"])
    scene.cycles.samples = samples
    scene.cycles.use_denoising = samples > 1
    scene.cycles.filter_width = 0.01 if samples == 1 else 1.0
    with tempfile.TemporaryDirectory() as folder:
        render.filepath = os.path.join(folder, name + ".exr")
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(render.filepath)
        image.colorspace_settings.name = "Non-Color"
        w, h = image.size
        pixels = np.empty(w * h * 4, np.float32)
        image.pixels.foreach_get(pixels)
        bpy.data.images.remove(image)
    return pixels.reshape(h, w, 4)[::-1]


def emission(nodes, links, socket=None, color=None):
    shader = nodes.new("ShaderNodeEmission")
    if socket is not None:
        links.new(socket, shader.inputs["Color"])
    else:
        shader.inputs["Color"].default_value = color
    return shader.outputs[0]


def index_shader(nodes, links, index):
    return emission(nodes, links, color=(index, index, index, 1))


def normal_shader(nodes, links, index):
    remap = nodes.new("ShaderNodeVectorMath")
    remap.operation = "MULTIPLY_ADD"
    remap.inputs[1].default_value = remap.inputs[2].default_value = (0.5, 0.5, 0.5)
    links.new(nodes.new("ShaderNodeNewGeometry").outputs["Normal"], remap.inputs[0])
    return emission(nodes, links, remap.outputs[0])


def depth_shader(nodes, links, index):
    return emission(nodes, links, nodes.new("ShaderNodeCameraData").outputs["View Z Depth"])


def clay_shader(nodes, links, index):
    shader = nodes.new("ShaderNodeBsdfDiffuse")
    shader.inputs["Color"].default_value = (1, 1, 1, 1)
    return shader.outputs[0]


scale = WIDTH * SUPERSAMPLE / 1600
pad = int(np.ceil((OUTLINE / 2 + WOBBLE + 4 * LINE_SOFTNESS) * scale / SUPERSAMPLE)) * SUPERSAMPLE


def padded(array):
    return np.pad(array, ((pad, pad), (pad, pad)) + ((0, 0),) * (array.ndim - 2))


index_pass = render_pass("index", index_shader)
solid = padded(index_pass[..., 3] > 0.5)
material_index = np.rint(padded(index_pass[..., 0])).astype(int)
normal = padded(render_pass("normal", normal_shader)[..., :3]) * 2 - 1
depth = padded(render_pass("depth", depth_shader)[..., 0])
sunlight = padded(render_pass("sun", clay_shader, 32)[..., 0])


def shift(array, dy, dx):
    return np.roll(array, (dy, dx), (0, 1))


def dilate(mask, radius):
    """Grow a mask by a disc, one row span at a time."""
    result = np.zeros_like(mask)
    height, width = mask.shape
    total = np.pad(np.cumsum(mask, 1, dtype=np.int32), ((0, 0), (1, 0)))
    columns = np.arange(width)
    for dy in range(-int(radius), int(radius) + 1):
        half = int((radius * radius - dy * dy) ** 0.5)
        hi = np.minimum(columns + half + 1, width)
        lo = np.maximum(columns - half, 0)
        result |= shift(total[:, hi] - total[:, lo] > 0, dy, 0)
    return result


def soften(mask):
    """Feather a mask with three box blurs, which is close to a Gaussian."""
    result = mask.astype(np.float32)
    reach = max(1, round(LINE_SOFTNESS * scale / 2))
    for axis in (0, 1) * 3:
        result = sum(np.roll(result, o, axis) for o in range(-reach, reach + 1)) / (2 * reach + 1)
    return result


def srgb(hex_color):
    return np.array([int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)], np.float32)


def muted(hex_color):
    color = srgb(hex_color)
    grey = color @ np.array([0.299, 0.587, 0.114], np.float32)
    return grey + (color - grey) * SATURATION


def is_part(name):
    return solid & np.isin(material_index, [i for i, m in enumerate(materials) if m and m.name == name])


# Flat tones, picked by how much sunlight each surface catches.
tone = np.select([sunlight > 0.82, sunlight > 0.6, sunlight > 0.2], [0, 1, 2], 3)
lookup = np.array([
    [muted(c) for c in PALETTE.get(m.name if m else "", OTHER)] for m in materials
])
color = lookup[material_index, tone]
ink = lookup[material_index, 4]

# Tires: light tread, darker sidewall, so the two read apart at a glance.
wheels = is_part("wheel")
sidewall = wheels & (np.abs(normal[..., 0]) > 0.6)
for mask, tones in ((wheels & ~sidewall, (0, 2)), (sidewall, (2, 3))):
    color[mask] = lookup[material_index, np.where(sunlight > 0.3, *tones)][mask]

# Airbrushed falloff away from the star, like the shading on Heidi and Dozer.
yy, xx = np.mgrid[0:solid.shape[0], 0:solid.shape[1]].astype(np.float32)
falloff = np.clip((yy / solid.shape[0] - 0.4 * xx / solid.shape[1] - 0.15) / 0.75, 0, 1)
color = color * (1 - 0.3 * falloff[..., None] ** 1.5)

# Ink: overlaps, then creases, then where the two main shells meet.
step = max(1, round(1.6 * scale))
contour = np.zeros_like(solid)
crease = np.zeros_like(solid)
side = np.abs(normal[..., 2]) < 0.5
for dy, dx in ((0, step), (step, 0)):
    before, after = shift(depth, dy, dx), shift(depth, -dy, -dx)
    inside = solid & shift(solid, dy, dx) & shift(solid, -dy, -dx)
    contour |= inside & (np.abs(before + after - 2 * depth) > 0.05)
    facing = (normal * shift(normal, dy, dx)).sum(-1)
    crease |= inside & (facing < 0.88)
    crease |= inside & side & (material_index != shift(material_index, dy, dx))

# Leave out detail a cartoon would skip: decal edges and screw heads.
screws = is_part("screw")
decals = is_part("main red") & (normal[..., 2] > 0.5)
crease &= ~dilate(decals, 6 * scale) & ~dilate(screws, 9 * scale)
contour &= ~dilate(decals, 6 * scale) & ~dilate(screws, 9 * scale)

# Tire grooves and spokes get a finer line than the body.
tire_interior = ~dilate(~wheels, 5 * scale)
tire_lines = (crease | contour) & tire_interior
crease &= ~tire_interior
contour &= ~tire_interior

lines = dilate(crease, CREASE * scale / 2) | dilate(contour, CONTOUR * scale / 2)
lines |= dilate(tire_lines, WHEEL_LINE * scale / 2)
lines |= dilate(screws, 6 * scale) & ~screws & ~wheels

# Outline, inked with the color of whichever part it runs along.
lines |= dilate(~solid, OUTLINE * scale / 2)
strength = soften(lines)[..., None]
color = color * (1 - strength) + ink * strength
for name in (None, "lift arm", "wheel", "main red", "shell white"):
    part = is_part(name) if name else solid
    border = dilate(part, (OUTLINE / 2 + 2 * LINE_SOFTNESS) * scale) & ~solid
    color[border] = muted(PALETTE.get(name, OTHER)[4])
shape = soften(dilate(solid, OUTLINE * scale / 2))

# Bend everything slightly so the CAD-straight edges look hand drawn.
height, width = solid.shape
u, v = xx / scale, yy / scale
wobble_x = np.sin(v / 47 + 1.3) + 0.6 * np.sin(u / 71 + v / 39) + 0.4 * np.sin(v / 19 + u / 83)
wobble_y = np.sin(u / 53 + 0.4) + 0.6 * np.sin(v / 67 - u / 43) + 0.4 * np.sin(u / 21 - v / 77)
sx = np.clip(np.rint(xx + wobble_x * WOBBLE * scale / 2), 0, width - 1).astype(int)
sy = np.clip(np.rint(yy + wobble_y * WOBBLE * scale / 2), 0, height - 1).astype(int)
color, shape = color[sy, sx], shape[sy, sx]

# Downsample for smooth edges, premultiplied so the outline has no fringe.
height -= height % SUPERSAMPLE
width -= width % SUPERSAMPLE
rgba = np.dstack([color * shape[..., None], shape])[:height, :width]
rgba = rgba.reshape(height // SUPERSAMPLE, SUPERSAMPLE, width // SUPERSAMPLE, SUPERSAMPLE, 4).mean((1, 3))
rgba[..., :3] /= np.maximum(rgba[..., 3:], 1e-6)

image = bpy.data.images.new("Orphbot", rgba.shape[1], rgba.shape[0], alpha=True)
image.pixels.foreach_set(rgba[::-1].astype(np.float32).ravel())
image.filepath_raw, image.file_format = OUTPUT, "PNG"
image.save()
print("Saved", OUTPUT)
