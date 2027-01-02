# Multi-Scale Neural Layering (`1 mm` → `100+ km`)

Relic's Multi-Scale Neural Layering core ([`web/multiscale.js`](../web/multiscale.js) + [`web/multiscale.wgsl`](../web/multiscale.wgsl)) lets any WebGPU showcase blend 2–3 INT8 neural residual fields smoothly across **8 orders of magnitude** (`1 mm` macro grains → `1 m–1 km` meso dunes/waves → `1 km–150 km` regional atmosphere/standing waves) with **zero Float32 coordinate jitter**, **zero transition pop**, and **`0` WebGL**.

See also [docs/techniques.md](techniques.md) for the six `840–4,920 B` INT8 residual techniques and [docs/teachers.md](teachers.md) for `rsp-v1` offline teachers.

---

## 1. Three Canonical Scale Regimes & Technique Mapping

| Band | Physical Scale | `log10(m)` Window | Transition Out (`log10 m`) | Physical Phenomena | Relic Techniques |
| --- | --- | --- | --- | --- | --- |
| **`micro`** | `1e-3 m` – `1 m` (`1 mm – 1 m`) | `[-3.0, 0.0]` | `[-0.5, +0.5]` (`0.316 m – 3.16 m`) | Sand grains, microfacet sparkle, spray droplets, grazing POM self-shadowing | **#5** Band-Limited Glint & POM Grazing Residual |
| **`meso`** | `1 m` – `1e3 m` (`1 m – 1 km`) | `[0.0, 3.0]` | `[+2.5, +3.5]` (`316 m – 3.16 km`) | Dunes, breaking waves, refractive caustics, FLIP/solver steps, surface BRDF | **#1** Hybrid BRDF, **#3** Iterative-Solver Surrogate, **#4** Refractive Caustics |
| **`regional`** | `1e3 m` – `1.5e5 m` (`1 km – 150 km`) | `[3.0, 5.18+]` | — | Country-scale Chladni standing waves, volumetric clouds, sky/GI radiance, JONSWAP sea state | **#2** Shared-Trunk FiLM GI / Radiance, **#6** Subspace Secondary Motion / Whitewater |

---

## 2. Camera-Relative Floating Origin (`FloatingOrigin`)

At `120 km` (`120,000 m`), standard IEEE 754 `f32` has a ULP of $2^{16 - 23} = 2^{-7} = 7.8125\text{ mm}$, causing severe vertex snapping and procedural noise jitter.

`FloatingOrigin` holds world coordinates `(x, y, z)` in `Float64` meters and automatically rebases its `origin` whenever camera displacement exceeds `threshold` (default `64 m`). Local GPU positions stay within `[-64, +64] m`, while the origin itself is split into a 48-bit mantissa `(originHi, originLo)` pair:

```js
hi = Math.fround(v)
lo = Math.fround(v - hi)
```

In WGSL, `msWorldToLocal(world_hi, world_lo, ms)` reconstructs exact camera-relative coordinates via compensated subtraction with a `clamp` fast-math barrier (preventing Apple Metal / LLVM from reassociating `(world_hi - origin_hi) + (world_lo - origin_lo)` into `(world_hi + world_lo) - (origin_hi + origin_lo)`):

```wgsl
let d_hi = clamp(world_hi - ms.origin_hi.xyz, vec3f(-1e30), vec3f(1e30)); // bit-exact near camera (Sterbenz's lemma)
let d_lo = world_lo - ms.origin_lo.xyz;                                   // restores sub-ULP fractional meters
return d_hi + d_lo;
```

| World Distance | Naive `f32` ULP (Jitter Step) | `FloatingOrigin` + `msWorldToLocal` Error |
| --- | ---: | ---: |
| `1 m` | `1.19e-7 m` | `< 1e-9 m` |
| `1 km` | `6.10e-5 m` (`0.06 mm`) | `< 1e-7 m` |
| `120 km` | `7.81e-3 m` (`7.81 mm`) | `< 1e-5 m` (typically `< 1e-7 m` near camera) |

---

## 3. Logarithmic `C²` Quintic Band Solver

`computeScaleBands(altitudeM, distanceM, config)` (JS) and `msBandWeights(alt_m, dist_m)` (WGSL) compute the effective observation scale $s = \max(\max(|\text{alt}|, |\text{dist}|), 10^{-6})$ and evaluate quintic smoothsteps $q(t) = t^3(t(6t - 15) + 10)$ in $\log_{10}(s) = \log_2(s) \cdot 0.3010299956639812$:

$$t_1 = q_{[-0.5,\, 0.5]}(\log_{10} s), \qquad t_2 = q_{[2.5,\, 3.5]}(\log_{10} s)$$

$$w_{\text{micro}} = 1 - t_1, \qquad w_{\text{meso}} = t_1(1 - t_2), \qquad w_{\text{regional}} = t_1 t_2$$

- **Exact partition of unity:** $w_{\text{micro}} + w_{\text{meso}} + w_{\text{regional}} = 1.0$ identically for all scales (including custom overlapping transitions).
- **$C^2$-continuous:** Both first and second derivatives vanish at every band boundary, eliminating visible slope kinks or popping during logarithmic camera zooms.

---

## 4. `fwidth` Nyquist Footprint Gating & Energy-Preserving Cascade

Even when a camera is close to a surface, grazing angles compress many meters of geometry into a single pixel. `msFootprintGate(pos_local, feature_freq)` uses screen-space derivatives (`dpdx` / `dpdy`) to attenuate any band whose feature frequency approaches the Nyquist limit:

```wgsl
// WGSL requires low < high in smoothstep:
return 1.0 - smoothstep(0.35, 1.2, footprint * feature_freq);
```

`msCascadeBlend(micro_val, meso_val, regional_val, w, gate_micro, gate_meso)` cascades any gated-out fine-band weight upward into the next coarser band:

```wgsl
let eff_micro    = w.x * gm;
let eff_meso     = (w.y + w.x * (1.0 - gm)) * ge;
let eff_regional = w.z + (w.y + w.x * (1.0 - gm)) * (1.0 - ge);
```

Because `eff_micro + eff_meso + eff_regional == 1.0`, attenuating sub-pixel microfacet detail never darkens or drops energy—it falls back smoothly to the meso and regional fields.

---

## 4.5 LEADR / Toksvig Footprint-to-Roughness Conversion

Simply attenuating high-frequency normal perturbations as they fall below the pixel Nyquist limit removes geometric aliasing, but naive attenuation makes surfaces look unnaturally mirror-like at medium and far distances. Following LEADR / Toksvig normal-distribution filtering, `msFootprintRoughness(base_rough, normal_var, footprint_m, feature_freq)` (available with exact JS↔WGSL parity in both [`web/multiscale.js`](../web/multiscale.js) and [`web/multiscale.wgsl`](../web/multiscale.wgsl), plus fragment-stage `msFootprintRoughnessLocal`) converts gated-out sub-pixel normal variance into effective GGX roughness:

$$g = 1 - \text{smoothstep}(0.35,\, 1.2,\, \text{footprint\_m} \cdot \text{feature\_freq})$$

$$r_{\text{eff}} = \sqrt{\text{clamp}\!\left(r_{\text{base}}^2 + \sigma_n^2 \cdot (1 - g),\; 0,\; 1\right)}$$

- **Macro (`g → 1`):** individual quartz sand grains are resolved per pixel, so $r_{\text{eff}} \to r_{\text{base}}$ and sharp sunlit microfacet glints sparkle naturally.
- **Meso / Regional (`g → 0`):** sub-pixel grain normal variance $\sigma_n^2$ folds smoothly into $r_{\text{eff}}$, turning macro glints into smooth satin dune slopes with zero aliasing shimmer across logarithmic zoom octaves.

---

## 5. `relic verify --zoom-sweep` Continuous Zoom Verification

Verify multi-scale scenes continuously across 6 orders of magnitude (`0.05 m → 50,000 m`) in headless Chrome WebGPU Metal (`0` WebGL):

```sh
./relic verify --zoom-sweep <url-or-local-html> [--frames 600] [--min-alt 0.05] [--max-alt 50000] [--width 1920] [--height 1080] [--out results.json]
```

| Gate | Metric | Threshold | Purpose |
| --- | --- | --- | --- |
| Pop continuity | `max_delta_L` | `< 0.015` | Zero frame-to-frame luminance pops across octave transitions & origin rebases |
| Temporal stability | `shimmer_energy` | Reported (minimize) | Mean squared temporal 2nd-difference luminance energy across zoom frames |
| Frame budget | `p50_ms` / `p95_ms` | `p95 <= 16.67 ms` | Sustained 60 fps WebGPU rendering at `1920×1080` |
| WebGPU-only | `webgl_contexts` | `=== 0` | Strict zero-WebGL enforcement |

---

## 6. Empirical A vs. B Benchmark on Dune Collapse (`0.05 m → 50,000 m`)

Both architectures were trained in MLX on matched `ref_hi` ground-truth desert/Chladni captures across 5 logarithmic altitudes (`0.05 m`, `1 m`, `20 m`, `400 m`, `8,000 m`) with `Float64` floating-origin coordinates (`124.8 km, 87.4 km` Sahara anchor, `162` seamless `64 m` rebases), exact pixel footprint `px_size_m`, and an identical **`4,812 B` INT8 budget** (`3 × 1,604 B`, `<= 4,920 B`), then evaluated live in headless Chrome WebGPU Metal (`1920×1080`, `600` logarithmic zoom frames, `0` WebGL) via `./relic verify --zoom-sweep`:

- **(A) Additive octave-orthogonal residual stack:** 3 zero-mean INT8 bands (`regional`, `meso`, `micro`) trained sequentially on remaining error ($\text{target}_k = \text{ref\_hi} - \text{base} - \sum_{j<k} \hat{f}_j$), Nyquist-gated by `msFootprintGateFromSize` with LEADR/Toksvig `msFootprintRoughness`.
- **(B) Cross-faded independent scale-band MLPs:** 3 independent INT8 MLPs trained on their own altitude regimes and cross-faded via `msBandWeights`.

| Metric | (A) Additive Octave-Orthogonal Residual Stack | (B) Cross-Faded Independent Scale-Band MLPs | Winner / Delta |
| --- | ---: | ---: | --- |
| Total INT8 Budget | `4,812 B` (`3 × 1,604 B`) | `4,812 B` (`3 × 1,604 B`) | Matched (`<= 4,920 B`) |
| Held-out PSNR @ `0.05 m` | **`44.08 dB`** | `29.07 dB` | **A (`+15.01 dB`)** |
| Held-out PSNR @ `1 m` | **`38.23 dB`** | `28.87 dB` | **A (`+9.36 dB`)** |
| Held-out PSNR @ `20 m` | **`37.19 dB`** | `37.04 dB` | **A (`+0.15 dB`)** |
| Held-out PSNR @ `400 m` | **`36.46 dB`** | `30.81 dB` | **A (`+5.65 dB`)** |
| Held-out PSNR @ `8,000 m` | `37.88 dB` | **`40.06 dB`** | B (`+2.18 dB`) |
| **Mean 5-Altitude Held-out PSNR** | **`38.77 dB`** | `33.17 dB` | **A (`+5.60 dB`)** |
| `max_delta_L` (`< 0.015` gate) | **`0.00376`** (PASS) | `0.00567` (PASS) | **A (`−33.6%`)** |
| **Temporal Shimmer Energy** | **`1.19 × 10⁻⁴`** | `1.68 × 10⁻⁴` | **A (`−28.9%`)** |
| Isolated `p50` / `p95` ms (`1920×1080`) | `5.5 ms` / `9.7 ms` (PASS) | **`4.0 ms` / `6.3 ms`** (PASS) | B (`−3.4 ms` p95; both `< 16.67 ms`) |
| WebGL Contexts (`=== 0` gate) | **`0`** (PASS) | **`0`** (PASS) | Tie (`0` WebGL) |

### Recommendation

**Use Architecture (A) — Additive Octave-Orthogonal Residual Stack + LEADR/Toksvig Footprint-to-Roughness — as Relic's default multi-scale architecture.** At the exact same `4,812 B` INT8 budget, Architecture (A) delivers **+5.60 dB higher mean held-out PSNR** (and **+15.01 dB** at macro `0.05 m` where independent cross-faded MLPs waste capacity re-encoding coarse terrain), **33.6% lower luminance jump** (`max_delta_L = 0.00376`), and **28.9% lower temporal shimmer energy** (`1.19 × 10⁻⁴`), while running comfortably at `5.5 ms` median / `9.7 ms` p95 at `1920×1080` (`0` WebGL). Reserve Architecture (B) only for extreme GPU-bound scenes where avoiding 3-band evaluation at macro altitudes outweighs the `-5.6 dB` fidelity loss.

---

## 7. 64-Byte Uniform Layout & Concatenated INT8 Stack

`packMultiscaleUniforms(outF32, offset, state)` writes a 64-byte (`4 × vec4f`) uniform block matching `struct MultiscaleUniforms`:

| Vec4 | `x` | `y` | `z` | `w` |
| --- | --- | --- | --- | --- |
| `origin_hi` | `ox_hi` (m) | `oy_hi` (m) | `oz_hi` (m) | `rebase_count` |
| `origin_lo` | `ox_lo` (m) | `oy_lo` (m) | `oz_lo` (m) | `altitude_m` |
| `band_weights` | `w_micro` | `w_meso` | `w_regional` | `log10(scale_m)` |
| `scale_params` | `distance_m` | `scale_m` | `threshold_m` | `aux` |

`loadMultiscaleStack(device, layers)` loads 2–3 Relic `.int8.bin` residual fields (`micro`, `meso`, `regional`), decodes offset-INT8 weights `(byte - 128) / 160` to `f32`, aligns each band to `minStorageBufferOffsetAlignment` (256 B), and uploads them into one concatenated `GPUBuffer` with `offsets[band]` (bytes) and `vec4Offsets[band]` (`vec4f` indices).

---

## 8. Copy-Paste Integration Snippets

### Dune Chladni (Micro Sand Glint → Meso Dune BRDF → Regional Standing Waves)

```js
import {
  FloatingOrigin,
  computeScaleBands,
  packMultiscaleUniforms,
  loadMultiscaleStack,
  MULTISCALE_UNIFORM_BYTES,
} from '../../web/multiscale.js'

const origin = new FloatingOrigin({ threshold: 64 })
const msBuf = device.createBuffer({
  size: MULTISCALE_UNIFORM_BYTES,
  usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
})
const msData = new Float32Array(16)

const stack = await loadMultiscaleStack(device, {
  micro: './dist/sand-glint/weights.int8.bin',     // Technique #5 (1 mm - 1 m)
  meso: './dist/dune-brdf/weights.int8.bin',       // Technique #1 (1 m - 1 km)
  regional: './dist/chladni-atmo/weights.int8.bin', // Technique #2 (1 km - 150 km)
})

// Per frame:
origin.update(camX, camY, camZ)
const bands = computeScaleBands(camY, targetDistM)
packMultiscaleUniforms(msData, 0, { origin, bands, altitudeM: camY, distanceM: targetDistM })
device.queue.writeBuffer(msBuf, 0, msData)
```

```wgsl
// Concatenate `web/multiscale.wgsl` before your scene shader:
@group(0) @binding(0) var<uniform> ms: MultiscaleUniforms;
@group(0) @binding(1) var<storage, read> neural_stack: array<vec4f>;

@fragment fn fs_dune(in: FragIn) -> @location(0) vec4f {
  let local_p = msWorldToLocal(in.world_hi, in.world_lo, ms);
  let w = msBandWeights(ms.origin_lo.w, length(local_p));
  let gate_grain = msFootprintGate(local_p, 800.0); // ~1.25 mm sand grains
  let gate_ripple = msFootprintGate(local_p, 2.0);  // ~0.5 m dune ripples

  let micro_rad = evalMicroSandGlint(local_p, neural_stack);
  let meso_rad = evalMesoDuneBRDF(local_p, neural_stack);
  let regional_rad = evalRegionalChladniAtmo(local_p, neural_stack);
  let rgb = msCascadeBlend(micro_rad, meso_rad, regional_rad, w, gate_grain, gate_ripple);
  return vec4f(rgb, 1.0);
}
```

### Breaking Surf (Micro Droplet/Foam → Meso FLIP/Caustics → Regional JONSWAP/Clouds)

```wgsl
@fragment fn fs_surf(in: FragIn) -> @location(0) vec4f {
  let local_p = msWorldToLocal(in.world_hi, in.world_lo, ms);
  let w = msBandWeights(ms.origin_lo.w, length(local_p));
  let gate_foam = msFootprintGate(local_p, 200.0); // ~5 mm foam bubbles
  let gate_wave = msFootprintGate(local_p, 0.25);  // ~4 m surf crests

  let micro_foam = evalMicroFoamPOM(local_p, neural_stack);         // Technique #5
  let meso_surf = evalMesoCausticsAndFlip(local_p, neural_stack);   // Techniques #3 + #4
  let regional_sea = evalRegionalJonswapClouds(local_p, neural_stack); // Techniques #2 + #6
  let rgb = msCascadeBlend(micro_foam, meso_surf, regional_sea, w, gate_foam, gate_wave);
  return vec4f(rgb, 1.0);
}
```
