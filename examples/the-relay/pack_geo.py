#!/usr/bin/env python3
"""Pack RLYG v1 (48-byte floats + u32 indices) -> RLYG v2 (20-byte quantized verts + oct normals + u16 indices).

Also classifies rover/wheel material bytes (fixing bronze wheel grousers -> dark anodized gunmetal
matching src/look.py) and suppresses broken clustered lettering triangles on door/quarter/tailgate
planes so crisp procedural vector decals render with zero Z-fighting.
"""
from __future__ import annotations

import json
import math
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC_V1 = Path("/tmp/relay_ref/relay_geo_v1_48b.bin")
OUT_V2 = ROOT / "relay_geo.bin"
META_PATH = ROOT / "relay_meta.json"


def linear_to_srgb(c: float) -> float:
    c = max(0.0, min(1.0, c))
    if c <= 0.0031308:
        return c * 12.92
    return 1.055 * (c ** (1.0 / 2.4)) - 0.055


def srgb_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def oct_encode(nx: float, ny: float, nz: float) -> tuple[int, int]:
    l = math.sqrt(nx * nx + ny * ny + nz * nz)
    if l < 1e-8:
        return (0, 0)
    x, y, z = nx / l, ny / l, nz / l
    inv_l1 = 1.0 / (abs(x) + abs(y) + abs(z))
    ox, oy = x * inv_l1, y * inv_l1
    if z < 0.0:
        sx = 1.0 if ox >= 0.0 else -1.0
        sy = 1.0 if oy >= 0.0 else -1.0
        ox, oy = (1.0 - abs(oy)) * sx, (1.0 - abs(ox)) * sy
    return (
        max(-32767, min(32767, int(round(ox * 32767.0)))),
        max(-32767, min(32767, int(round(oy * 32767.0)))),
    )


def oct_decode(ix: int, iy: int) -> tuple[float, float, float]:
    fx, fy = ix / 32767.0, iy / 32767.0
    nz = 1.0 - abs(fx) - abs(fy)
    if nz < 0.0:
        t = -nz
        fx += -t if fx >= 0.0 else t
        fy += -t if fy >= 0.0 else t
    l = math.sqrt(fx * fx + fy * fy + nz * nz) or 1.0
    return (fx / l, fy / l, nz / l)


def classify_material(mesh_name: str, p: tuple[float, ...]) -> tuple[int, int, int]:
    """Return (mat_class, emit_hint, flags)."""
    px, py, pz, nx, ny, nz, r, g, b, rough, metal, ao = p
    if mesh_name == "rover":
        # Red rear taillight LEDs / beacons
        if py > -14.20 and r > 0.60 and g < 0.06 and pz > 0.55:
            return (5, 255, 0)
        # Orange/amber marker LEDs on rear bumper / side mirror
        if py > -14.20 and r > 0.78 and 0.06 <= g < 0.20:
            return (6, 200, 0)
        # Glass (observation / laminated cab glass)
        if abs(r - 0.011) < 0.015 and abs(g - 0.032) < 0.018 and abs(b - 0.045) < 0.025 and rough < 0.20:
            return (4, 0, 0)
        # Brushed stainless steel panels (coat 23 Brushed nickel & coat 4 Aluminium)
        if (abs(r - 0.47) < 0.03 and abs(g - 0.49) < 0.03 and metal > 0.80) or (
            abs(r - 0.424) < 0.03 and abs(g - 0.446) < 0.03 and metal > 0.70
        ):
            return (1, 0, 0)
        # Dark carbon trim / wheel flares / door gaskets
        if max(r, g, b) < 0.04:
            return (3, 0, 0)
        return (0, 0, 0)

    if mesh_name == "wheel":
        # Coat 24 Nozzle extension (0.103, 0.072, 0.061) is the grouser drum — look.py overrides
        # it to dark anodized gunmetal, NOT bronze!
        if abs(r - 0.103) < 0.03 and abs(g - 0.072) < 0.03 and metal > 0.70:
            return (2, 0, 0)
        # Machined rim / hub stainless ring
        if metal > 0.72 and r > 0.35:
            return (8, 0, 0)
        if max(r, g, b) < 0.04:
            return (3, 0, 0)
        return (2, 0, 0)

    if mesh_name == "starship":
        # 30X fluted stainless skin
        if metal > 0.82 and r > 0.40:
            return (1, 0, 0)
        return (0, 0, 0)

    if mesh_name == "habitat":
        # Warm porch / tungsten glass
        if r > 0.34 and g > 0.15 and b < 0.08 and rough < 0.40:
            return (7, 160, 0)
        return (0, 0, 0)

    return (0, 0, 0)


def is_broken_lettering_vert(p: tuple[float, ...]) -> bool:
    px, py, pz, nx, ny, nz, r, g, b, _rough, _metal, _ao = p
    # +X / -X door KESTREL / 04 subtext (printed in Avionics dark blue-grey coat 32, z ~ 1.055..1.067)
    if (11.478 < px < 11.486 or 8.514 < px < 8.522) and -18.82 < py < -17.76 and 1.03 < pz < 1.12 and max(r, g, b) < 0.09:
        return True
    if max(r, g, b) >= 0.035:
        return False
    # +X door SPACEX + KESTREL / 04 (drop any dark glyph vertex sitting proud of flat x=11.4761 steel)
    if 11.477 < px < 11.502 and -18.82 < py < -17.76 and 1.10 < pz < 1.44:
        return True
    # -X door SPACEX + KESTREL / 04
    if 8.498 < px < 8.523 and -18.82 < py < -17.76 and 1.10 < pz < 1.44:
        return True
    # +X rear quarter R 04
    if 11.470 < px < 11.490 and -15.82 < py < -15.18 and 1.54 < pz < 1.66:
        return True
    # -X rear quarter R 04
    if 8.510 < px < 8.530 and -15.82 < py < -15.18 and 1.54 < pz < 1.66:
        return True
    # +Y tailgate SPACEX + MARS / 04 (widened to catch full S and X swoop tip)
    if 9.20 < px < 10.82 and -13.97 < py < -13.91 and 1.00 < pz < 1.46 and ny > 0.35:
        return True
    return False


def main() -> None:
    if not SRC_V1.exists():
        raise FileNotFoundError(f"Missing v1 source geometry: {SRC_V1}")

    raw = SRC_V1.read_bytes()
    magic, ver, count, _pad = struct.unpack_from("<4I", raw, 0)
    assert magic == 0x47594C52 and ver == 1, f"Unexpected RLYG v1 header: {magic:#x} v{ver}"
    meta = json.loads(META_PATH.read_text("utf8"))

    # Header: 16 bytes + count * 40 bytes table
    table_off = 16
    data_base = table_off + count * 40
    cur_off = data_base

    table = bytearray()
    payload = bytearray()
    max_pos_err_mm = 0.0
    max_nrm_err_deg = 0.0
    suppressed_total = 0

    for i in range(count):
        voff, nv, ioff, ic = struct.unpack_from("<4I", raw, 16 + i * 16)
        name = meta["meshes"][i]["name"]
        verts = [struct.unpack_from("<12f", raw, voff + v * 48) for v in range(nv)]
        idxs = struct.unpack_from(f"<{ic}I", raw, ioff)

        # Suppress broken clustered lettering triangles on rover decal planes
        kept_idxs: list[int] = []
        if name == "rover":
            bad_v = [is_broken_lettering_vert(p) for p in verts]
            dropped = 0
            for t in range(0, ic, 3):
                a, b, c = idxs[t], idxs[t + 1], idxs[t + 2]
                if bad_v[a] or bad_v[b] or bad_v[c]:
                    if max(verts[a][6:9]) < 0.09 and max(verts[b][6:9]) < 0.09 and max(verts[c][6:9]) < 0.09:
                        dropped += 1
                        continue
                kept_idxs.extend((a, b, c))
            suppressed_total += dropped
            print(f"  suppressed {dropped} broken lettering tris on {name}")
        else:
            kept_idxs = list(idxs)

        # Compact used vertices only
        remap: dict[int, int] = {}
        used_verts: list[tuple[float, ...]] = []
        out_idxs: list[int] = []
        for idx in kept_idxs:
            ni = remap.get(idx)
            if ni is None:
                ni = len(used_verts)
                remap[idx] = ni
                used_verts.append(verts[idx])
            out_idxs.append(ni)

        assert len(used_verts) <= 65536, f"{name} exceeds uint16 vertex limit ({len(used_verts)})"

        xs = [p[0] for p in used_verts]
        ys = [p[1] for p in used_verts]
        zs = [p[2] for p in used_verts]
        bmin = (min(xs), min(ys), min(zs))
        bmax = (max(xs), max(ys), max(zs))
        bsize = (
            max(bmax[0] - bmin[0], 1e-6),
            max(bmax[1] - bmin[1], 1e-6),
            max(bmax[2] - bmin[2], 1e-6),
        )

        # Pack 20-byte vertices
        vbuf = bytearray(len(used_verts) * 20)
        for vi, p in enumerate(used_verts):
            px, py, pz, nx, ny, nz, r, g, b, rough, metal, ao = p
            qx = max(0, min(65535, int(round((px - bmin[0]) / bsize[0] * 65535.0))))
            qy = max(0, min(65535, int(round((py - bmin[1]) / bsize[1] * 65535.0))))
            qz = max(0, min(65535, int(round((pz - bmin[2]) / bsize[2] * 65535.0))))
            qao = max(0, min(65535, int(round(max(0.0, min(1.3, ao)) / 1.3 * 65535.0))))

            # Measure max quantization error
            rx = bmin[0] + (qx / 65535.0) * bsize[0]
            ry = bmin[1] + (qy / 65535.0) * bsize[1]
            rz = bmin[2] + (qz / 65535.0) * bsize[2]
            perr_mm = math.sqrt((px - rx) ** 2 + (py - ry) ** 2 + (pz - rz) ** 2) * 1000.0
            if perr_mm > max_pos_err_mm:
                max_pos_err_mm = perr_mm

            ox, oy = oct_encode(nx, ny, nz)
            dnx, dny, dnz = oct_decode(ox, oy)
            nl = math.sqrt(nx * nx + ny * ny + nz * nz)
            if nl > 1e-6:
                dot = max(-1.0, min(1.0, (nx * dnx + ny * dny + nz * dnz) / nl))
                deg = math.degrees(math.acos(dot))
                if deg > max_nrm_err_deg:
                    max_nrm_err_deg = deg

            rb = max(0, min(255, int(round(linear_to_srgb(r) * 255.0))))
            gb = max(0, min(255, int(round(linear_to_srgb(g) * 255.0))))
            bb = max(0, min(255, int(round(linear_to_srgb(b) * 255.0))))
            rgh = max(0, min(255, int(round(max(0.0, min(1.0, rough)) * 255.0))))
            mtl = max(0, min(255, int(round(max(0.0, min(1.0, metal)) * 255.0))))
            mcls, emit_h, flg = classify_material(name, p)

            struct.pack_into(
                "<4H2h8B",
                vbuf,
                vi * 20,
                qx, qy, qz, qao,
                ox, oy,
                rb, gb, bb, rgh,
                mtl, mcls, emit_h, flg,
            )

        ibuf = struct.pack(f"<{len(out_idxs)}H", *out_idxs)
        ipad = (4 - (len(ibuf) % 4)) % 4

        mvoff = cur_off
        payload.extend(vbuf)
        cur_off += len(vbuf)

        mioff = cur_off
        payload.extend(ibuf)
        if ipad:
            payload.extend(b"\x00" * ipad)
        cur_off += len(ibuf) + ipad

        table.extend(struct.pack("<4I6f", mvoff, len(used_verts), mioff, len(out_idxs), *bmin, *bsize))
        print(
            f"  [{i}] {name:10s}: {len(used_verts):6d} v (20B) + {len(out_idxs):6d} idx (u16) "
            f"= {(len(vbuf) + len(ibuf)) / 1024:6.1f} KB"
        )

    hdr = struct.pack("<4I", 0x47594C52, 2, count, 0)
    OUT_V2.write_bytes(hdr + table + payload)
    v1_sz = len(raw)
    v2_sz = OUT_V2.stat().st_size
    print(
        f"Wrote {OUT_V2}: {v2_sz:,} bytes ({v2_sz / 1e6:.2f} MB) vs v1 {v1_sz:,} bytes ({v1_sz / 1e6:.2f} MB) "
        f"-> {(1 - v2_sz / v1_sz) * 100:.1f}% smaller"
    )
    print(f"Max quant err: pos={max_pos_err_mm:.3f} mm, normal={max_nrm_err_deg:.4f} deg, suppressed={suppressed_total} tris")

    meta["geo_version"] = 2
    meta["geo_bytes"] = v2_sz
    META_PATH.write_text(json.dumps(meta, indent=2), "utf8")


if __name__ == "__main__":
    main()
