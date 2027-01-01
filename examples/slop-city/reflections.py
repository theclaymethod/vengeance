"""Bake the drive's reflection field from the running WebGPU street."""
import argparse
import base64
import io
from pathlib import Path

import mlx.core as mx
import mlx.nn as nn
import mlx.optimizers as optim
import numpy as np
from PIL import Image, ImageFilter
from playwright.sync_api import sync_playwright


def capture(url, road):
    # Four level faces plus a zenith face, sampled in equal angular steps.
    a = (np.arange(192) + .5) / 192 * 2 * np.pi
    side = np.rint(a / (np.pi / 2)).astype(int)
    delta = a - side * np.pi / 2
    slope = np.tan((np.arange(80)[:, None] + .5) / 80 * (np.pi/2 + .42) - .42)
    x = (128 * (1 + np.tan(delta))).astype(int)
    y = (128 * (1 - slope / np.cos(delta))).astype(int)
    up = slope > np.cos(delta)
    face = np.where(up, 4, side % 4)
    x = np.where(up, 128 * (1 + np.sin(a) / slope), x).astype(int).clip(0, 255)
    y = np.where(up, 128 * (1 + np.cos(a) / slope), y).astype(int).clip(0, 255)
    samples = []
    with sync_playwright() as api:
        browser = api.chromium.launch(channel='chrome', args=['--enable-gpu'])
        page = browser.new_page(viewport=dict(width=256, height=256))
        page.goto(url.rstrip('/') + '/?measure&road=' + road + '&probe')
        page.wait_for_function('!!window.drive')
        for z in range(-472, -280, 8):
            faces = []
            for i in range(5):
                data = page.evaluate("""camera => {
                    drive.state.probe = camera
                    drive.show()
                    return document.querySelector('canvas').toDataURL().split(',')[1]
                }""", dict(z=z, yaw=(i % 4)*np.pi/2, up=i == 4))
                faces.append(np.asarray(Image.open(io.BytesIO(base64.b64decode(data))))[:, :, :3])
            pano = np.stack(faces)[face, y, x]
            # Wrap before filtering so the forward direction has no seam.
            padded = Image.fromarray(np.pad(pano, ((0, 0), (10, 10), (0, 0)), mode='wrap'))
            samples.append(np.concatenate([
                np.asarray(padded.filter(ImageFilter.GaussianBlur(radius)))[:, 10:-10]
                for radius in (.55, 3)
            ], axis=-1))
        browser.close()
    return np.stack(samples).reshape(-1, 6).astype(np.float32) / 255


def bake(target, destination):
    mx.random.seed(3107)
    # Leave complete adjacent camera positions out of both PCA and training.
    views = target.reshape(24, -1, 6)
    reserved = [8, 9, 10, 14, 15, 16]
    data = np.delete(views, reserved, axis=0).reshape(-1, 6)
    highlights = data[data.max(axis=1) > .62]
    if not len(highlights) or not np.isfinite(target).all() or np.ptp(views, axis=0).max() < .02:
        raise ValueError('Invalid street capture')
    # Start with a linear, interpolation-friendly colour basis. Four channels
    # must carry both sharp and satin detail even in the darkest glass.
    axes = np.linalg.eigh(np.cov(data.T))[1][:, -4:]
    projection = data @ axes
    low, high = np.percentile(projection, [.005, 99.995], axis=0)
    span = np.maximum(high - low, .01)
    encoder = nn.Linear(6, 4)
    encoder.weight = mx.array((axes / span).T.astype('f'))
    encoder.bias = mx.array((-low / span).astype('f'))
    first, last = nn.Linear(4, 12), nn.Linear(12, 6)
    first.weight[:4] = mx.eye(4)
    first.bias[:4] = 0
    last.weight[:, :4] = mx.array((axes * span).astype('f'))
    last.weight[:, 4:] = 0
    last.bias = mx.array((data.mean(axis=0) + (low - projection.mean(axis=0)) @ axes.T).astype('f'))
    decoder = nn.Sequential(first, nn.ReLU(), last)
    model = nn.Sequential(encoder, decoder)
    optimizer = optim.Adam(.0009)
    def loss(net, x):
        z = mx.clip(net.layers[0](x), 0, 1)
        quantized = z + mx.stop_gradient(mx.round(z*255)/255 - z)
        error = net.layers[1](quantized) - x
        return mx.mean(mx.sqrt(mx.square(error) + 1e-5))
    grad = nn.value_and_grad(model, loss)
    train = mx.array(data)
    highlights = mx.array(highlights)
    for step in range(3600):
        if step == 2600:
            optimizer.learning_rate = .00008
        batch = mx.concatenate([train[mx.random.randint(0, len(train), (1792,))],
                                highlights[mx.random.randint(0, len(highlights), (256,))]])
        _, gradients = grad(model, batch)
        optimizer.update(model, gradients)
        mx.eval(model.parameters(), optimizer.state)
    latent = np.array(mx.round(mx.clip(encoder(mx.array(target)), 0, 1)*255)).astype('uint8')
    # Validate the shipped byte layout, including decoder padding and latent quantization.
    first, _, last = decoder.layers
    weights = np.concatenate([np.asarray(a).ravel() for a in
        (first.weight, first.bias, last.weight, last.bias, mx.zeros(2))]).astype('<f4')
    x = latent.reshape(24, -1, 4)[reserved].reshape(-1, 4).astype(np.float32)/255
    hold = views[reserved].reshape(-1, 6)
    hidden = np.maximum(0, x @ weights[:48].reshape(12,4).T + weights[48:60])
    rgb = (hidden @ weights[60:132].reshape(6,12).T + weights[132:138]).clip(0,1)
    mae = np.abs(rgb - hold).reshape(2, -1, 2, 3).mean(axis=(1,3))*255
    print('Held-out 8-bit MAE (near / far rows, sharp / rough columns):', mae, 'output:', destination)
    if not np.isfinite(mae).all() or mae.max() > 6:
        raise ValueError('Reflection fit did not converge')
    destination.write_bytes(latent.tobytes() + weights.tobytes())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:17907/examples/slop-city')
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--district', choices=['neon', 'noir'])
    modes.add_argument('--night', action='store_true', help='Capture a wet street under night lighting')
    parser.add_argument('--out', type=Path, help='Destination for the probes and decoder')
    args = parser.parse_args()
    road = args.district or ('rain' if args.night else 'dry')
    name = args.district or ('night' if args.night else 'avenue')
    destination = args.out or Path(__file__).with_name(name + '.bin')
    bake(capture(args.url, road), destination)
