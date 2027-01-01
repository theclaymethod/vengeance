#!/usr/bin/env python3
"""Extract compact binary animation & real decimated hero meshes from THE RELAY (Derek Nee, MIT code / CC BY 4.0 art).

Produces:
  - relay_anim.bin : header + 37 Conform.json cuts + 2520 camera frames + 16 hero rig tracks + odometry.npz PPoly spline
  - relay_geo.bin  : vertex-clustered real meshes from Assets/Geometry/*.xz with palette.py material colors/rough/metal
  - relay_meta.json: cut labels, credits, Mars terrain slope fit, bounding metadata
"""
from __future__ import annotations

import array
import ast
import json
import lzma
import math
import struct
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src_data"
ASSETS = SRC / "Assets"
GEOM_TMP = Path("/tmp/relay_geom_tmp")

RIG_NAMES = [
    "R-04",     # 0: Mars rover chassis
    "Axle L1",  # 1: front-left wheel
    "Axle L2",  # 2: mid-left wheel
    "Axle L3",  # 3: rear-left wheel
    "Axle R1",  # 4: front-right wheel
    "Axle R2",  # 5: mid-right wheel
    "Axle R3",  # 6: rear-right wheel
    "C01",      # 7: Starship 1
    "C02",      # 8: Starship 2
    "Carrier",  # 9: Super Heavy booster (A-seq)
    "Tower",    # 10: Launch tower (A-seq)
    "Chop -1",  # 11: Left catch arm
    "Chop 1",   # 12: Right catch arm
    "Pioneer",  # 13: Astronaut
    "Home",     # 14: Keepsake / beacon
    "Door",     # 15: Airlock door
]


def load_palette() -> list[tuple[tuple[float, float, float], float, float]]:
    text = (SRC / "src" / "palette.py").read_text("utf8")
    ns: dict = {}
    exec(compile(text, "palette.py", "exec"), ns)
    coats = ns["coats"]
    out = []
    for _name, rgb, rough, metal in coats:
        out.append(((float(rgb[0]), float(rgb[1]), float(rgb[2])), float(rough), float(metal)))
    return out


def mat3_det(m) -> float:
    return (
        m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
        - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
        + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
    )


def mat3_to_quat_xyzw(m) -> tuple[float, float, float, float, float]:
    """Convert 3x3 rotation (possibly mirrored on X) to normalized (qx, qy, qz, qw, sx)."""
    det = mat3_det(m)
    sx = -1.0 if det < 0.0 else 1.0
    # Mirror column 0 if reflected (same convention as assemble.py)
    a00, a01, a02 = m[0][0] * sx, m[0][1], m[0][2]
    a10, a11, a12 = m[1][0] * sx, m[1][1], m[1][2]
    a20, a21, a22 = m[2][0] * sx, m[2][1], m[2][2]
    # Normalize columns so rotation is pure orthonormal
    for c in range(3):
        pass
    l0 = math.sqrt(a00 * a00 + a10 * a10 + a20 * a20) or 1.0
    l1 = math.sqrt(a01 * a01 + a11 * a11 + a21 * a21) or 1.0
    l2 = math.sqrt(a02 * a02 + a12 * a12 + a22 * a22) or 1.0
    a00, a10, a20 = a00 / l0, a10 / l0, a20 / l0
    a01, a11, a21 = a01 / l1, a11 / l1, a21 / l1
    a02, a12, a22 = a02 / l2, a12 / l2, a22 / l2

    tr = a00 + a11 + a22
    if tr > 0.0:
        s = math.sqrt(tr + 1.0) * 2.0
        qw = 0.25 * s
        qx = (a21 - a12) / s
        qy = (a02 - a20) / s
        qz = (a10 - a01) / s
    elif a00 > a11 and a00 > a22:
        s = math.sqrt(1.0 + a00 - a11 - a22) * 2.0
        qw = (a21 - a12) / s
        qx = 0.25 * s
        qy = (a01 + a10) / s
        qz = (a02 + a20) / s
    elif a11 > a22:
        s = math.sqrt(1.0 + a11 - a00 - a22) * 2.0
        qw = (a02 - a20) / s
        qx = (a01 + a10) / s
        qy = 0.25 * s
        qz = (a12 + a21) / s
    else:
        s = math.sqrt(1.0 + a22 - a00 - a11) * 2.0
        qw = (a10 - a01) / s
        qx = (a02 + a20) / s
        qy = (a12 + a21) / s
        qz = 0.25 * s
    ql = math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw) or 1.0
    return (qx / ql, qy / ql, qz / ql, qw / ql, sx)


def load_odometry():
    with zipfile.ZipFile(ASSETS / "odometry.npz") as zf:
        def load_npy(name: str):
            d = zf.read(name)
            assert d[:6] == b"\x93NUMPY"
            ver = d[6]
            hl = struct.unpack("<H" if ver == 1 else "<I", d[8 : (10 if ver == 1 else 12)])[0]
            hs = 10 if ver == 1 else 12
            hdr = ast.literal_eval(d[hs : hs + hl].decode("latin1").strip())
            arr = struct.unpack(f"<{len(d[hs + hl:]) // 8}d", d[hs + hl :])
            return hdr["shape"], arr

        sx, x = load_npy("x.npy")
        sc, c = load_npy("c.npy")
        assert sx == (481,) and sc == (4, 480, 6)
        return x, c


def eval_ppoly(x, c, t: float, w: int) -> float:
    t = max(x[0], min(x[-1], t))
    dx = x[1] - x[0]
    i = min(len(x) - 2, max(0, int((t - x[0]) / dx)))
    while i < len(x) - 2 and t > x[i + 1]:
        i += 1
    while i > 0 and t < x[i]:
        i -= 1
    dt = t - x[i]
    c0 = c[(0 * 480 + i) * 6 + w]
    c1 = c[(1 * 480 + i) * 6 + w]
    c2 = c[(2 * 480 + i) * 6 + w]
    c3 = c[(3 * 480 + i) * 6 + w]
    return ((c0 * dt + c1) * dt + c2) * dt + c3


def deinterleave_u32(buf: bytes, count: int) -> array.array:
    out = bytearray(count * 4)
    out[0::4] = buf[0:count]
    out[1::4] = buf[count : 2 * count]
    out[2::4] = buf[2 * count : 3 * count]
    out[3::4] = buf[3 * count : 4 * count]
    arr = array.array("I")
    arr.frombytes(out)
    return arr


def decode_geometry_part(blob: str, sp: dict):
    nv, nt, cols = sp["vertices"], sp["triangles"], sp["columns"]
    nc = len(cols)
    raw = lzma.decompress((GEOM_TMP / blob).read_bytes())
    cut = nv * nc * 4
    ch = deinterleave_u32(raw[:cut], nv * nc)
    for k in range(3):
        sl = ch[k * nv : (k + 1) * nv]
        acc = 0
        for i in range(nv):
            acc = (acc + sl[i]) & 0xFFFFFFFF
            sl[i] = acc
        ch[k * nv : (k + 1) * nv] = sl
    fx = struct.unpack(f"<{nv}f", ch[0:nv].tobytes())
    fy = struct.unpack(f"<{nv}f", ch[nv : 2 * nv].tobytes())
    fz = struct.unpack(f"<{nv}f", ch[2 * nv : 3 * nv].tobytes())
    has_n = 3 in cols and 4 in cols and 5 in cols
    if has_n:
        i3, i4, i5 = cols.index(3), cols.index(4), cols.index(5)
        nx = struct.unpack(f"<{nv}f", ch[i3 * nv : (i3 + 1) * nv].tobytes())
        ny = struct.unpack(f"<{nv}f", ch[i4 * nv : (i4 + 1) * nv].tobytes())
        nz = struct.unpack(f"<{nv}f", ch[i5 * nv : (i5 + 1) * nv].tobytes())
    else:
        nx = ny = nz = None
    i6 = cols.index(6)
    i7 = cols.index(7)
    mat_raw = struct.unpack(f"<{nv}f", ch[i6 * nv : (i6 + 1) * nv].tobytes())
    ao_raw = struct.unpack(f"<{nv}f", ch[i7 * nv : (i7 + 1) * nv].tobytes())

    faces_u = deinterleave_u32(raw[cut:], nt * 3)
    acc = 0
    for i in range(len(faces_u)):
        acc = (acc + faces_u[i]) & 0xFFFFFFFF
        faces_u[i] = acc
    return fx, fy, fz, nx, ny, nz, mat_raw, ao_raw, faces_u


def cluster_mesh(blobs: list[str], by_blob: dict, palette: list, cell: float, offset=(0.0, 0.0, 0.0)):
    """Material-preserving spatial vertex clustering into flat non-indexed or indexed triangles."""
    # Accumulate vertices keyed by (qx, qy, qz, mat_id)
    clusters: dict[tuple[int, int, int, int], list[float]] = {}
    cluster_idx: dict[tuple[int, int, int, int], int] = {}
    verts_pos: list[tuple[float, float, float]] = []
    verts_nrm: list[list[float]] = []
    verts_col: list[tuple[float, float, float, float]] = []  # rgb + mat_code(rough/metal packed)
    verts_rm: list[tuple[float, float]] = []  # roughness, metallic
    tris: list[tuple[int, int, int]] = []
    ox, oy, oz = offset
    inv_c = 1.0 / cell

    for blob in blobs:
        if not (GEOM_TMP / blob).exists():
            continue
        _name, sp = by_blob[blob]
        fx, fy, fz, nx, ny, nz, mat_raw, ao_raw, faces_u = decode_geometry_part(blob, sp)
        nv = len(fx)
        remap = [0] * nv
        for i in range(nv):
            px, py, pz = fx[i] - ox, fy[i] - oy, fz[i] - oz
            mid = max(0, min(len(palette) - 1, int(round(mat_raw[i]))))
            key = (int(math.floor(px * inv_c)), int(math.floor(py * inv_c)), int(math.floor(pz * inv_c)), mid)
            idx = cluster_idx.get(key)
            if idx is None:
                idx = len(verts_pos)
                cluster_idx[key] = idx
                clusters[key] = [px, py, pz, nx[i] if nx else 0.0, ny[i] if ny else 0.0, nz[i] if nz else 1.0, max(0.35, min(1.3, ao_raw[i])), 1.0]
                verts_pos.append((px, py, pz))
                verts_nrm.append([0.0, 0.0, 0.0])
                rgb, rough, metal = palette[mid]
                verts_col.append((rgb[0], rgb[1], rgb[2], mid))
                verts_rm.append((rough, metal))
            else:
                acc = clusters[key]
                acc[0] += px; acc[1] += py; acc[2] += pz
                if nx:
                    acc[3] += nx[i]; acc[4] += ny[i]; acc[5] += nz[i]
                acc[6] += max(0.35, min(1.3, ao_raw[i]))
                acc[7] += 1.0
            remap[i] = idx

        # Finalize vertex positions for this blob slice? Do global finalize after all blobs
        nt = len(faces_u) // 3
        for t in range(nt):
            a = remap[faces_u[t * 3]]
            b = remap[faces_u[t * 3 + 1]]
            c = remap[faces_u[t * 3 + 2]]
            if a != b and b != c and c != a:
                tris.append((a, b, c))

    # Write averaged positions, ORIGINAL decoded normals (preserves sharp panel creases!), and AO-tinted colors
    out_pos = [(0.0, 0.0, 0.0)] * len(verts_pos)
    out_nrm = [(0.0, 0.0, 1.0)] * len(verts_pos)
    out_ao = [1.0] * len(verts_pos)
    for key, acc in clusters.items():
        idx = cluster_idx[key]
        w = 1.0 / acc[7]
        out_pos[idx] = (acc[0] * w, acc[1] * w, acc[2] * w)
        nl = math.sqrt(acc[3] * acc[3] + acc[4] * acc[4] + acc[5] * acc[5])
        if nl > 1e-6:
            out_nrm[idx] = (acc[3] / nl, acc[4] / nl, acc[5] / nl)
        out_ao[idx] = acc[6] * w

    # Filter degenerate triangles and deduplicate
    kept_tris = []
    seen = set()
    for a, b, c in tris:
        if a == b or b == c or c == a:
            continue
        pa, pb, pc = out_pos[a], out_pos[b], out_pos[c]
        ux, uy, uz = pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]
        vx, vy, vz = pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]
        fnx = uy * vz - uz * vy
        fny = uz * vx - ux * vz
        fnz = ux * vy - uy * vx
        if fnx * fnx + fny * fny + fnz * fnz < 1e-12:
            continue
        k = (a, b, c)
        if k not in seen:
            seen.add(k)
            kept_tris.append(k)
    uniq_tris = kept_tris

    # Compact to only used vertices
    used = {}
    vbuf = bytearray()
    ibuf = bytearray()
    for a, b, c in uniq_tris:
        tri_out = []
        for idx in (a, b, c):
            ni = used.get(idx)
            if ni is None:
                ni = len(used)
                used[idx] = ni
                px, py, pz = out_pos[idx]
                nx_, ny_, nz_ = out_nrm[idx]
                r, g, bl, _mid = verts_col[idx]
                ao = out_ao[idx]
                rough, metal = verts_rm[idx]
                vbuf.extend(struct.pack("<12f", px, py, pz, nx_, ny_, nz_, r, g, bl, rough, metal, ao))
            tri_out.append(ni)
        ibuf.extend(struct.pack("<3I", tri_out[0], tri_out[1], tri_out[2]))

    return len(used), len(uniq_tris), vbuf, ibuf


def main():
    conform = json.loads((SRC / "Conform.json").read_text("utf8"))
    layout = json.loads(lzma.decompress((ASSETS / "relay-layout.json.xz").read_bytes()))
    parts = json.loads((ASSETS / "parts.json").read_text("utf8"))
    by_blob = {v["blob"]: (k, v) for k, v in parts.items()}
    palette = load_palette()
    odo_x, odo_c = load_odometry()

    num_frames = int(conform["frames"])
    shots = layout["shots"]
    assert num_frames == 2520 and len(shots) == 37

    # Collect per-frame key dicts indexed by 0-based frame (0..2519)
    all_keys = [None] * num_frames
    cuts_bin = bytearray()
    cuts_meta = []
    for s in shots:
        st0 = s["start"] - 1
        en0 = s["end"]  # exclusive 0-based
        cuts_bin.extend(struct.pack("<4I", st0, en0, s["id"], 1 if s["slug"] == "END" else 0))
        cuts_meta.append({
            "id": s["id"],
            "slug": s["slug"],
            "label": s["en"],
            "start": st0,
            "end": en0,
            "frames": s["frames"],
            "shutter": s["shutter"],
            "seq": s["slug"][0] if s["slug"] != "END" else "Z",
        })
        for k in s["keys"]:
            fi = k["f"] - 1
            assert 0 <= fi < num_frames
            all_keys[fi] = k
    assert all(k is not None for k in all_keys)

    # Camera buffer: 24 f32 per frame (96 bytes)
    cam_bin = bytearray()
    # Rig buffer: 16 rigs x 8 f32 per frame (32 bytes per rig, 512 bytes per frame)
    rig_bin = bytearray()
    prev_quats = [None] * len(RIG_NAMES)

    wheel_ground_samples = []
    for fi, k in enumerate(all_keys):
        eye = k["eye"]
        b = k["basis"]
        # Verified: columns of basis are world right, up, back (-view_dir)
        rx, ry, rz = b[0][0], b[1][0], b[2][0]
        ux, uy, uz = b[0][1], b[1][1], b[2][1]
        bx, by, bz = b[0][2], b[1][2], b[2][2]
        sun = k["sun"]
        route = -1.0 if k["route"] is None else float(k["route"])
        cam_bin.extend(struct.pack(
            "<24f",
            eye[0], eye[1], eye[2],
            rx, ry, rz,
            ux, uy, uz,
            bx, by, bz,
            float(k["focal"]),
            float(k["focus"]),
            float(k["stop"]),
            float(k["anam"]),
            sun[0], sun[1], sun[2],
            float(k["night"]),
            float(k["clear"]),
            float(k["gain"]),
            route,
            float(k["power"]),
        ))

        rigs = k["rigs"]
        for ri, rname in enumerate(RIG_NAMES):
            ent = rigs.get(rname)
            if ent is None:
                rig_bin.extend(struct.pack("<8f", 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0))
            else:
                p, m = ent[0], ent[1]
                qx, qy, qz, qw, sx = mat3_to_quat_xyzw(m)
                pq = prev_quats[ri]
                if pq is not None and (pq[0] * qx + pq[1] * qy + pq[2] * qz + pq[3] * qw) < 0.0:
                    qx, qy, qz, qw = -qx, -qy, -qz, -qw
                prev_quats[ri] = (qx, qy, qz, qw)
                rig_bin.extend(struct.pack("<8f", p[0], p[1], p[2], qx, qy, qz, qw, sx))

        if 1680 <= fi < 2016 and "Axle L1" in rigs:
            for wname in ("Axle L1", "Axle L2", "Axle L3", "Axle R1", "Axle R2", "Axle R3"):
                if wname in rigs:
                    ap = rigs[wname][0]
                    wheel_ground_samples.append((ap[0], ap[1], ap[2] - 0.651))

    # Calibrate per-wheel odometry phase offset against D05 reference frame
    s_d05 = next(s for s in shots if s["slug"] == "D05")
    k_ref = s_d05["keys"][0]
    y_ref = k_ref["rigs"]["Axle L1"][0][1]
    wheel_phases = []
    for w, ax in enumerate(("Axle L1", "Axle L2", "Axle L3", "Axle R1", "Axle R2", "Axle R3")):
        am = k_ref["rigs"][ax][1]
        ang = math.atan2(am[2][1], am[1][1])
        odo_val = eval_ppoly(odo_x, odo_c, y_ref, w)
        diff = (ang - odo_val + math.pi) % (2.0 * math.pi) - math.pi
        wheel_phases.append(diff)

    # Rest axle mount offsets relative to R-04 at D10 end (identity heading)
    s_d10 = next(s for s in shots if s["slug"] == "D10")
    k_d10 = s_d10["keys"][-1]
    rp10 = k_d10["rigs"]["R-04"][0]
    axle_rest = []
    for ax in ("Axle L1", "Axle L2", "Axle L3", "Axle R1", "Axle R2", "Axle R3"):
        ap = k_d10["rigs"][ax][0]
        axle_rest.extend([ap[0] - rp10[0], ap[1] - rp10[1], ap[2] - rp10[2]])

    # Fit simple plane z = a*x + b*y + c over wheel contact points in D04..D09 for exact terrain alignment
    mars_d04_09 = [(x, y, z) for (x, y, z) in wheel_ground_samples if y > 50.0]
    # Ordinary least squares with 3x3 normal equations
    sx = sum(p[0] for p in mars_d04_09)
    sy = sum(p[1] for p in mars_d04_09)
    sz = sum(p[2] for p in mars_d04_09)
    n_pts = float(len(mars_d04_09))
    print(f"Wheel contact samples in D04..D09: {len(mars_d04_09)}, z range [{min(p[2] for p in mars_d04_09):.3f}, {max(p[2] for p in mars_d04_09):.3f}]")
    # Save piecewise/sampled ground track around the road corridor (y: 160..190) too!
    road_z_bins = {}
    for x, y, z in mars_d04_09:
        bi = int(round(y))
        road_z_bins.setdefault(bi, []).append(z)
    road_profile = [[float(y), sum(zs) / len(zs)] for y, zs in sorted(road_z_bins.items())]

    # Pack odometry knots and coeffs in cache-friendly order: [interval * 24 + wheel * 4 + deg]
    odo_x_bin = struct.pack(f"<{len(odo_x)}f", *odo_x)
    odo_c_list = []
    for i in range(480):
        for w in range(6):
            for deg in range(4):
                odo_c_list.append(float(odo_c[(deg * 480 + i) * 6 + w]))
    odo_c_bin = struct.pack(f"<{len(odo_c_list)}f", *odo_c_list)
    odo_meta_bin = struct.pack("<26f", *wheel_phases, *axle_rest, 0.651, 48.0)

    # Compute aligned offsets (header is 64 bytes)
    off = 64
    cuts_off = off; off += len(cuts_bin)
    cam_off = off; off += len(cam_bin)
    rig_off = off; off += len(rig_bin)
    odo_x_off = off; off += len(odo_x_bin)
    odo_c_off = off; off += len(odo_c_bin)
    odo_meta_off = off; off += len(odo_meta_bin)

    header = struct.pack(
        "<7I3f6I",
        0x41594C52,  # "RLYA"
        1,
        num_frames,
        len(shots),
        len(RIG_NAMES),
        len(odo_x),
        6,
        float(conform["fps"]),
        float(layout["gate"]),
        float(layout["aspect"]),
        cuts_off,
        cam_off,
        rig_off,
        odo_x_off,
        odo_c_off,
        odo_meta_off,
    )
    assert len(header) == 64
    anim_path = ROOT / "relay_anim.bin"
    anim_path.write_bytes(header + cuts_bin + cam_bin + rig_bin + odo_x_bin + odo_c_bin + odo_meta_bin)
    print(f"Wrote {anim_path} ({anim_path.stat().st_size:,} bytes)")

    # Build relay_geo.bin with real decimated THE RELAY hero meshes
    geo_specs = [
        ("rover", ["124.xz", "125.xz", "126.xz", "127.xz", "129.xz", "130.xz"], 0.022, (0.0, 0.0, 0.0)),
        ("wheel", ["161.xz"], 0.015, (0.0, 0.0, 0.0)),
        ("starship", ["085.xz", "086.xz", "087.xz", "088.xz", "089.xz", "090.xz", "091.xz", "042.xz"], 0.30, (0.0, 0.0, 0.0)),
        ("habitat", ["063.xz", "064.xz", "065.xz", "066.xz"], 0.48, (0.0, 0.0, 0.0)),
        ("tower", ["147.xz", "148.xz", "149.xz"], 1.45, (0.0, 0.0, 0.0)),
    ]
    mesh_table = bytearray()
    mesh_data = bytearray()
    meshes_meta = []
    # Header: magic "RLYG", version, count, pad (16 bytes) + count * 4 u32 (voff, vcount, ioff, icount)
    table_base = 16
    data_base = table_base + len(geo_specs) * 16
    cur_off = data_base
    for name, blobs, cell, off3 in geo_specs:
        nv, nt, vb, ib = cluster_mesh(blobs, by_blob, palette, cell, off3)
        voff = cur_off
        mesh_data.extend(vb)
        cur_off += len(vb)
        ioff = cur_off
        mesh_data.extend(ib)
        cur_off += len(ib)
        icount = nt * 3
        mesh_table.extend(struct.pack("<4I", voff, nv, ioff, icount))
        meshes_meta.append({"name": name, "verts": nv, "tris": nt})
        print(f"  mesh {name:10s}: {nv:6d} verts, {nt:6d} tris ({(len(vb)+len(ib))/1024:6.1f} KB)")

    geo_header = struct.pack("<4I", 0x47594C52, 1, len(geo_specs), 0)
    geo_path = ROOT / "relay_geo.bin"
    geo_path.write_bytes(geo_header + mesh_table + mesh_data)
    print(f"Wrote {geo_path} ({geo_path.stat().st_size:,} bytes)")

    meta = {
        "title": "THE RELAY",
        "credit": "Derek Nee (MIT code / CC BY 4.0 art)",
        "source": "https://flowith.io/community/the-relay",
        "fps": conform["fps"],
        "frames": num_frames,
        "gate_mm": layout["gate"],
        "aspect": layout["aspect"],
        "wheel_radius": 0.651,
        "treads_per_rev": 48,
        "rigs": RIG_NAMES,
        "alpha": layout["alpha"],
        "bravo": layout["bravo"],
        "door": layout["door"],
        "cuts": cuts_meta,
        "titles": [{"text": t["text"], "start": t["in_frame"] - 1, "end": t["in_frame"] - 1 + t["frames"]} for t in conform["titles"]],
        "road_profile": road_profile,
        "meshes": meshes_meta,
        "anim_bytes": anim_path.stat().st_size,
        "geo_bytes": geo_path.stat().st_size,
        "palette_sample": palette[:10],
    }
    meta_path = ROOT / "relay_meta.json"
    meta_path.write_text(json.dumps(meta, indent=2), "utf8")
    print(f"Wrote {meta_path} ({meta_path.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
