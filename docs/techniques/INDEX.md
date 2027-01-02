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

Relic does not read, score or summarize what the harness writes. Any number or verdict comes from the files in `--out`.
