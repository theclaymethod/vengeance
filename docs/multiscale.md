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

## 5. 64-Byte Uniform Layout & Concatenated INT8 Stack

`packMultiscaleUniforms(outF32, offset, state)` writes a 64-byte (`4 × vec4f`) uniform block matching `struct MultiscaleUniforms`:

| Vec4 | `x` | `y` | `z` | `w` |
| --- | --- | --- | --- | --- |
| `origin_hi` | `ox_hi` (m) | `oy_hi` (m) | `oz_hi` (m) | `rebase_count` |
| `origin_lo` | `ox_lo` (m) | `oy_lo` (m) | `oz_lo` (m) | `altitude_m` |
| `band_weights` | `w_micro` | `w_meso` | `w_regional` | `log10(scale_m)` |
| `scale_params` | `distance_m` | `scale_m` | `threshold_m` | `aux` |

`loadMultiscaleStack(device, layers)` loads 2–3 Relic `.int8.bin` residual fields (`micro`, `meso`, `regional`), decodes offset-INT8 weights `(byte - 128) / 160` to `f32`, aligns each band to `minStorageBufferOffsetAlignment` (256 B), and uploads them into one concatenated `GPUBuffer` with `offsets[band]` (bytes) and `vec4Offsets[band]` (`vec4f` indices).

---

## 6. Copy-Paste Integration Snippets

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
