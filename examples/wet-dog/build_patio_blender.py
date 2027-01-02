"""Bake the garden terrace around the Wet Dog: an out-of-focus Cycles panorama and a slate paving tile.

    Blender -b --factory-startup -P examples/wet-dog/build_patio_blender.py

garden.webp  equirect, direction = (sin a cos e, sin e, cos a cos e), u = a / 2pi + 0.5; stores cbrt(linear / 12).
slate.webp   1.8 m tile; R = albedo, G = height, B = grain.
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from dog_groom import fbm, smoothstep, srgb  # noqa: E402

SUN = np.array([0.10, 0.42, -0.90])
SUN /= np.linalg.norm(SUN)
RANGE = 12.0
rng = np.random.default_rng(7)


def to_blender(p):
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)


def material(name, color, rough=0.6, translucent=None, emit=None):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    if translucent is not None:
        t = nt.nodes.new("ShaderNodeBsdfTranslucent")
        t.inputs["Color"].default_value = (*translucent, 1)
        mix = nt.nodes.new("ShaderNodeMixShader")
        mix.inputs[0].default_value = 0.55
        nt.links.new(b.outputs[0], mix.inputs[1])
        nt.links.new(t.outputs[0], mix.inputs[2])
        nt.links.new(mix.outputs[0], nt.nodes["Material Output"].inputs["Surface"])
    if emit:
        b.inputs["Emission Color"].default_value = (*color, 1)
        b.inputs["Emission Strength"].default_value = emit
    return m


def quads(name, centers, size, mat):
    n = len(centers)
    a = rng.normal(size=(n, 3))
    a /= np.linalg.norm(a, axis=-1, keepdims=True)
    b = np.cross(a, rng.normal(size=(n, 3)))
    b /= np.linalg.norm(b, axis=-1, keepdims=True)
    s = size * rng.uniform(0.6, 1.3, (n, 1))
    v = np.stack([centers - a * s, centers + b * s * 0.55, centers + a * s, centers - b * s * 0.55], 1).reshape(-1, 3)
    me = bpy.data.meshes.new(name)
    me.vertices.add(4 * n)
    me.vertices.foreach_set("co", to_blender(v).astype(np.float32).ravel())
    me.loops.add(4 * n)
    me.loops.foreach_set("vertex_index", np.arange(4 * n, dtype=np.int32))
    me.polygons.add(n)
    me.polygons.foreach_set("loop_start", np.arange(0, 4 * n, 4, dtype=np.int32))
    me.update()
    me.materials.append(mat)
    bpy.context.scene.collection.objects.link(bpy.data.objects.new(name, me))


def clump(az, r, y, rad, count):
    d = rng.normal(size=(count, 3))
    d /= np.linalg.norm(d, axis=-1, keepdims=True)
    return np.array([math.sin(az) * r, y, math.cos(az) * r]) + d * np.array(rad) * rng.uniform(0.55, 1.0, (count, 1))


def panorama():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    hedge = [clump(a + rng.normal(0, 0.05), rng.uniform(5.8, 7.2), rng.uniform(0.2, 2.3), (0.8, 0.65, 0.8), 1500) for a in np.linspace(0, 2 * np.pi, 190)]
    quads("hedge", np.concatenate(hedge), 0.055, material("hedge", srgb(46, 66, 36), 0.45, srgb(120, 150, 50)))
    crowns = [clump(rng.uniform(0, 2 * np.pi), rng.uniform(8.5, 13), rng.uniform(2.4, 7.5), (2.5, 1.7, 2.5), 3000) for _ in range(64)]
    quads("crowns", np.concatenate(crowns), 0.10, material("crown", srgb(52, 72, 38), 0.5, srgb(178, 168, 66)))
    shrubs = [clump(a, rng.uniform(4.4, 5.4), rng.uniform(0.1, 0.35), (0.45, 0.32, 0.45), 700) for a in rng.uniform(0, 2 * np.pi, 30)]
    quads("shrubs", np.concatenate(shrubs), 0.045, material("shrub", srgb(70, 88, 52), 0.5, srgb(150, 160, 70)))
    blooms = np.concatenate([clump(a, 4.6, 0.55, (0.4, 0.25, 0.4), 34) for a in rng.uniform(0, 2 * np.pi, 12)])
    quads("blooms", blooms, 0.05, material("bloom", srgb(214, 196, 204), 0.6, srgb(230, 200, 200)))
    for k in range(18):
        a, r = rng.uniform(0, 2 * np.pi), rng.uniform(8, 12)
        bpy.ops.mesh.primitive_cylinder_add(radius=rng.uniform(0.08, 0.16), depth=6, location=(math.sin(a) * r, -math.cos(a) * r, 3))
        bpy.context.object.data.materials.append(material("bark", srgb(62, 52, 44), 0.8))
    lamp = material("lamp", (1.0, 0.62, 0.28), emit=70)
    for a in np.linspace(2.2, 5.0, 15):
        y = 2.05 + 0.30 * math.cos((a - 2.2) * 9)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.035, location=(math.sin(a) * 5.6, -math.cos(a) * 5.6, y), segments=12, ring_count=8)
        bpy.context.object.data.materials.append(lamp)
    bpy.ops.mesh.primitive_plane_add(size=60)
    bpy.context.object.data.materials.append(material("paving", srgb(74, 76, 80), 0.28))
    world = bpy.data.worlds.new("sky")
    sc.world = world
    nt = world.node_tree
    tc, sep, ramp = nt.nodes.new("ShaderNodeTexCoord"), nt.nodes.new("ShaderNodeSeparateXYZ"), nt.nodes.new("ShaderNodeValToRGB")
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs["Z"], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], nt.nodes["Background"].inputs[0])
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.0, (1.0, 0.72, 0.46, 1)
    e[1].position, e[1].color = 0.75, (0.36, 0.48, 0.68, 1)
    mid = e.new(0.28)
    mid.color = (0.74, 0.74, 0.76, 1)
    nt.nodes["Background"].inputs[1].default_value = 1.9
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy, sun.data.angle, sun.data.color = 16, 0.03, (1.0, 0.70, 0.40)
    from mathutils import Vector
    sun.rotation_euler = Vector(to_blender(SUN)).to_track_quat("Z", "Y").to_euler()
    sc.collection.objects.link(sun)

    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.type = "PANO"
    cam.data.panorama_type = "EQUIRECTANGULAR"
    cam.location = (0, 0, 0.62)
    cam.rotation_euler = (math.pi / 2, 0, math.pi)
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == "METAL"
    sc.cycles.device, sc.cycles.samples, sc.cycles.use_denoising = "GPU", 96, True
    sc.render.resolution_x, sc.render.resolution_y = 2048, 1024
    sc.render.image_settings.file_format = "OPEN_EXR"
    path = HERE.parent.parent / ".scratch" / "wet-dog-opus" / "garden.exr"
    sc.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(str(path))
    px = np.empty(2048 * 1024 * 4, np.float32)
    im.pixels.foreach_get(px)
    return px.reshape(1024, 2048, 4)[:, :, :3].astype(float)


def defocus(hdr, radius):
    """Disc bokeh with latitude-corrected horizontal extent, in linear light."""
    h, w, _ = hdr.shape
    out = np.zeros_like(hdr)
    pad = radius + 2
    src = np.concatenate([hdr[pad - 1::-1], hdr, hdr[:-pad - 1:-1]])
    prefix = np.concatenate([np.zeros((len(src), 1, 3)), np.cumsum(np.concatenate([src] * 3, 1), 1)], 1)
    for j in range(h):
        lat = (j + 0.5) / h * math.pi - math.pi / 2
        stretch = min(1 / max(math.cos(lat), 0.02), 30)
        total, acc = 0, 0
        for dy in range(-radius, radius + 1):
            half = int(round(math.sqrt(radius * radius - dy * dy) * stretch))
            half = min(half, w // 2 - 1)
            row = prefix[j + pad + dy]
            weight = 1 / stretch
            acc = acc + (row[w + half + 1:2 * w + half + 1] - row[w - half:2 * w - half]) * weight
            total += (2 * half + 1) * weight
        out[j] = acc / total
    return out


def slate_tile(n=1024, size=1.8):
    """Random ashlar paving with chipped edges, riven faces and sunken joints."""
    u = (np.arange(n) + 0.5) / n * size
    x, y = np.meshgrid(u, u)
    edge, shade, tilt = np.full((n, n), 1e3), np.zeros((n, n)), np.zeros((n, n))
    rows = np.cumsum([0, 0.42, 0.30, 0.46, 0.34, 0.28])
    wob = (fbm(np.stack([x.ravel(), y.ravel(), 0 * x.ravel()], -1) * 9, 3) - 0.5).reshape(n, n) * 0.014
    period = np.cos(np.pi * (2 * x / size - 1)) * 0.5 + 0.5
    wob = wob * np.minimum(1, 6 * period) * np.minimum(1, 6 * (np.cos(np.pi * (2 * y / size - 1)) * 0.5 + 0.5))
    for j in range(5):
        cuts = [0.0]
        while cuts[-1] < size - 0.62:
            cuts.append(cuts[-1] + rng.uniform(0.34, 0.66))
        cuts.append(size)
        shift = rng.uniform(0, size)
        xs = np.mod(x - shift, size)
        for a, b in zip(cuts[:-1], cuts[1:]):
            inside = (y >= rows[j]) & (y < rows[j + 1]) & (xs >= a) & (xs < b)
            d = np.minimum.reduce([y - rows[j], rows[j + 1] - y, xs - a, b - xs]) + wob
            edge = np.where(inside, d, edge)
            shade = np.where(inside, rng.uniform(-1, 1), shade)
            tilt = np.where(inside, rng.uniform(-0.05, 0.05) * (xs - a) + rng.uniform(-0.05, 0.05) * (y - rows[j]), tilt)

    def lattice(cells, seed):
        t = np.random.default_rng(seed).random((cells, cells))
        gx, gy = x / size * cells, y / size * cells
        i, j = gx.astype(int), gy.astype(int)
        f, g = gx - i, gy - j
        f, g = f * f * (3 - 2 * f), g * g * (3 - 2 * g)
        i1, j1 = (i + 1) % cells, (j + 1) % cells
        return (t[j, i] * (1 - f) + t[j, i1] * f) * (1 - g) + (t[j1, i] * (1 - f) + t[j1, i1] * f) * g

    def tiled(cells, seed, octaves):
        w = 0.5 ** np.arange(octaves)
        return sum(w[o] * lattice(cells * 2**o, seed + o) for o in range(octaves)) / w.sum()

    riven, grain = tiled(9, 21, 6), tiled(110, 41, 3)
    face = smoothstep(0.003, 0.014, edge)
    height = face * (0.62 + 2.0 * tilt + 0.9 * (riven - 0.5)) + 0.10 * (grain - 0.5)
    albedo = face * (0.42 + 0.10 * shade + 0.50 * (riven - 0.5) + 0.25 * (grain - 0.5)) + (1 - face) * 0.16
    return np.clip(np.stack([albedo, height, grain], -1), 0, 1)


def save(name, rgb, quality):
    h, w, _ = rgb.shape
    im = bpy.data.images.new(name, w, h, float_buffer=True, alpha=False)
    im.colorspace_settings.name = "Non-Color"
    im.pixels.foreach_set(np.concatenate([rgb, np.ones((h, w, 1))], -1).astype(np.float32).ravel())
    sc = bpy.context.scene
    fmt = sc.render.image_settings
    fmt.file_format, fmt.color_mode, fmt.quality = "WEBP", "RGB", quality
    sc.view_settings.view_transform = "Raw"
    im.save_render(str(HERE / name), scene=sc)
    print(name, (HERE / name).stat().st_size, "B", flush=True)


hdr = panorama()
print("pano mean", hdr.mean((0, 1)), "max", hdr.max())
hdr = defocus(np.minimum(hdr, 60), 15)
hdr = hdr.reshape(256, 4, 512, 4, 3).mean((1, 3))
save("garden.webp", np.cbrt(np.clip(hdr / RANGE, 0, 1)), 100)
save("slate.webp", slate_tile(), 84)
