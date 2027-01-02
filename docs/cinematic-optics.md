# Blood-First Cinematic Optics & Post-Processing Engine

Relic's composable WebGPU post-processing engine runs all optics math, `.cube` 3D LUT parsing, 6 built-in linear-HDR `17³`/`33³` film-print stock synthesis, and all 24 cinematographer DP Look presets in **Blood `0.0.30`** under `studio/pkg/vgpu/`, compiled to a **zero-import WebAssembly binary** ([`web/optics.wasm`](../web/optics.wasm), `0` WebAssembly imports, `85,536 B`) paired with a razor-thin WebGPU API shim ([`web/lens.js`](../web/lens.js), `<= 160` lines, zero math/LUT/preset tables in JS) and fused WGSL shader ([`web/post.wgsl`](../web/post.wgsl)).

---

## 1. Blood-First Architecture

| Layer | File | Responsibility |
| --- | --- | --- |
| **Optics Math** | [`studio/pkg/vgpu/optics.blood`](../studio/pkg/vgpu/optics.blood) | Physics-driven lens model (`focal_falloff_factor` `cos⁴`, exposure gain `exp2`, grain resolution scaling) and 128-byte `PostUniforms` packer (`8 × vec4f`). |
| **3D LUT Engine** | [`studio/pkg/vgpu/lut.blood`](../studio/pkg/vgpu/lut.blood) | 16.5-stop AgX/ACEScct log shaper, analytic evaluation and `rgba16float` 256-byte-row-aligned synthesis for all 6 print stocks (`17³`/`33³`), plus Adobe/Resolve `.cube` 3D LUT parser. |
| **DP Presets** | [`studio/pkg/vgpu/presets.blood`](../studio/pkg/vgpu/presets.blood) | All 24 Look A/B cinematographer presets and Clayton's 12 approved showcase defaults (`1: BABB · 2: BBAA · 3: BABB`). |
| **WASM ABI** | [`studio/pkg/vgpu/optics_wasm.blood`](../studio/pkg/vgpu/optics_wasm.blood) | Zero-import `@export` entry points writing uniforms and `rgba16float` 3D LUTs directly into WASM linear memory (`blood_alloc` / `blood_free`). |
| **WASM Binary** | [`web/optics.wasm`](../web/optics.wasm) | Built via `blood build vgpu --target wasm32-unknown-unknown --emit cdylib --opt s -o ../../../web/optics.wasm` (`0` imports, `85,536 B`). |
| **WebGPU Shim** | [`web/lens.js`](../web/lens.js) | Razor-thin WebGPU API binding layer (`<= 160` lines): loads `web/optics.wasm`, passes WASM linear-memory slices directly to `writeBuffer`/`writeTexture`, binds `web/post.wgsl`, exposes `createCinematicPost` and `installCinematicLook(sceneId)`. |
| **GPU Shader** | [`web/post.wgsl`](../web/post.wgsl) | 2-pass WebGPU pipeline: `@compute` 4-mip Karis-weighted bloom/halation downsampler + fused `@fragment` (`shader-f16` with `f32` fallback) final pass (`<= 0.35 ms` mobile budget). |

---

## 2. 2-Pass GPU Pipeline (`web/post.wgsl`)

| Pass | Stage | Kernel | Responsibilities |
| --- | --- | --- | --- |
| **Pass 1** | `@compute @workgroup_size(8, 8)` | `bloom_downsample_4mip` | Single-pass 4-mip workgroup downsampler (`1/2`, `1/4`, `1/8`, `1/16`) using shared workgroup reductions. Applies **Karis average** (`w = 1 / (1 + luma)`) on mip 0 to eliminate single-pixel HDR fireflies, storing soft-knee bloom excess in `rgb` and red-channel film halation energy in `a`. |
| **Pass 2** | `@fragment` (fused `f16` / `f32`) | `cinematic_final` | Fuses **Lateral Chromatic Aberration**, **FSR1 RCAS Sharpen**, **4-Mip Soft-Tent Bloom** (with anamorphic squeeze), **Anamorphic Streaks & Inverted Chromatic Ghost Flares** (+ 6-blade aperture starburst), **Red-Channel Film Halation**, **Physical `cos⁴` Optical Vignette**, **Log-Shaped 3D Film-Print LUT** (`texture_3d`) + **AgX/ACES ToneMapping**, **Luminance-Weighted Organic Film Grain**, and **8-bit Triangular Dither** into a single render pass. |

---

## 3. Usage (`web/lens.js`)

### 1-Line Showcase Integration

```html
<script type="module">import { installCinematicLook } from '../../web/lens.js'; installCinematicLook('forest-trail')</script>
```

URL overrides:
- Default (no query param): Clayton's approved DP Look for `sceneId`.
- `?look=raw`: bypasses cinematic post-processing for raw ungraded comparison.
- `?look=alt`: switches to the alternate DP Look (`A <-> B`).
- `?look=a` / `?look=b`: selects Look A or Look B explicitly.

### Direct Controller API

```js
import { createCinematicPost } from './web/lens.js'

const post = await createCinematicPost(device, format, { scene: 'kerr-aurora', lutSize: 17 })
post.resize(canvas.width, canvas.height)
// 1. Render scene into `post.target` (or pass `sceneTexture`)
// 2. Encode the 2-pass Blood-driven cinematic stack into the swapchain view:
post.encode(encoder, context.getCurrentTexture().createView(), { time: seconds })
```

Controller methods:
- `resize(width, height)` — Allocates/reuses the internal `rgba16float` scene buffer and 4-mip compute storage pyramid.
- `setScene(sceneName, mode?)` — Switches to another Blood preset (`0` = approved default, `1` = alt, `2` = Look A, `3` = Look B) and rebuilds the 3D LUT in WASM.
- `setLUT(stockOrCube, size?)` — Synthesizes any built-in stock ID (`0..5` or name string) or parses raw Adobe/Resolve `.cube` text in Blood WASM directly into `rgba16float` 3D texture memory.
- `encode(encoder, outputView, { sceneTexture?, time?, inputIsDisplay?, computeTimestampWrites?, renderTimestampWrites? })` — Packs uniforms in Blood WASM and encodes Pass 1 + Pass 2.
- `destroy()` — Releases GPU textures, uniform buffer, and WASM linear-memory scratch.

---

## 4. Built-in Linear-HDR 3D Film Print Stocks (`studio/pkg/vgpu/lut.blood`)

All 6 stocks share a **16.5-stop AgX/ACEScct-style log shaper** (`[-10.0 EV, +6.5 EV]` around `0.18` middle grey) with half-texel inset sampling in WGSL and native Blood `f16` packing (`38.4 KiB` VRAM at `17³`, `280.8 KiB` at `33³`):

| ID | Stock Name | Film / Process | Visual Character |
| --- | --- | --- | --- |
| `0` | `agx` | AgX Neutral Cinema | Hue-preserving inset/outset transform, clean neutral skin tones, smooth highlight desaturation. |
| `1` | `kodak2383` | Kodak Vision 2383 Print | Warm golden-amber highlight roll-off, subtle teal-cyan shadow split, classic 35mm S-curve density. |
| `2` | `vision3_500t` | Kodak Vision3 500T | Cool indigo-steel tungsten shadows, warm incandescent practicals, wide night latitude. |
| `3` | `fuji3513` | Fujifilm Eterna 3513DI | Lush emerald-jade foliage, pastel-cyan skies, creamy highlight shoulder, gentle midtones. |
| `4` | `ektachrome` | Kodak Ektachrome E100 | Punchy reversal micro-contrast, vivid sapphire blues, luminous crisp whites. |
| `5` | `bleach_bypass` | Silver-Retention (ENR/CCE) | Desaturated steely shadows, steep metallic midtone contrast, bright sculpted speculars. |

---

## 5. Clayton's 12 Approved Showcase Defaults (`1: BABB · 2: BBAA · 3: BABB`)

| ID | Showcase | Approved Default | Alternate (`?look=alt`) |
| --- | --- | --- | --- |
| `0` | `slop-city` | **B**: Doyle · 24mm Sph f/1.4 · Vision3 500T | **A**: Khondji · 40mm Ana 2× · Bleach Bypass |
| `1` | `maverick` | **A**: Fraser · 50mm Ana 2× · Kodak 2383 | **B**: Hoytema · 65mm Sph f/2.8 · Ektachrome |
| `2` | `forest-trail` | **B**: Lubezki · 18mm Sph f/1.8 · Fuji 3513 | **A**: Deakins · 35mm Sph f/2.0 · Kodak 2383 |
| `3` | `dune-collapse` | **B**: Hoytema · 50mm Sph f/2.8 · Bleach Bypass | **A**: Fraser · 45mm Ana 1.8× · Kodak 2383 |
| `4` | `breaking-surf` | **B**: Deakins · 32mm Sph f/2.0 · Kodak 2383 | **A**: Lubezki · 21mm Sph f/2.0 · Ektachrome |
| `5` | `wet-dog` | **B**: Deakins · 40mm Sph f/2.2 · AgX Neutral | **A**: Lubezki · 28mm Sph f/1.8 · Fuji 3513 |
| `6` | `kerr-aurora` | **A**: Hoytema · 50mm Ana 2× · Vision3 500T | **B**: Fraser · 65mm Ana 1.5× · Ektachrome |
| `7` | `low-orbit` | **A**: Doyle · 32mm Ana 2× · Ektachrome | **B**: Hoytema · 40mm Sph f/2.4 · Vision3 500T |
| `8` | `rainforest-ravine` | **B**: Deakins · 35mm Sph f/2.2 · Kodak 2383 | **A**: Lubezki · 24mm Sph f/2.0 · Fuji 3513 |
| `9` | `velvet-silk` | **A**: Khondji · 50mm Sph f/1.4 · Kodak 2383 | **B**: Doyle · 40mm Sph f/1.4 · Vision3 500T |
| `10` | `asphalt` | **B**: Deakins · 32mm Sph f/1.8 · Vision3 500T | **A**: Khondji · 35mm Ana 2× · Bleach Bypass |
| `11` | `wormhole-tokyo` | **B**: Khondji · 50mm Ana 2× · Ektachrome | **A**: Doyle · 24mm Ana 2× · Vision3 500T |

---

## 6. Rebuilding `web/optics.wasm`

```sh
cd studio/pkg/vgpu
blood check
blood test optics_tests.blood
BLOOD_WASM_LD=/opt/homebrew/opt/lld/bin/wasm-ld \
  blood build vgpu --target wasm32-unknown-unknown --emit cdylib --opt s -o ../../../web/optics.wasm
```
