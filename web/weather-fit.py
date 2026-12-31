"""Fit a four-node single-scatter quadrature. Run uv run --with numpy --with scipy python web/weather-fit.py."""
import numpy as np
from scipy.optimize import least_squares
from scipy.special import roots_legendre, softmax

def rays(seed, n):
    rng = np.random.default_rng(seed)
    # Mix long peripheral paths, close passes, and lamps just beyond a receiver.
    t = rng.uniform(-6, 35, n)
    b = np.where(rng.random(n) < .5, rng.uniform(0, 24, n), rng.uniform(0, 2, n))
    length = rng.uniform(0, 35, n)
    length[::3] = np.clip(t[::3] + rng.normal(size=len(t[::3])), 0, 35)
    return segment(t, b, length, rng.uniform(.015, .15, n))

def segment(t, b, length, sigma):
    radius = np.sqrt(b*b + .16)
    start = np.arctan(-t / radius)
    span = np.arctan((length - t) / radius) - start
    return (np.pi / 2 + start) / 2, span / 2, t*sigma, radius*sigma, sigma*span/radius

def integrate(inputs, nodes, weights):
    start, width, offset, rate, scale = inputs
    total = 0.
    for x, w in zip(nodes, weights):
        total += w * np.exp(-offset - rate * np.tan(start + x * width))
    return total * scale

def moving_lights():
    # Unseen source paths across a 16:9 pinhole camera, including rays
    # clipped by the road. Evaluate the medium alone, before compositing.
    y, x = np.mgrid[:36, :64]
    rays = np.stack([((x+.5)-32)/36, .281-(y+.5)/36, np.ones_like(x)], axis=-1)
    rays /= np.linalg.norm(rays, axis=-1, keepdims=True)
    length = np.minimum(35, .46 / np.maximum(-rays[..., 1], 1e-6))
    time = np.arange(48) / 30
    lamps = np.stack([.73+.31*np.sin(time*2), np.full_like(time, .23), 9.6-5.2*time], axis=-1)
    t = np.einsum('ic,yxc->iyx', lamps, rays)
    b = np.linalg.norm(lamps[:, None, None] - t[..., None]*rays, axis=-1)
    return segment(t, b, length, .075)

def gauss(n):
    x, w = roots_legendre(n)
    return (x+1)/2, w/2

def decode(theta):
    # Positive weights sum to one, preserving constant radiance.
    return theta[:4], softmax(np.r_[theta[4:], 0.])

def fit():
    train = rays(221, 8192)
    target = integrate(train, *gauss(96))
    x, w = gauss(4)
    def residual(theta):
        return (integrate(train, *decode(theta)) - target) / (target + .0003)
    result = least_squares(residual, np.r_[x, np.log(w[:-1]/w[-1])],
                           bounds=([0]*4+[-8]*3, [1]*4+[8]*3), max_nfev=160, ftol=1e-6)
    if not result.success:
        raise RuntimeError(result.message)
    return decode(result.x)

if __name__ == '__main__':
    fitted = fit()
    for values in fitted:
        print(', '.join(f'{x:.9g}' for x in values))
    held = rays(1324, 32768)
    truth = integrate(held, *gauss(128))
    for name, rule in [('numerical',gauss(16)), ('plain',gauss(4)), ('fitted',fitted)]:
        err = np.abs(integrate(held, *rule) - truth)
        print(name, 'relative L1',err.sum()/truth.sum(),'MAE',err.mean(),
              'p95 absolute',np.percentile(err,95),'peak',err.max())
    sequence = moving_lights()
    control = integrate(sequence, *gauss(16))
    error = integrate(sequence, *fitted) - control
    print('Moving lamp vs numerical, relative L1', np.abs(error).sum()/control.sum(),
          'peak', np.abs(error).max(), 'temporal RMSE', np.mean(np.diff(error, axis=0)**2)**.5)
    for values in gauss(16):
        print(', '.join(f'{x:.9g}' for x in values))
