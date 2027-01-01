"""Fit the fibre scattering network to Monte Carlo microflake walks.

uv run --with mlx --with numpy train.py OUT_DIR

The shader evaluates the first specular bounce in closed form. The network
learns everything else: the tinted body and every later bounce.
"""
import json
import sys
import time
from pathlib import Path

import mlx.core as mx
import mlx.nn as nn
import mlx.optimizers as optim
import numpy as np

HERE = Path(__file__).resolve().parent
OUT = Path(sys.argv[1])
WIDTH, INPUTS, STEPS, BATCH = 24, 12, 3000, 8192
walk = mx.fast.metal_kernel(name='walk', input_names=['dirs', 'kind', 'salt', 'walks'], output_names=['out'],
                            header=(HERE / 'fibres.metal').read_text(), source=(HERE / 'walk.metal').read_text())


def teacher(dirs, kind, salt, walks):
    """Short command buffers keep the desktop responsive, which macOS enforces."""
    parts = []
    for i in range(0, dirs.shape[0], 2048):
        parts.append(scatter(dirs[i:i + 2048], kind, salt + i, walks))
        mx.eval(parts[-1])
    return mx.concatenate(parts)


def scatter(dirs, kind, salt, walks):
    n = dirs.shape[0]
    out = walk(inputs=[dirs.reshape(-1), mx.array([kind]), mx.array([salt], mx.uint32), mx.array([float(walks)])],
               grid=(n, 1, 1), threadgroup=(64, 1, 1), output_shapes=[(n * 6,)], output_dtypes=[mx.float32])[0]
    return out.reshape(n, 6)


def directions(n, key):
    """Uniform azimuths, with extra pairs at grazing angles and near the mirror direction."""
    k = mx.random.split(key, 4)
    z = 0.02 + 0.98 * mx.random.uniform(shape=(n, 2), key=k[0]) ** 1.5
    a = 2 * np.pi * mx.random.uniform(shape=(n, 2), key=k[1])
    near = mx.random.uniform(shape=(n,), key=k[2]) < 0.25
    a2 = mx.where(near, a[:, 0] + np.pi + 0.5 * mx.random.normal((n,), key=k[3]), a[:, 1])
    r = mx.sqrt(1 - z * z)
    return mx.stack([r[:, 0] * mx.cos(a[:, 0]), r[:, 0] * mx.sin(a[:, 0]), z[:, 0], r[:, 1] * mx.cos(a2), r[:, 1] * mx.sin(a2), z[:, 1]], -1)


def features(d):
    """Unchanged when light and view swap, so the fitted BRDF stays reciprocal. Keep in step with cloth.wgsl."""
    i, o = d[:, :3], d[:, 3:]
    s = i + o
    h = s / mx.maximum(mx.linalg.norm(s, axis=1, keepdims=True), 1e-4)
    return mx.stack([
        s[:, 2] - 1, i[:, 2] * o[:, 2], h[:, 0], h[:, 1] * h[:, 1],
        h[:, 2], (i * o).sum(1), i[:, 0] * o[:, 0], i[:, 1] * o[:, 1],
        s[:, 0], mx.abs(i[:, 0] - o[:, 0]), 0.3 / (s[:, 2] + 0.15), 0.1 / (i[:, 2] * o[:, 2] + 0.08)], -1)


def bend(x):
    return 0.5 * (x + mx.sqrt(x * x + 1))


class Net(nn.Module):
    def __init__(self):
        super().__init__()
        self.a, self.b, self.c = nn.Linear(INPUTS, WIDTH), nn.Linear(WIDTH, WIDTH), nn.Linear(WIDTH, 4)

    def __call__(self, x, quant=False):
        for layer in (self.a, self.b):
            x = bend(x @ eight(layer.weight, quant).T + eight(layer.bias, quant))
        return mx.exp((x @ eight(self.c.weight, quant).T + eight(self.c.bias, quant))[:, :3] - 3)


def eight(w, on):
    """INT8 with one scale per tensor and a straight-through gradient."""
    if not on:
        return w
    scale = mx.stop_gradient(mx.abs(w).max() / 127)
    return w + mx.stop_gradient(mx.round(w / scale) * scale - w)


def fit(kind):
    mx.random.seed(7 + kind)
    net = Net()
    opt = optim.Adam(learning_rate=optim.join_schedules([optim.linear_schedule(1e-4, 6e-3, 150), optim.cosine_decay(6e-3, STEPS - 150, 6e-5)], [150]))

    def loss(model, x, cos, y, quant):
        f = model(x, quant)
        weight = 1 / (mx.stop_gradient(f) + 0.004)
        # y is already divided by cos. Weighting by the prediction keeps noisy targets unbiased.
        return ((((f - y) * weight) ** 2) * cos).mean()

    step = nn.value_and_grad(net, loss)
    for n in range(STEPS):
        d = directions(BATCH, mx.random.key(n * 2 + kind))
        y = teacher(d, kind, n + 1, 48)[:, 3:] / d[:, 2:3]
        y = mx.minimum(y, 40)
        value, grads = step(net, features(d), mx.minimum(1, 4 * d[:, 2:3]), y, n > STEPS * 0.6)
        grads, _ = optim.clip_grad_norm(grads, 1.0)
        opt.update(net, grads)
        mx.eval(net.parameters(), opt.state, value)
    return net


def pack(net):
    blob, scales = [], []
    for layer in (net.a, net.b, net.c):
        for w in (layer.bias, layer.weight):
            w = np.array(w)
            scale = float(np.abs(w).max() / 127)
            q = np.round(w / scale).astype(np.int8)
            # Columns of each four-row block become vec4s in the shader.
            blob.append(q if q.ndim == 1 else q.reshape(-1, 4, q.shape[1]).transpose(0, 2, 1).ravel())
            scales.append(scale)
    return np.concatenate(blob), scales


def score(net, kind):
    d = directions(8192, mx.random.key(990_001 + kind))
    truth = sum(teacher(d, kind, 70_000 + 8192 * i, 512) for i in range(8)) / 8
    again = sum(teacher(d, kind, 990_000 + 8192 * i, 512) for i in range(8)) / 8
    full = np.array(truth[:, :3] + truth[:, 3:])
    rest, noise = np.array(truth[:, 3:]), np.array(again[:, 3:])
    pred = np.array(net(features(d), True) * d[:, 2:3])
    rel = lambda a, b: float(np.abs(a - b).sum() / np.abs(b).sum())
    return {'learned_term_error': rel(pred, rest), 'teacher_noise': rel(noise, rest), 'whole_brdf_error': float(np.abs(pred - rest).sum() / full.sum()),
            'first_bounce_only_error': float(rest.sum() / full.sum()), 'held_out_pairs': 8192, 'walks_per_pair': 4096}


t0 = time.time()
OUT.mkdir(parents=True, exist_ok=True)
blobs, meta = [], {'width': WIDTH, 'inputs': INPUTS, 'scales': [], 'metrics': {}}
for kind, name in enumerate(('velvet', 'silk')):
    net = fit(kind)
    blob, scales = pack(net)
    blobs.append(blob)
    meta['scales'].append(scales)
    meta['metrics'][name] = score(net, kind)
    print(name, json.dumps(meta['metrics'][name]), f'{time.time() - t0:.0f}s', flush=True)
data = np.concatenate(blobs)
data.tofile(OUT / 'fibres.int8')
meta['bytes'] = int(data.nbytes)
(OUT / 'fibres.json').write_text(json.dumps(meta))
print(data.nbytes, 'bytes')
