# Homogeneous Data-Indexed MoE Expert Banks (`rbnk-v1`)

Relic's **Homogeneous Data-Indexed MoE Expert Bank** ([`bank.mjs`](../bank.mjs), [`web/expert-bank.js`](../web/expert-bank.js), [`web/expert-bank.wgsl`](../web/expert-bank.wgsl)) packs `K` homogeneous FiLM-Looped INT8 experts (`K ∈ {2..8}`, `840 B` or `1,104 B` each) into a single contiguous `<= 27 KB` decoded FP32 uniform/storage buffer and routes per-pixel regimes or scale octaves via **pure array indexing** (`EXPERT_BANK[expId * STRIDE_VEC4 + idx]`) — **never `switch (expId)`**.

---

## 1. Smarty M5 Pro `research-moe` Findings

Benchmarking homogeneous MoE banks against monolithic `4,920 B` networks on **Smarty (Apple M5 Pro, Metal + Chrome WebGPU)** established four structural laws:

| Metric | Monolithic `4,920 B` | Homogeneous Bank (`K × 840 B` / `1,104 B`) | Delta / Takeaway |
| --- | --- | --- | --- |
| Multi-regime quality | Baseline | **+0.15 dB** | Dedicated small experts beat one shared trunk across distinct physical regimes |
| Multi-scale quality | Baseline | **+1.43 dB** | Scale-octave experts avoid frequency interference across `1 mm → 100+ km` |
| 1080p 6px-tiled GPU time | ~`0.387 ms` | **`0.045 ms`** | **8.6× faster** (tiny `w=20` / `w=24` experts stay register-resident) |
| 4-way per-pixel divergence | `77.6×` cliff with `switch (expId)` | **`+0.6%`** with `EXPERT_BANK[expId * STRIDE]` | Uniform control flow keeps all SIMD/warp lanes lockstep |
| Uniform L1 cache ceiling | — | **`<= 27 KB` (`27,648 B` FP32)** | Fits `K <= 8 × 840 B` (`26,880 B`) or `K <= 6 × 1,104 B` (`26,496 B`) |

### Why `EXPERT_BANK[expId * STRIDE]` Beats `switch (expId)`

A `switch (expId)` statement over `K` networks serializes divergent SIMD/warp lanes across all active cases, causing register spills and a **77.6×** performance cliff under per-pixel 4-way regime divergence. Because every expert in a homogeneous bank shares the exact same FiLM-Looped topology (`width = 20` or `width = 24`), a single branchless loop computes `let base = expId * STRIDE_VEC4;` and indexes `EXPERT_BANK[base + i]` in lockstep — reducing 4-way divergence overhead to **`+0.6%`**.

---

## 2. `rbnk-v1` Binary & `relic-bank-v1` Manifest Format

### Supported Homogeneous Layouts

| Expert Size | Width (`n`) | Vec4 Groups (`g`) | `STRIDE_VEC4` | Decoded FP32 / Expert | Max `K` in `<= 27 KB` Uniform |
| ---: | ---: | ---: | ---: | ---: | :--- |
| **`840 B`** | `20` | `5` | `210` | `3,360 B` | **`K <= 8`** (`26,880 B <= 27,648 B`) |
| **`1,104 B`** | `24` | `6` | `276` | `4,416 B` | **`K <= 6`** (`26,496 B <= 27,648 B`) |

*(Banks with `K ∈ {7, 8} × 1,104 B` exceed `27,648 B` decoded FP32 and require `--allow-storage` / `{ usage: 'storage' }` to bind as `var<storage, read>`.)*

### Binary Layout

The `.int8.bin` bank is a raw concatenation of `K` Relic FiLM-Looped INT8 expert payloads (`K * expert_bytes` bytes, zero headers inside the binary) so browser loading is a single contiguous offset-128 decode:

```js
weightsF32[i] = (packedU8[i] - 128) / 160.0
```

Each pack emits a sibling `<bank.int8.bin>.json` sidecar manifest (`schema: "relic-bank-v1"`) recording `k`, `expert_bytes`, `stride_vec4`, `decoded_fp32_bytes`, `uniform_fit`, `labels`, per-expert offsets/hashes, and full-bank `sha256`.

### CLI Usage (`bank.mjs`)

```bash
# Pack K homogeneous experts into a contiguous rbnk-v1 bank + sidecar JSON + WGSL header
node bank.mjs pack \
  --out dist/bank.int8.bin \
  --experts dist/micro/weights.int8.bin,dist/meso/weights.int8.bin,dist/regional/weights.int8.bin,dist/caustic/weights.int8.bin,dist/glint/weights.int8.bin \
  --labels micro,meso,regional,caustic,glint \
  --wgsl dist/bank.header.wgsl

# Inspect layout, memory footprint, labels, and SHA-256 (or print WGSL header with --wgsl)
node bank.mjs inspect dist/bank.int8.bin
node bank.mjs inspect dist/bank.int8.bin --wgsl

# Verify homogeneity, byte size, <= 27 KB uniform fit, and SHA-256 integrity
node bank.mjs verify dist/bank.int8.bin --uniform
```

---

## 3. Data-Indexed WGSL Contract (`web/expert-bank.wgsl`)

Prepend `bank.wgslHeader()` (which declares `var<uniform> EXPERT_BANK: array<vec4f, K * STRIDE_VEC4>;` or `var<storage, read> EXPERT_BANK: array<vec4f>;`) before `web/expert-bank.wgsl`:

- **Single-expert lookup (zero branches on `expId`):**
  - `evalExpert840(expId: u32, p: vec4f) -> vec3f` / `evalExpertBank840(expId, p)`
  - `evalExpert1104(expId: u32, p: vec4f) -> vec3f` / `evalExpertBank1104(expId, p)`
  - Custom Fourier frequency variants: `evalExpert840Freq(expId, p, freq)` / `evalExpert1104Freq(expId, p, freq)`
- **Smooth 2-expert regime/octave crossfade (zero popping):**
  - `evalExpertBlend840(expA: u32, expB: u32, blend: f32, p: vec4f) -> vec3f`
  - `evalExpertBlend1104(expA: u32, expB: u32, blend: f32, p: vec4f) -> vec3f`
  - Early-outs cleanly when `expA == expB`, `blend <= 0.0`, or `blend >= 1.0`, evaluating both experts only inside transition bands.

---

## 4. Integration Snippets

### With `web/multiscale` (Multi-Scale Octave Routing)

Pair `web/multiscale.js` + `web/multiscale.wgsl` with a 4- or 5-expert homogeneous bank so octave transitions crossfade smoothly without separate shader pipelines or `switch` branches:

```js
import { loadExpertBank } from './web/expert-bank.js'

const bank = await loadExpertBank(device, './dist/multiscale-bank.int8.bin')
const wgslLib = await (await fetch('./web/expert-bank.wgsl')).text()
const msWgsl = await (await fetch('./web/multiscale.wgsl')).text()

const module = device.createShaderModule({
  code: `${bank.wgslHeader({ group: 0, binding: 1 })}\n${msWgsl}\n${wgslLib}\n${sceneWgsl}`,
})
```

```wgsl
// Inside fragment/compute shader using web/multiscale.wgsl + web/expert-bank.wgsl:
let local_p = msWorldToLocal(in.world_hi, in.world_lo, ms);
let w = msBandWeights(ms.origin_lo.w, length(local_p)); // vec3f(micro, meso, regional)

// Route active octave pair via data-indexed bank (0=micro, 1=meso, 2=regional):
let inCoarse = w.z > 0.001;
let expA = select(0u, 1u, inCoarse);
let expB = select(1u, 2u, inCoarse);
let blend = select(w.y / max(w.x + w.y, 1e-6), w.z / max(w.y + w.z, 1e-6), inCoarse);
let residual = evalExpertBlend840(expA, expB, blend, vec4f(uv, viewZ, viewW));
```

### With Homepage Brain (Per-Pixel Regime Routing)

Route 4–8 surface/lighting regimes (e.g., `0=dry_asphalt`, `1=wet_puddle`, `2=clearcoat_flake`, `3=overhead_ribbon`, `4=horizon_glow`) in a single uniform buffer with `+0.6%` divergence overhead:

```js
import { loadExpertBank } from './web/expert-bank.js'

const brainBank = await loadExpertBank(device, './dist/brain-5x840.int8.bin', {
  usage: 'uniform', // 16,800 B FP32 <= 27 KB
})
```

```wgsl
// Branchless per-pixel regime lookup + optional wet/dry boundary crossfade:
fn evalBrainResidual(regimeA: u32, regimeB: u32, wetnessBlend: f32, p: vec4f) -> vec3f {
  return evalExpertBlend840(regimeA, regimeB, wetnessBlend, p);
}
```

---

## 5. Live Headless Chrome WebGPU Verification

Verified on Apple Silicon (`metal-3`, Chrome WebGPU with hardware `timestamp-query`, `0` WebGL contexts, `0` WGSL/console/GPU errors):

| Bank | Packed INT8 | Decoded FP32 | Binding | JS ↔ WGSL `max_abs_err` (64 single + blended cases) |
| --- | ---: | ---: | --- | ---: |
| `5 × 840 B` | `4,200 B` | `16,800 B` (`<= 27 KB`) | `uniform` | **`1.79e-7`** (`< 1e-5`) |
| `6 × 1,104 B` | `6,624 B` | `26,496 B` (`<= 27 KB`) | `uniform` | **`1.79e-7`** (`< 1e-5`) |

- **1080p 4-way divergent regime dispatch (`5 × 840 B`, 2×2 quad divergence + 5th expert diagonal, 32 timed samples):**
  - Dense 1080p (`1920×1080`): `p50 = 3.133 ms`, `p95 = 3.165 ms`
  - 6px-tiled 1080p (`pitch = 6`): `p50 = 0.216 ms`, `p95 = 0.233 ms`
