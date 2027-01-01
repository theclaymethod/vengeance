"""Fit irradiance volumes, then fit portal fields from the renderer's six-face exports."""

import sys
from pathlib import Path

import mlx.core as mx
import numpy as np
from mlx import nn
from mlx import optimizers as optim

root = Path("assets")
FACE = 2048  # Matches faceSize in renderer.js.
rng = np.random.default_rng(817)
mx.random.seed(817)


def pack(layers):
    buf = bytearray()
    for layer in layers:
        w = np.array(layer.weight)
        scale = np.abs(w).max() / 127
        buf += (
            np.array([scale], "<f4").tobytes() + np.array(layer.bias, "<f4").tobytes()
        )
        buf += np.round(w / scale).clip(-127, 127).astype("i1").tobytes()
    return buf


def fit(model, x, y, steps, rate):
    x, y = mx.array(x.astype("f")), mx.array(y.astype("f"))

    def loss(m, x, y):
        e = m(x) - y
        return mx.mean(mx.square(e) + 0.05 * mx.abs(e))

    grad = nn.value_and_grad(model, loss)
    opt = optim.Adam(learning_rate=optim.cosine_decay(rate, steps, end=0.0001))
    opt.init(model.trainable_parameters())
    state = [model.state, opt.state, mx.random.state]

    def step():
        ids = mx.random.randint(0, len(x), (2048,))
        v, g = grad(model, x[ids], y[ids])
        opt.update(model, g)
        return v

    step = mx.compile(step, inputs=state, outputs=state)
    for _ in range(steps):
        v = step()
        mx.eval(v, state)
    print(round(v.item(), 7), flush=True)


def light(i):
    p = rng.uniform(-1, 1, (100000, 3))
    x, y, z = (p * [8, 5, 12] + [0, 5, 0]).T
    # Indirect intensity in linear RGB. Direct sunlight and wet specular
    # stay view dependent and are evaluated after the volume lookup.
    v = np.zeros_like(p)

    def add(col, intensity):
        v[:] += np.asarray(col) * intensity[:, None]

    if i < 2:
        add(
            [0.095, 0.18, 0.31] if i == 0 else [0.036, 0.055, 0.105],
            0.43 + y * 0.04 + np.exp(-x * x * 0.09),
        )
        for side in [-1, 1]:
            for j in range(-3, 4):
                warm = [1.8, 0.52, 0.11]
                neon = [2.6, 0.018, 0.19] if side == 1 else [0.012, 0.81, 1.9]
                add(
                    warm if i == 0 else neon,
                    (1.3 + 0.7 * np.sin(j * 2.3 + side))
                    / (1 + (x - side * 3.96) ** 2 + (y - 1.9) ** 2 + (z - j * 4) ** 2),
                )
    elif i == 2:
        add([0.024, 0.093, 0.125], 1 + y * 0.09)
        add([0.012, 1.42, 1.22], np.exp(-y * 0.44) * (0.8 + 0.26 * np.cos(z + x * 0.6)))
        add(
            [0.68, 1.05, 1.2],
            np.exp(-((x + 2) ** 2 + (z - 5) ** 2) * 0.055) * (0.53 + y * 0.11),
        )
    else:
        add([0.19, 0.2, 0.23], 0.35 + 0.65 * np.exp(-0.012 * (x * x + z * z)))
        add(
            [1.3, 0.55, 0.16],
            (0.15 + np.exp(-y * 0.25))
            * np.exp(-0.033 * ((x - 3.8) ** 2 + (z - 3) ** 2)),
        )
    inputs = np.column_stack(
        [p, np.ones(len(p))]
        + [fn(p * k * np.pi) for k in range(1, 7) for fn in [np.sin, np.cos]]
    )
    m = nn.Sequential(
        nn.Linear(40, 36), nn.ReLU(), nn.Linear(36, 36), nn.ReLU(), nn.Linear(36, 3)
    )
    fit(m, inputs, np.sqrt(v), 2400, 0.004)
    (root / f"light{i}.bin").write_bytes(pack(m.layers[::2]))


class Lens(nn.Module):
    """Learn four filterable features per direction and a small radiance decoder."""

    def __init__(self):
        super().__init__()
        self.encoder = nn.Sequential(nn.Linear(3, 12), nn.SiLU(), nn.Linear(12, 4))
        self.hidden = nn.Linear(4, 8)
        self.rgb = nn.Linear(8, 3)

    def __call__(self, color):
        latent = mx.sigmoid(self.encoder(color))
        # Straight-through rounding trains the decoder on the actual UNORM8 grid.
        q = latent + mx.stop_gradient(mx.round(latent * 255) / 255 - latent)
        return self.rgb(nn.silu(self.hidden(q)))


def lens(i):
    cube = np.fromfile(f".scratch/cube{i}.rgba", "u1").reshape(6, FACE, FACE, 4)
    size = 768
    y, x = np.mgrid[:size, :size]
    disk = (np.column_stack([x.ravel(), y.ravel()]) + 0.5) * 2 / size - 1
    radius = np.linalg.norm(disk, axis=1)
    az = disk / radius[:, None]
    r = radius.clip(0, 1)
    # Same lens as direction() in scene.wgsl. Magnify the axial cone so
    # the sphere at the far end of the street stays legible at a distance.
    t = np.clip((r - 0.2) / 0.5, 0, 1)
    theta = (0.3 + 0.64 * t * t * (3 - 2 * t)) * r - 0.44 * np.log(1 - 0.993 * r**2)
    d = np.column_stack([az * np.sin(theta[:, None]), np.cos(theta)])
    x, y, z = d.T
    face = np.argmax(abs(d), axis=1)
    k = np.arange(len(r))
    major = d[k, face]
    f = face * 2 + (major < 0)
    uv = np.stack([[-z, -y], [z, -y], [x, z], [x, -z], [x, -y], [-x, -y]])[f, :, k]
    u, v = np.clip(
        FACE / 2 * (1 + uv / abs(major[:, None])) - 0.5, 0, FACE - 1.001
    ).T
    a, b = u.astype(int), v.astype(int)
    dx, dy = (u - a)[:, None], (v - b)[:, None]

    def row(j):
        return cube[f, j, a, :3] * (1 - dx) + cube[f, j, a + 1, :3] * dx

    color = ((row(b) * (1 - dy) + row(b + 1) * dy) / 255).astype("f")
    m = Lens()
    train = color[radius <= 1]
    fit(m, train, train, 3400, 0.008)
    grid = np.array(mx.round(mx.sigmoid(m.encoder(mx.array(color))) * 255)).astype("u1")
    # WGSL matrices are column major. Pad the three RGB outputs to vec4.
    hidden, rgb = m.hidden, m.rgb
    params = [
        np.array(hidden.weight),
        np.array(hidden.bias),
        np.pad(np.array(rgb.weight), ((0, 1), (0, 0))),
        np.pad(np.array(rgb.bias), (0, 1)),
    ]
    header = b"".join(p.astype("<f4").tobytes() for p in params)
    (root / f"lens{i}.bin").write_bytes(header + grid.tobytes())


if __name__ == "__main__":
    for i in range(4):
        (lens if "lens" in sys.argv else light)(i)
