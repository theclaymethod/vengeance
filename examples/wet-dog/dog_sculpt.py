"""Canine anatomy as blended muscle/bone volumes, in metres.

App space: +x = dog's left, +y = up, +z = toward the nose. Paired anatomy is authored on the
x >= 0 half; the stride and the tail break the symmetry. All geometry here is skin level; the
groom adds the coat on top.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

import numpy as np

CELL = 0.003
LO = np.array([-0.195, -0.012, -0.66], dtype=np.float32)
HI = np.array([0.195, 0.96, 0.60], dtype=np.float32)

# Head volumes are authored at this pivot, then enlarged, lowered and given a shorter muzzle.
HEAD_SCALE = 1.17
HEAD_PIVOT = np.array([0.0, 0.700, 0.330])
HEAD_SHIFT = np.array([0.0, 0.020, -0.050])
MUZZLE_Z, MUZZLE_K = 0.465, 0.84

# The body is authored compact, then given longer legs, a longer loin and a walking stride.
BUILD_Y, WORLD_Y = np.array([-1.0, 0.050, 0.300, 2.0]), np.array([-1.0, 0.050, 0.366, 2.066])
BUILD_Z, WORLD_Z = np.array([-2.0, -0.170, 0.100, 2.0]), np.array([-2.066, -0.236, 0.100, 2.0])
STRIDE_FORE, STRIDE_HIND = 0.034, 0.012


def ramp(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def stride(p, y):
    """Mid-step stance of the standing photo: the right legs lead."""
    reach = STRIDE_HIND + (STRIDE_FORE - STRIDE_HIND) * ramp(-0.10, 0.10, p[..., 2])
    return -np.sign(p[..., 0]) * reach * ramp(0.34, 0.02, y)


def to_head(p):
    q = (p - (HEAD_PIVOT + HEAD_SHIFT).astype(np.float32)) / HEAD_SCALE + HEAD_PIVOT.astype(np.float32)
    q[..., 2] = np.where(q[..., 2] > MUZZLE_Z, MUZZLE_Z + (q[..., 2] - MUZZLE_Z) / MUZZLE_K, q[..., 2])
    return q


def from_head(p):
    q = np.array(p, float)
    q[..., 2] = np.where(q[..., 2] > MUZZLE_Z, MUZZLE_Z + (q[..., 2] - MUZZLE_Z) * MUZZLE_K, q[..., 2])
    return (q - HEAD_PIVOT) * HEAD_SCALE + HEAD_PIVOT + HEAD_SHIFT


def to_build(p):
    q = p.copy()
    q[..., 1] = np.interp(p[..., 1], WORLD_Y, BUILD_Y)
    q[..., 2] = np.interp(p[..., 2] - stride(p, q[..., 1]), WORLD_Z, BUILD_Z)
    return q


def from_build(p):
    q = np.array(p, float)
    q[..., 2] = np.interp(q[..., 2], BUILD_Z, WORLD_Z)
    q[..., 2] += stride(q, q[..., 1])
    q[..., 1] = np.interp(q[..., 1], BUILD_Y, WORLD_Y)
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


HEAD_EYE = np.array([0.0415, 0.7500, 0.4745])
HEAD_EYE_R = 0.0126
EYE_FWD = np.array([0.24, 0.02, 0.971])
EYE = from_head(HEAD_EYE)
EYE_R = HEAD_EYE_R * HEAD_SCALE
NOSE_SCALE = 1.40
NOSE = from_head(np.array([0.0, 0.7140, 0.5810]))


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
    [0.000, 0.520, -0.335], [0.000, 0.580, -0.392], [0.006, 0.660, -0.420], [0.024, 0.725, -0.428],
    [0.064, 0.752, -0.434], [0.102, 0.724, -0.438], [0.122, 0.664, -0.428], [0.128, 0.606, -0.408],
])
TAIL_R = np.array([0.026, 0.020, 0.016, 0.013, 0.012, 0.011, 0.009, 0.006])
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


def lip_line(p):
    """Distance to the closed mouth, folded to x >= 0."""
    bow = cone(p, (0.0, 0.6770, 0.572), (0.042, 0.667, 0.522), 0.0, 0.0)
    return np.minimum(bow, cone(p, (0.042, 0.667, 0.522), (0.056, 0.682, 0.462), 0.0, 0.0))


def head_sdf(p):
    """p is already folded to x >= 0."""
    d = ell(p, (0, 0.757, 0.368), (0.076, 0.072, 0.088))
    d = smin(d, ell(p, (0.020, 0.775, 0.425), (0.049, 0.036, 0.046)), 0.030)
    d = smin(d, ell(p, (0.040, 0.7705, 0.4675), (0.022, 0.0105, 0.0150)), 0.016)
    d = smin(d, ell(p, (0.058, 0.714, 0.415), (0.038, 0.046, 0.055)), 0.036)
    d = smin(d, cone(p, (0, 0.718, 0.440), (0, 0.709, 0.550), 0.041, 0.036), 0.018)
    d = smin(d, ell(p, (0.025, 0.694, 0.532), (0.033, 0.029, 0.039)), 0.016)
    d = smin(d, ell(p, (0.033, 0.688, 0.492), (0.032, 0.031, 0.044)), 0.020)
    d = smin(d, cone(p, (0, 0.664, 0.420), (0, 0.660, 0.536), 0.036, 0.021), 0.012)
    d = smin(d, ell(p, (0.0, 0.713, 0.563), (0.022, 0.018, 0.016)), 0.010)
    crease = np.minimum(lip_line(p) - 0.0022, cone(p, (0.0, 0.702, 0.584), (0.0, 0.6770, 0.573), 0.0016, 0.0016))
    d = smax(d, -crease, 0.006)
    q = p - HEAD_EYE.astype(np.float32)
    r = np.linalg.norm(q, axis=-1)
    d = smin(d, r - (HEAD_EYE_R + 0.0022), 0.010)
    local = q @ basis(EYE_FWD).astype(np.float32).T
    almond = np.sqrt((local[..., 0] / 0.0130) ** 2 + (local[..., 1] / 0.0106) ** 2)
    opening = np.where(local[..., 2] > 0, (almond - 1.0) * 0.0080, 1.0)
    d = smax(d, -opening, 0.0030)
    return d


def torso_sdf(p):
    d = ell(p, (0, 0.436, 0.110), (0.090, 0.132, 0.195), basis((0, -0.10, 1)))
    d = smin(d, ell(p, (0, 0.425, 0.200), (0.072, 0.100, 0.104)), 0.070)
    d = smin(d, ell(p, (0, 0.473, -0.130), (0.068, 0.079, 0.190), basis((0, -0.14, 1))), 0.075)
    d = smin(d, ell(p, (0.020, 0.474, -0.275), (0.060, 0.080, 0.100)), 0.060)
    d = smin(d, cone(p, (0, 0.522, 0.120), (0, 0.518, -0.250), 0.040, 0.040), 0.060)
    d = smin(d, cone(p, (0, 0.500, 0.175), (0, 0.655, 0.285), 0.090, 0.070), 0.055)
    d = smin(d, ell(p, (0.062, 0.445, 0.130), (0.030, 0.098, 0.060), basis((0, -0.5, 1))), 0.050)
    return d


FRONT_PAW = np.array([0.086, 0.0, 0.170])
HIND_PAW = np.array([0.094, 0.0, -0.300])


def paw_sdf(p, c, scale=1.0):
    d = ell(p, c + np.array([0, 0.026, -0.008]), np.array([0.028, 0.025, 0.036]) * scale)
    for dx, dz, r in ((-0.0195, 0.014, 0.0120), (-0.0068, 0.026, 0.0130), (0.0068, 0.026, 0.0130), (0.0195, 0.014, 0.0120)):
        a = c + np.array([dx * 0.8, 0.024, dz * 0.35]) * np.array([1, 1, scale])
        b = c + np.array([dx, 0.0125, dz + 0.010]) * np.array([1, 1, scale])
        d = smin(d, cone(p, a, b, r * 1.02, r), 0.0055)
    return smax(d, -(p[..., 1] - 0.001), 0.004)


def legs_sdf(p):
    f = cone(p, (0.072, 0.395, 0.215), (0.083, 0.300, 0.120), 0.046, 0.036)
    f = smin(f, ell(p, (0.079, 0.345, 0.130), (0.030, 0.066, 0.046)), 0.030)
    f = smin(f, cone(p, (0.084, 0.302, 0.118), (0.086, 0.135, 0.137), 0.0315, 0.0215), 0.026)
    f = smin(f, ell(p, (0.084, 0.292, 0.090), (0.016, 0.022, 0.017)), 0.018)
    f = smin(f, ell(p, (0.086, 0.128, 0.138), (0.0235, 0.024, 0.0240)), 0.016)
    f = smin(f, cone(p, (0.086, 0.118, 0.138), (0.086, 0.040, 0.158), 0.0210, 0.0225), 0.014)
    f = smin(f, paw_sdf(p, FRONT_PAW, 1.16), 0.016)

    h = ell(p, (0.065, 0.418, -0.262), (0.041, 0.116, 0.084), basis((0, 0.30, 1)))
    h = smin(h, cone(p, (0.073, 0.372, -0.228), (0.090, 0.292, -0.180), 0.055, 0.037), 0.042)
    h = smin(h, cone(p, (0.090, 0.290, -0.186), (0.091, 0.162, -0.345), 0.036, 0.0200), 0.028)
    h = smin(h, cone(p, (0.086, 0.320, -0.305), (0.091, 0.168, -0.362), 0.028, 0.0080), 0.030)
    h = smin(h, ell(p, (0.091, 0.160, -0.354), (0.017, 0.023, 0.022)), 0.014)
    h = smin(h, cone(p, (0.091, 0.155, -0.348), (0.093, 0.042, -0.320), 0.0190, 0.0205), 0.014)
    h = smin(h, paw_sdf(p, HIND_PAW, 1.10), 0.016)
    return f, h


def folded(p):
    q = np.array(p, np.float32)
    q[..., 0] = np.abs(q[..., 0])
    return q


def flap_sdf(pts):
    """Both ear flaps, closed on their own so they can swing clear of the skull."""
    return ear_sdf(to_head(folded(pts.astype(np.float32)))) * HEAD_SCALE


def skin_sdf(pts):
    """Everything but the ear flaps."""
    build = to_build(pts.astype(np.float32))
    q = folded(build)
    front, hind = legs_sdf(q)
    d = smin(torso_sdf(q), front, 0.040)
    d = smin(d, hind, 0.050)
    h = to_head(folded(pts))
    d = smin(d, head_sdf(h) * HEAD_SCALE, 0.035)
    return smin(d, tail_sdf(build), 0.022)


def sample_grid(sdf, step=4, band=0.026):
    """Exact distances within `band` of the skin, interpolated from a coarse lattice elsewhere."""
    n = np.ceil((HI - LO) / CELL / step).astype(int) * step + 1
    ax = [LO[i] + CELL * np.arange(n[i], dtype=np.float32) for i in range(3)]
    out = sdf(np.stack(np.meshgrid(*(a[::step] for a in ax), indexing="ij"), -1))
    for k in range(3):
        i = np.minimum(np.arange(n[k]) // step, out.shape[k] - 2)
        f = (np.arange(n[k]) / step - i).astype(np.float32).reshape([-1 if j == k else 1 for j in range(3)])
        out = out.take(i, k) * (1 - f) + out.take(i + 1, k) * f
    near = np.argwhere(np.abs(out) < band)

    def refine(idx):
        out[tuple(idx.T)] = sdf(LO + CELL * idx.astype(np.float32))

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(refine, np.array_split(near, 32)))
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
    hole = ell(p, (0.0088, -0.0016, 0.0165), (0.0043, 0.0049, 0.0120))
    slit = cone(p, (0.0115, -0.0030, 0.0115), (0.0205, -0.0072, 0.0010), 0.0023, 0.0012)
    d = smax(d, -smin(hole, slit, 0.003), 0.0024)
    groove = cone(p, (0, 0.0005, 0.0150), (0, -0.0190, 0.0100), 0.0007, 0.0012)
    d = smax(d, -groove, 0.0030)
    return d


# Joints in the space each part is authored in. Paired chains are the dog's left; `skeleton` mirrors them.
SPINE_JOINTS = dict(pelvis=(0, 0.478, -0.235), spine_mid=(0, 0.484, -0.085), chest=(0, 0.478, 0.070), neck=(0, 0.520, 0.190))
HEAD_JOINT, HEAD_TIP = np.array([0.0, 0.692, 0.262]), np.array([0.0, 0.720, 0.460])
EAR_JOINTS = np.array([[0.070, 0.786, 0.384], [0.107, 0.733, 0.396], [0.108, 0.645, 0.402]])
TAIL_JOINTS = np.array([[0.000, 0.572, -0.384], [0.016, 0.704, -0.427], [0.084, 0.741, -0.436], [0.128, 0.606, -0.408]])
FORE_JOINTS = np.array([[0.070, 0.400, 0.205], [0.083, 0.300, 0.118], [0.086, 0.126, 0.138], [0.086, 0.024, 0.166], [0.086, 0.014, 0.204]])
HIND_JOINTS = np.array([[0.060, 0.462, -0.252], [0.090, 0.291, -0.184], [0.091, 0.160, -0.350], [0.093, 0.024, -0.304], [0.093, 0.014, -0.266]])
LEG_PARTS = {"fore": ("shoulder", "elbow", "wrist", "paw"), "hind": ("thigh", "stifle", "hock", "paw")}


def skeleton():
    """[(name, parent, head, tail)] in app space, parents first."""
    spine = {k: from_build(np.array(v, float)) for k, v in SPINE_JOINTS.items()}
    heads = [*spine.values(), HEAD_JOINT, HEAD_TIP]
    names = [*spine, "head"]
    bones = [(n, names[i - 1] if i else None, heads[i], heads[i + 1]) for i, n in enumerate(names)]
    for side, s in (("L", 1), ("R", -1)):
        ear = from_head(EAR_JOINTS) * [s, 1, 1]
        bones += [(f"ear_{side}", "head", ear[0], ear[1]), (f"ear_{side}_tip", f"ear_{side}", ear[1], ear[2])]
    tail = from_build(TAIL_JOINTS)
    bones += [(f"tail_{i}", f"tail_{i - 1}" if i else "pelvis", tail[i], tail[i + 1]) for i in range(3)]
    for end, joints, root in (("fore", FORE_JOINTS, "chest"), ("hind", HIND_JOINTS, "pelvis")):
        for side, s in (("L", 1), ("R", -1)):
            leg = from_build(joints * [s, 1, 1])
            for i, part in enumerate(LEG_PARTS[end]):
                bones.append((f"{end}_{part}_{side}", f"{end}_{LEG_PARTS[end][i - 1]}_{side}" if i else root, leg[i], leg[i + 1]))
    return bones
