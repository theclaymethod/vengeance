"""Sculpt, groom, rig, bake and reference-render the Wet Dog in headless Blender 5.3.

    Blender -b --factory-startup -P examples/wet-dog/build_dog_blender.py -- [geo] [rig] [maps] [ref] [face]

geo   writes dog_mesh.bin and dog_locks.bin next to this file, then rigs them.
rig   binds the written dog to the quadruped armature without touching its shape: adds joints and weights to both
      files, writes rig/joints.blood for the motion solver and saves .scratch/wet-dog-rig/dog_rig.blend.
maps  writes the coat and flow+AO bakes. Independent of geo, so both can run at once.
ref   renders .scratch/wet-dog-ref4/blender_ref.png with Cycles hair from the same lock data.
face  renders a portrait of the same scene.
"""

from __future__ import annotations

import math
import struct
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import bpy
import numpy as np
import openvdb
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SCRATCH = ROOT / ".scratch" / "wet-dog-ref4"
sys.path.insert(0, str(HERE))

import dog_groom as G  # noqa: E402
import dog_rig as R  # noqa: E402
import dog_sculpt as S  # noqa: E402

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else ["geo", "maps", "ref"]
BODY_VERTS = 20000
TEX = 1024
GUIDE_SCALE = 0.2
rng = np.random.default_rng(20270101)
T0 = time.time()


def log(*a):
    print(f"[{time.time() - T0:6.1f}s]", *a, flush=True)


def to_blender(p):
    p = np.asarray(p, float)
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)


def to_app(p):
    return np.stack([p[..., 0], p[..., 2], -p[..., 1]], -1)


def add_mesh(name, verts, faces, uv=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata(to_blender(verts).tolist(), [], [list(map(int, f)) for f in faces])
    me.update()
    me.shade_smooth()
    if uv is not None:
        layer = me.uv_layers.new(name="UVMap")
        idx = np.empty(len(me.loops), np.int32)
        me.loops.foreach_get("vertex_index", idx)
        layer.data.foreach_set("uv", uv[idx].astype(np.float32).ravel())
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def volume_mesh(name, grid, cell, lo):
    vdb = openvdb.FloatGrid(1.0)
    vdb.copyFromArray(grid.astype(np.float32))
    v, t, q = vdb.convertToPolygons(isovalue=0.0, adaptivity=0.0)
    return add_mesh(name, v * cell + lo, [*t, *q])


def activate(ob):
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


def positions(ob):
    v = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.vertices.foreach_get("co", v)
    return to_app(v.reshape(-1, 3))


def on_flap(ob):
    v = np.zeros(len(ob.data.vertices), np.float32)
    if "flap" in ob.data.attributes:
        ob.data.attributes["flap"].data.foreach_get("value", v)
    return v > 0.5


def sculpt_body(skin, flaps):
    ob, ears = volume_mesh("body", skin, S.CELL, S.LO), volume_mesh("ears", flaps, S.CELL, S.LO)
    for part, flap in ((ob, 0.0), (ears, 1.0)):
        part.data.attributes.new("flap", "FLOAT", "POINT").data.foreach_set("value", np.full(len(part.data.vertices), flap, np.float32))
    activate(ob)
    ears.select_set(True)
    bpy.ops.object.join()
    smooth = ob.modifiers.new("relax", "CORRECTIVE_SMOOTH")
    smooth.iterations, smooth.factor, smooth.use_only_smooth = 3, 0.5, True
    bpy.ops.object.modifier_apply(modifier="relax")
    p = positions(ob)
    face = G.smoothstep(0.42, 0.47, S.to_head(S.folded(p))[:, 2]) * (p[:, 1] > 0.55)
    paws = G.smoothstep(0.06, 0.03, p[:, 1])
    r = G.rig(p, on_flap(ob))
    thin = np.maximum(r["is_ear"], r["is_tail"]).astype(float)
    group = ob.vertex_groups.new(name="coarse")
    keep = np.round(np.clip(1 - 0.85 * face - 0.5 * paws - 0.8 * thin, 0.05, 1) * 10).astype(int)
    for level in range(1, 11):
        group.add(np.flatnonzero(keep == level).tolist(), level / 10, "REPLACE")
    dec = ob.modifiers.new("dec", "DECIMATE")
    dec.ratio = BODY_VERTS / len(p)
    dec.vertex_group, dec.vertex_group_factor = "coarse", 1.0
    bpy.ops.object.modifier_apply(modifier="dec")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.quads_convert_to_tris()
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004)
    bpy.ops.object.mode_set(mode="OBJECT")
    ob.data.shade_smooth()
    log("body", len(ob.data.vertices), "verts")
    return ob


def sculpt_nose():
    c = 0.00115 * S.NOSE_SCALE
    lo = np.array([-0.026, -0.024, -0.024]) * S.NOSE_SCALE
    n = (np.array([0.052, 0.046, 0.050]) * S.NOSE_SCALE / c).astype(int)
    ax = [lo[i] + c * np.arange(n[i]) for i in range(3)]
    grid = S.nose_sdf(np.stack(np.meshgrid(*ax, indexing="ij"), -1) / S.NOSE_SCALE) * S.NOSE_SCALE
    ob = volume_mesh("nose", grid, c, lo + S.NOSE)
    activate(ob)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.quads_convert_to_tris()
    bpy.ops.object.mode_set(mode="OBJECT")
    return ob


def sphere_patch(center, radius, fwd, lat0, lat1, nu, nv):
    """Latitude band of a sphere whose pole is `fwd`; uv = gaze-plane coordinates."""
    b = S.basis(fwd, (0, 0, -1) if abs(fwd[1]) > 0.9 else (0, 1, 0))
    a, t = np.meshgrid(np.linspace(0, 2 * np.pi, nu + 1), np.linspace(lat0, lat1, nv + 1))
    d = np.stack([np.sin(t) * np.cos(a), np.sin(t) * np.sin(a), np.cos(t)], -1)
    v = center + radius * d.reshape(-1, 3) @ b
    f = []
    for j in range(nv):
        for i in range(nu):
            k = j * (nu + 1) + i
            f += [(k, k + nu + 1, k + 1), (k + 1, k + nu + 1, k + nu + 2)]
    return v, f, np.stack([(t / np.pi).ravel(), (a / (2 * np.pi)).ravel()], -1)


def eyelid(center, fwd, side, nu=48, nv=9):
    """Almond ring from the lid margin out to the socket. uv = (ring, azimuth); scene.wgsl re-poses it to blink."""
    fwd = fwd / np.linalg.norm(fwd)
    out = np.cross([0, 1, 0], fwd) * side
    out /= np.linalg.norm(out)
    ring, a = np.meshgrid(np.linspace(0, 1, nv + 1), np.linspace(0, 2 * np.pi, nu + 1), indexing="ij")
    r = (0.0092 + 0.0068 * ring) * S.HEAD_SCALE
    local = np.stack([r * np.cos(a), r * np.sin(a) * 0.8, 0.0075 * S.HEAD_SCALE + 0 * r], -1).reshape(-1, 3)
    v = center + local @ np.stack([out, np.cross(fwd, out) * side, fwd])
    f = []
    for j in range(nv):
        for i in range(nu):
            k = j * (nu + 1) + i
            f += [(k, k + nu + 1, k + 1), (k + 1, k + nu + 1, k + nu + 2)]
    return v, f, np.stack([ring.ravel(), (a / (2 * np.pi)).ravel()], -1)


def sew_bandana(field):
    """Loosely twisted kerchief: slack folds at the collar, a point over the right chest, a knot at the left."""
    up = np.array([0.10, 0.90, 0.43])
    up /= np.linalg.norm(up)
    center = S.from_build(np.array([0.0, 0.582, 0.238]))
    front = np.array([0.0, 0.0, 1.0])
    front = front - up * (front @ up)
    front /= np.linalg.norm(front)
    side = np.cross(up, front)
    nphi, rows = 176, 26
    phi = np.linspace(-np.pi, np.pi, nphi + 1)
    e = np.cos(phi)[:, None] * front + np.sin(phi)[:, None] * side
    point = np.clip(1 - np.abs(phi + 0.42) / math.radians(100), 0, 1) ** 1.15
    knot = np.exp(-(((phi - 1.45) / 0.16) ** 2))
    drop = 0.090 * point + 0.062 * np.clip(1 - np.abs(phi - 1.47) / 0.24, 0, 1) ** 0.8
    slack = 0.5 + 0.5 * np.cos(phi + 0.2)

    def press(p, h):
        for _ in range(10):
            p = p + field.grad(p, 0.008) * (h - field(p))[:, None]
        return p

    sheet, arc = [], []
    profile = [(0.024, 0.0130), (0.019, 0.0215), (0.010, 0.0255), (0.001, 0.0200), (-0.006, 0.0175), (-0.013, 0.0240), (-0.021, 0.0265), (-0.027, 0.0215)]
    for k, (along, puff) in enumerate(profile):
        wave = 0.0042 * np.sin(phi * 5 + k * 0.9) + 0.0016 * np.sin(phi * 13 - k * 1.7)
        r = np.full(nphi + 1, 0.075)
        pinch = 1 - 0.75 * knot
        start = center + up * (along * pinch * (0.75 + 0.45 * slack) - 0.010 * slack + 0.9 * wave)[:, None]
        for _ in range(40):
            r = r + np.clip((puff + 0.004 * slack + wave + 0.009 * knot) - field(start + e * r[:, None]), -0.01, 0.01)
        sheet.append(start + e * r[:, None])
        arc.append(np.full(nphi + 1, k * 0.0085))
    p = sheet[-1].copy()
    for j in range(1, rows + 1):
        v = j / rows
        g = field.grad(p, 0.010)
        down = np.array([0.0, -1.0, 0.0]) - g * (-g[:, 1:2])
        lean = np.where(phi < 1.1, np.clip(-0.036 - p[:, 0], -0.05, 0.05) * 9.0, 0.0)
        down[:, 0] += lean * v
        down /= np.maximum(np.linalg.norm(down, axis=-1, keepdims=True), 1e-6)
        p = p + down * (drop / rows)[:, None]
        fold = (0.0046 * np.sin(phi * 5.0 + 2.6 * v + 0.6) + 0.0022 * np.sin(phi * 12.0 - 3.0 * v)) * np.sin(np.pi * min(0.25 + v * 0.9, 1)) * np.minimum(drop / 0.05, 1)
        p = press(p, 0.0205 + 0.004 * v + 0.007 * v * v * (phi < 1.1) + fold)
        sheet.append(p.copy())
        arc.append(0.0595 + drop * v)
    v = np.concatenate(sheet)
    uv = np.stack([np.tile(phi * 0.098, len(sheet)), np.concatenate(arc)], -1)
    f = []
    last = len(profile) - 1
    for j in range(len(sheet) - 1):
        for i in range(nphi):
            if j >= last and max(drop[i], drop[i + 1]) <= 0:
                continue
            k = j * (nphi + 1) + i
            f += [(k, k + 1, k + nphi + 1), (k + 1, k + nphi + 2, k + nphi + 1)]
    ob = add_mesh("bandana", v, f, uv)
    log("bandana", len(v), "verts")
    return ob


def mesh_arrays(ob):
    """Indexed vertex arrays split on UV seams."""
    me = ob.data
    me.calc_loop_triangles()
    tri = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get("loops", tri)
    vi = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get("vertex_index", vi)
    nrm = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("normal", nrm)
    st = np.zeros(len(me.loops) * 2, np.float32)
    if me.uv_layers:
        me.uv_layers.active.data.foreach_get("uv", st)
    st = st.reshape(-1, 2)
    key = np.concatenate([vi[:, None], np.round(st * 1e5).astype(np.int64)], 1)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return positions(ob)[vi[first]], to_app(nrm.reshape(-1, 3))[vi[first]], st[first], inv.reshape(-1)[tri], on_flap(ob)[vi[first]]


def scatter_roots(ob):
    me = ob.data
    me.calc_loop_triangles()
    tv = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get("vertices", tv)
    p = positions(ob)
    nrm = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("normal", nrm)
    nrm = to_app(nrm.reshape(-1, 3))
    a, b, c = (p[tv[k::3]] for k in range(3))
    area = np.linalg.norm(np.cross(b - a, c - a), axis=-1) / 2
    log("skin area %.3f m2" % area.sum())
    pick = rng.choice(len(area), 320000, p=area / area.sum())
    r1, r2 = np.sqrt(rng.random(len(pick))), rng.random(len(pick))
    w = np.stack([1 - r1, r1 * (1 - r2), r1 * r2], -1)
    tri = tv.reshape(-1, 3)[pick]
    pts = (p[tri] * w[..., None]).sum(1)
    n = (nrm[tri] * w[..., None]).sum(1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    flap = on_flap(ob)[tri[:, 0]]
    r = G.rig(pts, flap)
    h = S.to_head(S.folded(pts))
    eye = (h - S.HEAD_EYE) @ S.basis(S.EYE_FWD).T
    clear_eye = (np.hypot(eye[:, 0] / 0.0130, (eye[:, 1] + 0.0008) / 0.0098) > 1) | (eye[:, 2] < -0.002)
    nose = (pts - S.NOSE) / (np.array([0.0215, 0.0165, 0.0190]) * S.NOSE_SCALE)
    clear_nose = np.linalg.norm(nose, axis=-1) > 1
    lip = S.lip_line(h) > 0.0030
    sole = (pts[:, 1] > 0.004) & (n[:, 1] > -0.75) | (pts[:, 1] > 0.06)
    buried = np.where(flap, S.skin_sdf(pts), 1.0) < -0.001
    ok = ~buried & clear_eye & clear_nose & lip & sole & (G.lip_spot(pts) < 0.3)
    pts, n, flap = pts[ok], n[ok], flap[ok]
    gap = G.spacing(pts, {k: v[ok] for k, v in r.items()})
    cell = np.floor(pts / (gap * 0.55)[:, None]).astype(np.int64)
    _, first = np.unique(np.concatenate([cell, np.round(gap * 1e4).astype(np.int64)[:, None], flap[:, None]], 1), axis=0, return_index=True)
    first = rng.permutation(first)
    kd = KDTree(len(first))
    for i, q in enumerate(pts[first]):
        kd.insert(q, i)
    kd.balance()
    alive = np.ones(len(first), bool)
    for i, j in enumerate(first):
        if alive[i]:
            for _, k, _ in kd.find_range(pts[j], gap[j] * 0.92):
                if k > i and flap[first[k]] == flap[j]:
                    alive[k] = False
    keep = first[alive]
    return pts[keep], n[keep], gap[keep], flap[keep]


def sky_exposure(ob, p, n, rays=40, reach=0.45):
    """Cosine-weighted visibility at coat height, with a damp-floor bounce."""
    bvh = BVHTree.FromPolygons([tuple(v) for v in positions(ob)], [tuple(f.vertices) for f in ob.data.polygons])
    i = np.arange(rays) + 0.5
    z, a = np.sqrt(1 - i / rays), np.pi * (1 + 5**0.5) * i
    hemi = np.stack([np.sqrt(1 - z * z) * np.cos(a), np.sqrt(1 - z * z) * np.sin(a), z], -1)
    out = np.empty(len(p))
    for k in range(len(p)):
        b = S.basis(n[k], (0.01, 1, 0) if abs(n[k][1]) < 0.9 else (1, 0, 0))
        dirs = hemi @ b
        o = Vector(p[k] + n[k] * 0.026)
        vis = 0.0
        for d in dirs:
            if bvh.ray_cast(o, Vector(d), reach)[0] is None:
                vis += 1.0 if d[1] > -0.1 else 0.30
        out[k] = vis / rays
    return out


def image(name, size, pixels=None, non_color=True):
    im = bpy.data.images.new(name, size, size, float_buffer=True, alpha=False)
    if non_color:
        im.colorspace_settings.name = "Non-Color"
    if pixels is not None:
        im.pixels.foreach_set(pixels.astype(np.float32).ravel())
    return im


def read(im):
    px = np.empty(im.size[0] * im.size[1] * 4, np.float32)
    im.pixels.foreach_get(px)
    return px.reshape(-1, 4)


def bake(ob, kind, size, samples, socket=None):
    im = image("bake_" + kind, size)
    mat = bpy.data.materials.new("bake")
    nt = mat.node_tree
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = im
    nt.nodes.active = tex
    if socket:
        geo = nt.nodes.new("ShaderNodeNewGeometry")
        em = nt.nodes.new("ShaderNodeEmission")
        nt.links.new(geo.outputs[socket], em.inputs["Color"])
        nt.links.new(em.outputs[0], nt.nodes["Material Output"].inputs["Surface"])
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    activate(ob)
    sc = bpy.context.scene
    sc.cycles.samples = samples
    sc.render.bake.margin = 6
    bpy.ops.object.bake(type=kind)
    return read(im)


def save_webp(name, rgb, quality):
    """rgb is already display-encoded, bottom-up rows."""
    im = image(name, int(math.sqrt(len(rgb))), np.concatenate([rgb, np.ones((len(rgb), 1))], 1))
    sc = bpy.context.scene
    fmt = sc.render.image_settings
    fmt.file_format, fmt.color_mode, fmt.quality = "WEBP", "RGB", quality
    sc.view_settings.view_transform = "Raw"
    im.save_render(str(HERE / name), scene=sc)
    log(name, (HERE / name).stat().st_size, "B")


def flood(rgb, live):
    """Push-pull fill so seams and mips never read empty atlas texels."""
    n = int(math.sqrt(len(rgb)))
    c, w = rgb.reshape(n, n, 3) * live.reshape(n, n, 1), live.reshape(n, n, 1).astype(float)
    levels = [(c, w)]
    while n > 1:
        n //= 2
        c, w = (a.reshape(n, 2, n, 2, -1).sum((1, 3)) for a in levels[-1])
        levels.append((c / np.maximum(w, 1), np.minimum(w, 1)))
    fill = levels[-1][0]
    for c, w in levels[-2::-1]:
        up = fill.repeat(2, 0).repeat(2, 1)
        fill = np.where(w > 0, c / np.maximum(w, 1e-6), up)
    return fill.reshape(-1, 3)


def encode_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def octa(n):
    n = n / np.maximum(np.abs(n).sum(-1, keepdims=True), 1e-9)
    xz = n[:, [0, 2]]
    flip = (1 - np.abs(xz[:, ::-1])) * np.where(xz >= 0, 1, -1)
    return np.where(n[:, 1:2] < 0, flip, xz) * 0.5 + 0.5


def u8(v):
    return np.clip(np.round(np.asarray(v) * 255), 0, 255).astype(np.uint8)


def pack_mesh(parts):
    """u32 header [DOG1, parts, vertices, indices, (first index, count, base vertex) x parts]; 24-byte vertices; u16 indices."""
    verts, idx, ranges, base = [], [], [], 0
    for p, n, uv, tri, flap in parts:
        r = G.rig(p, flap)
        rec = np.zeros(len(p), dtype=[("p", "<u2", 4), ("n", "i1", 4), ("uv", "<f2", 2), ("w", "u1", 4), ("s", "u1", 4)])
        rec["p"][:, :3] = np.round(np.clip((p - S.LO) / (S.HI - S.LO), 0, 1) * 65535)
        rec["n"][:, :3] = np.round(n * 127)
        rec["uv"] = uv
        side = np.sign(p[:, 0])
        rec["w"] = np.stack([u8(r["twist"]), u8(r["head"]), u8(0.5 + 0.5 * r["ear"] * side), u8(r["tail"])], -1)
        rec["s"] = np.stack([u8(r["u"]), u8(r["ang"]), np.zeros(len(p), np.uint8), np.zeros(len(p), np.uint8)], -1)
        ranges.append((sum(len(i) for i in idx), len(tri), base))
        assert len(p) < 65536
        verts.append(rec.tobytes())
        idx.append(tri.astype("<u2"))
        base += len(p)
    head = struct.pack("<4sIII", b"DOG1", len(parts), base, sum(map(len, idx))) + b"".join(struct.pack("<III", *r) for r in ranges)
    (HERE / "dog_mesh.bin").write_bytes(head + b"".join(verts) + np.concatenate(idx).tobytes())
    log("dog_mesh.bin", (HERE / "dog_mesh.bin").stat().st_size, "B", ranges)


def pack_locks(L):
    """u32 header [LOCK, count, guide points, 0]; u16 root[3]; i16 guide offsets[3 x 7]; u8 meta[16]."""
    N = len(L["root"])
    r = G.rig(L["root"], L["flap"])
    side = np.sign(L["root"][:, 0])
    root = np.round(np.clip((L["root"] - S.LO) / (S.HI - S.LO), 0, 1) * 65535).astype("<u2")
    off = np.round(np.clip((L["guides"][:, 1:] - L["guides"][:, :1]) / GUIDE_SCALE, -1, 1) * 32767).astype("<i2")
    meta = np.stack([
        *octa(L["normal"]).T * 255, *np.sqrt(L["color"]).T * 255, L["ao"] * 255,
        L["curl"] / 0.010 * 255, L["wave"] / 0.10 * 255, L["radius"] / 0.016 * 255,
        r["u"] * 255, r["ang"] * 255, r["twist"] * 255, r["head"] * 255,
        (0.5 + 0.5 * r["ear"] * side) * 255, r["tail"] * 255, L["length"] / 0.20 * 255,
    ], -1)
    blob = struct.pack("<4sIII", b"LOCK", N, G.GUIDE_POINTS, 0) + root.tobytes() + off.tobytes()
    blob += np.clip(np.round(meta), 0, 255).astype(np.uint8).tobytes()
    (HERE / "dog_locks.bin").write_bytes(blob)
    log("dog_locks.bin", len(blob), "B", N, "locks")


def load_mesh_parts():
    """Records, triangles and part ranges of dog_mesh.bin, rigged or not."""
    blob = (HERE / "dog_mesh.bin").read_bytes()
    magic, parts, count, indices = struct.unpack_from("<4sIII", blob)
    ranges = [struct.unpack_from("<III", blob, 16 + 12 * i) for i in range(parts)]
    start = 16 + 12 * parts
    rec = np.frombuffer(blob, dtype=[("p", "<u2", 4), ("n", "i1", 4), ("uv", "<f2", 2), ("w", "u1", 4), ("s", "u1", 4)], count=count, offset=start).copy()
    if magic == b"DOG1":
        flap = (rec["s"][:, 0] == 46) & (rec["w"][:, 1] == 255)
        rec["p"][:, 3] = rec["s"][:, 0].astype(np.uint16) * 257
        rec["n"][:, 3] = np.where(flap, -127, np.round(rec["w"][:, 1] / 255 * 127))
    return rec, np.frombuffer(blob, "<u2", indices, start + count * 24), ranges


def load_lock_roots():
    blob = (HERE / "dog_locks.bin").read_bytes()
    _, count, points, _ = struct.unpack_from("<4sIII", blob)
    base = blob[16:16 + count * (6 + (points - 1) * 6 + 16)]
    meta = np.frombuffer(base[-16 * count:], np.uint8).reshape(-1, 16)
    root = np.frombuffer(base, "<u2", count * 3).reshape(-1, 3)
    return base, count, points, root, (meta[:, 9] == 46) & (meta[:, 12] == 255)


def build_armature():
    ob = bpy.data.objects.new("dog", bpy.data.armatures.new("dog"))
    bpy.context.scene.collection.objects.link(ob)
    activate(ob)
    bpy.ops.object.mode_set(mode="EDIT")
    for name, parent, head, tail in R.BONES:
        bone = ob.data.edit_bones.new(name)
        bone.head, bone.tail = to_blender(head), to_blender(tail)
        if parent:
            bone.parent = ob.data.edit_bones[parent]
            bone.use_connect = bool(np.allclose(bone.parent.tail, bone.head, atol=1e-5))
    bpy.ops.object.mode_set(mode="OBJECT")
    return ob


def bind(ob, armature, w):
    """Vertex groups plus a preserve-volume armature modifier, the same dual-quaternion blend scene.wgsl runs."""
    for b, (name, *_) in enumerate(R.BONES):
        group = ob.vertex_groups.new(name=name)
        for v in np.flatnonzero(w[:, b] > 1e-4):
            group.add([int(v)], float(w[v, b]), "REPLACE")
    ob.parent = armature
    mod = ob.modifiers.new("armature", "ARMATURE")
    mod.object, mod.use_deform_preserve_volume = armature, True
    activate(ob)
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=R.INFLUENCES)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    out = np.zeros_like(w)
    for v in ob.data.vertices:
        for g in v.groups:
            out[v.index, g.group] = g.weight
    return R.quantize(out)


def rig_dog():
    rec, tri, ranges = load_mesh_parts()
    base, count, points, root, lock_flap = load_lock_roots()
    span = S.HI - S.LO
    where = rec["p"][:, :3] / 65535 * span + S.LO
    armature = build_armature()
    names = ("body", "nose", "bandana", "eye_R", "eye_L", "lid_R", "lid_L")
    ends = [*(r[2] for r in ranges[1:]), len(rec)]
    for name, (first, size, lo), hi in zip(names, ranges, ends):
        p, flap = where[lo:hi], rec["n"][lo:hi, 3] == -127
        if name in ("body", "bandana"):
            w = R.weights(p, flap, cloth=name == "bandana")
        else:
            w = np.zeros((hi - lo, len(R.BONES)))
            w[:, R.INDEX["head"]] = 1
        ob = add_mesh(name, p, tri[first:first + size].reshape(-1, 3))
        rec["w"][lo:hi], rec["s"][lo:hi] = bind(ob, armature, w)
        log("bound", name, hi - lo)
    fur = add_mesh("fur_roots", root / 65535 * span + S.LO, [])
    joints, weight = bind(fur, armature, R.weights(root / 65535 * span + S.LO, lock_flap))
    log("bound fur", count)

    head = struct.pack("<4sIII", b"DOG2", len(ranges), len(rec), len(tri)) + b"".join(struct.pack("<III", *r) for r in ranges)
    (HERE / "dog_mesh.bin").write_bytes(head + rec.tobytes() + tri.tobytes())
    (HERE / "dog_locks.bin").write_bytes(struct.pack("<4sIII", b"LOC2", count, points, len(R.BONES)) + base + joints.tobytes() + weight.tobytes())
    (HERE / "rig").mkdir(exist_ok=True)
    R.write_joints(HERE / "rig" / "joints.blood")
    path = ROOT / ".scratch" / "wet-dog-rig" / "dog_rig.blend"
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)
    log("rigged", len(R.BONES), "bones")


def principled(name, color, rough, **inputs):
    m = bpy.data.materials.new(name)
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    for k, v in inputs.items():
        b.inputs[k].default_value = v
    return m


def vertex_color(ob, rgb, mat):
    at = ob.data.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
    at.data.foreach_set("color", np.concatenate([rgb, np.ones((len(rgb), 1))], 1).astype(np.float32).ravel())
    nt = mat.node_tree
    node = nt.nodes.new("ShaderNodeVertexColor")
    node.layer_name = "Col"
    nt.links.new(node.outputs["Color"], nt.nodes["Principled BSDF"].inputs["Base Color"])
    ob.data.materials.clear()
    ob.data.materials.append(mat)


def plaid(uv):
    """Bias-cut orange / navy / yellow twill over burgundy, linear RGB."""
    a, b = (uv[:, 0] + uv[:, 1]) / math.sqrt(2), (uv[:, 0] - uv[:, 1]) / math.sqrt(2)
    wine, rust, cream, navy = G.srgb(112, 42, 40), G.srgb(206, 102, 46), G.srgb(236, 188, 104), G.srgb(40, 62, 112)

    def warp(t):
        t = np.mod(t / 0.052, 1.0)
        c = np.tile(wine, (len(t), 1))
        for lo, hi, col in ((0.24, 0.50, rust), (0.50, 0.545, cream), (0.545, 0.80, navy), (0.655, 0.69, cream), (0.90, 0.93, cream), (0.08, 0.11, navy)):
            c = np.where(((t > lo) & (t < hi))[:, None], col, c)
        return c

    return 0.5 * (warp(a) + warp(b))


def reference_scene(body, nose, eyes, bandana, L):
    sc = bpy.context.scene
    body_p = positions(body)
    vertex_color(body, G.coat_color(body_p) * 0.4, principled("skin", (0.1, 0.1, 0.1), 0.8))
    nose.data.materials.clear()
    nose.data.materials.append(principled("leather", (0.012, 0.010, 0.011), 0.34, **{"Coat Weight": 0.5, "Coat Roughness": 0.18}))
    for ob, iris in eyes:
        st = np.empty(len(ob.data.loops) * 2, np.float32)
        ob.data.uv_layers.active.data.foreach_get("uv", st)
        vi = np.empty(len(ob.data.loops), np.int32)
        ob.data.loops.foreach_get("vertex_index", vi)
        t = np.zeros(len(ob.data.vertices))
        az = np.zeros(len(ob.data.vertices))
        t[vi], az[vi] = st[0::2] * np.pi, st[1::2]
        fib = 0.75 + 0.5 * G.value_noise(np.stack([az * 60, t * 4, t * 0], -1))
        c = iris * fib[:, None] * (1 - 0.75 * G.smoothstep(0.62, 0.84, t))[:, None]
        c = np.where((t < 0.42)[:, None], 0.002, c)
        c = np.where((t > 0.86)[:, None], G.srgb(120, 96, 86), c)
        vertex_color(ob, c, principled("eye", (0, 0, 0), 0.25, **{"Coat Weight": 1.0, "Coat Roughness": 0.02}))
    st = np.empty(len(bandana.data.loops) * 2, np.float32)
    bandana.data.uv_layers.active.data.foreach_get("uv", st)
    vi = np.empty(len(bandana.data.loops), np.int32)
    bandana.data.loops.foreach_get("vertex_index", vi)
    uv = np.zeros((len(bandana.data.vertices), 2))
    uv[vi] = st.reshape(-1, 2)
    lo, hi = uv.min(0), uv.max(0)
    bandana.data.uv_layers.active.data.foreach_set("uv", ((st.reshape(-1, 2) - lo) / (hi - lo)).astype(np.float32).ravel())
    k = (np.arange(1024) + 0.5) / 1024
    gx, gy = np.meshgrid(k, k)
    texel = plaid(np.stack([gx.ravel(), gy.ravel()], -1) * (hi - lo) + lo)
    flannel = principled("flannel", (0.2, 0.05, 0.05), 0.9, **{"Sheen Weight": 0.4})
    tex = flannel.node_tree.nodes.new("ShaderNodeTexImage")
    tex.image = image("plaid", 1024, np.concatenate([texel, np.ones((len(texel), 1))], 1))
    flannel.node_tree.links.new(tex.outputs["Color"], flannel.node_tree.nodes["Principled BSDF"].inputs["Base Color"])
    bandana.data.materials.append(flannel)

    children, pts = 22, 12
    phase = rng.uniform(0, 2 * np.pi, len(L["root"]))
    st = G.expand_strands(L["guides"], L["normal"], L["radius"], L["length"], L["curl"], L["wave"], phase, children, pts, rng)
    count = st.shape[0] * children
    curves = bpy.data.hair_curves.new("coat")
    curves.add_curves([pts] * count)
    curves.attributes["position"].data.foreach_set("vector", to_blender(st.reshape(-1, 3)).astype(np.float32).ravel())
    rad = curves.attributes.get("radius") or curves.attributes.new("radius", "FLOAT", "POINT")
    taper = np.tile(0.00016 * (1 - 0.75 * np.linspace(0, 1, pts) ** 2), count)
    rad.data.foreach_set("value", taper.astype(np.float32))
    col = np.repeat(L["color"], children, 0) * rng.uniform(0.72, 1.25, (count, 1))
    at = curves.attributes.new("tint", "FLOAT_COLOR", "CURVE")
    at.data.foreach_set("color", np.concatenate([col, np.ones((count, 1))], 1).astype(np.float32).ravel())
    ob = bpy.data.objects.new("coat", curves)
    sc.collection.objects.link(ob)
    m = bpy.data.materials.new("hair")
    nt = m.node_tree
    nt.nodes.clear()
    hair = nt.nodes.new("ShaderNodeBsdfHairPrincipled")
    hair.parametrization = "COLOR"
    hair.inputs["Roughness"].default_value = 0.34
    hair.inputs["Radial Roughness"].default_value = 0.5
    attr = nt.nodes.new("ShaderNodeAttribute")
    attr.attribute_name = "tint"
    nt.links.new(attr.outputs["Color"], hair.inputs["Color"])
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(hair.outputs[0], out.inputs[0])
    curves.materials.append(m)
    log("cycles hair", count, "strands")

    w = bpy.data.worlds.new("sky")
    sc.world = w
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.50, 0.56, 0.66, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.55
    bpy.ops.mesh.primitive_plane_add(size=12)
    bpy.context.object.data.materials.append(principled("slate", (0.05, 0.052, 0.055), 0.35))
    for kind, loc, energy, size, color in (("AREA", (-1.3, -2.2, 1.9), 62, 1.4, (1, 0.97, 0.93)), ("AREA", (1.5, 1.9, 1.3), 90, 0.5, (1.0, 0.74, 0.46))):
        data = bpy.data.lights.new("l", kind)
        data.energy, data.size, data.color = energy, size, color
        lo = bpy.data.objects.new("l", data)
        lo.location = loc
        lo.rotation_euler = (Vector(loc) - Vector((0, -0.1, 0.4))).to_track_quat("Z", "Y").to_euler()
        sc.collection.objects.link(lo)


def shoot(path, az, el, dist, target, size, lens=58, samples=72):
    sc = bpy.context.scene
    cam = sc.camera or bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    if not sc.camera:
        sc.collection.objects.link(cam)
        sc.camera = cam
    t = Vector(to_blender(np.array(target)))
    d = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.location = t + d * dist
    cam.rotation_euler = d.to_track_quat("Z", "Y").to_euler()
    cam.data.lens = lens
    sc.render.resolution_x, sc.render.resolution_y = size
    sc.cycles.samples, sc.cycles.use_denoising = samples, True
    sc.render.image_settings.file_format = "PNG"
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.look = "AgX - Medium High Contrast"
    sc.view_settings.exposure = 0.75
    sc.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    log("rendered", path.name)


def bake_maps(body):
    """Coat colour and combing + occlusion, in the body atlas."""
    others = [o for o in bpy.context.scene.objects if o is not body and not o.hide_render]
    for o in others:
        o.hide_render = True
    pos = to_app(bake(body, "EMIT", TEX, 1, "Position")[:, :3].astype(float))
    nrm = to_app(bake(body, "EMIT", TEX, 1, "Normal")[:, :3].astype(float))
    ao = bake(body, "AO", TEX, 48)[:, 0]
    nrm /= np.maximum(np.linalg.norm(nrm, axis=-1, keepdims=True), 1e-6)
    live = np.abs(pos).sum(-1) > 1e-6
    rgb, flow = np.zeros((len(pos), 3)), np.zeros((len(pos), 3))

    def paint(part):
        r = G.rig(pos[part])
        comb, _ = G.groom_params(pos[part], nrm[part], r)
        rgb[part] = encode_srgb(G.coat_color(pos[part], r))
        flow[part] = np.concatenate([octa(comb), ao[part][:, None]], 1)

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(paint, np.array_split(np.flatnonzero(live), 24)))
    save_webp("coat.webp", flood(rgb, live), 86)
    save_webp("flow_ao.webp", flood(flow, live), 84)
    for o in others:
        o.hide_render = False


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    SCRATCH.mkdir(parents=True, exist_ok=True)
    if set(ARGS) == {"rig"}:
        rig_dog()
        return
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == "METAL"
    sc.cycles.device = "GPU"

    skin, flaps = S.sample_grid(S.skin_sdf), S.sample_grid(S.flap_sdf)
    log("volume", skin.shape)
    body, nose = sculpt_body(skin, flaps), sculpt_nose()
    bandana = sew_bandana(S.Field(S.smin(skin, flaps, 0.008)))
    eyes, lids = [], []
    for side, iris in ((-1, G.srgb(142, 84, 42)), (1, G.srgb(150, 166, 178))):
        c, f = S.EYE * np.array([side, 1, 1]), S.EYE_FWD * np.array([side, 1, 1])
        v, t, uv = sphere_patch(c, S.EYE_R, f, 0.0, 1.9, 48, 30)
        eyes.append((add_mesh("eye", v, t, uv), iris))
        v, t, uv = eyelid(c, f, side)
        lids.append(add_mesh("lid", v, t, uv))
        lids[-1].hide_render = True

    if "maps" in ARGS:
        bake_maps(body)
    if not {"geo", "ref", "face"} & set(ARGS):
        return

    root, normal, gap, flap = scatter_roots(body)
    log(len(root), "locks")
    cloth = positions(bandana)
    used = np.zeros(len(cloth), bool)
    used[[i for p in bandana.data.polygons for i in p.vertices]] = True
    kd = KDTree(int(used.sum()))
    for i, q in enumerate(cloth[used]):
        kd.insert(q, i)
    kd.balance()

    def under_cloth(p):
        return G.smoothstep(0.0265, 0.0400, np.array([kd.find(q)[2] for q in p]))

    r = G.rig(root, flap)
    guides, length, curl, wave = G.grow_locks(root, normal, r, S.Field(skin), S.Field(flaps), rng, under_cloth)
    inner = r["is_ear"] & (normal[:, 0] * np.sign(root[:, 0]) < -0.3)
    L = dict(
        flap=flap, root=root, normal=normal, guides=guides, length=length, curl=curl, wave=wave, radius=gap * 0.66,
        color=np.clip(G.coat_color(root + rng.normal(0, 0.0012, root.shape), r) * rng.uniform(0.86, 1.14, (len(root), 1)) * np.where(inner, 0.62, 1.0)[:, None], 0, 1),
        ao=sky_exposure(body, root, normal),
    )
    log("groomed")

    if "geo" in ARGS:
        parts = [mesh_arrays(o) for o in (body, nose, bandana, eyes[0][0], eyes[1][0], lids[0], lids[1])]
        parts[0][2][:, 1] = 1 - parts[0][2][:, 1]
        pack_mesh(parts)
        pack_locks(L)

    if "ref" in ARGS or "face" in ARGS:
        reference_scene(body, nose, eyes, bandana, L)
        if "ref" in ARGS:
            shoot(SCRATCH / "blender_ref.png", 0.78, 0.20, 2.30, (0.0, 0.45, 0.0), (1280, 1000), samples=64)
        if "face" in ARGS:
            shoot(SCRATCH / "blender_face.png", 0.14, 0.16, 1.05, (0.0, 0.710, 0.34), (700, 700), samples=32)
            shoot(SCRATCH / "blender_side.png", 1.50, 0.08, 2.40, (0.0, 0.46, -0.05), (600, 600), samples=20)
    if "geo" in ARGS:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        rig_dog()
    log("done")


main()
