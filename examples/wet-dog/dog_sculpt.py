"""Canine anatomy as blended muscle/bone volumes, in metres.

App space: +x = dog's left, +y = up, +z = toward the nose. The body is authored on the
x >= 0 half and mirrored. All geometry here is skin level; the groom adds the coat on top.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

import numpy as np

CELL = 0.003
LO = np.array([-0.195, -0.012, -0.60], dtype=np.float32)
HI = np.array([0.195, 0.93, 0.66], dtype=np.float32)

# Head volumes are authored at this pivot, then enlarged, lowered and given a shorter muzzle.
HEAD_SCALE = 1.17
HEAD_PIVOT = np.array([0.0, 0.700, 0.330])
HEAD_SHIFT = np.array([0.0, -0.040, -0.045])
MUZZLE_Z, MUZZLE_K = 0.465, 0.84
LOIN_Z, LOIN_K = 0.10, 0.87


def to_head(p):
    q = (p - (HEAD_PIVOT + HEAD_SHIFT).astype(np.float32)) / HEAD_SCALE + HEAD_PIVOT.astype(np.float32)
    q[..., 2] = np.where(q[..., 2] > MUZZLE_Z, MUZZLE_Z + (q[..., 2] - MUZZLE_Z) / MUZZLE_K, q[..., 2])
    return q


def from_head(p):
    q = np.array(p, float)
    q[..., 2] = np.where(q[..., 2] > MUZZLE_Z, MUZZLE_Z + (q[..., 2] - MUZZLE_Z) * MUZZLE_K, q[..., 2])
    return (q - HEAD_PIVOT) * HEAD_SCALE + HEAD_PIVOT + HEAD_SHIFT


def to_loin(p):
    q = p.copy()
    q[..., 2] = np.where(q[..., 2] < LOIN_Z, LOIN_Z + (q[..., 2] - LOIN_Z) / LOIN_K, q[..., 2])
    return q


def from_loin(p):
    q = np.array(p, float)
    q[..., 2] = np.where(q[..., 2] < LOIN_Z, LOIN_Z + (q[..., 2] - LOIN_Z) * LOIN_K, q[..., 2])
    return q


def resample(path, *values, n=14):
    """Catmull-Rom through authored control points, with matching per-point values."""
    k = len(path)
    t = np.linspace(0, k - 1 - 1e-6, n)
    i = t.astype(int)
    f = t - i

    def curve(v):
        v = np.asarray(v, float)
        e = np.concatenate([[2 * v[0] - v[1]], v, [2 * v[-1] - v[-2]]])
        a, b, c, d = e[i], e[i + 1], e[i + 2], e[i + 3]
        g = f.reshape(-1, *[1] * (v.ndim - 1))
        return 0.5 * (2 * b + (c - a) * g + (2 * a - 5 * b + 4 * c - d) * g**2 + (3 * b - a - 3 * c + d) * g**3)

    return [curve(v) for v in (path, *values)]


HEAD_EYE = np.array([0.0400, 0.7450, 0.4700])
HEAD_EYE_R = 0.0130
EYE_FWD = np.array([0.30, 0.02, 0.954])
EYE = from_head(HEAD_EYE)
EYE_R = HEAD_EYE_R * HEAD_SCALE
NOSE_SCALE = 1.17
NOSE = from_head(np.array([0.0, 0.7120, 0.5770]))


def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0.0) / k
    return np.minimum(a, b) - h * h * k * 0.25


def smax(a, b, k):
    return -smin(-a, -b, k)


def cone(p, a, b, ra, rb):
    a, b = np.asarray(a, np.float32), np.asarray(b, np.float32)
    ba = b - a
    t = np.clip(((p - a) @ ba) / float(ba @ ba), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * ba, axis=-1) - (ra + (rb - ra) * t)


def basis(fwd, up=(0, 1, 0)):
    f = np.asarray(fwd, float)
    f = f / np.linalg.norm(f)
    s = np.cross(up, f)
    s /= np.linalg.norm(s)
    return np.stack([s, np.cross(f, s), f])


def ell(p, c, r, rot=None):
    q = p - np.asarray(c, np.float32)
    if rot is not None:
        q = q @ np.asarray(rot, np.float32).T
    r = np.asarray(r, np.float32)
    k0 = np.linalg.norm(q / r, axis=-1)
    k1 = np.linalg.norm(q / (r * r), axis=-1)
    return k0 * (k0 - 1.0) / np.maximum(k1, 1e-6)


EAR_PATH = np.array([
    [0.068, 0.788, 0.382], [0.094, 0.768, 0.388], [0.107, 0.733, 0.396],
    [0.111, 0.690, 0.402], [0.108, 0.645, 0.402],
])
EAR_HALF_W = np.array([0.022, 0.034, 0.042, 0.044, 0.030])
EAR_PATH, EAR_HALF_W = resample(EAR_PATH, EAR_HALF_W)
EAR_WIDE = np.array([0.42, 0.0, -0.9075])
EAR_THICK = np.array([0.9075, 0.0, 0.42])
TAIL_PATH = np.array([
    [0.0, 0.520, -0.335], [0.0, 0.575, -0.405], [0.0, 0.655, -0.450],
    [0.0, 0.735, -0.455], [0.0, 0.800, -0.420], [0.0, 0.835, -0.360],
])
TAIL_R = np.array([0.026, 0.020, 0.015, 0.012, 0.009, 0.006])
TAIL_PATH, TAIL_R = resample(TAIL_PATH, TAIL_R)


def ear_sdf(p):
    d = np.full(p.shape[:-1], 1e3, np.float32)
    for i in range(len(EAR_PATH) - 1):
        a, b = EAR_PATH[i], EAR_PATH[i + 1]
        ba = b - a
        t = np.clip(((p - a.astype(np.float32)) @ ba.astype(np.float32)) / float(ba @ ba), 0, 1)
        q = p - (a + t[..., None] * ba).astype(np.float32)
        w = EAR_HALF_W[i] + (EAR_HALF_W[i + 1] - EAR_HALF_W[i]) * t
        wide = q @ EAR_WIDE.astype(np.float32)
        thick = q @ EAR_THICK.astype(np.float32)
        wide = np.maximum(np.abs(wide) - w + 0.006, 0)
        d = smin(d, np.sqrt(thick**2 + q[..., 1] ** 2 + wide * wide) - 0.0065, 0.010)
    return d


def tail_sdf(p):
    d = np.full(p.shape[:-1], 1e3, np.float32)
    for i in range(len(TAIL_PATH) - 1):
        d = smin(d, cone(p, TAIL_PATH[i], TAIL_PATH[i + 1], TAIL_R[i], TAIL_R[i + 1]), 0.012)
    return d


def head_sdf(p):
    """p is already folded to x >= 0."""
    d = ell(p, (0, 0.752, 0.372), (0.070, 0.066, 0.086))
    d = smin(d, ell(p, (0.020, 0.772, 0.425), (0.046, 0.034, 0.046)), 0.030)
    d = smin(d, ell(p, (0.040, 0.7685, 0.462), (0.020, 0.0105, 0.016)), 0.016)
    d = smin(d, ell(p, (0.056, 0.716, 0.415), (0.034, 0.042, 0.055)), 0.036)
    d = smin(d, cone(p, (0, 0.726, 0.440), (0, 0.711, 0.548), 0.046, 0.026), 0.022)
    d = smin(d, ell(p, (0.020, 0.694, 0.534), (0.025, 0.024, 0.036)), 0.016)
    d = smin(d, ell(p, (0.026, 0.690, 0.490), (0.024, 0.028, 0.044)), 0.020)
    d = smin(d, cone(p, (0, 0.668, 0.420), (0, 0.664, 0.532), 0.034, 0.016), 0.012)
    d = smin(d, ell(p, (0.0, 0.712, 0.560), (0.020, 0.017, 0.016)), 0.010)
    crease = cone(p, (0.0, 0.6815, 0.566), (0.034, 0.673, 0.520), 0.0022, 0.0022)
    crease = np.minimum(crease, cone(p, (0.034, 0.673, 0.520), (0.046, 0.686, 0.462), 0.0022, 0.0022))
    crease = np.minimum(crease, cone(p, (0.0, 0.702, 0.580), (0.0, 0.6815, 0.568), 0.0016, 0.0016))
    d = smax(d, -crease, 0.006)
    q = p - HEAD_EYE.astype(np.float32)
    r = np.linalg.norm(q, axis=-1)
    d = smin(d, r - (HEAD_EYE_R + 0.0030), 0.010)
    local = q @ basis(EYE_FWD).astype(np.float32).T
    almond = np.sqrt((local[..., 0] / 0.0122) ** 2 + ((local[..., 1] + 0.0016 + 0.12 * local[..., 0]) / 0.0070) ** 2)
    opening = np.where(local[..., 2] > 0, (almond - 1.0) * 0.0080, 1.0)
    d = smax(d, -opening, 0.0030)
    return d


def torso_sdf(p):
    d = ell(p, (0, 0.430, 0.115), (0.104, 0.140, 0.190), basis((0, -0.10, 1)))
    d = smin(d, ell(p, (0, 0.415, 0.205), (0.080, 0.105, 0.108)), 0.070)
    d = smin(d, ell(p, (0, 0.455, -0.130), (0.082, 0.098, 0.190), basis((0, -0.16, 1))), 0.080)
    d = smin(d, ell(p, (0.022, 0.468, -0.275), (0.066, 0.088, 0.105)), 0.060)
    d = smin(d, cone(p, (0, 0.520, 0.120), (0, 0.515, -0.250), 0.045, 0.045), 0.060)
    d = smin(d, cone(p, (0, 0.500, 0.175), (0, 0.655, 0.290), 0.096, 0.072), 0.055)
    d = smin(d, ell(p, (0.070, 0.440, 0.130), (0.034, 0.100, 0.062), basis((0, -0.5, 1))), 0.050)
    return d


FRONT_PAW = np.array([0.097, 0.0, 0.170])
HIND_PAW = np.array([0.104, 0.0, -0.300])
HIND_PAW_WORLD = from_loin(HIND_PAW)


def paw_sdf(p, c, scale=1.0):
    d = ell(p, c + np.array([0, 0.026, -0.008]), np.array([0.029, 0.025, 0.036]) * scale)
    for dx, dz, r in ((-0.0195, 0.014, 0.0120), (-0.0068, 0.026, 0.0130), (0.0068, 0.026, 0.0130), (0.0195, 0.014, 0.0120)):
        a = c + np.array([dx * 0.8, 0.024, dz * 0.35]) * np.array([1, 1, scale])
        b = c + np.array([dx, 0.0125, dz + 0.010]) * np.array([1, 1, scale])
        d = smin(d, cone(p, a, b, r * 1.02, r), 0.0055)
    return smax(d, -(p[..., 1] - 0.001), 0.004)


def legs_sdf(p):
    f = cone(p, (0.082, 0.395, 0.215), (0.094, 0.300, 0.120), 0.050, 0.041)
    f = smin(f, ell(p, (0.090, 0.345, 0.130), (0.034, 0.068, 0.050)), 0.030)
    f = smin(f, cone(p, (0.095, 0.302, 0.118), (0.097, 0.135, 0.137), 0.037, 0.0235), 0.028)
    f = smin(f, ell(p, (0.095, 0.292, 0.088), (0.017, 0.024, 0.018)), 0.018)
    f = smin(f, ell(p, (0.097, 0.128, 0.138), (0.0255, 0.026, 0.0260)), 0.016)
    f = smin(f, cone(p, (0.097, 0.118, 0.138), (0.097, 0.040, 0.158), 0.0225, 0.0235), 0.014)
    f = smin(f, paw_sdf(p, FRONT_PAW), 0.014)

    h = ell(p, (0.074, 0.415, -0.258), (0.047, 0.120, 0.092), basis((0, 0.30, 1)))
    h = smin(h, cone(p, (0.083, 0.370, -0.225), (0.100, 0.292, -0.172), 0.062, 0.043), 0.045)
    h = smin(h, cone(p, (0.100, 0.290, -0.178), (0.101, 0.162, -0.345), 0.042, 0.0215), 0.030)
    h = smin(h, cone(p, (0.096, 0.320, -0.300), (0.101, 0.168, -0.362), 0.030, 0.0080), 0.030)
    h = smin(h, ell(p, (0.101, 0.160, -0.354), (0.018, 0.024, 0.023)), 0.014)
    h = smin(h, cone(p, (0.101, 0.155, -0.348), (0.103, 0.042, -0.320), 0.0200, 0.0215), 0.014)
    h = smin(h, paw_sdf(p, HIND_PAW, 0.96), 0.014)
    return f, h


def body_sdf(pts):
    p = pts.astype(np.float32).copy()
    p[..., 0] = np.abs(p[..., 0])
    q = to_loin(p)
    front, hind = legs_sdf(q)
    d = smin(torso_sdf(q), front, 0.040)
    d = smin(d, hind, 0.050)
    h = to_head(p)
    d = smin(d, head_sdf(h) * HEAD_SCALE, 0.035)
    d = smin(d, ear_sdf(h) * HEAD_SCALE, 0.008)
    d = smin(d, tail_sdf(q), 0.022)
    return d


def sample_grid():
    n = np.round((HI - LO) / CELL).astype(int) + 1
    ax = [LO[i] + CELL * np.arange(n[i], dtype=np.float32) for i in range(3)]
    out = np.empty(n, np.float32)
    half = n[0] // 2
    y, z = np.meshgrid(ax[1], ax[2], indexing="ij")

    def slab(i):
        out[i] = body_sdf(np.stack([np.full_like(y, ax[0][i]), y, z], -1))

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(slab, range(half, n[0])))
    out[:half] = out[:half:-1]
    return out


class Field:
    """Trilinear distance + gradient lookups used for groom and cloth collision."""

    def __init__(self, grid):
        self.g = grid

    def __call__(self, p):
        q = np.clip((p - LO) / CELL, 0, np.array(self.g.shape) - 1.001)
        i = q.astype(int)
        f = q - i
        out = 0.0
        for a in (0, 1):
            for b in (0, 1):
                for c in (0, 1):
                    w = (f[:, 0] if a else 1 - f[:, 0]) * (f[:, 1] if b else 1 - f[:, 1]) * (f[:, 2] if c else 1 - f[:, 2])
                    out = out + w * self.g[i[:, 0] + a, i[:, 1] + b, i[:, 2] + c]
        return out

    def grad(self, p, e=0.004):
        g = np.stack([self(p + np.eye(3)[k] * e) - self(p - np.eye(3)[k] * e) for k in range(3)], -1)
        return g / np.maximum(np.linalg.norm(g, axis=-1, keepdims=True), 1e-9)


def nose_sdf(pts):
    """Nose leather around the origin, +z out of the muzzle."""
    p = pts.astype(np.float32).copy()
    p[..., 0] = np.abs(p[..., 0])
    d = ell(p, (0, 0.0030, -0.0040), (0.0200, 0.0140, 0.0165))
    d = smin(d, ell(p, (0.0095, -0.0008, 0.0035), (0.0108, 0.0112, 0.0098)), 0.006)
    d = smin(d, ell(p, (0.0, -0.0080, 0.0040), (0.0068, 0.0095, 0.0078)), 0.006)
    d = smin(d, ell(p, (0.0160, -0.0030, -0.0050), (0.0062, 0.0092, 0.0100)), 0.005)
    hole = ell(p, (0.0088, -0.0016, 0.0125), (0.0043, 0.0049, 0.0120))
    slit = cone(p, (0.0115, -0.0030, 0.0115), (0.0205, -0.0072, 0.0010), 0.0023, 0.0012)
    d = smax(d, -smin(hole, slit, 0.003), 0.0024)
    groove = cone(p, (0, 0.0005, 0.0150), (0, -0.0190, 0.0100), 0.0007, 0.0012)
    d = smax(d, -groove, 0.0030)
    return d
