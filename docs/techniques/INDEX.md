# Relic Simulation & Hardware/Math Techniques Router

Native Blood CLI (zero JS/Node wrapper):

```sh
./relic techniques                         # list all 10 proven tricks
./relic techniques --class fluid           # filter by problem class
./relic techniques --preset cloth-hair-se3 # inspect starter preset + constituent tricks
./relic techniques f16 --json              # keyword search as machine-readable JSON
./relic techniques --list-presets          # list all 8 opinionated starter presets
./relic techniques --archs                 # list the 7 architecture ablations (registry only)
./relic techniques --arch film --json      # inspect one architecture ablation
```

Machine-traversable decision tree: [docs/techniques/index.json](index.json) · WGSL primitives: [web/sim-tricks.wgsl](../../web/sim-tricks.wgsl) · Native Blood catalog: [pkg/src/techniques.blood](../../pkg/src/techniques.blood) · Lighting & 7-pilot ledger: [docs/techniques.md](../techniques.md).

## Decision Tree by Problem Class

| Problem Class | Starter Preset | Hard Invariant Outside MLP | Budget (Bytes / M5 Pro ms) | Primary WGSL Symbols (`web/sim-tricks.wgsl`) | Skip When / Anti-Patterns |
| --- | --- | --- | --- | --- | --- |
| **Fluid / Smoke / Vortex** | `fluid-vortex` | `div(curl(Psi)) == 0` (`< 1e-5`) in `var<workgroup>` | `840–2,088 B` / `0.09–0.18 ms` | `simCurlPotential2D`, `simWorkgroupCurlVelocity`, `simDivergence2D` | Skip for compressible shocks. Never predict raw `(u, v)` without curl. |
| **Granular / Sand / MPM** | `granular-conserving` | `F_ij == -F_ji` (`\|sum(dh)\| < 1e-6`) | `840–2,088 B` / `0.10–0.20 ms` | `simAntisymmetricFlux`, `simConservativeFluxDivergence` | Skip for non-conserving mist. Never regress per-cell `dh` directly. |
| **Elastic / Soft-Body FEM** | `elastic-softbody` | `SO(2)/SO(3)` frame-indifference, symmetric `P*F^T` | `1,104–3,848 B` / `0.12–0.34 ms` | `simNeoHookeanEnergy2D`, `simElasticPK1_2D` | Skip for rigid/linear springs. Never regress raw stress tensor from `F`. |
| **Cloth / Hair / Fur** | `cloth-hair-se3` | `SE(3)` equivariance & inextensible Bishop frame | `840–2,088 B` / `0.09–0.19 ms` | `SimBishopFrame`, `simParallelTransportBishop`, `simDarbouxCurvature`, `simApplySE3Residual` | Skip for static rigid meshes. Never predict world-space offsets or use Frenet-Serret. |
| **Rigid / Fracture / Debris** | `rigid-fracture-hybrid` | Exact impulse, contact & topology in Blood WASM | `1,104–3,848 B` + `<= 12 KiB` WASM / `0.12–0.30 ms` | `simHybridStressYield`, `simDustEmissionRate` | Skip for non-colliding particles. Never put contact resolution in an MLP. |
| **Articulated / Periodic Loop** | `articulated-loop` | `simCyclicFiLMPhase(0) == simCyclicFiLMPhase(1)` | `312–1,104 B` / `0.06–0.14 ms` | `simCyclicFiLMPhase`, `simApplyCyclicFiLM` | Skip for one-shot transients. Never feed raw scalar `t in [0,1]` into FiLM. |
| **Multi-Scale Terrain / Glint** | `multi-scale-terrain` | TMU bilinear mip filtering + zero-branch biome fold | `840–2,088 B` + `4–16 KiB` `rgba8snorm` / `0.08–0.18 ms` | `simTmuMicroGridBias`, `simEvalTmuMicroGridW12`, `actFiner4`, `simFoldWeightRow4` | Skip for flat diffuse. Never use `switch(biomeId)` (`77.6x` divergence) or 8-octave mobile Fourier. |
| **Mobile TBDR / Fast Inference** | `mobile-tmu-f16` | `0.000 dB` binary16 decode + `var<storage, read>` stride | `360–840 B` + `4 KiB` `rgba8snorm` / `0.05–0.11 ms` | `simEvalTmuMicroGridW12`, `simDecodeRelicOffset128Vec4`, `actFiner4` | Never use `dot4I8Packed` or inner-loop `unpack4x8*` on Metal, or `array<vec4<f16>>` in `var<uniform>`. |

## All 10 Proven Tricks (`file:symbol`)

1. **Curl-Potential Workgroup Fluid** (`curl-potential-fluid`) — `web/sim-tricks.wgsl:simWorkgroupCurlVelocity`
2. **Conservative Antisymmetric Flux** (`conservative-flux`) — `web/sim-tricks.wgsl:simAntisymmetricFlux`
3. **Scalar-Potential Elastic FEM PK1** (`scalar-potential-fem`) — `web/sim-tricks.wgsl:simElasticPK1_2D`
4. **SE(3) Bishop / Darboux Cloth & Hair Frame** (`se3-bishop-darboux`) — `web/sim-tricks.wgsl:simParallelTransportBishop`
5. **Hybrid Blood WASM + INT8 Stress/Dust** (`hybrid-wasm-int8-fracture`) — `web/sim-tricks.wgsl:simHybridStressYield`
6. **Cyclic-FiLM Phase Conditioning** (`cyclic-film-phase`) — `web/sim-tricks.wgsl:simCyclicFiLMPhase`
7. **TMU `rgba8snorm` `w=12` Micro-Grid Decoder** (`tmu-rgba8snorm-microgrid`) — `web/sim-tricks.wgsl:simEvalTmuMicroGridW12`
8. **`shader-f16` Storage Weights & Metal Anti-Pattern Guard** (`shader-f16-storage-weights`) — `web/sim-tricks.wgsl:simDecodeRelicOffset128Vec4` / `web/f16-weights.js:uploadRelicWeights`
9. **FINER & SIREN Periodic Activations** (`finer-siren-activations`) — `web/sim-tricks.wgsl:actFiner` / `actSiren`
10. **Folded Low-Rank Delta Adapter** (`folded-low-rank-delta`) — `web/sim-tricks.wgsl:simFoldWeightRow4` / `simFoldedLowRankDelta4`

## Architecture ablations (`relic h2h arch`)

Seven candidate architectures are registered in [pkg/src/architectures.blood](../../pkg/src/architectures.blood): `hashgrid`, `atrous`, `convgru`, `curl`, `tilemoe`, `film`, `threert`. The registry names them and records no scores.

```sh
./relic techniques --archs                                    # list them
./relic h2h arch --model hashgrid --out dist/arch/hashgrid    # CPU run
./relic h2h arch --model film --out dist/arch/film --gpu --gpu-cleared   # GPU run
```

`relic h2h arch` launches `node research/architectures/run.mjs --model <id> --out <dir> [--gpu]`. That harness lives on a separate branch. If `research/architectures/run.mjs` is absent, the command exits 1 and says so. Model, out-directory and GPU-clearance mistakes exit 2. A harness that fails (including missing assets, which the harness checks) exits 1 with its own message above Relic's. `--gpu` needs `--gpu-cleared`, the same rule as the other h2h GPU runs.

`relic h2h arch --model` does not read, score or summarize what the harness writes. Any number or verdict comes from the files in `--out`.

### Pareto analysis (`relic h2h arch --pareto`)

```sh
./relic h2h arch --pareto                                   # default reports, --pick auto, --budget-ms 16.67
./relic h2h arch --pareto --timings timings.json --pick smallest --out dist/arch
```

Reads finished CPU reports and prints `PARETO_OPTIMAL` or `DOMINATED by <witness>` for every architecture, then writes `<out>/pareto.json` (default `dist/arch`, deterministic, no timestamps). It never trains, renders or starts a GPU. Reports live at `results/architectures/cpu/<id>.json` (override with `--reports DIR`):

| id | source |
|---|---|
| hashgrid, tilemoe | `result.json` from cb90b56 |
| atrous | `result.json` from e1ed1bf |
| convgru | `still.json` from 8b805b9 (temporal.json is not a still-image score) |
| curl | `image-metrics.json` from b786c9b (flow-metrics.json is transport, not image quality) |
| film, threert | harness 482278b CPU run, `result.json` |

All seven share one dataset hash, seed, and eight held-out scene IDs. Reports that disagree with the plurality dataset are rejected as unmatched. A tie with no plurality exits 2 until `--dataset HASH` names the matched set. This scores 32×32 still-image denoising only, not temporal stability, transport accuracy or frame pacing.

**Objectives.** Maximize PSNR and SSIM. Minimize LPIPS, weight bytes, mobile p95 and desktop p95. A dominates B when A is at least as good on every dimension and strictly better on one. Comparison is exact IEEE-754 on the serialized values, with no tolerance and no weighting. Equal vectors do not dominate each other: both stay optimal and are listed as an exact tie. A PSNR of `"Infinity"` (exact match) is valid and ranks best.

**Proof tiers.** Each tier ranks only architectures that have every dimension it uses. A dominated verdict in one tier says nothing in another, because a slower model can be undominated once speed counts.

| tier | dimensions | proof |
|---|---|---|
| `quality-size` | PSNR, SSIM, LPIPS, bytes | provisional: CPU quality and size, timing unverified |
| `mobile` | + mobile p95 | verified mobile timing |
| `desktop` | + desktop p95 | verified desktop timing |
| `mobile+desktop` | + both | both verified |

Architectures outside a tier print `NOT_COMPARABLE` with the missing input. An empty tier says so. Missing timing is `null`, never zero, and never borrowed from another class.

**Timings.** `--timings FILE` is `relic-arch-timings-v1`: `{"schema":"relic-arch-timings-v1","timings":[{"model","class":"mobile"|"desktop","device","weightsSha256","gpu":<harness gpu block>}]}`. A record counts only when it names the measured hardware, carries the report's weights hash, and its harness block is `accepted` with three runs of 200 positive timestamps, `webgl` 0, `cv` at most 0.1, `maxAbs` within tolerance and `p95Ms` equal to the 95th percentile of the runs. Synthetic, estimated or simulated records, duplicate model/class pairs, non-positive or non-numeric values, and unknown classes are rejected and listed under `timingProblems`. A `gpu` block inside a CPU report has no device class, so it is ignored.

**Quality order** (best first, fully deterministic): PSNR high, SSIM high, LPIPS low, then bytes low, mobile p95 low, desktop p95 low (unknown sorts last), then id ascending. The first three are the quality ranking. The rest break exact ties. The best architecture in this order is always nondominated in its tier.

**Picks.**

| `--pick` | selects | proof warnings |
|---|---|---|
| `auto` (default) | best quality among mobile-tier frontier members with mobile p95 <= `--budget-ms` (inclusive, default 16.67) | none needed. `null` when no verified mobile p95 is in budget |
| `smallest` | fewest weight bytes over all valid reports, ties by quality order | yes |
| `desktop-max` | best quality over all valid reports, ignoring the mobile budget | yes |
| `<id>` | that architecture | yes |

Overrides print `WARNING` lines (`NO_MOBILE_PROOF`, `OVER_BUDGET`, `NO_DESKTOP_PROOF`, `DOMINATED`, `PROVISIONAL_ONLY`) and never block the pick. `pareto.json` `mobileDefault` is always the `auto` result, so it does not change with `--pick`. `provisionalLead` is the best quality/size frontier member and is not a mobile pick. Exit codes: 0 complete, 1 I/O failure, 2 bad arguments, 3 a registered architecture has no valid CPU report (output is still written).
