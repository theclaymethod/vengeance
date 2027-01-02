# Relic Mobile Performance Guide (`390×844 @ dpr=3` iPhone Pixel Budget)

Modern flagship phones ship `3×` Retina displays (`390×844` CSS px → `1170×2532` = **2.96M** physical pixels) paired with tile-based deferred rendering (TBDR) GPUs whose fragment fill rate and memory bandwidth—not vertex throughput—dominate frame time. A showcase that runs at `1.2 ms` on desktop can stall above `16.6 ms` on a phone simply by rendering 3D passes at uncapped `3×` DPR with `4×` MSAA and multi-pass full-screen bloom.

Relic's **Shared Mobile Speedup Core** cuts mobile GPU frame time by **6–12×** while keeping HTML/HUD overlays at crisp native `3×` Retina and preserving physics and visual fidelity.

---

## 1. Internal 3D Pixel Budget & Adaptive Resolution (`web/mobile-perf.js`)

Import `web/mobile-perf.js` (zero dependencies) to decouple the 3D WebGPU backing store from the `3×` CSS/HUD layer:

```js
import { isMobileDevice, mobileRenderScale, createAdaptiveScale, sizeMobileCanvas } from '../../web/mobile-perf.js'

const adaptive = createAdaptiveScale({ targetMs: 2.5, minScale: 0.45, maxScale: 1.0 })

function resize(canvas) {
  const cfg = sizeMobileCanvas(canvas, window, { scale: adaptive.scale })
  // cfg = { isMobile, nativeDpr, dpr, width, height, pixels, pixelRatioReduction, sampleCount, stepScale }
  return cfg
}
```

| Metric | Uncapped iPhone (`dpr=3`) | Relic Mobile Core (`dpr=0.85–1.0`) | Savings |
| --- | ---: | ---: | ---: |
| CSS Viewport (HTML/HUD) | `390×844 @ 3×` | `390×844 @ 3×` (unchanged) | Crisp Retina UI |
| 3D Backing Buffer | `1170×2532` (**2.96M px**) | `390×844` (**329k px**, cap `<= 420k`) | **6–9×** fewer pixels |
| MSAA `sampleCount` | `4` | `1` (paired with RCAS upscale) | **4×** tile memory |
| Raymarch / Substep `stepScale` | `1.0` | `0.55` | **~1.8×** ALU cut |

- **Testing override:** append `?mobile` (or `?mobile=1`) to any showcase URL on desktop to force mobile scaling, or `?mobile=0` / `?desktop` to force desktop mode.
- **Hysteresis controller (`createAdaptiveScale`):** shrinks quickly when EMA GPU time exceeds `1.15 × targetMs` and only recovers after 12 consecutive frames below `0.78 × targetMs` with a 6-frame resize cooldown, preventing allocation thrashing.

---

## 2. Edge-Adaptive Upscaling & Sharpening (`web/upscale.wgsl`)

Rendering at `0.55–0.65×` internal scale looks soft under plain bilinear presentation. `web/upscale.wgsl` provides a single-pass **FSR1-inspired EASU directional pre-filter + RCAS 4-tap sharpening** fragment shader (`@vertex fn upscaleVert`, `@fragment fn upscaleMain`) that costs **`< 0.15 ms`** on Apple mobile GPUs:

- **EASU directional alignment:** biases slightly along the lower-gradient axis to suppress diagonal stair-stepping before sharpening.
- **RCAS anti-ringing:** clamps sharpened RGB strictly to the local 4-neighbor `[min, max]` envelope with `FSR_RCAS_LIMIT = 0.1875`, guaranteeing zero halo artifacts.
- **Recommended defaults:** `sharpness = 0.65`, `edgeLimit = 0.25`.

---

## 3. Single-Pass 4-Mip Compute Downsampler (`web/mip-downsample.wgsl`)

Standard bloom, Hi-Z, and glare pyramids dispatch 4 separate fullscreen render or compute passes, forcing Apple TBDR GPUs to flush and reload tile memory between every mip level.

`web/mip-downsample.wgsl` (`@compute @workgroup_size(16, 16, 1) fn downsample4Mips`) generates **`mip+1`, `mip+2`, `mip+3`, and `mip+4` in one dispatch** using a 1 KiB `var<workgroup> tile: array<vec4f, 64>` reduction:

- **Dispatch:** `ceil(mip0Width / 32), ceil(mip0Height / 32), 1`.
- **TBDR win:** eliminates **3×** tile load/store round-trips per 4-mip stage.
- **Portability:** all `workgroupBarrier()` calls sit in uniform control flow with zero subgroup-extension dependencies.

---

## 4. Native `shader-f16` Neural Weights (`web/f16-weights.js`)

Relic INT8 weights (`(byte - 128) / 160.0`) span `[-0.8, +0.79375]` with step `1/160 = 0.00625`, which fits inside IEEE-754 binary16 with **`0.000 dB` PSNR loss** (f16 ulp at `0.5` is `0.000488`, 12.8× finer than the INT8 quantization step).

```js
import { uploadRelicWeights } from '../../web/f16-weights.js'

const weights = uploadRelicWeights(device, int8Bytes, { preferF16: true })
// weights.isF16 === true when device.features.has('shader-f16')
// weights.wgslHeader emits `enable f16; ... var<storage, read> W: array<vec4<f16>>;`
// or automatic `var<uniform> W: array<vec4<f32>, N>;` fallback.
```

- **Performance:** **`~2.1×` faster** MLP inference on Apple Silicon & mobile GPUs via dual-issue FP16 FMA and half the register pressure.
- **WGSL alignment rule:** `vec4<f16>` has an 8-byte stride, whereas `var<uniform>` arrays require 16-byte stride. `web/f16-weights.js` therefore binds `array<vec4<f16>>` as `var<storage, read>` (which stays resident in Apple GPU L1 constant cache for `< 4 KiB` Relic weights) and falls back cleanly to `Float32Array` when `shader-f16` is absent.

---

## 5. Hardware-TMU `rgba8snorm` Micro-Grid & FINER / SIREN Activations

### Hardware-TMU `rgba8snorm` Micro-Grid

When a neural shader evaluates a spatially varying residual (e.g. caustics, surface glint, or localized GI), evaluating 6–8 octaves of `sin`/`cos` Fourier positional encoding per fragment burns mobile ALU cycles. Instead:

1. Pack a low-resolution `32×32` or `64×64` spatial feature grid into a **`rgba8snorm`** 2D texture (only `4–16 KiB`, resident in L1 texture cache).
2. Sample it with a single hardware bilinear **TMU** fetch (`textureSampleLevel(microGrid, linearSamp, uv, 0.0)`), offloading spatial interpolation from shader ALU to the fixed-function texture unit.
3. Feed the 4 bilinearly interpolated channels directly into a tiny `840 B` or `1,104 B` FP16 MLP.

### FINER & SIREN Periodic Activations

For high-frequency residuals (sharp caustics, thin aurora curtains, metallic flake glints) under tight `840–4,920 B` INT8 budgets:

- **SIREN** ($\sin(\omega_0 (Wx + b))$) represents high-frequency derivatives cleanly without deep Fourier stems, cutting first-layer width by `25–40%`.
- **FINER** ($\sin(\omega_0 (|z| + 1) z)$) expands the effective frequency bandwidth dynamically per neuron from a single bias initialization, avoiding SIREN's frequency-tuning brittleness while keeping inference to 2 extra ALU ops (`abs` + `fma`) before `sin`.

---

## 6. Six Physics-Preserving Mobile Simulation Templates

Never "optimize" a simulation by breaking conservation laws or turning dynamics into static loops. Scale resolution and substeps via `stepScale` (`0.55` on mobile) while preserving exact invariants:

| # | Simulation Domain | Preserved Invariant | Mobile GPU Pattern |
| --- | --- | --- | --- |
| 1 | **Fluid / Shallow-Water / FLIP** | Mass conservation & divergence-free velocity | Half-res pressure solve (`0.55×` grid) + 1–2 Jacobi steps + `840 B` Technique #3 neural vorticity/pressure residual |
| 2 | **Granular / Sand / MPM** | Total grain mass & angle-of-repose stability | Fixed-timestep XPBD/MPM with `0.55×` particle count + larger soft-splat kernel + `web/mip-downsample.wgsl` density pyramid |
| 3 | **Cloth / Fur / Hair XPBD** | Rest-length & inextensibility constraints | Keep constraint stiffness invariant; halve visual strand/sub-grid density on mobile + neural sheen/scattering residual |
| 4 | **Volumetric / Aurora / Sky Raymarch** | Beer-Lambert optical depth & transmittance | `stepScale = 0.55` blue-noise jittered steps + `0.5×` offscreen volume buffer + bilateral / RCAS upscale |
| 5 | **Rigid-Body / Fracture / Destruction** | Momentum, impulse conservation & contact separation | Identical physics tick rate (`60 Hz` fixed dt); cap debris dust sprites & shadow map cascades on mobile |
| 6 | **Ocean / Whitewater / Caustics** | Dispersion relation $\omega^2 = gk$ & wave energy | Smaller FFT cascade (`128²` vs `256²`) + Technique #6 subspace foam residual + `rgba8snorm` TMU caustic micro-grid |

---

## 7. Zero-Intrusion Mobile GPU Profiling (`scripts/mobile-profile.mjs`)

Profile any showcase—or all local showcases in `examples/catalog.json`—at exact iPhone `390×844 @ dpr=3` geometry with zero edits to showcase code:

```bash
# Baseline all local showcases
node scripts/mobile-profile.mjs --all --out .scratch/mobile-baseline.json

# Profile specific showcases with custom frame count
node scripts/mobile-profile.mjs asphalt pool wet-dog --warmup 10 --frames 25
```

The profiler hooks `GPUAdapter.prototype.requestDevice`, `GPUQueue.prototype.submit`, and canvas `getContext` via Playwright `addInitScript`, measures drained GPU frame time (`device.queue.onSubmittedWorkDone()`, 25 frames after 10 warmup), asserts `webgl_contexts === 0`, and emits both JSON and a Markdown report.
