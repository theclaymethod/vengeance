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


INK, CHARCOAL, SLATE, SILVER = srgb(18, 17, 18), srgb(42, 41, 44), srgb(86, 87, 92), srgb(164, 166, 171)
WHITE, CREAM = srgb(244, 239, 230), srgb(232, 220, 204)
TAN, RUST, UMBER = srgb(170, 132, 102), srgb(124, 84, 58), srgb(76, 56, 44)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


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


def folded(p):
    q = np.array(p, np.float32)
    q[:, 0] = np.abs(q[:, 0])
    return q


def rig(p):
    """Per-point deformation weights: spine phase, azimuth, twist, head, ear, tail."""
    q = folded(p)
    h, loin = S.to_head(q), S.to_loin(q)
    head_d = S.head_sdf(h)
    ear = (S.ear_sdf(h) < np.minimum(head_d, 0.02) - 0.0005) & (h[:, 0] > 0.066)
    tail = (S.tail_sdf(loin) < 0.012) & (loin[:, 2] < -0.345) & (loin[:, 1] > 0.525)
    ear_t = np.where(ear, along(S.EAR_PATH, h), 0.0)
    tail_t = np.where(tail, along(S.TAIL_PATH, loin), 0.0)
    axis = NECK_B - NECK_A
    neck = ((p - NECK_A) @ axis) / (axis @ axis)
    fore = smoothstep(0.05, 0.16, p[:, 2])
    head = np.maximum(smoothstep(-0.10, 1.05, neck) * fore, (head_d < 0.006) & (p[:, 1] > 0.60) & (p[:, 2] > 0.24))
    head = np.where(ear, 1.0, head)
    twist = np.where(tail, 1.0, np.maximum(smoothstep(0.045, 0.40, p[:, 1]), head))
    z = p[:, 2]
    u = np.interp(z, [-0.33, -0.22, 0.12, 0.22], [0.84, 0.78, 0.54, 0.40])
    u = u + (0.10 - u) * head
    u = np.where(ear, 0.18, u)
    u = np.where(tail, 0.84 + 0.16 * tail_t, u)
    ang = np.mod(np.arctan2(p[:, 0], p[:, 1] - (0.46 + 0.24 * head)) / (2 * np.pi), 1.0)
    return dict(u=u, ang=ang, twist=twist, head=head, ear=ear_t, tail=tail_t, is_ear=ear, is_tail=tail)


def coat_color(p, r=None):
    r = r or rig(p)
    h = S.to_head(folded(p))
    q = S.to_loin(p)
    hx, hy, hz = h[:, 0], h[:, 1], h[:, 2]
    x, y, z = np.abs(p[:, 0]), p[:, 1], q[:, 2]
    n1 = fbm(p * 26, 11) - 0.5
    n2 = fbm(p * 70, 23, 3) - 0.5

    warp = np.stack([fbm(p * 9, s) for s in (31, 47, 59)], -1) - 0.5
    m = fbm((p + warp * 0.16) * np.array([17, 15, 12]), 5) + 0.35 * n2
    m = np.clip((m - 0.5) * 3.0 + 0.47 + 0.10 * smoothstep(0.35, 0.60, y), 0, 1)
    ear = r["is_ear"].astype(float)
    m = np.clip(m - 0.17 * ear, 0, 1)
    c = INK + (CHARCOAL - INK) * smoothstep(0.06, 0.24, m)[:, None]
    c = c + (SLATE - c) * smoothstep(0.26, 0.54, m)[:, None]
    c = c + (SILVER - c) * smoothstep(0.52, 0.86, m)[:, None]

    def over(col, w):
        nonlocal c
        c = c + (col - c) * np.clip(w, 0, 1)[:, None]

    def blob(cx, cy, cz, rx, ry, rz, soft=0.45, rough=0.8):
        d = np.sqrt(((hx - cx) / rx) ** 2 + ((hy - cy) / ry) ** 2 + ((hz - cz) / rz) ** 2)
        return (1 - smoothstep(1 - soft, 1 + soft, d + rough * n1 + 0.5 * rough * n2)) * headish

    headish = smoothstep(0.75, 0.95, r["head"]) * (1 - ear)

    over(INK * 0.6 + CHARCOAL * 0.5, 0.92 * blob(0.050, 0.738, 0.462, 0.034, 0.026, 0.050))
    over(CHARCOAL, 0.65 * blob(0.070, 0.720, 0.430, 0.026, 0.045, 0.050))
    over(RUST, 0.85 * blob(0.058, 0.684, 0.470, 0.024, 0.030, 0.045))
    over(UMBER, 0.75 * blob(0.045, 0.655, 0.470, 0.034, 0.020, 0.045))
    over(TAN, 0.92 * blob(0.0335, 0.7725, 0.475, 0.0110, 0.0088, 0.024, 0.45, 0.6))

    muzzle = smoothstep(0.486, 0.500, hz - 0.10 * (hy - 0.70) - 0.30 * np.maximum(hx - 0.022, 0) + 0.030 * n1)
    over(WHITE, muzzle * headish)
    over(WHITE, blob(0.0, 0.742, 0.500, 0.015, 0.024, 0.030, 0.25, 0.4))
    over(SILVER * 0.5 + WHITE * 0.5, 0.90 * blob(0.0, 0.790, 0.445, 0.0065, 0.045, 0.050, 0.5, 0.8))
    over(CREAM, 0.55 * headish * smoothstep(0.690, 0.672, hy + 0.02 * n1) * muzzle)
    lip = np.exp(-((hy - (0.6815 - 0.18 * hx)) / 0.0042) ** 2) * smoothstep(0.515, 0.540, hz)
    under_nose = np.exp(-((hx / 0.0085) ** 2)) * smoothstep(0.710, 0.700, hy) * smoothstep(0.680, 0.688, hy) * smoothstep(0.53, 0.55, hz)
    over(INK, np.maximum(0.85 * lip, 0.7 * under_nose) * headish)

    e = np.linalg.norm((h - S.HEAD_EYE) / np.array([1.15, 0.95, 1.0]), axis=-1)
    over(INK * 0.5, (1 - smoothstep(0.0215, 0.0265, e)) * headish)

    chest = smoothstep(0.075, 0.045, x + 0.05 * n1) * smoothstep(0.10, 0.20, p[:, 2]) * smoothstep(0.28, 0.33, y)
    chest = chest * smoothstep(0.96, 0.80, r["head"])
    throat = smoothstep(0.040, 0.022, x + 0.03 * n1) * smoothstep(0.655, 0.63, y) * smoothstep(0.22, 0.27, p[:, 2]) * (1 - ear)
    body = (1 - headish) * (1 - r["is_tail"])
    over(TAN * 0.75 + SLATE * 0.15, 0.75 * body * smoothstep(0.035, 0.0, np.hypot(x - 0.082, (y - 0.42) * 0.7) - 0.022 + 0.06 * n1) * smoothstep(0.18, 0.25, p[:, 2]))
    over(WHITE, np.maximum(chest, throat))
    belly = smoothstep(0.345, 0.315, y + 0.05 * n1) * smoothstep(0.075, 0.05, x) * smoothstep(-0.20, -0.1, z)
    over(CREAM, 0.6 * belly * body)

    fore_leg = smoothstep(0.30, 0.19, y + 0.16 * n1) * (p[:, 2] > 0.02)
    hind_leg = smoothstep(0.33, 0.17, y + 0.16 * n1 + 0.5 * np.maximum(x - 0.10, 0)) * (p[:, 2] <= 0.02)
    leg = np.maximum(fore_leg, hind_leg)
    pick = np.clip(0.5 + 2.6 * (fbm(p * 24, 71) - 0.5), 0, 1)[:, None]
    over(RUST * 0.9 + (TAN * 0.9 - RUST * 0.9) * pick, 0.92 * leg)
    over(UMBER, 0.80 * leg * smoothstep(0.46, 0.64, fbm(p * 20, 83)))
    over(SLATE, 0.70 * leg * smoothstep(0.54, 0.68, fbm(p * 22, 97)))
    toes_f = smoothstep(0.186, 0.198, p[:, 2] + 0.06 * n1) * smoothstep(0.040, 0.026, y)
    hz_paw = S.HIND_PAW_WORLD[2]
    toes_h = smoothstep(hz_paw + 0.018, hz_paw + 0.030, p[:, 2] + 0.06 * n1) * (p[:, 2] < 0) * smoothstep(0.038, 0.024, y)
    over(WHITE, 0.95 * np.maximum(toes_f, toes_h))

    t = r["tail"]
    over(CREAM, r["is_tail"] * smoothstep(0.22, 0.52, t + 0.5 * n1))
    return np.clip(c, 0.002, 0.95)


# Anchors: position, comb direction, length, lift, curl radius, curl wavelength, sag, falloff radius.
HEAD_ANCHORS = [
    ((0.000, 0.736, 0.520), (0.35, 0.10, -1.0), 0.012, 0.16, 0.0000, 0.050, 0.05, 0.016),
    ((0.022, 0.722, 0.540), (0.80, -0.25, -0.9), 0.019, 0.24, 0.0006, 0.050, 0.15, 0.014),
    ((0.036, 0.700, 0.520), (0.55, -0.60, -0.55), 0.034, 0.34, 0.0018, 0.045, 0.35, 0.016),
    ((0.016, 0.688, 0.560), (0.55, -0.85, 0.05), 0.022, 0.26, 0.0006, 0.045, 0.40, 0.014),
    ((0.040, 0.680, 0.490), (0.40, -0.80, -0.35), 0.038, 0.38, 0.0026, 0.040, 0.45, 0.018),
    ((0.000, 0.660, 0.540), (0.10, -0.85, 0.35), 0.022, 0.36, 0.0012, 0.040, 0.35, 0.018),
    ((0.030, 0.652, 0.460), (0.30, -0.90, -0.20), 0.034, 0.42, 0.0034, 0.030, 0.45, 0.024),
    ((0.066, 0.690, 0.440), (0.35, -0.75, -0.55), 0.040, 0.36, 0.0036, 0.036, 0.40, 0.024),
    ((0.056, 0.722, 0.466), (0.65, -0.40, -0.65), 0.020, 0.20, 0.0008, 0.050, 0.20, 0.014),
    ((0.020, 0.735, 0.492), (0.60, 0.05, -0.80), 0.012, 0.16, 0.0003, 0.050, 0.10, 0.012),
    ((0.000, 0.757, 0.478), (0.15, 0.95, -0.25), 0.022, 0.40, 0.0014, 0.040, 0.10, 0.014),
    ((0.036, 0.774, 0.470), (0.75, 0.30, 0.25), 0.021, 0.46, 0.0012, 0.040, 0.35, 0.012),
    ((0.062, 0.764, 0.448), (0.80, -0.35, -0.30), 0.028, 0.40, 0.0024, 0.036, 0.35, 0.014),
    ((0.000, 0.798, 0.440), (0.20, 0.85, -0.55), 0.043, 0.55, 0.0053, 0.034, 0.25, 0.020),
    ((0.034, 0.800, 0.420), (0.60, 0.55, -0.30), 0.045, 0.55, 0.0060, 0.032, 0.35, 0.022),
    ((0.000, 0.818, 0.375), (0.30, 0.20, -0.90), 0.047, 0.60, 0.0065, 0.032, 0.35, 0.026),
    ((0.055, 0.800, 0.370), (0.85, -0.10, -0.25), 0.049, 0.50, 0.0065, 0.032, 0.45, 0.026),
    ((0.000, 0.770, 0.295), (0.15, -0.55, -0.85), 0.047, 0.55, 0.0065, 0.030, 0.45, 0.030),
    ((0.072, 0.735, 0.340), (0.35, -0.85, -0.45), 0.045, 0.40, 0.0060, 0.032, 0.45, 0.030),
]
BODY_ANCHORS = [
    ((0.000, 0.600, 0.330), (0.20, -0.95, 0.10), 0.040, 0.48, 0.0056, 0.035, 0.45, 0.040),
    ((0.090, 0.570, 0.230), (0.20, -0.80, -0.55), 0.050, 0.50, 0.0067, 0.035, 0.45, 0.050),
    ((0.000, 0.630, 0.190), (0.25, -0.50, -0.90), 0.050, 0.55, 0.0069, 0.036, 0.40, 0.045),
    ((0.000, 0.460, 0.320), (0.25, -0.95, 0.10), 0.053, 0.50, 0.0072, 0.035, 0.45, 0.060),
    ((0.000, 0.560, 0.050), (0.40, -0.10, -0.90), 0.045, 0.52, 0.0067, 0.035, 0.35, 0.060),
    ((0.000, 0.555, -0.160), (0.40, -0.10, -0.90), 0.045, 0.52, 0.0067, 0.035, 0.35, 0.060),
    ((0.000, 0.540, -0.300), (0.40, -0.35, -0.80), 0.048, 0.52, 0.0067, 0.035, 0.35, 0.050),
    ((0.105, 0.440, 0.080), (0.10, -0.75, -0.65), 0.048, 0.50, 0.0069, 0.035, 0.45, 0.060),
    ((0.095, 0.440, -0.130), (0.10, -0.70, -0.70), 0.048, 0.50, 0.0069, 0.035, 0.45, 0.060),
    ((0.000, 0.300, 0.080), (0.20, -0.70, -0.60), 0.040, 0.45, 0.0056, 0.035, 0.40, 0.060),
    ((0.115, 0.400, -0.270), (0.10, -0.90, -0.40), 0.050, 0.54, 0.0072, 0.033, 0.45, 0.060),
    ((0.060, 0.400, -0.370), (0.10, -0.85, -0.50), 0.055, 0.54, 0.0072, 0.035, 0.45, 0.050),
    ((0.100, 0.230, 0.130), (0.15, -0.95, 0.05), 0.058, 0.62, 0.0069, 0.030, 0.40, 0.060),
    ((0.100, 0.110, 0.140), (0.15, -0.95, 0.15), 0.054, 0.66, 0.0064, 0.028, 0.40, 0.045),
    ((0.100, 0.050, 0.180), (0.15, -0.55, 0.70), 0.022, 0.46, 0.0028, 0.020, 0.30, 0.026),
    ((0.100, 0.014, 0.205), (0.10, -0.55, 0.80), 0.011, 0.30, 0.0008, 0.030, 0.20, 0.016),
    ((0.105, 0.250, -0.240), (0.15, -0.90, -0.30), 0.058, 0.60, 0.0069, 0.030, 0.45, 0.060),
    ((0.105, 0.120, -0.340), (0.15, -0.95, -0.10), 0.053, 0.64, 0.0064, 0.028, 0.40, 0.045),
    ((0.105, 0.045, -0.305), (0.15, -0.50, 0.70), 0.022, 0.46, 0.0028, 0.020, 0.30, 0.026),
    ((0.105, 0.014, -0.265), (0.10, -0.55, 0.80), 0.011, 0.30, 0.0008, 0.030, 0.20, 0.016),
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
    q = folded(p)
    side = np.where(p[:, 0] >= 0, 1.0, -1.0)
    h, loin = S.to_head(q), S.to_loin(q)
    ch, vh = blend_anchors(h, HEAD_ANCHORS)
    cb, vb = blend_anchors(loin, BODY_ANCHORS)
    w = smoothstep(0.72, 0.98, r["head"])[:, None]
    comb, val = cb + (ch - cb) * w, vb + (vh - vb) * w

    ear, e = r["is_ear"], r["ear"]
    ear_val = np.stack([0.064 + 0.034 * e, 0.34 - 0.14 * e, 0.0056 + 0 * e, 0.046 + 0 * e, 0.60 + 0 * e], -1)
    ear_dir = np.stack([0.15 + 0 * e, -1 + 0 * e, 0.25 * np.sign(h[:, 2] - 0.386)], -1)
    top = smoothstep(0.30, 0.0, e)[:, None]
    ear_dir = ear_dir + top * np.array([0.7, 0.2, 0.0])
    comb = np.where(ear[:, None], ear_dir, comb)
    val = np.where(ear[:, None], ear_val, val)

    tail, t = r["is_tail"], r["tail"]
    tang = np.gradient(S.TAIL_PATH, axis=0)
    tang /= np.linalg.norm(tang, axis=-1, keepdims=True)
    k = np.clip(np.round(t * (len(tang) - 1)).astype(int), 0, len(tang) - 1)
    fan = np.sin(np.pi * np.clip(t * 0.85 + 0.12, 0, 1)) ** 0.7
    tail_val = np.stack([0.050 + 0.105 * fan, 0.30 + 0 * t, 0.0066 + 0 * t, 0.066 + 0 * t, 0.62 + 0 * t], -1)
    tail_dir = tang[k] * 0.9 + np.array([0.0, -0.05, -0.55])
    tail_dir[:, 2] += 0.60 * np.maximum(n[:, 2], 0)
    tail_dir[:, 0] += 0.35 * n[:, 0] * side
    comb = np.where(tail[:, None], tail_dir, comb)
    val = np.where(tail[:, None], tail_val, val)

    comb[:, 0] *= side
    comb = comb - n * (comb * n).sum(-1, keepdims=True)
    comb /= np.maximum(np.linalg.norm(comb, axis=-1, keepdims=True), 1e-6)
    return comb, val


def spacing(p, r):
    h = S.to_head(folded(p))
    face = smoothstep(0.42, 0.46, h[:, 2]) * smoothstep(0.9, 1.0, r["head"])
    s = 0.0108 - 0.0028 * smoothstep(0.7, 1.0, r["head"]) - 0.0036 * face
    s = np.where(r["is_ear"], 0.0056 + 0.0018 * r["ear"], s)
    s = np.where(r["is_tail"], 0.0066, s)
    return np.where(p[:, 1] < 0.055, 0.0068, s)


def grow_locks(root, n, r, field, rng, cloth=None):
    """Integrate every guide with comb, lift, sag and skin collision."""
    comb, val = groom_params(root, n, r)
    length, lift, curl, wave, sag = val.T
    length = length * rng.uniform(0.82, 1.18, len(root))
    lift = np.clip(lift + rng.normal(0, 0.07, len(root)), 0.06, 0.9)
    lift = np.where(r["is_ear"] & (n[:, 1] < -0.35), 0.94, lift)
    swirl = np.cross(n, comb)
    comb = comb + swirl * rng.normal(0, 0.26, len(root))[:, None] * (curl > 0.001)[:, None]
    comb /= np.linalg.norm(comb, axis=-1, keepdims=True)
    squash = np.ones(len(root))
    if cloth is not None:
        squash = cloth(root)
        length, lift = length * (0.35 + 0.65 * squash), lift * (0.15 + 0.85 * squash)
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
            floor = 0.0018 + np.minimum(length * lift * 0.66, 0.030) * min(1.0, s * 1.7)
            q = q + field.grad(q) * np.maximum(floor - field(q), 0)[:, None]
        q[:, 1] = np.maximum(q[:, 1], 0.003)
        pts.append(q)
    return np.stack(pts, 1), length, curl * (0.3 + 0.7 * squash) * rng.uniform(0.75, 1.25, len(root)), wave * rng.uniform(0.85, 1.2, len(root))


def expand_strands(guides, n, radius, length, curl, wave, phase, children, points, rng, tip_pinch=0.38):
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
    spread = 1 + (tip_pinch - 1) * s[None, None] ** 0.8 + 1.2 * fly * s[None, None] ** 2
    ph = phase[:, None, None] + rng.normal(0, 0.45, (L, children))[:, :, None] + 2 * np.pi * s[None, None] * (length / wave)[:, None, None]
    amp = curl[:, None, None] * smoothstep(0.0, 0.4, s)[None, None]
    ob = rr * np.cos(th) * spread + amp * np.cos(ph)
    on = rr * np.sin(th) * spread + amp * np.sin(ph)
    lenj = rng.uniform(0.72, 1.06, (L, children))[:, :, None, None]
    base = P[:, None]
    base = guides[:, :1][:, None] + (base - guides[:, :1][:, None]) * lenj
    return base + B[:, None] * ob[..., None] + N[:, None] * on[..., None]
