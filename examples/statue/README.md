# Statue

From the Vengeance root, run `python3 -m http.server 17907 --bind 127.0.0.1` and open [Statue](http://127.0.0.1:17907/examples/statue/). Choose Crimson or Emerald and watch the reflected light change under the sculpture. The rebuild commands below run from this example directory.

## Material-conditioned neural light transport

Real-time dynamic indirect color bleeding in Chrome WebGPU (`0` runtime rays, `0` shadow maps, `0` WebGL) driven by a `<48 KiB` Material-Conditioned Neural Light Transport MLP.

Changing the **floor albedo**, **wall albedo**, **floor roughness**, or **sun angle** live immediately updates multi-bounce color bleed across the white ceiling, neutral walls, and central statue underside.

## Winning Architecture: Option B (FiLM Material Modulation)

Two conditioning mechanisms were trained on the exact same **1,120,000** denoised Blender 5.3 Cycles (Metal) `DiffInd` samples across 112 randomized studio configs (with strict spherical exclusion zones of radius `0.20` around all held-out material presets) and compared at matched weight budgets (`<48 KiB` FP32):

- **Option A — Direct Concatenation (`34.80 KiB`, 8,908 floats):** `[spatial(32), material(8)] -> 56 -> 56 -> 56 -> 4` (SiLU).
- **Option B — FiLM Material Modulation (`35.45 KiB`, 9,076 floats):** Spatial backbone `32 -> 48 -> 48 -> 48 -> 4` modulated by a linear material FiLM encoder `8 -> 288` producing `(gamma, beta)` per hidden layer directly proportional to `(floor_rgb, floor_roughness, wall_rgb, floor_roughness^2)`.

At runtime in WebGPU ([app.js](app.js) + [studio.wgsl](studio.wgsl)), the FiLM material encoder is **algebraically folded into the spatial weights** once per material edit (`W_eff = diag(gamma) * W`, `b_eff = gamma * b + beta`). This is mathematically exact (`0.000 dB` approximation error) and reduces per-pixel GPU work to the bare `25.33 KiB` (`6,484`-float) spatial backbone.

## Benchmark (7 Unseen Material Combinations)

Evaluated in Google Chrome 159.0.8154.113 (`contexts=['webgpu']`, `0` WebGL, `0` console errors) at `640 x 480` against high-SPP Cycles Metal path-traced GT (`192 SPP` hero, `128 SPP` alternate orbit views):

| Conditioning | Weights (FP32) | Full PSNR | Full SSIM | Full L1 | Indir PSNR | Indir SSIM* | Orbit PSNR | Bounce dL1 | Bounce Cos |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct Only (no GI) | 0.00 KiB | 11.22 dB | 0.5833 | 0.2394 | -- | -- | -- | 0.0859 | 0.0000 |
| Option A: Concat MLP | 34.80 KiB | 30.18 dB | 0.9693 | 0.0203 | 26.70 dB | 0.9416 | 30.81 dB | 0.0134 | 0.9979 |
| **Option B: FiLM Modulation** | **35.45 KiB** | **30.71 dB** | **0.9718** | **0.0186** | **27.34 dB** | **0.9454** | **31.28 dB** | **0.0067** | **0.9987** |

- `*Indir SSIM` is measured against a sigma=1.6 smoothed Cycles `DiffInd` reference because Cycles' raw `DiffInd` pass is undenoised Monte Carlo (high-freq std `~0.045` vs smooth neural `0.0013`). Raw undenoised `DiffInd` SSIM is included in [results.json](results.json).
- **Chromatic bounce accuracy (Oak -> Crimson / Emerald / Gold)** measures the RGB delta shift on the neutral white ceiling and central statue underside (`normal.z < -0.25`) vs Cycles GT. FiLM cuts shift error **in half** compared to Concat (`0.0067` vs `0.0134` L1, `cos = 0.9987`).
- **Offline `DiffInd` validation (7 unseen presets):** FiLM scored **32.22 dB / 0.0171 L1** vs Concat **30.06 dB / 0.0197 L1** (**+2.16 dB** overall, **+3.73 dB** on unseen brushed gold, **+3.02 dB** on unseen cobalt matte wall) in half the training time (`28.98s` vs `57.25s`).
- **Live Chrome WebGPU FPS** (Apple M1 Max, 32 GPU cores): reached **63.3 FPS** (`15.8 ms`) for FiLM, **65.8 FPS** (`15.2 ms`) for Concat, and **105.0 FPS** (`9.5 ms`) for Direct at `960 x 720` when GPU clocks are unconstrained. Under concurrent GPU/window-server load in the final scripted capture run, Chrome's `requestAnimationFrame` paced at `32.8 / 27.6 / 31.2 FPS`. Live material swap latency (CPU FiLM fold + GPU `writeBuffer`): **0.076 ms/swap**.

## Run Locally

Serve this example directory over HTTP (WebGPU requires a secure context such as `http://127.0.0.1`):

```sh
python3 -m http.server 8848
```

Open `http://127.0.0.1:8848/` in Chrome with WebGPU enabled. Drag to orbit, scroll to zoom, pick any Floor/Wall color, adjust Floor Roughness or Sun Azimuth/Elevation, or switch between **Direct only**, **Neural · FiLM**, **Neural · Concat**, and **Reference**.

Reference restores the recorded camera. Choose a room finish after editing custom colors to enable it. The interactive view idles when still. The evaluator now moves the sun for timing, so earlier throughput figures are not directly comparable.

## Rebuild Pipeline

```sh
uv venv --python 3.12 .scratch/venv
uv pip install --python .scratch/venv/bin/python mlx numpy pillow scikit-image scipy playwright
BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
"$BLENDER" -b --factory-startup --python-exit-code 1 -P render_gt.py -- eval
"$BLENDER" -b --factory-startup --python-exit-code 1 -P render_gt.py -- dataset 112
.scratch/venv/bin/python train.py
.scratch/venv/bin/python evaluate.py
```

All generated training datasets, intermediate EXRs, raw captures, and `.scratch/neural-material-gi-proof.png` stay under the gitignored `.scratch/` directory.
