# Neural Water + Light

From the Relic root, serve the checkout with `python3 -m http.server 17907 --bind 127.0.0.1` and open [Pool](http://127.0.0.1:17907/examples/pool/) in Chrome with WebGPU. Drag the water or choose Underwater. The built controls and reference data are included.

To change the controls, run `bun install --frozen-lockfile` and `bun run dev` from this folder. The bundled controls use @ui-sdk/core and @ui-sdk/web under [Apache 2.0](LICENSE-ui-sdk). Open [the pool](http://127.0.0.1:8639/examples/pool/) in Chrome with WebGPU. Bun bundles the UI SDK radio control. All simulation, inference and rendering run locally in WGSL.

Drag across the surface to disturb it. Shift-drag, right-drag or use the arrow keys to orbit. Scroll to zoom. Pick **Basin**, **Tiles**, **Underwater** or **Moss** to pause on the same wave state each time. Open **Controls** and select **Play waves** to animate it. A reference preset restores its recorded sun, water and camera on entry and allows orbiting. Its sliders are locked. Return to neural or classic mode to edit them.

The pool fills the window. Until the first interaction the camera sways slowly around the opening view, and any view button, slider or drag stops it at the exact preset. `prefers-reduced-motion` turns the sway off. A window narrower than 1.3:1 steps the Basin camera back so the pool still fits. The close views keep their recorded radii so the camera stays underwater on phones. Keys: `1`–`3` lighting, `[` and `]` view, `Space` waves, `R` reset, `C` controls, `H` hide the interface.

In **Tiles**, open **Controls** and check **Move sun with waves**.
The sun turns 0.6° per simulation tick. Pause freezes both the light and
waves. Moving the azimuth slider takes over from automatic motion.
A tap aimed at the floor stirs the water column above that tile.

## Moss garden

The look comes from [Moss](https://webgpu.toys/moss/), a [WebGPU Toys](https://webgpu.toys/) experiment by [Luis Bizarro](https://bizar.ro/). Its tapered blades, dark roots, translucent tips and back rim set the target. The placement, geometry and shaders in [moss.wgsl](moss.wgsl) were written for this pool. No code or assets were copied.

- **Growth.** Two compute passes run once at load. They bake a coverage map from stone footprints, the pool lip, the coping joint and paving seams, then plant about 138,000 tufts on packed domes. Each tuft draws ten tapered blades, so this is real geometry and not a stack of shells.
- **Light.** Another pass relights visible tufts each frame with the pool's sun, stone shadows, light through the leaves, a back rim and dark creases between domes. Moss near the water also picks up light reflected from the live neural caustics. That bounce is an artistic approximation, not a traced path.
- **Water.** Damp moss darkens and individual leaves flash in the sun. The water reflects simplified stones and a green lip. Stones shade the pool.
- **Cost.** Distant tufts thin out and widen. Near ones gain blades. Stones and moss draw before the water, so the pixels they cover skip its volume integral.

**Moss** is a low view with its own backlight. In **Path traced** it uses the recorded Basin light.

Measured in headless Chrome on an M1 Max with a 1920 × 1080 canvas and **Move sun with waves** on. Each row is one three-second run.

| View | FPS | Median GPU time, submit to done (ms) |
|---|---:|---:|
| Basin | 59.1 | 9.4 |
| Tiles | 60.1 | 7.7 |
| Underwater | 60.1 | 9.6 |
| Moss | 58.7 | 9.6 |

Neural against path traced at 1500 × 840 scored 44.04, 37.17 and 39.74 dB for Basin, Tiles and Underwater with the garden, and 44.01, 37.17 and 39.76 dB without it. The tables below predate the garden.

## What runs live

A second-order finite difference solver advances a periodic 160 × 160 heightfield with a seeded wind sea, weak continuous forcing and zero-sum pointer impulses. Camera optics use the mean water plane for crossings, interpolated wave normals, dielectric Fresnel, Snell refraction and total internal reflection. Analytic camera intersections locate tiles and spheres. The zero-ray claim concerns **photon transport**. There are no runtime photon paths, WebGL contexts or Three.js.

- **Classic** uses uniform direct lighting, exponential extinction and a constant water tint.
- **Neural** transforms live slopes to sun coordinates. A trained 8 → 32 → 32 → 8 tanh network estimates a green displacement residual and two chromatic offsets from offline refracted facet paths. A raster pass deforms the wavefront at five depths, accumulates overlapping folds by inverse area and filters 4× MSAA coverage. A second 8 → 32 → 32 → 12 network estimates RGB transmittance, single-scattering source and diffuse tile return. Its 128² lookup updates on sun elevation and clarity changes. The camera integrates 28 samples per water segment. Both networks use float32 with padded outputs.
- **Path traced** loads only the selected preset's offline fields. The tracer launches 3,840² stratified samples for each of three refractive indices. It bins transmitted power at ten depths in coordinates following the flat green beam. Maps use a 0.65-texel Gaussian and log encoding. The medium reference uses analytic Beer–Lambert attenuation on each leg and 2,048 cosine-sampled wall paths per lookup cell. The view integrates 96 samples per segment.

The reference is photon-traced lighting with a shared camera and material shader. It does not provide an independent multi-bounce camera render. Shadows use the mean refracted sun direction, the bounce model approximates the nearest wall as an infinite plane cut at the waterline, and the volume uses single scattering. High slopes are clipped to the training domain. The display camera intersects the mean plane, so silhouettes do not rise with the wave crests.

## Moving light comparison

The [shared filter](../../web/caustics.wgsl) uses four bilinear samples
of a periodic light atlas. The effective weights on each axis changed
from [.1925, .615, .1925] to [.24, .52, .24]. No previous frame is read.
Serve the repository root so this shader is available.

A local Chrome WebGPU replay at 1120 × 760 used the Tiles preset for 48
ticks. At tick i starting from zero, azimuth was 107 + 0.6i degrees and
elevation was 66 + 4 sin(0.13i) degrees. Two −0.042 impulses hit (0.32,
0.47) and (0.61, 0.47) metres at ticks 4 and 11. For each tick the
numerical control refracted a regular 2304² grid through the same wave
heights and interpolated slopes at green IOR 1.335, accumulated power on
the 384² floor map and applied a periodic Gaussian with sigma 0.65 texel.

- RMS change in the error between successive floor maps fell from 0.4240
  to 0.4119. Per-frame flux RMSE fell from 0.3257 to 0.3235.
- Maximum relative total power error stayed at 3.41%. Raising the fold
  cap to 24 worsened temporal error to 0.4261, so it stays at 17.
- Frame p95 through queue completion was 7.6 versus 5.7 ms after four
  warmups, excluding the control and readback. One replay cannot establish
  a speedup. Requested buffers and textures stayed at 24,509,824 bytes,
  excluding presentation, driver overhead and measurement resources.
- On paused Tiles, 90° → 148° → 90° reproduced identical canvas pixels.
  This check covers one angle reversal. The numerical comparison covers
  green floor flux, not all depths or the final composite.

## Original preset measurements before the filter change

Chrome 159.0.8154.113, headless with Apple Metal on an M1 Max, 1120 × 760 canvas, which is now a 1120 × 760 window. Both networks were frozen before tracing the presets. Training elevations run from 24° to 88° at 4° increments. Local coordinates remove azimuth and the networks never see cameras or reference images. These are three interpolated sun settings at one wave phase, with distinct cameras and amplitudes. The screenshots include shared geometry, sky, optics and tone mapping. They do not measure accuracy on arbitrary interactive waves.

| Mode or view | Sun azimuth / elevation | Camera yaw / pitch | PSNR (dB) | SSIM | L1 |
|---|---|---|---:|---:|---:|
| Neural, basin | 32° / 61° | 24° / 49° | 43.1235 | 0.994971 | 0.002098 |
| Neural, tiles | 119° / 73° | −34° / 39° | 37.3538 | 0.984275 | 0.007118 |
| Neural, underwater | 158° / 53° | 11° / −43° | 39.0673 | 0.980903 | 0.006977 |
| Neural mean | | | 39.8482 | 0.986716 | 0.005397 |
| Classic mean | | | 20.9998 | 0.904557 | 0.067393 |

For each view, select its button, press `H` to hide the interface and capture the canvas in Classic, Neural and Path traced after each frame completes. Use full-resolution RGB screenshots divided by 255. PSNR is −10 log10 of channel MSE. SSIM uses scikit-image 0.26.0 with data_range=1, channel_axis=2 and a 7 × 7 window. L1 is mean absolute channel error. Means give equal weight to each view.

| Network | Weight bytes | KiB | CPU optimizer time (s) |
|---|---:|---:|---:|
| Wavefront | 6,432 | 6.28125 | 16.39733 |
| Medium | 6,960 | 6.796875 | 14.79231 |
| Total | 13,392 | 13.078125 | 31.18964 |

The counts include all biases and padding. Initial wave data, reference fields and transient textures are separate. Training times exclude dataset generation and export. With a live ripple in Basin, Chrome completed 300 frames in 5.0002 seconds (60.00 FPS rounded). The canvas frame counter advances after GPU queue completion and is paced by requestAnimationFrame. A pre-load context probe on HTMLCanvasElement and OffscreenCanvas recorded one WebGPU context, zero WebGL contexts and no console or page errors. Capture, slider, orbit, zoom, ripple and mode checks used the local app.

## Regenerating the assets

The following commands overwrite the two weights, timing record, wave seed and three held-out references. The supplied assets are ready to run.

```sh
uv venv --python 3.12 .venv
uv pip install numpy==2.6.0 scipy==1.18.1 torch==2.16.0
.venv/bin/python offline/train.py
.venv/bin/python offline/reference.py
```

The original local run stores its proof at `.scratch/neural-waterworks-proof.png`. Captures are excluded from Git.
