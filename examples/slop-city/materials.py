"""Train the avenue's seamless material codec and export its latent mip chains."""
import argparse
from pathlib import Path

import mlx.core as mx
import mlx.nn as nn
import mlx.optimizers as optim
import numpy as np

N = 512
rng = np.random.default_rng(3107)
y, x = (np.indices((N, N)) + .5) / N


def noise(w, h=None):
    """Periodic value noise, optionally stretched along a tool or runoff direction."""
    h = h or w
    grid = rng.normal(size=(h, w))
    u, v = x*w, y*h
    i, j = u.astype(int), v.astype(int)
    a, b = u-i, v-j
    a, b = a*a*(3-2*a), b*b*(3-2*b)
    row = lambda r: grid[r, i]*(1-a) + grid[r, (i+1) % w]*a
    return row(j)*(1-b) + row((j+1) % h)*b


def surface(tint, tone, height, rough, occlusion, deposit):
    rgb = tone[..., None] * tint
    slopes = [.5 + (np.roll(height, 1, axis)-np.roll(height, -1, axis))*.5 for axis in (1, 0)]
    return np.dstack([rgb, *slopes, rough, occlusion, deposit]).clip(0, 1)


def masonry(cols, rows, stagger, tint):
    grain, chips = noise(462), noise(193)
    v = y*rows
    u = x*cols + stagger*(np.floor(v) % 2)
    cell = rng.normal(size=(rows, cols))[v.astype(int), u.astype(int) % cols]
    dist = np.minimum((.5-abs(u%1-.5))*N/cols, (.5-abs(v%1-.5))*N/rows)
    bevel = ((dist + .32*chips + .13*grain - .55)/1.45).clip(0, 1)
    pits = np.maximum(0, grain-1.1)
    dust = (.36+.2*noise(8)+.09*noise(42, 4)).clip(0, 1)
    # Kiln marks in brick and horizontal mineral veins in cut stone.
    strata = noise(7, 87) * noise(5, 9)
    bloom = np.maximum(0, noise(12, 5) + .45*noise(45) - .83)
    dust = (dust + .29*bloom).clip(0, 1)
    tone = 1 + .057*strata + .09*bloom + .16*cell + .07*grain + .055*noise(14) - .2*pits
    height = bevel*.68 + .075*chips + .052*grain - .19*pits
    mat = surface(tint, tone, height,
                  .76+.12*grain, .64+.36*bevel, dust)
    mat[:, :, :3] = mat[:, :, :3]*bevel[..., None] + (.54+.065*grain[..., None])*(1-bevel[..., None])
    return mat, height


def samples():
    brick, brick_h = masonry(8, 18, .5, [.58, .277, .159])
    limestone, stone_h = masonry(4, 7, 0, [.76, .694, .57])
    paving, _ = masonry(5, 5, .5, [.57, .56, .53])
    grit, aggregate, tar = noise(250), noise(120), noise(7)
    seam = np.abs((x+.012*noise(6, 15)+.003*noise(16, 58))%1-.5)
    repair = np.exp(-seam*205)
    tone = 1+.24*grit+.17*aggregate+.08*tar-.43*repair
    road = surface([.235,.25,.27], tone, .12*grit+.14*aggregate-.25*repair,
                   .79+.14*aggregate-.32*repair, .91+.08*grit, .4+.21*tar)
    streak = noise(90, 3)*.12 + noise(18, 5)*.17
    dust = .32+streak+.07*noise(240)
    pane = surface([.09,.18,.23], 1+streak, .012*noise(6)+.002*grit,
                   .08+.16*dust, .98+.02*grit, dust)
    # Formwork joints, recessed tie holes and rain trails below the anchors.
    u, v = (x*4)%1, (y*3)%1
    d = np.hypot((u-.5)*.75, v-.5)
    joint = np.minimum(np.minimum(u, 1-u), np.minimum(v, 1-v))
    groove = np.exp(-joint*112) + np.exp(-(d/.031)**4)
    runoff = np.exp(-abs(u-.5+.012*noise(7, 11))*24) * (v<.5) * (2*v)**2
    pores = np.maximum(0, noise(445)-1.35)
    cement = 1+.071*noise(13)+.051*noise(97, 4)-.32*groove-.21*pores-.24*runoff
    concrete_h = .09*noise(383)-.28*pores-.65*groove
    concrete = surface([.58,.605,.61], cement, concrete_h,
                       .72+.09*grit, 1-.32*groove, .31+.48*runoff+.11*noise(28, 3))
    # Depth below the outer face. Preserve the exact noise used for neural slopes.
    depth = np.stack([.76-brick_h, .76-stone_h, .08-concrete_h]) / .84
    return depth.clip(0, 1), np.stack([brick, limestone, paving, road, pane, concrete]).astype('float32')


def fit(pixels):
    # Center each material so low-contrast slopes survive the bottleneck.
    mean = pixels.mean(axis=0)
    pixels = (pixels - mean)*4
    encoder = nn.Sequential(nn.Linear(8, 16), nn.ReLU(), nn.Linear(16, 4), nn.Sigmoid())
    decoder = nn.Sequential(nn.Linear(4, 16), nn.ReLU(), nn.Linear(16, 8))
    model = nn.Sequential(encoder, decoder)
    optimizer = optim.Adam(.008)
    scale = mx.array([1., 1., 1., 1.2, 1.2, .65, 1., .65])
    grad = nn.value_and_grad(model, lambda net, x: mx.mean(mx.square((net(x)-x)*scale)))
    shuffled = mx.array(rng.permutation(pixels))
    train = shuffled[4096:]
    for step in range(2600):
        if step == 2100:
            optimizer.learning_rate = .002
        batch = train[mx.random.randint(0, len(train), (2048,))]
        _, gradients = grad(model, batch)
        optimizer.update(model, gradients)
        mx.eval(model.parameters(), optimizer.state)
    hold = shuffled[:4096]
    err = mx.abs(decoder(mx.round(encoder(hold)*255)/255)-hold)
    print('Held-out MAE by channel (RGB, slopes, roughness, AO, deposits):', np.array(err).mean(0)/4)
    first, _, last = decoder.layers
    last.weight = last.weight/4
    last.bias = last.bias/4 + mx.array(mean)
    weights = np.concatenate([np.array(t).ravel() for layer in (first,last)
                              for t in (layer.weight, layer.bias)])
    latent = np.array(mx.round(encoder(mx.array(pixels))*255)).astype('uint8')
    return weights, latent


def bake(heights_only):
    path = Path(__file__).with_name('materials.bin')
    depth, level = samples()
    heights = bytearray()
    while True:
        heights.extend(np.rint(depth*255).astype('uint8').tobytes())
        if depth.shape[1] == 1:
            break
        depth = depth.reshape(3, depth.shape[1]//2, 2, depth.shape[2]//2, 2).mean((2,4))
    if heights_only:
        size = 6 * (216*4 + 4*(4*N*N-1)//3)
        data = path.read_bytes()
        if len(data) not in (size, size + len(heights)):
            raise ValueError('Unexpected material size. Run the full bake.')
        path.write_bytes(data[:size] + heights)
        return
    mx.random.seed(3107)
    levels = []
    while True:
        levels.append(level.reshape(len(level), -1, 8))
        if level.shape[1] == 1:
            break
        level = level.reshape(len(level), level.shape[1]//2, 2, level.shape[2]//2, 2, 8).mean((2,4))
    pixels = np.concatenate(levels, axis=1)
    params, codes = zip(*(fit(layer) for layer in pixels))
    with path.open('wb') as out:
        np.stack(params).astype('<f4').tofile(out)
        start = 0
        for mip in levels:
            end = start + mip.shape[1]
            for layer in codes:
                layer[start:end].tofile(out)
            start = end
        out.write(heights)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--heights-only', action='store_true', help='keep the existing neural codes and refresh wall depth')
    bake(parser.parse_args().heights_only)
