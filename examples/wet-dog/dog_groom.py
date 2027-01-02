"""Coat colour, combing and lock guides for the sculpted dog.

Every lock is an authored guide curve (root + GUIDE_POINTS samples) integrated with lift, comb
direction, gravity and skin collision. Curl, clumping and child strands are expanded identically
by `expand_strands` here (Cycles reference) and by `growStrands` in scene.wgsl.
"""

from __future__ import annotations

import numpy as np

import dog_sculpt as S

GUIDE_POINTS = 8
NECK_A = np.array([0.0, 0.500, 0.185])
NECK_B = np.array([0.0, 0.610, 0.262])


def srgb(*c):
    v = np.array(c, float) / 255.0
    return np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)


INK, CHARCOAL, SLATE, SILVER = srgb(15, 15, 17), srgb(40, 41, 45), srgb(84, 86, 91), srgb(142, 144, 149)
WHITE, CREAM, STRAW = srgb(229, 223, 213), srgb(222, 206, 184), srgb(206, 172, 128)
TAN, RUST, UMBER = srgb(163, 129, 100), srgb(116, 84, 61), srgb(56, 47, 43)
CINNAMON, CHESTNUT = srgb(142, 107, 74), srgb(104, 66, 39)
PINK = srgb(176, 138, 126)
LIP_SPOTS = (((0.0220, 0.6900, 0.5760), 0.0050), ((0.0130, 0.6690, 0.5600), 0.0040))


smoothstep = S.ramp


def value_noise(p, seed=0):
    i = np.floor(p).astype(np.int64)
    f = p - i
    f = f * f * (3 - 2 * f)
    out = 0.0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                h = (i[:, 0] + a) * 374761393 + (i[:, 1] + b) * 668265263 + (i[:, 2] + c) * 2147483647 + seed * 974634777
                h = (h ^ (h >> 13)) * 1274126177 & 0xFFFFFFFF
                h = ((h ^ (h >> 16)) & 0xFFFFFF) / 0xFFFFFF
                w = (f[:, 0] if a else 1 - f[:, 0]) * (f[:, 1] if b else 1 - f[:, 1]) * (f[:, 2] if c else 1 - f[:, 2])
                out = out + w * h
    return out


def fbm(p, seed=0, octaves=4):
    s, a, t = 0.0, 0.5, 0.0
    for o in range(octaves):
        s = s + a * value_noise(p * 2.0**o, seed + o)
        t += a
        a *= 0.5
    return s / t


def along(path, p):
    """Normalised arclength index of the nearest point on a polyline."""
    d = np.linalg.norm(p[:, None] - path[None], axis=-1)
    i = np.clip(d.argmin(1), 0, len(path) - 1)
    a = np.clip(i - 1, 0, len(path) - 2)
    best_t, best_d = np.zeros(len(p)), np.full(len(p), 1e9)
    for k in (a, np.clip(i, 0, len(path) - 2)):
        ba = path[k + 1] - path[k]
        t = np.clip(((p - path[k]) * ba).sum(-1) / (ba * ba).sum(-1), 0, 1)
        dist = np.linalg.norm(p - path[k] - t[:, None] * ba, axis=-1)
        hit = dist < best_d
        best_d = np.where(hit, dist, best_d)
        best_t = np.where(hit, k + t, best_t)
    return best_t / (len(path) - 1)


def rig(p, flap=None):
    """Per-point deformation weights. `flap` marks ear-flap points; without it the nearer surface decides."""
    h, q = S.to_head(S.folded(p)), S.to_build(p)
    head_d = S.head_sdf(h)
    ear = np.abs(S.flap_sdf(p)) < np.abs(S.skin_sdf(p)) if flap is None else flap
    tail = (S.tail_sdf(q) < 0.012) & (q[:, 2] < -0.345) & (q[:, 1] > 0.525)
    ear_t = np.where(ear, along(S.EAR_PATH, h), 0.0)
    tail_t = np.where(tail, along(S.TAIL_PATH, q), 0.0)
    axis = NECK_B - NECK_A
    neck = ((q - NECK_A) @ axis) / (axis @ axis)
    fore = smoothstep(0.05, 0.16, q[:, 2])
    head = np.maximum(smoothstep(-0.10, 1.05, neck) * fore, (head_d < 0.006) & (q[:, 1] > 0.60) & (q[:, 2] > 0.24))
    head = np.where(ear, 1.0, head)
    twist = np.where(tail, 1.0, np.maximum(smoothstep(0.045, 0.40, q[:, 1]), head))
    u = np.interp(q[:, 2], [-0.36, -0.25, 0.12, 0.22], [0.84, 0.78, 0.54, 0.40])
    u = u + (0.10 - u) * head
    u = np.where(ear, 0.18, u)
    u = np.where(tail, 0.84 + 0.16 * tail_t, u)
    ang = np.mod(np.arctan2(q[:, 0], q[:, 1] - (0.46 + 0.24 * head)) / (2 * np.pi), 1.0)
    return dict(u=u, ang=ang, twist=twist, head=head, ear=ear_t, tail=tail_t, is_ear=ear, is_tail=tail)


def merle(m):
    c = INK + (CHARCOAL - INK) * smoothstep(0.30, 0.44, m)[:, None]
    c = c + (SLATE - c) * smoothstep(0.42, 0.60, m)[:, None]
    return c + (SILVER - c) * smoothstep(0.58, 0.88, m)[:, None]


def coat_color(p, r=None):
    """Left and right differ: +x is the dog's left, the black-sleeved side of the standing photo."""
    r = r or rig(p)
    h, q = S.to_head(S.folded(p)), S.to_build(p)
    hx, hy, hz = h[:, 0], h[:, 1], h[:, 2]
    x, y, z = q.T
    ax, left = np.abs(x), x > 0
    n1 = fbm(p * 26, 11) - 0.5
    n2 = fbm(p * 70, 23, 3) - 0.5
    ear, tail = r["is_ear"].astype(float), r["is_tail"].astype(float)
    headish = smoothstep(0.75, 0.95, r["head"]) * (1 - ear)
    body = (1 - headish) * (1 - ear) * (1 - tail)

    def bump(cx, cy, cz, rx, ry, rz, pos=q, soft=0.4, rough=0.9):
        d = np.sqrt(((pos[:, 0] - cx) / rx) ** 2 + ((pos[:, 1] - cy) / ry) ** 2 + ((pos[:, 2] - cz) / rz) ** 2)
        return 1 - smoothstep(1 - soft, 1 + soft, d + rough * n1 + 0.5 * rough * n2)

    warp = np.stack([fbm(p * 8, s) for s in (31, 47, 59)], -1) - 0.5
    blotch = fbm((q + warp * 0.14) * np.array([13, 11, 17]), 5, 3)
    fleck = fbm((q + warp * 0.05) * np.array([46, 24, 58]), 67, 3)
    m = 0.450 + (1 - 0.30 * headish) * (1.9 * (blotch - 0.5) + 2.2 * (fleck - 0.5))
    fold = np.stack([ax, y, z], -1)
    shade = np.maximum.reduce([
        0.30 * bump(0.0, 0.56, -0.02, 0.085, 0.060, 0.22, fold),
        0.60 * bump(0.0, 0.52, -0.30, 0.085, 0.085, 0.085, fold),
        0.66 * bump(0.090, 0.415, -0.285, 0.070, 0.100, 0.080, fold),
        0.34 * bump(0.095, 0.455, 0.150, 0.040, 0.085, 0.038, fold),
    ])
    lift = np.maximum(0.12 * bump(0.080, 0.415, -0.03, 0.060, 0.075, 0.15, fold), 0.16 * bump(0.090, 0.480, 0.060, 0.050, 0.110, 0.040, fold))
    lift = np.maximum(lift, 0.10 * bump(0.060, 0.43, 0.26, 0.080, 0.150, 0.080, fold))
    m = m + (lift - shade) * body
    m = m + headish * 0.07 + ear * np.where(left, 0.00, 0.06) - tail * 0.16
    c = merle(np.clip(m, 0, 1))

    def over(col, w):
        nonlocal c
        c = c + (col - c) * np.clip(w, 0, 1)[:, None]

    def blob(cx, cy, cz, rx, ry, rz, soft=0.45, rough=0.8):
        return bump(cx, cy, cz, rx, ry, rz, h, soft, rough) * headish

    over(CHARCOAL * 0.75, 0.88 * blob(0.049, 0.743, 0.462, 0.024, 0.021, 0.045))
    over(CHARCOAL, 0.40 * blob(0.072, 0.722, 0.420, 0.024, 0.040, 0.050))
    over(CHESTNUT * 0.5 + RUST * 0.5, 0.85 * blob(0.066, 0.684, 0.470, 0.020, 0.030, 0.042))
    over(UMBER, 0.60 * blob(0.050, 0.664, 0.450, 0.030, 0.020, 0.040))
    over(CINNAMON * 0.92, 0.72 * blob(0.0345, 0.7755, 0.476, 0.0105, 0.0078, 0.024, 0.7, 0.9))

    muzzle = smoothstep(0.487, 0.501, hz - (0.55 + 20 * np.maximum(hx - 0.018, 0)) * np.maximum(hy - 0.716, 0) - 0.80 * np.maximum(hx - 0.038, 0) + 0.030 * n1)
    over(WHITE, muzzle * headish)
    over(WHITE, blob(0.0, 0.737, 0.498, 0.0150, 0.019, 0.030, 0.35, 0.7))
    over(SILVER * 0.5 + WHITE * 0.5, 0.70 * blob(0.003, 0.792, 0.440, 0.0080, 0.045, 0.060, 0.6, 1.5))
    low = smoothstep(0.708, 0.678, hy + 0.03 * n1 - 0.10 * np.maximum(hx - 0.030, 0)) * muzzle * headish
    over(CREAM * 0.5 + STRAW * 0.5, 0.75 * low * smoothstep(0.006, 0.020, hx))
    over(CINNAMON, 0.70 * low * smoothstep(0.030, 0.050, hx + 0.02 * n2))
    chin = headish * smoothstep(0.678, 0.667, hy + 0.02 * n1) * smoothstep(0.455, 0.485, hz)
    over(CHESTNUT, 0.92 * chin)
    over(UMBER, 0.70 * chin * smoothstep(0.45, 0.62, fbm(p * 60, 91, 2)))
    lip = smoothstep(0.0110, 0.0065, S.lip_line(h) + 0.006 * n2)
    under_nose = np.exp(-((hx / 0.0095) ** 2)) * smoothstep(0.710, 0.700, hy) * smoothstep(0.680, 0.688, hy) * smoothstep(0.53, 0.55, hz)
    over(INK, np.maximum(0.94 * lip, 0.80 * under_nose) * headish)
    over(INK, 0.80 * blob(0.0, 0.684, 0.566, 0.020, 0.0090, 0.020, 0.35, 0.5))
    over(PINK, 0.7 * lip_spot(p) * headish)

    e = np.linalg.norm((h - S.HEAD_EYE) / np.array([1.15, 0.95, 1.0]), axis=-1)
    over(INK * 0.8, (1 - smoothstep(0.0135, 0.0190, e)) * headish)

    # The bib is narrow at the throat, then drifts toward the left foreleg as it widens.
    cx = 0.020 * smoothstep(0.50, 0.37, y)
    half = np.interp(y, [0.30, 0.36, 0.44, 0.52, 0.62], [0.026, 0.040, 0.038, 0.030, 0.038])
    bib = smoothstep(half + 0.010, half - 0.006, np.abs(x - cx) + 0.07 * n1)
    bib = bib * smoothstep(0.12, 0.20, z) * smoothstep(0.315, 0.345, y + 0.05 * n1) * (1 - headish) * (1 - ear)
    throat = smoothstep(0.046, 0.030, ax + 0.03 * n1) * smoothstep(0.665, 0.64, y) * smoothstep(0.22, 0.27, z) * smoothstep(0.475, 0.455, hz) * (1 - ear)
    points = bump(-0.070, 0.410, 0.215, 0.034, 0.060, 0.050) + 0.8 * bump(0.076, 0.370, 0.205, 0.024, 0.042, 0.045)
    over(TAN * 0.55 + UMBER * 0.45, 0.80 * points * body)
    over(WHITE, np.maximum(bib, throat))

    fore = (y < 0.36) & (z > 0.0) & (ax > 0.03)
    hind = (y < 0.46) & (z <= 0.0) & (ax > 0.02)
    shin = np.interp(y, [0.04, 0.135, 0.30], [0.158, 0.137, 0.118])
    hock = np.interp(y, [0.04, 0.160, 0.290], [-0.320, -0.350, -0.186])
    out = (ax - np.where(fore, 0.085, 0.091)) / 0.022
    ahead = (z - np.where(fore, shin, hock)) / 0.024
    wob = 1.3 * n1 + 0.7 * n2

    sleeve = fore & left
    over(INK * 1.15, 0.96 * sleeve * smoothstep(0.34, 0.30, y + 0.10 * n1))
    face = smoothstep(-0.10, 0.45, 0.75 * ahead - 0.95 * out + wob)
    wrist = smoothstep(0.110, 0.080, y + 0.10 * n1)
    tan_l = np.maximum(face * smoothstep(0.225, 0.180, y + 0.10 * n1), 0.9 * wrist) * sleeve
    tan_r = (fore & ~left) * smoothstep(0.205, 0.145, y + 0.14 * n1 - 0.016 * np.clip(ahead - out, -2, 2))
    over(merle(np.clip(m + 0.10, 0, 1)), 0.9 * (fore & ~left) * smoothstep(0.37, 0.33, y))

    gaskin = hind * smoothstep(0.335, 0.300, y + 0.10 * n1)
    over(merle(np.clip(m + 0.06, 0, 1)), 0.95 * gaskin)
    over(INK * 1.15, 0.94 * gaskin * smoothstep(0.1, 0.7, -ahead + 0.4 * out + wob) * smoothstep(0.24, 0.20, y))
    inner = smoothstep(0.0, 0.7, -out + wob) * smoothstep(0.37, 0.33, y) * smoothstep(-0.10, -0.15, z)
    inner = inner * (1 - smoothstep(-0.285, -0.325, z + 0.10 * n1) * smoothstep(0.20, 0.26, y + 0.10 * n1))
    front = smoothstep(0.0, 0.6, ahead - 0.45 * out + wob) * smoothstep(0.205, 0.170, y)
    tan_h = np.maximum(inner, front) * hind

    tan = np.maximum.reduce([tan_l, tan_r, tan_h])
    pick = np.clip(0.5 + 2.4 * (fbm(p * 24, 71) - 0.5), 0, 1)[:, None]
    over(RUST + (TAN - RUST) * pick, 0.95 * tan)
    over(UMBER, 0.55 * tan * smoothstep(0.52, 0.68, fbm(p * 20, 83)))
    foot = (fore | hind) * smoothstep(0.074, 0.046, y + 0.10 * n1)
    over(UMBER * 0.8 + INK * 0.2, 0.78 * foot)
    lead = np.where(fore, z - S.FRONT_PAW[2], z - S.HIND_PAW[2])
    tip = np.where(fore & ~left, 0.056, 0.052)
    over(CREAM, 0.70 * (fore | hind) * smoothstep(tip - 0.005, tip + 0.005, lead + 0.10 * n1) * smoothstep(0.030, 0.020, y))
    return np.clip(c, 0.002, 0.95)


def lip_spot(p, reach=1.0):
    """Bare pink skin on the dog's left: beside the nose, and the smaller one on the lower lip."""
    h = S.to_head(S.folded(p))
    near = np.min([np.linalg.norm(h - np.array(c), axis=-1) / r for c, r in LIP_SPOTS], axis=0)
    return smoothstep(reach + 0.05, reach - 0.15, near + 0.65 * (fbm(p * 210, 29, 2) - 0.5)) * (p[:, 0] > 0)


# Anchors: position, comb direction, length, lift, curl radius, curl wavelength, sag, falloff radius.
HEAD_ANCHORS = [
    ((0.000, 0.736, 0.520), (0.70, 0.00, -0.9), 0.011, 0.16, 0.0010, 0.050, 0.05, 0.016),
    ((0.022, 0.722, 0.540), (0.90, -0.15, -0.8), 0.022, 0.28, 0.0024, 0.050, 0.25, 0.014),
    ((0.036, 0.700, 0.520), (0.75, -0.60, -0.40), 0.031, 0.32, 0.0032, 0.048, 0.45, 0.016),
    ((0.016, 0.688, 0.560), (0.60, -0.85, 0.15), 0.023, 0.28, 0.0022, 0.048, 0.50, 0.014),
    ((0.040, 0.680, 0.490), (0.55, -0.80, -0.25), 0.033, 0.32, 0.0036, 0.046, 0.55, 0.018),
    ((0.000, 0.660, 0.540), (0.10, -0.90, 0.30), 0.027, 0.36, 0.0018, 0.044, 0.45, 0.018),
    ((0.030, 0.652, 0.460), (0.30, -0.90, -0.20), 0.032, 0.38, 0.0038, 0.036, 0.45, 0.024),
    ((0.066, 0.690, 0.440), (0.45, -0.75, -0.45), 0.032, 0.34, 0.0042, 0.038, 0.45, 0.024),
    ((0.056, 0.722, 0.466), (0.75, -0.55, -0.45), 0.014, 0.18, 0.0010, 0.050, 0.30, 0.014),
    ((0.022, 0.731, 0.494), (0.85, -0.30, -0.35), 0.0075, 0.10, 0.0006, 0.050, 0.20, 0.014),
    ((0.000, 0.760, 0.478), (0.55, 0.60, -0.35), 0.012, 0.22, 0.0014, 0.040, 0.15, 0.014),
    ((0.037, 0.7775, 0.472), (0.85, 0.05, 0.25), 0.017, 0.38, 0.0018, 0.040, 0.35, 0.012),
    ((0.062, 0.764, 0.448), (0.85, -0.35, -0.25), 0.024, 0.36, 0.0032, 0.038, 0.40, 0.014),
    ((0.000, 0.798, 0.440), (0.35, 0.60, 0.10), 0.032, 0.48, 0.0048, 0.036, 0.35, 0.020),
    ((0.034, 0.800, 0.420), (0.70, 0.35, 0.05), 0.032, 0.48, 0.0050, 0.036, 0.40, 0.022),
    ((0.000, 0.818, 0.375), (0.45, 0.20, -0.50), 0.038, 0.54, 0.0058, 0.036, 0.35, 0.026),
    ((0.055, 0.800, 0.370), (0.85, -0.20, -0.15), 0.037, 0.46, 0.0056, 0.038, 0.45, 0.026),
    ((0.000, 0.770, 0.295), (0.15, -0.55, -0.85), 0.034, 0.46, 0.0056, 0.034, 0.45, 0.030),
    ((0.072, 0.735, 0.340), (0.35, -0.85, -0.45), 0.034, 0.40, 0.0054, 0.034, 0.45, 0.030),
]
BODY_ANCHORS = [
    ((0.000, 0.600, 0.330), (0.20, -0.95, 0.10), 0.030, 0.40, 0.0054, 0.036, 0.45, 0.040),
    ((0.080, 0.570, 0.230), (0.20, -0.80, -0.55), 0.032, 0.40, 0.0057, 0.036, 0.45, 0.050),
    ((0.000, 0.630, 0.190), (0.25, -0.50, -0.90), 0.031, 0.43, 0.0057, 0.036, 0.40, 0.045),
    ((0.000, 0.460, 0.320), (0.25, -0.95, 0.10), 0.035, 0.43, 0.0062, 0.036, 0.45, 0.060),
    ((0.000, 0.560, 0.050), (0.40, -0.10, -0.90), 0.027, 0.40, 0.0051, 0.033, 0.35, 0.060),
    ((0.000, 0.555, -0.160), (0.40, -0.10, -0.90), 0.027, 0.40, 0.0051, 0.033, 0.35, 0.060),
    ((0.000, 0.540, -0.300), (0.40, -0.35, -0.80), 0.029, 0.43, 0.0054, 0.033, 0.35, 0.050),
    ((0.095, 0.440, 0.080), (0.10, -0.75, -0.65), 0.029, 0.40, 0.0055, 0.033, 0.45, 0.060),
    ((0.085, 0.440, -0.130), (0.10, -0.70, -0.70), 0.029, 0.40, 0.0055, 0.033, 0.45, 0.060),
    ((0.000, 0.300, 0.080), (0.20, -0.70, -0.60), 0.028, 0.38, 0.0051, 0.034, 0.40, 0.060),
    ((0.105, 0.400, -0.270), (0.10, -0.90, -0.40), 0.030, 0.45, 0.0058, 0.033, 0.45, 0.060),
    ((0.050, 0.400, -0.370), (0.10, -0.85, -0.50), 0.032, 0.45, 0.0058, 0.033, 0.45, 0.050),
    ((0.088, 0.230, 0.130), (0.15, -0.95, 0.05), 0.031, 0.58, 0.0061, 0.029, 0.40, 0.060),
    ((0.088, 0.110, 0.140), (0.15, -0.95, 0.15), 0.031, 0.60, 0.0061, 0.028, 0.40, 0.045),
    ((0.088, 0.050, 0.180), (0.15, -0.55, 0.70), 0.028, 0.54, 0.0062, 0.034, 0.35, 0.026),
    ((0.088, 0.014, 0.205), (0.10, -0.55, 0.80), 0.016, 0.40, 0.0022, 0.028, 0.30, 0.016),
    ((0.095, 0.250, -0.240), (0.15, -0.90, -0.30), 0.031, 0.54, 0.0061, 0.029, 0.45, 0.060),
    ((0.095, 0.120, -0.340), (0.15, -0.95, -0.10), 0.030, 0.60, 0.0061, 0.028, 0.40, 0.045),
    ((0.095, 0.045, -0.305), (0.15, -0.50, 0.70), 0.028, 0.54, 0.0062, 0.034, 0.35, 0.026),
    ((0.095, 0.014, -0.265), (0.10, -0.55, 0.80), 0.016, 0.40, 0.0022, 0.028, 0.30, 0.016),
]


def blend_anchors(p, anchors):
    pos = np.array([a[0] for a in anchors])
    comb = np.array([a[1] for a in anchors])
    comb = comb / np.linalg.norm(comb, axis=-1, keepdims=True)
    vals = np.array([a[2:7] for a in anchors])
    sig = np.array([a[7] for a in anchors])
    d2 = ((p[:, None] - pos[None]) ** 2).sum(-1) / (2 * sig**2)
    w = np.exp(-(d2 - d2.min(1, keepdims=True))) / sig**0.5
    w /= w.sum(1, keepdims=True)
    return w @ comb, w @ vals


def groom_params(p, n, r):
    """Comb direction and [length, lift, curl radius, curl wavelength, sag] at each root."""
    q = S.to_build(p)
    side = np.where(p[:, 0] >= 0, 1.0, -1.0)
    h = S.to_head(S.folded(p))
    ch, vh = blend_anchors(h, HEAD_ANCHORS)
    cb, vb = blend_anchors(S.folded(q), BODY_ANCHORS)
    w = smoothstep(0.72, 0.98, r["head"])[:, None]
    comb, val = cb + (ch - cb) * w, vb + (vh - vb) * w

    ear, e = r["is_ear"], r["ear"]
    ear_val = np.stack([0.046 + 0.050 * np.minimum(e * 2, 1), 0.15 - 0.06 * e, 0.0044 + 0 * e, 0.056 + 0 * e, 0.66 + 0 * e], -1)
    ear_dir = np.stack([0.10 + 0 * e, -1 + 0 * e, 0.22 * np.sign(h[:, 2] - 0.386)], -1)
    top = smoothstep(0.30, 0.0, e)[:, None]
    ear_dir = ear_dir + top * np.array([0.6, 0.1, 0.0])
    bare = np.maximum(lip_spot(p, 2.2), smoothstep(0.013, 0.004, S.lip_line(h)) * (r["head"] > 0.9))
    val[:, 0] *= 1 - 0.68 * bare
    comb = np.where(ear[:, None], ear_dir, comb)
    val = np.where(ear[:, None], ear_val, val)
    comb[:, 0] *= side

    tail, t = r["is_tail"], r["tail"]
    tang = np.gradient(S.TAIL_PATH, axis=0)
    tang /= np.linalg.norm(tang, axis=-1, keepdims=True)
    k = np.clip(np.round(t * (len(tang) - 1)).astype(int), 0, len(tang) - 1)
    plume = smoothstep(0.05, 0.45, t)
    tail_val = np.stack([0.032 + 0.054 * plume, 0.38 - 0.04 * plume, 0.0036 + 0.0014 * plume, 0.030 + 0.018 * plume, 0.50 + 0 * t], -1)
    tail_dir = tang[k] + n * 0.25 + np.array([0.10, -0.15, -0.10]) * plume[:, None]
    comb = np.where(tail[:, None], tail_dir, comb)
    val = np.where(tail[:, None], tail_val, val)

    comb = comb - n * (comb * n).sum(-1, keepdims=True)
    comb /= np.maximum(np.linalg.norm(comb, axis=-1, keepdims=True), 1e-6)
    return comb, val


def spacing(p, r):
    h = S.to_head(S.folded(p))
    face = smoothstep(0.42, 0.46, h[:, 2]) * smoothstep(0.9, 1.0, r["head"])
    s = 0.0092 - 0.0020 * smoothstep(0.7, 1.0, r["head"]) - 0.0026 * face
    s = np.where(r["is_ear"], 0.0052 + 0.0016 * r["ear"], s)
    s = np.where(r["is_tail"], 0.0060, s)
    return np.where(p[:, 1] < 0.055, 0.0068, s)


def clear_sight(p):
    """Part the coat around each line of sight. The brow may hood the upper third of the eye."""
    side = np.where(p[:, :1] >= 0, 1.0, -1.0)
    mirror = np.concatenate([side, np.ones_like(side), np.ones_like(side)], 1)
    for gaze in (S.EYE_FWD, np.array([-0.10, 0.06, 0.99])):
        basis = S.basis(gaze)
        a, b, ahead = ((S.to_head(S.folded(p)) - S.HEAD_EYE) @ basis.T).T
        b = b + 0.0020
        rho = np.hypot(a / 0.0165, b / 0.0128)
        push = np.where((rho < 1) & (ahead > 0.002) & (ahead < 0.05), 1 / np.maximum(rho, 0.15) - 1, 0.0)
        shift = (a * push)[:, None] * basis[0] + (b * push)[:, None] * basis[1]
        p = p + np.clip(shift, -0.006, 0.006) * S.HEAD_SCALE * mirror
    return p


def grow_locks(root, n, r, skin, flap, rng, cloth=None):
    """Integrate every guide with comb, lift, sag and skin collision."""
    comb, val = groom_params(root, n, r)
    length, lift, curl, wave, sag = val.T
    near_eye = np.linalg.norm(S.to_head(S.folded(root)) - S.HEAD_EYE, axis=-1)
    curl = curl * (0.25 + 0.75 * smoothstep(0.020, 0.038, near_eye))
    length = length * rng.uniform(0.72, 1.26, len(root)) * (0.72 + 0.28 * smoothstep(0.016, 0.030, near_eye))
    lift = np.clip(lift + rng.normal(0, 0.07, len(root)), 0.06, 0.9)
    inner = r["is_ear"] & (n[:, 0] * np.sign(root[:, 0]) < -0.3)
    lift = np.where(inner, lift + 0.24, lift)
    lift = np.where(r["is_ear"] & (n[:, 1] < -0.35), 0.94, lift)
    swirl = np.cross(n, comb)
    comb = comb + swirl * rng.normal(0, 0.44, len(root))[:, None] * (curl > 0.001)[:, None]
    comb /= np.linalg.norm(comb, axis=-1, keepdims=True)
    squash = np.ones(len(root))
    if cloth is not None:
        squash = cloth(root)
        length, lift = length * (0.35 + 0.65 * squash), lift * (0.15 + 0.85 * squash)
    under = np.where(r["is_ear"], 1.0, smoothstep(0.002, 0.016, flap(root)))
    length, lift = length * (0.55 + 0.45 * under), lift * (0.25 + 0.75 * under)
    on_ear = r["is_ear"]
    d = comb * np.cos(lift * np.pi / 2)[:, None] + n * np.sin(lift * np.pi / 2)[:, None]
    step = (length / (GUIDE_POINTS - 1))[:, None]
    pts = [root - n * 0.0015]
    down = np.array([0.0, -1.0, 0.0])
    wander = rng.normal(0, 0.13, (len(root), 3)) * np.minimum(curl / 0.004, 1)[:, None]
    for k in range(1, GUIDE_POINTS):
        s = k / (GUIDE_POINTS - 1)
        d = d + (comb * 0.16 + down * (sag * 0.34)[:, None] + wander) * (0.5 + s)
        d /= np.linalg.norm(d, axis=-1, keepdims=True)
        q = pts[-1] + d * step
        for _ in range(2):
            floor = 0.0018 + np.where(inner, 0.0020, np.minimum(length * lift * 0.66, 0.030)) * min(1.0, s * 1.7)
            away = np.where(on_ear[:, None], flap.grad(q), skin.grad(q))
            q = q + away * np.maximum(floor - np.where(on_ear, flap(q), skin(q)), 0)[:, None]
            q = clear_sight(q)
        q[:, 1] = np.maximum(q[:, 1], 0.003)
        pts.append(q)
    return np.stack(pts, 1), length, curl * (0.3 + 0.7 * squash) * rng.uniform(0.75, 1.25, len(root)), wave * rng.uniform(0.85, 1.2, len(root))


def expand_strands(guides, n, radius, length, curl, wave, phase, children, points, rng):
    """Reference expansion of locks into child strands; mirrors growStrands in scene.wgsl."""
    L = len(guides)
    s = np.linspace(0, 1, points)
    x = s * (GUIDE_POINTS - 1)
    i = np.minimum(x.astype(int), GUIDE_POINTS - 2)
    f = (x - i)[None, :, None]
    g = np.concatenate([2 * guides[:, :1] - guides[:, 1:2], guides, 2 * guides[:, -1:] - guides[:, -2:-1]], 1)
    a, b, c, d = g[:, i], g[:, i + 1], g[:, i + 2], g[:, i + 3]
    P = 0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f**2 + (3 * b - a - 3 * c + d) * f**3)
    T = 0.5 * ((c - a) + 2 * (2 * a - 5 * b + 4 * c - d) * f + 3 * (3 * b - a - 3 * c + d) * f**2)
    T /= np.maximum(np.linalg.norm(T, axis=-1, keepdims=True), 1e-9)
    ref = np.cross(n, guides[:, -1] - guides[:, 0] + n * 1e-4)
    ref /= np.maximum(np.linalg.norm(ref, axis=-1, keepdims=True), 1e-9)
    B = ref[:, None] - T * (T * ref[:, None]).sum(-1, keepdims=True)
    B /= np.maximum(np.linalg.norm(B, axis=-1, keepdims=True), 1e-9)
    N = np.cross(T, B)
    th = rng.uniform(0, 2 * np.pi, (L, children))[:, :, None]
    rr = np.sqrt(rng.uniform(0, 1, (L, children)))[:, :, None] * radius[:, None, None]
    fly = (rng.uniform(0, 1, (L, children)) ** 6)[:, :, None]
    pinch = (0.66 - 0.24 * smoothstep(0.02, 0.07, length))[:, None, None]
    spread = 1 + (pinch - 1) * s[None, None] ** 0.8 + 1.2 * fly * s[None, None] ** 2
    ph = phase[:, None, None] + rng.normal(0, 0.45, (L, children))[:, :, None] + 2 * np.pi * s[None, None] * (length / wave)[:, None, None]
    amp = curl[:, None, None] * smoothstep(0.0, 0.4, s)[None, None]
    ob = rr * np.cos(th) * spread + amp * np.cos(ph)
    on = rr * np.sin(th) * spread + amp * np.sin(ph)
    lenj = rng.uniform(0.72, 1.06, (L, children))[:, :, None, None]
    base = P[:, None]
    base = guides[:, :1][:, None] + (base - guides[:, :1][:, None]) * lenj
    return base + B[:, None] * ob[..., None] + N[:, None] * on[..., None]
