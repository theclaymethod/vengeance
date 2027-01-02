"""Skin weights for the quadruped armature, and the joint table the Blood solver compiles in.

Weights come from the same muscle and bone volumes that sculpted the dog: a point follows a leg by how much
closer it is to that leg than to the torso, so weights stay smooth across every blend the sculpt made and never
leak between the left and right legs. They depend on position alone, so skin, cloth and fur agree everywhere.
"""

from __future__ import annotations

import numpy as np

import dog_groom as G
import dog_sculpt as S

BONES = S.skeleton()
INDEX = {name: i for i, (name, *_) in enumerate(BONES)}
INFLUENCES = 4
smoothstep = S.ramp


def segment_distance(p, a, b):
    ba = b - a
    t = np.clip(((p - a) @ ba) / (ba @ ba), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * ba, axis=-1)


def weights(p, flap=None, cloth=False):
    """(points, bones) partition of unity."""
    r = G.rig(p, flap)
    q = S.to_build(p)
    w = np.zeros((len(p), len(BONES)))
    axis = G.NECK_B - G.NECK_A
    along = ((q - G.NECK_A) @ axis) / (axis @ axis)
    solid = (r["head"] >= 0.999) | r["is_ear"]
    fore = smoothstep(0.05, 0.16, q[:, 2])
    nape = np.where(solid, 1.0, smoothstep(-0.25, 0.60, along) * fore)
    head = np.where(solid, 1.0, smoothstep(0.35, 1.05, along) * fore)
    front, loin = smoothstep(-0.09, 0.11, q[:, 2]), smoothstep(-0.25, -0.05, q[:, 2])
    w[:, INDEX["head"]] = head
    w[:, INDEX["neck"]] = nape * (1 - head)
    trunk = (1 - nape) * (1 - head)
    w[:, INDEX["chest"]] = trunk * front
    w[:, INDEX["spine_mid"]] = trunk * (1 - front) * loin
    w[:, INDEX["pelvis"]] = trunk * (1 - front) * (1 - loin)

    left = p[:, 0] > 0
    for side, mine in (("L", left), ("R", ~left)):
        root = smoothstep(0.0, 0.32, r["ear"]) * (r["is_ear"] & mine)
        tip = smoothstep(0.36, 0.78, r["ear"]) * (r["is_ear"] & mine)
        w[:, INDEX["head"]] -= root
        w[:, INDEX[f"ear_{side}"]] = root - tip
        w[:, INDEX[f"ear_{side}_tip"]] = tip

    t = np.where(r["is_tail"], r["tail"], 0.0)
    links = [smoothstep(0.12, 0.27, t), smoothstep(0.30, 0.52, t), smoothstep(0.56, 0.80, t), 0 * t]
    w *= 1 - links[0][:, None]
    for i in range(3):
        w[:, INDEX[f"tail_{i}"]] = links[i] - links[i + 1]

    if not cloth:
        f = S.folded(q)
        torso = S.torso_sdf(f)
        free = (1 - nape) * (1 - links[0]) * smoothstep(0.002, 0.034, np.abs(q[:, 0]))
        for end, joints, volume, soft in (("fore", S.FORE_JOINTS, S.legs_sdf(f)[0], 0.090), ("hind", S.HIND_JOINTS, S.legs_sdf(f)[1], 0.060)):
            near = smoothstep(soft, -soft, volume - torso) * (1 - smoothstep(0.02, 0.10, volume))
            near *= smoothstep(-0.05, 0.06, q[:, 2]) if end == "fore" else smoothstep(-0.06, -0.14, q[:, 2])
            leg = np.maximum(near, smoothstep(0.29, 0.22, q[:, 1]) * ((q[:, 2] > 0) == (end == "fore"))) * free
            d = np.stack([segment_distance(f.astype(float), joints[i], joints[i + 1]) for i in range(4)], -1)
            share = np.exp(-(d - d.min(1, keepdims=True)) / np.array([0.012, 0.010, 0.008, 0.006]))
            share /= share.sum(1, keepdims=True)
            # Skin that still belongs to the trunk follows the upper bone only, so a folding elbow cannot drag the ribs.
            share[:, 1:] *= smoothstep(0.55, 0.95, leg)[:, None]
            share[:, 0] = 1 - share[:, 1:].sum(1)
            w *= 1 - leg[:, None]
            for side, mine in (("L", left), ("R", ~left)):
                for i, part in enumerate(S.LEG_PARTS[end]):
                    w[:, INDEX[f"{end}_{part}_{side}"]] = leg * share[:, i] * mine
    return w / w.sum(1, keepdims=True)


def quantize(w):
    """Four strongest joints, heaviest first, as u8 weights that sum to exactly 255."""
    order = np.argsort(-w, axis=1, kind="stable")[:, :INFLUENCES]
    top = np.take_along_axis(w, order, 1)
    top = top / top.sum(1, keepdims=True) * 255
    out = np.floor(top).astype(int)
    short = 255 - out.sum(1)
    rank = np.argsort(np.argsort(-(top - out), axis=1, kind="stable"), axis=1, kind="stable")
    out += rank < short[:, None]
    return np.where(out > 0, order, order[:, :1]).astype(np.uint8), out.astype(np.uint8)


def write_joints(path):
    rows = "\n".join(f"    {', '.join(f'{c:.5f}' for c in head)}, {', '.join(f'{c:.5f}' for c in tail)}, // {i} {name}" for i, (name, _, head, tail) in enumerate(BONES))
    path.write_text(
        "/// Rest joints of the Blender armature: head xyz then tail xyz per bone, app space, metres.\n"
        "/// Written by `build_dog_blender.py -- rig`. Edit the skeleton in `dog_sculpt.py`.\n"
        "namespace dog_rig\n\n"
        f"pub const BONES: u64 = {len(BONES)}\n\n"
        f"pub const REST: [f32; {len(BONES) * 6}] = [\n{rows}\n]\n"
    )
