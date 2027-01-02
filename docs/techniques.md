# Neural Lighting & Simulation Techniques (`840–4,920 B` INT8)

Relic distills expensive offline light transport and physics teachers (`rsp-v1` packs) into tiny **840–4,920 B INT8** residual networks that execute in sub-millisecond Metal and WebGPU shaders. Every technique follows one core law: **keep geometry, visibility, conservation, and low-order physics analytic; spend neural bytes strictly on the smooth, high-order residual**.

See also [TECHNIQUES.md](../TECHNIQUES.md) for scene-level parity discipline, [docs/teachers.md](teachers.md) for the `relic teacher` CLI and `rsp-v1` contract, [docs/multiscale.md](multiscale.md) for blending Techniques #1–#6 across `1 mm → 100+ km` via `web/multiscale.js` and `web/multiscale.wgsl`, [docs/expert-banks.md](expert-banks.md) for homogeneous data-indexed MoE expert banks (`K × 840 B` / `K × 1,104 B`, strictly `BANK[expId * STRIDE]`, **NEVER** `switch`), and [docs/mobile-perf.md](mobile-perf.md) for the `390×844 @ dpr=3` mobile speedup core, `shader-f16` weights, single-pass 4-mip downsampler, `rgba8snorm` TMU micro-grids, and FINER/SIREN activations.

---

## 1. Shared Budget Ladder, Training Handshake & 5-Rung Ablation Gate

### Budget Ladder

Relic evaluates every candidate across five packed INT8 weight rungs (matching `eval.mjs`):

| Rung | Packed INT8 Bytes | Typical Role |
| --- | ---: | --- |
| `p840` | `840 B` | Compact BRDF residual, iterative solver correction step |
| `p1104` | `1,104 B` | Refractive caustic residual, single-lobe microfacet correction |
| `p2088` | `2,088 B` | Band-limited glint + POM grazing residual, medium-complexity BRDF |
| `p3848` | `3,848 B` | Shared-trunk + per-zone FiLM GI residual, default screen light field |
| `p4920` | `4,920 B` | High-frequency material/sim residual, subspace whitewater secondary motion |

### `rsp-v1` Sobol / Importance / LM Handshake

1. **Low-discrepancy domain coverage (`features.f32`):** Teachers sample the input domain with seeded Sobol/Halton sequences so stratified coverage is deterministic and gap-free.
2. **Residual importance weighting (`importance.f32`):** Each sample carries a non-negative weight proportional to `||target - base||_2 + floor` (mean-normalized to 1.0), concentrating capacity on penumbra boundaries, caustic cusps, grazing slopes, and high-vorticity zones instead of flat regions.
3. **Second-order / QAT optimization handshake:** Small networks (`<= 4,920 B`) fit cleanly with **Levenberg-Marquardt (LM)** (or Adam warm-start followed by LM / quantized-aware INT8 rounding in the final third), minimizing importance-weighted residual loss `sum_i w_i * ||f_theta(x_i) - (target_i - base_i)||^2` over `split == 0` (`train`), selecting hyperparameters on `split == 1` (`val`), and certifying strictly on `split in {2, 3, 4}` (`heldout_*`).

### 5-Rung Ablation Gate

No neural shader ships unless it clears all five rungs of the ablation gate:

1. **Rung 1 — Excised (`base` only):** Measure the analytic baseline alone against `ref_hi`. If the analytic base already meets quality, ship 0 neural bytes.
2. **Rung 2 — Classical Control (Linear / LUT / Tiled Teacher):** Compare against a fitted linear filter, small LUT, or coarse-grid analytic teacher at equal byte/time budget. Neural must beat or Pareto-dominate the plain control.
3. **Rung 3 — Budget Ladder (`840 → 4,920 B`):** Sweep packed INT8 rungs on `train`/`val` and plot the quality-vs-bytes and quality-vs-GPU-ms Pareto frontier.
4. **Rung 4 — Held-Out Generalization (`heldout_path`, `heldout_light`, `heldout_asset`):** Verify zero split-key overlap via `relic teacher verify` and check worst-defect metrics (`flip_p99 <= 0.15`, `patch_lpips <= 0.12`, `highlight_rel_mse <= 0.05`, `edge_flip <= 0.12`, `motion_residual <= 0.025`).
5. **Rung 5 — Live Backend Parity & Frame Pacing:** Verify bitwise Metal ↔ Chrome WebGPU agreement (`∞ dB` on raw outputs, `webgl === 0`) and report `p50` / `p95` GPU ms over `>= 600` timed frames with motion running.

---

## 2. The Six Neural Lighting & Simulation Techniques

### Technique 1: Hybrid Analytic-Microfacet + Residual BRDF

- **INT8 Budget:** `840–1,600 B`
- **Primary Teachers:** `cycles`, `bloodshot`, `matduet` (sandboxed), `wgsl` (`teachers/material.wgsl`)
- **Analytic Base:** Energy-conserving GGX / Beckmann microfacet specular lobe + Lambert/Burley diffuse base + Schlick Fresnel.
- **Learned Residual:** Multi-scattering energy recovery, subtle anisotropic fiber/sheen lobes, subsurface chroma bleed, and clearcoat inter-reflection not captured by single-scatter GGX.
- **Coordinate Parameterization:** **Rusinkiewicz coordinates** $(\theta_h, \theta_d, \phi_d)$ (half-vector elevation, difference-vector elevation, azimuthal twist), optionally augmented with normalized roughness $\alpha$ and spatial UV/wetness. Rusinkiewicz space aligns the specular peak with $\theta_h = 0$, making the residual smooth and compressible to `< 1.6 KiB`.
- **Ablation Focus:** Compare against dual-lobe GGX + fitted multi-scatter LUT (Rung 2); certify on `heldout_light` grazing angles (`highlight_rel_mse <= 0.05`).

### Technique 2: Shared-Trunk + Per-Zone FiLM Incident Radiance / GI Residual

- **INT8 Budget:** `2,400–4,200 B` (shared trunk ~`3,536 B` + `312–360 B` per-zone FiLM adapter)
- **Primary Teachers:** `bloodshot`, `cycles`, `wgsl` (`teachers/light.wgsl`, `rooms/*.json`)
- **Analytic Base:** Direct sun/key visibility (exact geometry silhouettes or analytic sphere/box occluder strips) + hemisphere sky ambient weighted by projected solid angle.
- **Learned Residual:** Soft penumbra corrections, multi-bounce colored indirect illumination, and inter-object bleed.
- **Coordinate Parameterization:** Normalized world/receiver position + sun/time phase `(x, y, z, w)` with shared Fourier stem + recurrent body modulated by per-zone **FiLM** $(\gamma, \beta)$ vectors. Evaluated on a **6 px coarse tile grid** (`321 × 181` at 1080p) and reconstructed with **depth/normal-aware bilateral upsampling** so hard geometric edges never blur.
- **Ablation Focus:** Compare against equal-spacing coarse-grid teacher (`matched_speedup`) and per-room independent models; certify on `heldout_path` moving views and `heldout_light` sweeps.

### Technique 3: Iterative-Solver Surrogate / Residual Step

- **INT8 Budget:** `240–1,400 B`
- **Primary Teachers:** `physika` (`.vsim`), `warp`, `taichi`, `wgsl` (`teachers/sim.wgsl`)
- **Analytic Base:** Low-iteration Jacobi / Gauss-Seidel pressure projection, semi-Lagrangian advection, or 1–2 XPBD constraint passes.
- **Learned Residual:** High-frequency vorticity confinement, divergence-free pressure correction, or multi-step midpoint integration residual `u_{t+1} - u_base`.
- **Coordinate Parameterization:** Local stencil invariants (divergence, curl magnitude, signed boundary distance, local velocity normalized by CFL scale) so the residual is translation- and rotation-consistent across domains.
- **Ablation Focus:** Compare 1-step numerical + neural residual against 8–16 Jacobi iterations (Rung 2); certify stability over long rollouts (`heldout_path`) by checking divergence drift and energy conservation from identical incoming states.

### Technique 4: Analytic Refractive Envelope + Neural Caustic & Dispersion Residual

- **INT8 Budget:** `1,100–2,200 B`
- **Primary Teachers:** `bloodshot`, `cycles`, `vgpu-prism` / `r3v`
- **Analytic Base:** Exact Snell refraction direction, Schlick Fresnel reflection/transmission split, Beer-Lambert depth absorption $\exp(-\sigma_a d)$, and thin-prism RGB Cauchy dispersion envelope.
- **Learned Residual:** Focused caustic intensity envelopes on receiver surfaces, multi-bounce internal reflection tint, and spectral chromatic fringes beyond 3-tap RGB Cauchy.
- **Coordinate Parameterization:** Receiver surface coordinates + incident light angle + interface curvature/depth `(u, v, \theta_i, \kappa, d)` in local caustic-sheet coordinates.
- **Ablation Focus:** Compare against analytic Fresnel + Beer-Lambert (Rung 1) and coarse photon-map LUT (Rung 2); certify caustic peak sharpness and absence of temporal shimmer (`motion_residual <= 0.025`) on `heldout_path` and `heldout_light`.

### Technique 5: Band-Limited Microfacet Glint & POM Grazing Residual

- **INT8 Budget:** `1,400–2,800 B`
- **Primary Teachers:** `cycles`, `bloodshot`, `wgsl` (`teachers/relief.blood`, `examples/relief/`)
- **Analytic Base:** Filtered height-field parallax occlusion mapping (POM) with explicit pixel-footprint clamping + macro-normal GGX specular.
- **Learned Residual:** Sub-pixel microfacet glint sparkle density (band-limited by pixel footprint $\sigma_p$) and grazing-angle self-shadowing / horizon-occlusion correction where bounded POM ray marches truncate.
- **Coordinate Parameterization:** Local surface UV, view polar/azimuth in tangent frame, light half-vector, and log-footprint scale `(u, v, \theta_v, \phi_v, \theta_h, \log_2 \sigma_p)`.
- **Ablation Focus:** Check seamless tiling across periodic borders, grazing-angle light reversal, and phone-vs-desktop footprint transitions (mip fade-out to zero residual at far distance).

### Technique 6: Subspace Latent Secondary-Motion / Whitewater Residual

- **INT8 Budget:** `1,800–4,600 B`
- **Primary Teachers:** `physika` (`.vsim`), `taichi`, `genesis`, `JONSWAP FFT`
- **Analytic Base:** JONSWAP FFT gravity-wave heightfield + analytic wave-slope normals + simple crest-compression foam mask (or coarse rigid/cloth skeleton).
- **Learned Residual:** Breaking-crest whitewater foam density/decay, spray/mist advection bias, and high-frequency secondary cloth/foliage wrinkle displacements conditioned on a low-dimensional subspace latent code.
- **Coordinate Parameterization:** Compact PCA / POD subspace latent state $z \in \mathbb{R}^{4..8}$ (driving wind/wake/rig state) + local crest Jacobian, phase, and age `(x, y, J_{crest}, \phi, z_{latent})`.
- **Ablation Focus:** Compare against fitted linear foam denoiser (`216 B` baseline in `TECHNIQUES.md`) and pure JONSWAP crest threshold; verify foam stays attached to advected water on pause and sustains 60 FPS with moving water (`p95` budget).

---

## 3. Quick Summary Matrix

| # | Technique | Budget (INT8) | Analytic Base | Neural Residual | Key Coordinates | Primary Teacher(s) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Hybrid Microfacet + Residual BRDF | `840–1,600 B` | GGX + Lambert + Fresnel | Multi-scatter, sheen, subsurface | Rusinkiewicz $(\theta_h, \theta_d, \phi_d)$ | Cycles, Bloodshot, MatDuet |
| 2 | Shared-Trunk + FiLM GI Residual | `2,400–4,200 B` | Direct visibility + sky | Soft penumbra + colored bounce | `(x,y,z,w)` + 6px tile + bilateral | Bloodshot, Cycles, WGSL |
| 3 | Iterative-Solver Residual Step | `240–1,400 B` | 1–2 Jacobi / XPBD steps | Pressure/vorticity correction | Local stencil invariants | Physika `.vsim`, Warp, Taichi |
| 4 | Refractive Envelope + Caustic Residual | `1,100–2,200 B` | Snell + Fresnel + Beer-Lambert | Caustic focus + spectral fringes | Receiver + curvature + depth | Bloodshot, Cycles, vgpu-prism |
| 5 | Microfacet Glint & POM Grazing Residual | `1,400–2,800 B` | Clamped POM + macro GGX | Band-limited glint + horizon AO | Tangent frame + $\log_2 \sigma_p$ | Cycles, Bloodshot, WGSL |
| 6 | Subspace Secondary-Motion / Whitewater | `1,800–4,600 B` | JONSWAP FFT / coarse rig | Foam transport + fine wrinkles | Subspace latent + crest Jacobian | Physika `.vsim`, Taichi, Genesis |
| 7 | High Pass Automotive & Wet-Road Residual *(Pilot #7, combines #1 & #5)* | `840–2,800 B` | Single-lobe GGX + flat Fresnel + smooth asphalt | Dual-lobe clearcoat, `0.6 mm` flake glint, paint flop, local probe bounce, overhead light ribbon, 97% puddle flatness | `(nv, theta_h, phi_d, wetness/lod)` | `teachers/pilots/07-highpass-automotive.wgsl` (Slop City, `asphalt`, `the-relay`, `maverick`) |

---

## 4. Verified Smarty M5 Pro 7-Pilot Benchmark Ledger (`2027-01-01`)

Executed sequentially under isolated single-GPU timing on **Smarty (`Apple M5 Pro`, 20 GPU cores, Metal 4 + Chrome 159 WebGPU)** across all 5 INT8 rungs (`840 → 1,104 → 2,088 → 3,848 → 4,920 B`, **35/35 rungs**). All 35 rungs achieved **bit-exact `∞ dB` Metal ↔ WebGPU parity**, **`0` WebGL contexts**, and **`0` console errors**.

| Pilot | Mode 1 Winner (Compact) | Mode 2 Winner (Quality Knee) | Held-out PSNR / SSIM (M1 → M2) | WebGPU Dense → Neural (M1 / M2) | Speedup Dense / Same-Grid (M1 \| M2) | Parity / WebGL |
| --- | --- | --- | --- | --- | --- | --- |
| **01-hybrid-brdf** | **840 B** (`w=20`) | **3,848 B** (`w=52`) | 53.09 dB / 0.9964 → **55.56 dB / 0.9980** | 1.028 → **0.104 ms** / 0.689 → 0.346 ms | **9.87×** / 0.86× \| 1.99× / 0.28× | ∞ dB / 0 |
| **02-film-gi-radiance** | **840 B** (`w=20`) | **3,848 B** (`w=52`) | 28.20 dB / 0.8155 → **30.68 dB / 0.8729** | 9.074 → **0.092 ms** / 8.085 → 0.337 ms | **98.42×** / **3.74×** \| 24.01× / **1.02×** | ∞ dB / 0 |
| **03-solver-surrogate** | **1,104 B** (`w=24`) | **4,920 B** (`w=60`) | 51.10 dB / 0.9996 → **53.87 dB / 0.9997** | 0.948 → **0.160 ms** / 0.466 → 0.465 ms | **5.94×** / 0.67× \| 1.00× / 0.23× | ∞ dB / 0 |
| **04-caustic-dispersion** | **1,104 B** (`w=24`) | **2,088 B** (`w=36`) *(4,920 B: 45.69 dB)* | 38.80 dB / 0.9634 → **42.32 dB / 0.9865** | 5.160 → **0.132 ms** / 3.340 → **0.173 ms** | **39.23×** / **1.68×** \| **19.27×** / 0.86× | ∞ dB / 0 |
| **05-glint-pom-grazing** | **840 B** (`w=20`) | **2,088 B** (`w=36`) *(3,848 B SSIM: 0.7235)* | 32.08 dB / 0.6856 → **32.57 dB / 0.7129** | 21.320 → **0.093 ms** / 20.371 → **0.168 ms** | **229.99×** / **8.73×** \| **121.03×** / **4.82×** | ∞ dB / 0 |
| **06-subspace-secondary** | **1,104 B** (`w=24`) | **3,848 B** (`w=52`) *(4,920 B: 31.71 dB)* | 27.62 dB / 0.9290 → **30.60 dB / 0.9642** | 0.481 → **0.097 ms** / 0.481 → 0.337 ms | **4.97×** / 0.82× \| 1.43× / 0.28× | ∞ dB / 0 |
| **07-highpass-automotive** | **1,104 B** (`w=24`) | **3,848 B** (`w=52`) | 30.59 dB / 0.7478 → **30.98 dB / 0.7503** | 1.801 → **0.111 ms** / 1.028 → 0.338 ms | **16.16×** / 0.79× \| 3.04× / 0.29× | ∞ dB / 0 |

---

## 5. Mobile Perf, `shader-f16`, 4-Mip Downsampler, TMU Micro-Grid & FINER/SIREN

On `390×844 @ dpr=3` phones (`2.96M` uncapped pixels), Relic's shared mobile core ([docs/mobile-perf.md](mobile-perf.md)) keeps 3D WebGPU frame time in budget while leaving HTML/HUD at crisp native `3×` Retina:

- **Mobile Pixel Budget & Adaptive Scale (`web/mobile-perf.js`):** Caps internal 3D canvas DPR to `0.85–1.0` (`<= 420k` px, a `6–9×` pixel-fill cut), sets `sampleCount: 1` and `stepScale: 0.55`, and adds smooth hysteresis dynamic resolution (`createAdaptiveScale`), paired with the `< 0.15 ms` EASU+RCAS sharpener (`web/upscale.wgsl`).
- **Pre-Decoded `shader-f16` Weights (`web/f16-weights.js`):** Encodes Relic offset-128 `/ 160.0` INT8 weights to IEEE-754 `array<vec4<f16>>` (`~2.1×` faster MLP inference, `0.000 dB` drop) with automatic `f32` fallback.
- **Single-Pass 4-Mip Compute Downsampler (`web/mip-downsample.wgsl`):** Writes `mip+1..mip+4` in one `16×16` workgroup dispatch using `var<workgroup> tile: array<vec4f, 64>`, eliminating `3×` TBDR tile load/stores on Apple mobile GPUs.
- **Hardware-TMU `rgba8snorm` Micro-Grid & FINER/SIREN:** Offloads spatial positional encoding to hardware bilinear `rgba8snorm` texture fetches and uses periodic SIREN / FINER ($\sin(\omega_0(|z|+1)z)$) activations to capture high-frequency caustics and glints within `840–4,920 B`.
- **Zero-Intrusion Profiler (`scripts/mobile-profile.mjs`):** Measures drained GPU frame time (`device.queue.onSubmittedWorkDone()`), canvas pixel dimensions, `webgl_contexts`, and errors across all showcases at `390×844 @ dpr=3`.
