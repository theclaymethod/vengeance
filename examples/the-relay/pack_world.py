#!/usr/bin/env python3
"""Bake THE RELAY's Mars set into relay_world.bin.gz (RLYW v1), leaving relay_geo.bin untouched.

Source parts come from the project's public Assets/Geometry (CC BY 4.0) and Assets/stock (Poly Haven CC0).
usage: pack_world.py SOURCE_DIR

Layout: magic, version, section count, data offset; then 48-byte records
  kind, offset, a, b, c, d, six f32. Offsets are relative to the data block.
  kind 1 mesh     a=verts b=index_offset c=indices d=role f=bmin, bsize     20-byte RLYG v2 vertices
                  role 0 fixed, 1 rover body, 2 wheel close up, 3 Starship, 4 wheel at a distance
  kind 2 stones   a=verts b=index_offset c=indices       f=bmin, bsize      u16x4 position and shade, oct16 normal
  kind 3 height   a=grid size b=ao_offset                f=half extent, zmin, zrange
"""
import gzip, json, lzma, struct, sys
from pathlib import Path
import numpy as np
from PIL import Image
import scipy.sparse as sp
import scipy.sparse.csgraph as csg
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent
SRC = Path(sys.argv[1])
PARTS = {v["blob"]: v for v in json.loads((ROOT / "src_data/Assets/parts.json").read_text()).values()}
ns = {}
exec((ROOT / "src_data/src/palette.py").read_text(), ns)
COATS = np.array([(*c[1], c[2], c[3]) for c in ns["coats"]], "f4")
CORRIDOR = (40.0, 130.0, 130.0, 290.0)

def decode(blob):
    s = PARTS[blob]
    nv, cols = s["vertices"], s["columns"]
    raw = np.frombuffer(lzma.decompress((SRC / blob).read_bytes()), np.uint8)
    cut = nv * len(cols) * 4
    u = raw[:cut].reshape(4, -1).T.copy().view("<u4").reshape(len(cols), nv).copy()
    u[:3] = np.cumsum(u[:3], axis=1, dtype="u4")
    f = np.cumsum(raw[cut:].reshape(4, -1).T.copy().view("<u4").ravel(), dtype="u4")
    d = dict(zip(cols, u.view("<f4")))
    return np.stack([d[0], d[1], d[2]], 1), d, f.reshape(-1, 3).astype("i8")

def components(nv, f):
    g = sp.coo_matrix((np.ones(len(f) * 2, "u1"), (f[:, [0, 1]].ravel(), f[:, [1, 2]].ravel())), shape=(nv, nv))
    return csg.connected_components(g, directed=False)[1]

def compact(f):
    used, inv = np.unique(f, return_inverse=True)
    return used, inv.reshape(-1, 3)

def blocks(f, limit=65000):
    """Split triangles into runs that each reference fewer than 65,536 vertices."""
    start = 0
    while start < len(f):
        lo, hi = start + 1, len(f)
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if len(np.unique(f[start:mid])) <= limit: lo = mid
            else: hi = mid - 1
        yield f[start:lo]
        start = lo

def weld(p, n, m, extra, f, cell, facing=2):
    """Cluster by position, material and facing so creases survive."""
    key = np.c_[np.floor(p / cell), m, np.round(n * facing)].astype("i4")
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inv = inv.ravel(); w = np.bincount(inv)[:, None]
    avg = lambda a: np.stack([np.bincount(inv, a[:, k]) for k in range(a.shape[1])], 1) / w
    f = inv[f]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])]
    f = f[np.sort(np.unique(np.sort(f, axis=1), axis=0, return_index=True)[1])]
    return avg(p), avg(n), m[first], avg(extra[:, None])[:, 0], f

def smooth_normals(p, f):
    fn = np.cross(p[f[:, 1]] - p[f[:, 0]], p[f[:, 2]] - p[f[:, 0]])
    n = np.stack([np.bincount(f.ravel(), np.repeat(fn[:, k], 3), len(p)) for k in range(3)], 1)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)

def oct16(n):
    n = n / np.maximum(np.abs(n).sum(1, keepdims=True), 1e-9)
    o = n[:, :2].copy(); s = np.where(o >= 0, 1.0, -1.0); k = n[:, 2] < 0
    o[k] = ((1 - np.abs(n[:, 1::-1])) * s)[k]
    return np.round(np.clip(o, -1, 1) * 32767).astype("<i2")

data, table = bytearray(), []
def put(b):
    while len(data) % 4: data.append(0)
    o = len(data); data.extend(b); return o
def quant(p):
    lo = p.min(0); size = np.maximum(p.max(0) - lo, 1e-6)
    return np.round((p - lo) / size * 65535).astype("<u2"), lo, size

def add_mesh(p, n, rgb, rough, metal, ao, cls, f, role=0):
    srgb = np.where(rgb <= .0031308, rgb * 12.92, 1.055 * np.maximum(rgb, 1e-9) ** (1 / 2.4) - .055)
    for part in blocks(f):
        u, i = compact(part); q, lo, size = quant(p[u])
        r = np.zeros(len(u), np.dtype([("p", "<u2", 4), ("n", "<i2", 2), ("c", "u1", 4), ("m", "u1", 4)]))
        r["p"][:, :3] = q; r["p"][:, 3] = np.clip(ao[u] / 1.3, 0, 1) * 65535
        r["n"] = oct16(n[u]); r["c"][:, :3] = np.round(np.clip(srgb[u], 0, 1) * 255)
        r["c"][:, 3] = np.round(rough[u] * 255); r["m"][:, 0] = np.round(metal[u] * 255); r["m"][:, 1] = cls[u]
        table.append((1, put(r.tobytes()), len(u), put(i.astype("<u2").tobytes()), i.size, role, *lo, *size))

CLASS = {23: 1, 25: 3, 6: 4, 11: 9, 39: 9, 10: 6, 50: 6, 36: 6, 12: 5}
def add_coated(p, n, m, ao, f, role=0, classes=CLASS):
    c = COATS[m]; cls = np.array([classes.get(int(k), 0) for k in range(len(COATS))], "u1")[m]
    add_mesh(p, n, c[:, :3], c[:, 3], c[:, 4], ao, cls, f, role)

# Full-detail body, nose and driver, then the wheel and the ship. relay_geo.bin holds the same parts clustered at 15-300 mm.
RIG = [(b, c, 1, CLASS) for b, c in (("124.xz", .002), ("125.xz", .009), ("126.xz", .0007), ("127.xz", .003), ("128.xz", .0035), ("129.xz", .002), ("130.xz", .012), ("118.xz", .022), ("121.xz", .014), ("122.xz", .022))]
RIG += [("161.xz", c, r, {9: 2, 24: 2, 25: 3}) for c, r in ((.005, 2), (.016, 4))]
RIG += [(f"{i:03d}.xz", c, 3, {19: 1}) for i, c in ((85, .09), (86, .09), (87, .12), (88, .06), (89, .06), (90, .06), (91, .06), (42, .05))]
SHIP_SECTIONS = {}
for blob, cell, role, classes in RIG:
    start = len(table)
    if role == 3: SHIP_SECTIONS[blob] = range(start, start)
    p, d, f = decode(blob); m = np.round(d[6]).astype(int).clip(0, 59)
    p, n, m, ao, f = weld(p, np.stack([d[3], d[4], d[5]], 1), m, np.ones(len(p)) if blob in ("118.xz", "121.xz", "122.xz") else np.clip(d[7], .35, 1.3), f, cell, 1 if cell > .011 else 2)
    add_coated(p, n, m, ao, f, role, classes)
    if role == 3: SHIP_SECTIONS[blob] = range(start, len(table))
rig = len(table)

# Road: the modelled southbound cutting plus the coarser lane either side of it. Lane offset rides in `ao`.
ROAD = []
for blob in ("006.xz", "004.xz"):
    p, d, f = decode(blob); m = np.round(d[6]).astype(int); fm = m[f[:, 0]]; c = p[f].mean(1)
    box = (c[:, 0] > CORRIDOR[0]) & (c[:, 0] < CORRIDOR[1]) & (c[:, 1] > 60) & (c[:, 1] < CORRIDOR[3])
    u, r = compact(f[(fm == 34) & box]); q, lane = p[u], d[7][u]
    if blob == "006.xz":
        q, _, _, lane, r = weld(q, q * 0, np.zeros(len(u), int), lane, r, .03)
        u = np.arange(len(q))
    ROAD.append(np.c_[q, lane - 5.0])
    lane = np.clip((lane - 5.0) / 8.0 + .5, 0, 1) * 1.3
    one = np.ones(len(u))
    add_mesh(q, smooth_normals(q, r), one[:, None] * COATS[34, :3], one * .9, one * 0, lane, (one * 10).astype("u1"), r)
    if blob == "004.xz":
        u, r = compact(f[(fm != 34) & box])
        add_coated(p[u], np.stack([d[3], d[4], d[5]], 1)[u], m[u].clip(0, 59), np.ones(len(u)), r)

# Stones in 30 m tiles. Keep everything large, and only keep small grains near the four camera paths.
PATH = np.array([(79.96, 176.5), (87.7, 170.2), (81.9, 171.9), (83.5, 183.6), (78, 168), (78, 190)])
P, S, F, NN = [], [], [], []; base = 0
for blob in ("057.xz", "003.xz"):
    p, d, f = decode(blob); lab = components(len(p), f); nl = lab.max() + 1
    o = np.argsort(lab, kind="stable"); st = np.r_[0, np.flatnonzero(np.diff(lab[o])) + 1]
    lo, hi = np.minimum.reduceat(p[o], st), np.maximum.reduceat(p[o], st)
    size, ctr = (hi - lo).max(1), (lo + hi) / 2
    near = np.linalg.norm(ctr[:, None, :2] - PATH[None], axis=2).min(1)
    keep = size > np.clip(np.where(near < 26, near * .0062, near * .018), .035, 8.0)
    f = f[keep[lab[f[:, 0]]]]; u, r = compact(f)
    cell = np.exp2(np.floor(np.log2(np.clip(near[lab[u]] * .0026, .008, 4.0))))
    _, inv = np.unique(np.c_[np.floor(p[u] / cell[:, None]), lab[u]].astype("i4"), axis=0, return_inverse=True)
    inv = inv.ravel(); w = np.bincount(inv); r = inv[r]
    r = r[(r[:, 0] != r[:, 1]) & (r[:, 1] != r[:, 2]) & (r[:, 0] != r[:, 2])]
    q = np.stack([np.bincount(inv, p[u][:, k]) / w for k in range(3)], 1)
    P.append(q); NN.append(smooth_normals(q, r))
    S.append(np.bincount(inv, np.clip(d[7][u], 0, 1)) / w); F.append(r + base); base += len(w)

# The published scree is the artist's reduced edit-density set; scatter the small gravel the finished film shows back in.
rng = np.random.default_rng(4)
t = (1 + 5 ** .5) / 2
ICO = np.array([(-1, t, 0), (1, t, 0), (-1, -t, 0), (1, -t, 0), (0, -1, t), (0, 1, t), (0, -1, -t), (0, 1, -t), (t, 0, -1), (t, 0, 1), (-t, 0, -1), (-t, 0, 1)]) / np.hypot(1, t)
ICOF = np.array([(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8), (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1)])
N = 170000
r = 34 * np.sqrt(rng.random(N)); th = rng.random(N) * 2 * np.pi
xy = np.c_[84 + r * np.cos(th) * 1.1, 173 + r * np.sin(th) * 1.5]
clump = sum(np.sin(xy @ np.array(k) + o) for k, o in (((.9, .5), 1), ((-.6, 1.1), 2.3), ((2.1, -1.4), .4), ((1.3, 2.6), 4))) / 4
size = .038 * (1 - rng.random(N)) ** (-1 / 1.75); road = np.concatenate(ROAD)
gap, at = cKDTree(road[:, :2]).query(xy); lane = np.abs(road[at, 3])
p2, d2, _ = decode("050.xz"); g2 = np.round((p2[:, :2] + 320) / 640 * 512).astype(int)
hz = np.full((513, 513), np.nan); hz[g2[:, 1], g2[:, 0]] = p2[:, 2]
p1, d1, _ = decode("049.xz"); g1 = np.round((p1[:, :2] + 160) / 320 * 512).astype(int)
fz = np.full((513, 513), np.nan); fz[g1[:, 1], g1[:, 0]] = p1[:, 2]
def height(grid, half):
    inside = np.abs(xy).max(1) < half
    u = (xy + half) / (2 * half) * 512; i = np.clip(np.floor(u).astype(int), 0, 511); w = u - i
    return np.where(inside, (grid[i[:, 1], i[:, 0]] * (1 - w[:, 0]) + grid[i[:, 1], i[:, 0] + 1] * w[:, 0]) * (1 - w[:, 1]) + (grid[i[:, 1] + 1, i[:, 0]] * (1 - w[:, 0]) + grid[i[:, 1] + 1, i[:, 0] + 1] * w[:, 0]) * w[:, 1], np.nan)
ground = height(fz, 160.0); ground = np.where(np.isfinite(ground), ground, height(hz, 320.0))
ground = np.where(gap < .4, np.fmax(road[at, 2], np.where(np.isfinite(ground), ground, -1e3)), ground)
near = np.linalg.norm(xy[:, None] - PATH[None], axis=2).min(1)
keep = np.isfinite(ground) & (size < .30) & ((gap > .4) | (lane > 3.3)) & (size > near * .0042) & (rng.random(N) < .85 + .8 * clump)
xy, size, ground = xy[keep], size[keep], ground[keep]; k = len(xy)
shape = ICO[None] * (1 + .34 * (rng.random((k, 12, 1)) - .5)) * (size[:, None] * .5 * np.c_[rng.uniform(.8, 1.25, k), rng.uniform(.6, 1.0, k), rng.uniform(.42, .75, k)])[:, None]
yaw = rng.random(k) * 2 * np.pi; c, q = np.cos(yaw)[:, None], np.sin(yaw)[:, None]
q = np.stack([shape[..., 0] * c - shape[..., 1] * q, shape[..., 0] * q + shape[..., 1] * c, shape[..., 2]], 2)
q += np.c_[xy, ground + size * .12][:, None]; q = q.reshape(-1, 3)
r = (ICOF[None] + np.arange(k)[:, None, None] * 12).reshape(-1, 3)
P.append(q); NN.append(smooth_normals(q, r)); S.append(np.repeat(rng.random(k) ** 1.3 * .9, 12)); F.append(r + base); base += len(q)
print(f"gravel {k:,} stones")
p, s, f, nn = np.concatenate(P), np.concatenate(S), np.concatenate(F), np.concatenate(NN)
tile = np.floor(p[f[:, 0], :2] / np.where(np.linalg.norm(p[f[:, 0], :2] - [80, 180], axis=1) < 120, 30, 240)[:, None]).astype(int)
_, tid = np.unique(tile, axis=0, return_inverse=True); tid = tid.ravel(); stones = 0
for t in range(tid.max() + 1):
    for part in blocks(f[tid == t]):
        u, i = compact(part); q, lo, size = quant(p[u])
        table.append((2, put(np.c_[q, np.round(s[u] * 65535).astype("<u2"), oct16(nn[u]).view("<u2")].tobytes()), len(u), put(i.astype("<u2").tobytes()), i.size, 0, *lo, *size)); stones += len(i)

# Valley clipmap. Each coarser level's hole is filled from the finer one so normals stay continuous.
prev = None
for k, blob in enumerate(f"{i:03d}.xz" for i in range(48, 57)):
    p, d, _ = decode(blob); half = float(np.abs(p[:, 0]).max()); g = 513 if k < 4 else 257
    z, a = np.full((g, g), np.nan), np.full((g, g), .9)
    ix = np.round((p[:, 0] + half) / (2 * half) * (g - 1)).astype(int); iy = np.round((p[:, 1] + half) / (2 * half) * (g - 1)).astype(int)
    z[iy, ix] = p[:, 2]; a[iy, ix] = d[7]
    if prev is not None:
        pg = len(prev[0]); q = g // 4; step = (pg - 1) // (2 * q)
        for dst, srcg in ((z, prev[0]), (a, prev[1])):
            hole = np.zeros((g, g), bool); hole[q:3 * q + 1, q:3 * q + 1] = np.isnan(z[q:3 * q + 1, q:3 * q + 1]) if dst is z else miss[q:3 * q + 1, q:3 * q + 1]
            if dst is z: miss = hole.copy()
            dst[hole] = np.pad(srcg[::step, ::step], ((q, q), (q, q)))[hole]
    assert not np.isnan(z).any(), blob
    prev = (z, a); zl, zr = z.min(), np.ptp(z)
    h = np.round((z - zl) / zr * 65535).astype("i8")
    h = np.diff(h, axis=1, prepend=0); h = np.diff(h, axis=0, prepend=0).astype("<u2")
    table.append((3, put(np.stack([h & 255, h >> 8]).astype("u1").tobytes()), g, put(np.round(a * 255).astype("u1").tobytes()), 0, 0, half, zl, zr, 0, 0, 0))

# Cast missing from relay_geo.bin: booster, tanker, docking latches, nav console, crew and the in-flight ships.
# A mesh role carries its part bit in the upper bytes. Kind 4 is a pose track: a=frames, b=first frame, c and d=part mask,
# 3x4 columns per frame. Ship parts already in the world only gain a bit.
CELLS = {"booster": .07, "polish": .05, "prototype": .02, "pin": .02, "pin43": .02, "chop": .05, "rail": .05, "tanker": .06,
         "couplers": .02, "socket": .004, "lock": .004, "console": .003, "stop": .014, "keepsake": .001,
         "orbiter": .0, "walk": .014, "feet": .0, "crew": .04, "freight": .04, "orbitalbody": .04}
FINE = {"143.xz": .0028, "145.xz": .0016, "157.xz": .006, "159.xz": .012}
# Classes 10 and up: temper steel, gold visor, skin, sclera, iris, pupil, lashes, lamp.
CAST = {19: 10, 22: 10, 44: 12, 53: 13, 54: 14, 56: 15, 55: 16, 57: 17, 11: 18, 10: 18, 36: 18, 38: 18, 39: 18, 47: 18}
layout = json.loads(lzma.open(ROOT / "src_data/Assets/relay-layout.json.xz").read())
NAMES = json.loads((ROOT / "src_data/Assets/parts.json").read_text())
BITS = {name: i for i, name in enumerate(n for n in NAMES if n.split("/")[0] in CELLS)}
assert len(BITS) <= 64
for name, bit in BITS.items():
    blob = NAMES[name]["blob"]
    if blob in SHIP_SECTIONS:
        for i in SHIP_SECTIONS[blob]:
            table[i] = (*table[i][:5], 3 | (bit + 1) << 8, *table[i][6:])
        continue
    p, d, f = decode(blob); m = np.round(d.get(6, np.zeros(len(p)))).astype(int).clip(0, 59)
    c = FINE.get(blob, CELLS[name.split("/")[0]])
    n = np.stack([d[3], d[4], d[5]], 1) if 3 in d else smooth_normals(p, f)
    p, n, m, ao, f = weld(p, n, m, np.clip(d[7], .35, 1.3) if 7 in d else np.ones(len(p)), f, c, 1 if c > .011 else 2)
    add_coated(p, n, m, ao, f, 10 | (bit + 1) << 8, CAST)
tracks, live = [], {}
for shot in layout["shots"]:
    for key in shot["keys"]:
        frame = int(key["f"]) - 1
        for label, (pos, basis, kits, tag) in key["rigs"].items():
            # On Mars the player draws both ships itself.
            if label in ("C01", "C02") and shot["slug"][0] not in "BC": continue
            mask = sum(1 << BITS[n] for n in layout["pieces"][tag] if n in BITS)
            if not mask: continue
            t = live.get((label, mask))
            if t is None or t[0] + len(t[1]) != frame:
                t = live[(label, mask)] = (frame, [], mask); tracks.append(t)
            t[1].append([basis[r][c] for c in range(3) for r in range(3)] + list(pos))
for first, poses, mask in tracks:
    table.append((4, put(np.array(poses, "<f4").tobytes()), len(poses), first, mask & 0xFFFFFFFF, mask >> 32, 0, 0, 0, 0, 0, 0))

head = struct.pack("<4I", 0x57594C52, 1, len(table), rig) + b"".join(struct.pack("<6I6f", *map(int, t[:6]), *map(float, t[6:])) for t in table)
out = gzip.compress(head + bytes(data), 9, mtime=0)
(ROOT / "relay_world.bin.gz").write_bytes(out)
kinds = [t[0] for t in table]
print(f"relay_world.bin.gz {len(out):,} B ({len(head) + len(data):,} raw) tracks={len(tracks)} rig={rig} meshes={kinds.count(1)} stone blocks={kinds.count(2)} stone tris={stones:,}")
for t in table[:8]: print("  mesh", t[2], "v", t[4] // 3, "t", np.round(t[6:], 2).tolist())

# Detail maps: reflectance on the left, relief on the right.
for name in () if "--geometry-only" in sys.argv else ("dry_ground_rocks", "rocky_trail", "cliff_side", "Scuffs", "Granules"):
    im = Image.open(SRC / f"{name}.png").convert("RGBA").resize((1024, 1024), Image.LANCZOS); ch = im.split()
    sheet = Image.new("L", (2048, 1024)); sheet.paste(ch[2], (0, 0)); sheet.paste(ch[3], (1024, 0))
    sheet.save(ROOT / f"detail_{name.lower()}.webp", quality=72, method=6)
    print(f"  detail_{name.lower()}.webp", (ROOT / f"detail_{name.lower()}.webp").stat().st_size)
