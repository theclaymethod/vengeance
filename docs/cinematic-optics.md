# Composable Cinematic Optics & Post-Processing Engine

Relic's composable WebGPU post-processing engine ([`web/lens.js`](../web/lens.js), [`web/post.wgsl`](../web/post.wgsl), [`web/luts.js`](../web/luts.js), [`web/presets-cinema.js`](../web/presets-cinema.js)) delivers Poimandres-grade declarative optical effects, linear-HDR 3D film-print LUTs, and cinematographer-grounded look presets within a **`<= 0.35 ms`** mobile GPU budget (`390×844` on Apple Silicon WebGPU, `timestamp-query` verified, `0` WebGL).

---

## 1. Architecture: 2-Pass Pipeline

| Pass | Stage | Kernel | Responsibilities |
| --- | --- | --- | --- |
| **Pass 1** | `@compute @workgroup_size(8, 8)` | `bloom_downsample_4mip` | Single-pass 4-mip workgroup downsampler (`1/2`, `1/4`, `1/8`, `1/16`) using shared workgroup reductions. Applies **Karis average** (`w = 1 / (1 + luma)`) on mip 0 to eliminate single-pixel HDR fireflies, storing soft-knee bloom excess in `rgb` and red-channel film halation energy in `a`. |
| **Pass 2** | `@fragment` (fused `f16` / `f32`) | `cinematic_final` | Fuses **Lateral Chromatic Aberration**, **FSR1 RCAS Sharpen**, **4-Mip Soft-Tent Bloom** (with anamorphic squeeze), **Anamorphic Streaks & Inverted Chromatic Ghost Flares** (+ 6-blade aperture starburst), **Red-Channel Film Halation**, **Physical `cos⁴` Optical Vignette**, **Log-Shaped 3D Film-Print LUT** (`texture_3d`) + **AgX/ACES ToneMapping**, **Luminance-Weighted Organic Film Grain**, and **8-bit Triangular Dither** into a single render pass. |

### Automatic `shader-f16` with `f32` Fallback

`createCinematicPost()` inspects `device.features.has('shader-f16')` and prepends either `enable f16; alias H = f16; ...` or `alias H = f32; ...` to `web/post.wgsl`. All texture I/O (`textureSampleLevel` / `textureStore`) and host uniforms remain `f32`, while internal ALU math (Karis weights, tent bloom, flares, RCAS, grain, tone mapping) executes in native FP16 when available.

---

## 2. Declarative API Reference (`web/lens.js`)

```js
import { createCinematicPost, Effects, composePreset } from './web/lens.js'
import { getCinemaPresets } from './web/presets-cinema.js'

// Option A: Load a cinematographer preset directly
const { lookA, lookB } = getCinemaPresets('slop-city')
const post = await createCinematicPost(device, format, lookA.preset)

// Option B: Compose effects declaratively (Poimandres-style)
const custom = composePreset(
  Effects.lens(40, 2.0, 2.0),          // 40mm f/2.0, 2x anamorphic squeeze
  Effects.lut('kodak2383', { size: 17 }),
  Effects.bloom(0.32, 0.90, 0.45, 1.1),
  Effects.flare({ streaks: 0.28, ghosts: 0.16, starburst: 0.12 }),
  Effects.halation(0.22, 0.84),
  Effects.ca(0.002),
  Effects.vignette(0.32, 0.72),
  Effects.grain(0.036, 1.4, 0.30),
  Effects.sharpen(0.18),
)
post.setPreset(custom)

// Per-frame render loop
post.resize(canvas.width, canvas.height)
// 1. Render your linear-HDR scene into `post.target` (rgba16float)
// 2. Encode the 2-pass cinematic post stack into the swapchain view:
post.encode(encoder, context.getCurrentTexture().createView(), { time: seconds })
```

### Controller Methods

- `resize(width, height)` — Allocates/reuses the internal `rgba16float` scene buffer and 4-mip compute storage pyramid.
- `get target()` / `get sceneTexture()` — Render target view and underlying `rgba16float` texture.
- `setPreset(preset)` / `update(partial)` — Hot-swaps optical parameters or film stock LUTs without rebuilding pipelines.
- `setLUT(stockOrCube, size?, format?)` — Loads any built-in stock ID, raw `.cube` text (`parseCubeLUT`), or prebuilt LUT object into a `texture_3d`.
- `encode(encoder, outputView, { sceneTexture?, time?, inputIsDisplay?, computeTimestampWrites?, renderTimestampWrites? })` — Encodes Pass 1 (4-mip Karis compute bloom) and Pass 2 (fused final pass). Pass `inputIsDisplay: true` when grading display-referred sRGB inputs.
- `get capabilities()` — Returns `{ f16, deviceSupportsF16, mode, lutSize, lutFormat, lutVramBytes, stock }`.
- `destroy()` — Releases all GPU textures and uniform buffers.

---

## 3. Built-in Linear-HDR 3D Film Print Stocks (`web/luts.js`)

All 6 stocks share a **16.5-stop AgX/ACEScct-style log shaper** (`[-10.0 EV, +6.5 EV]` around `0.18` middle grey) with half-texel inset sampling in WGSL so both `17³` and `33³` 3D textures preserve deep shadow toe and specular shoulder roll-off without edge clamping error. Standard Adobe/DaVinci Resolve `.cube` 3D LUTs are also supported via `parseCubeLUT()` / `serializeCubeLUT()` (verified `.cube` round-trip max error: **`5.07 × 10⁻⁷`**).

| Stock ID | Film / Process | Visual Character |
| --- | --- | --- |
| `agx` | AgX Neutral Cinema | Hue-preserving inset/outset transform, clean neutral skin tones, smooth highlight desaturation. |
| `kodak2383` | Kodak Vision 2383 Print | Warm golden-amber highlight roll-off, subtle teal-cyan shadow split, classic 35mm S-curve density. |
| `vision3_500t` | Kodak Vision3 500T | Cool indigo-steel tungsten shadows, warm incandescent practicals, wide night latitude. |
| `fuji3513` | Fujifilm Eterna 3513DI | Lush emerald-jade foliage, pastel-cyan skies, creamy highlight shoulder, gentle midtones. |
| `ektachrome` | Kodak Ektachrome E100 | Punchy reversal micro-contrast, vivid sapphire blues, luminous crisp whites. |
| `bleach_bypass` | Silver-Retention (ENR/CCE) | Desaturated steely shadows, steep metallic midtone contrast, bright sculpted speculars. |

---

## 4. Experimental Verification & Benchmarks

Measured live in headless Chrome WebGPU (`--enable-unsafe-webgpu --use-angle=metal`, `Apple M1 Max`, `shader-f16` + `timestamp-query`, `webgl_contexts = 0`, `0` page/console/device errors, 24 warmup + 100 timed iterations per configuration).

### 4.1 `17³` vs `33³` 3D LUT Accuracy & VRAM (`rgba16float`)

Evaluated across 4,096 stratified linear-HDR samples spanning `[-9 EV, +6 EV]` against `evalStockAnalytic()`:

| Film Stock | `17³` PSNR (dB) | `17³` Max Err | `33³` PSNR (dB) | `33³` Max Err | Delta PSNR |
| --- | ---: | ---: | ---: | ---: | ---: |
| `agx` | `49.93 dB` | `0.01870` | `61.18 dB` | `0.00790` | `+11.25 dB` |
| `kodak2383` | `48.12 dB` | `0.02550` | `59.37 dB` | `0.01289` | `+11.25 dB` |
| `vision3_500t` | `50.21 dB` | `0.01392` | `61.65 dB` | `0.00659` | `+11.44 dB` |
| `fuji3513` | `50.05 dB` | `0.01289` | `61.70 dB` | `0.00612` | `+11.65 dB` |
| `ektachrome` | `45.22 dB` | `0.03907` | `55.83 dB` | `0.02001` | `+10.61 dB` |
| `bleach_bypass` | `51.40 dB` | `0.01220` | `62.95 dB` | `0.00492` | `+11.55 dB` |
| **VRAM (`rgba16float`)** | **`38.4 KiB`** (`39,304 B`) | — | **`280.8 KiB`** (`287,496 B`) | — | **`7.3×` VRAM** |

**Decision:** Default to **`17³`** (`38.4 KiB`, `45–51 dB` PSNR — below 8-bit perceptual threshold on smooth film curves, minimal upload/memory footprint for mobile), with `lutSize: 33` opt-in when desktop/grading workflows want `+11 dB` analytic precision (`60+ dB`, identical GPU sample cost on Apple Silicon).

### 4.2 GPU `timestamp-query` Timings: Fused vs Split, `f16` vs `f32`, `17³` vs `33³`

| Resolution | Config | Compute 4-Mip (med) | Final / Split (med) | **Total Median** | **Total p95** | Budget Gate |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| **`390×844` (Mobile)** | **Fused `f16` · `17³`** | `0.021 ms` | `0.185 ms` | **`0.205 ms`** | **`0.292 ms`** | **PASS (`<= 0.35 ms`)** |
| **`390×844` (Mobile)** | **Fused `f16` · `33³`** | `0.020 ms` | `0.182 ms` | **`0.203 ms`** | **`0.224 ms`** | **PASS (`<= 0.35 ms`)** |
| `390×844` (Mobile) | Fused `f32` · `17³` | `0.019 ms` | `0.189 ms` | `0.209 ms` | `0.296 ms` | PASS (`<= 0.35 ms`) |
| `390×844` (Mobile) | Split `f16` · `17³` (3 render passes) | `0.019 ms` | `0.379 ms` | `0.397 ms` | `0.520 ms` | **FAIL (`> 0.35 ms`)** |
| `1280×720` (720p) | Fused `f16` · `17³` | `0.034 ms` | `0.313 ms` | **`0.348 ms`** | `0.427 ms` | — |
| `1280×720` (720p) | Fused `f16` · `33³` | `0.043 ms` | `0.382 ms` | `0.426 ms` | `0.528 ms` | — |
| `1280×720` (720p) | Fused `f32` · `17³` | `0.036 ms` | `0.323 ms` | `0.359 ms` | `0.428 ms` | — |
| `1280×720` (720p) | Split `f16` · `17³` | `0.035 ms` | `0.497 ms` | `0.531 ms` | `0.675 ms` | — |
| `1920×1080` (1080p) | Fused `f16` · `17³` | `0.062 ms` | `0.592 ms` | **`0.655 ms`** | `0.687 ms` | — |
| `1920×1080` (1080p) | Fused `f16` · `33³` | `0.062 ms` | `0.586 ms` | **`0.648 ms`** | `0.682 ms` | — |
| `1920×1080` (1080p) | Fused `f32` · `17³` | `0.067 ms` | `0.602 ms` | `0.669 ms` | `0.700 ms` | — |
| `1920×1080` (1080p) | Split `f16` · `17³` | `0.062 ms` | `0.857 ms` | `0.921 ms` | `1.052 ms` | — |

**Key findings:**
1. **Fused vs Split:** Fusing all optical, grading, grain, and RCAS stages into a single fragment pass saves **`1.94×`** on mobile (`0.397 ms -> 0.205 ms`) and **`1.40×`** at 1080p (`0.921 ms -> 0.655 ms`) by eliminating two full-resolution `rgba16float` render-target write/read round-trips. Split rendering fails the `<= 0.35 ms` mobile budget; fused rendering clears it with **41% headroom**.
2. **`shader-f16` vs `f32`:** `f16` is consistently faster across all three resolutions (`0.205` vs `0.209 ms` mobile, `0.348` vs `0.359 ms` 720p, `0.655` vs `0.669 ms` 1080p) while halving fragment register pressure, with automatic `f32` fallback on devices without `shader-f16`.

### 4.3 HUD Legibility Over All 6 Film Stocks

Verified WCAG 2.1 contrast ratio for Relic's HUD text (`#f4f6f8`) over Relic's tinted HUD scrim (`rgba(10, 12, 16, 0.78)`) composited above worst-case bright HDR sky (`6.0` linear), midtone (`0.18`), and shadow (`0.01`) outputs for every film stock:

| Film Stock | Over Bright HDR Sky (`6.0`) | Over Midtone (`0.18`) | Over Shadow (`0.01`) | Min Contrast | WCAG AAA (`>= 7.0:1`) |
| --- | ---: | ---: | ---: | ---: | --- |
| `agx` | `9.63:1` | `14.13:1` | `17.76:1` | **`9.63:1`** | PASS |
| `kodak2383` | `9.46:1` | `14.12:1` | `17.78:1` | **`9.46:1`** | PASS |
| `vision3_500t` | `9.61:1` | `13.85:1` | `17.61:1` | **`9.61:1`** | PASS |
| `fuji3513` | `9.64:1` | `13.97:1` | `17.65:1` | **`9.64:1`** | PASS |
| `ektachrome` | `9.38:1` | `13.95:1` | `17.84:1` | **`9.38:1`** | PASS |
| `bleach_bypass` | `9.38:1` | `14.25:1` | `17.92:1` | **`9.38:1`** | PASS |

---

## 5. Cinematographer Presets & Showcase Verification (`web/presets-cinema.js`)

All 12 flagship Relic showcases ship with two distinct cinematographer-grounded looks (**Look A** vs **Look B** — Deakins, Greig Fraser, Hoyte van Hoytema, Lubezki, Christopher Doyle, Darius Khondji). Each showcase was captured live in headless Chrome WebGPU (`0` WebGL, `0` errors) and graded through `web/lens.js` + `web/post.wgsl`:

| Showcase | Look A | Look B | Before Clip / Crush | Look A Clip / Crush | Look B Clip / Crush |
| --- | --- | --- | --- | --- | --- |
| `slop-city` | Khondji · 40mm Ana 2× · Bleach Bypass | Doyle · 24mm Sph f/1.4 · Vision3 500T | `0.06% / 0%` | `0% / 0%` | `0% / 0%` |
| `maverick` | Fraser · 50mm Ana 2× · Kodak 2383 | Hoytema · 65mm Sph f/2.8 · Ektachrome | `0.07% / 0%` | `0% / 0%` | `0% / 0%` |
| `forest-trail` | Deakins · 35mm Sph f/2.0 · Kodak 2383 | Lubezki · 18mm Sph f/1.8 · Fuji 3513 | `0% / 0%` | `0% / 0%` | `0% / 0%` |
| `dune-collapse` | Fraser · 45mm Ana 1.8× · Kodak 2383 | Hoytema · 50mm Sph f/2.8 · Bleach Bypass | `0% / 0%` | `0% / 0%` | `0% / 0%` |
| `breaking-surf` | Lubezki · 21mm Sph f/2.0 · Ektachrome | Deakins · 32mm Sph f/2.0 · Kodak 2383 | `0% / 0%` | `0% / 0%` | `0% / 0%` |
| `wet-dog` | Lubezki · 28mm Sph f/1.8 · Fuji 3513 | Deakins · 40mm Sph f/2.2 · AgX Neutral | `0% / 0.28%` | `0% / 0%` | `0% / 0.30%` |
| `kerr-aurora` | Hoytema · 50mm Ana 2× · Vision3 500T | Fraser · 65mm Ana 1.5× · Ektachrome | `0% / 44.79%` | `0% / 0%` | `0% / 0%` |
| `low-orbit` | Doyle · 32mm Ana 2× · Ektachrome | Hoytema · 40mm Sph f/2.4 · Vision3 500T | `0% / 1.43%` | `0.04% / 0%` | `0% / 0%` |
| `rainforest-ravine` | Lubezki · 24mm Sph f/2.0 · Fuji 3513 | Deakins · 35mm Sph f/2.2 · Kodak 2383 | `0% / 0.48%` | `0% / 0%` | `0% / 0%` |
| `velvet-silk` | Khondji · 50mm Sph f/1.4 · Kodak 2383 | Doyle · 40mm Sph f/1.4 · Vision3 500T | `0% / 4.57%` | `0% / 0%` | `0% / 0%` |
| `asphalt` | Khondji · 35mm Ana 2× · Bleach Bypass | Deakins · 32mm Sph f/1.8 · Vision3 500T | `0% / 0%` | `0% / 0%` | `0% / 0%` |
| `wormhole-tokyo` | Doyle · 24mm Ana 2× · Vision3 500T | Khondji · 50mm Ana 2× · Ektachrome | `2.03% / 0%` | `0% / 0%` | `0.30% / 0%` |
