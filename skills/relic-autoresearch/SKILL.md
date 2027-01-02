---
name: relic-autoresearch
description: "Run Relic copy-then-ablate Mode 1 + Mode 2 hill-climbs: lock ref_hi parity, bake/pack/verify rsp-v1 offline teachers (self-distill, astro-sim, physika, bloodshot, cycles, taichi, genesis, warp, sandboxed matduet) with relic-provenance-v1 receipts, sweep the 5-rung INT8 ladder (840–4,920 B), select the highest-quality 60 FPS winner, and capture 1080p60 Before/After Pulse proof."
---

# Relic Autoresearch (Mode 1 + Mode 2 Copy-Then-Ablate)

Build with `./build.sh` (requires Node, Pulse `capture relic`, `ffprobe`, WebGPU Chrome). Use `./relic` in checkout or `relic` in an initialized project.

## 1. Copy-Then-Ablate Hard Gates

### Material Standard (PBR + POM)
Apply to every scene ([material workflow](../../TECHNIQUES.md#materials-under-raking-light)): keep roughness, Fresnel, normals, first-hit visibility, and self-shadowing analytic in `base(p)`; fit only the smooth, expensive residual after `base(p)` holds up in motion. Normal maps alone do not qualify as POM. Use `// relic: hdr` before `fn base` for linear HDR (no upper clamp) and `// relic: tile-residual` when `base(p)` carries sharp detail so coarse tiling samples only the residual.

### Phase A — Verbatim `ref_hi` Lock (Never Re-Author By Eye)
Port upstream scenes 1-for-1 at real scale into WebGPU and lock before any training or ablation:
```sh
./relic eval --lock SOURCE COPY
./relic eval --parity ORIGINAL.f32 PORT.f32   # depth p99 <= 0.5%, silhouette IoU >= 0.995
```
Pin upstream commit/assets and seal disjoint `train`, `val`, and `heldout_*` (path/light/asset) splits. **Stop immediately if lock or geometry parity fails.**

### 4 Ordered Pre-Bake Gates (Must Pass Before Training)
1. **Ceiling & Mode:** `PSNR(teacher_tiled, ref_hi) >= 35 dB` (no dropped specular, HDR clamp, or energy damping `< 1.0`). If `< 35 dB`, fix the teacher or switch to **Mode 2 (`ref_super`)**.
2. **Representation:** Condition only on production geometry, live moving camera, real depth/normals, and animated UVs—never synthetic proxies or frozen screen-space `uv`.
3. **Economics:** Benchmark `analytic` vs `excised` vs random-weight smallest MLP first. Mode 1 requires `p95(MLP) < 0.8 * p95(replaced)`; otherwise ship analytic/tiled or enter **Mode 2**.
4. **Substitution:** Delete replaced ALU/samples from patched WGSL; stubbing the old function with a no-op must leave pixels unchanged.

### Hard Binary Gates (Any Failure = Score `0`)
1. **`0` WebGL contexts** end-to-end (pure WebGPU) and **bitwise Metal ↔ WebGPU `∞ dB` parity**.
2. **`0` hidden LUTs / uncompressed weights** (all neural state counted in declared INT8 bytes).
3. **Verified `ref_hi` lock** (`relic eval --lock` + `--parity`, depth `p99 <= 0.5%`, `IoU >= 0.995`) and **all 4 Pre-Bake Gates passed**.
4. **Isolated single-GPU timing (`climb.mjs` `isolated()` lock):** 600-frame moving capture, `p95 <= 16.67 ms` (soft hinge `14.0 ms`), discard contended runs; Mode 1 requires `matched_speedup > 1` over same-grid tiled teacher.
5. **Worst-defect gate `D <= 1.0`** (PSNR is diagnostic only):
   $$D = \max\!\left(\frac{\text{flip\_p99}}{0.15},\ \frac{\text{patch\_lpips}}{0.12},\ \frac{\text{highlight\_rel\_mse}}{0.05},\ \frac{\text{edge\_flip}}{0.12},\ \frac{\text{motion\_residual}}{0.025}\right)$$

## 2. `relic teacher` (`rsp-v1`) & Offline Simulators (Mode 2)

Every offline teacher communicates via an immutable, SHA-256-verified **`rsp-v1`** pack (`manifest.json`, `features.f32`, `base.f32`, `target.f32`, `importance.f32`, `splits.bin`, `ref_hi/`). See [docs/teachers.md](../../docs/teachers.md), [docs/techniques.md](../../docs/techniques.md), and the 10-trick simulation/hardware router in [docs/techniques/INDEX.md](../../docs/techniques/INDEX.md) (`./relic techniques`).
```sh
./relic teacher list [--json]
./relic teacher bake <spec.json> --out <pack_dir>
./relic teacher pack <artifact> --adapter <name> --out <pack_dir> [--base <base.f32|wgsl>]
./relic teacher inspect <pack_dir> [--json]
./relic teacher verify <pack_dir> [--json]
./relic teacher dispatch <spec.json> --host smarty [--out <pack_dir>]
```
- **Offline teachers:** `wgsl` (local Metal), `self-distill` (heavy/high-SPP or wide-MLP Relic WGSL/Metal teachers distilling down to `840–4,920 B` INT8 on Dummy & Smarty), `astro-sim` (MIT `bcjordan/astro-sim`: `EarthOrbitRecipe`, `KerrWavefrontTracer`, `HLLCSolver`, `ISMTurbulenceRecipe`/`adding_doubling_slab`, `blackbody_bt2020`, `FourierPSFPass`), `physika` (Metal `.vsim` fluid/cloth/MPM), `bloodshot` (MetalRT), `cycles` (Blender Metal), `taichi` / `genesis` / `warp` (`.npy`/`.f32`; run `genesis` and `taichi` in separate processes), and `matduet` / `diff-bpy` (**sandbox-gated:** `RELIC_MATDUET_SANDBOX=1` in a credential-free container).
- **Provenance honesty receipt:** Every `rsp-v1` manifest embeds `provenance` (`schema: "relic-provenance-v1"` with `teacher`, `recipe`, `seed`, `host`, `backend`, `sample_sha256`, `source_sha256`, `generated_at`), enforced by `relic teacher verify` and surfaced by `relic teacher inspect`.
- **Smarty M5 Pro dispatch:** Never run `ssh smarty`. Use `relic teacher dispatch --host smarty` (`environmentId: "78eeee5d-d941-4f0d-9d1c-8c43f8fef4e3"`) with Git sync (`Dummy <-> GitHub <-> Smarty`), then run `bake` + `verify` on Smarty.
- **Mode 2 (`ref_super`) discipline:** Keep `ref_hi` frozen; save solver settings, units, and alignment in `manifest.json`; verify zero split overlap via `relic teacher verify`; train directly on `ref_super` (annealing any `teacher_tiled` warm-start to `0`); score against `ref_hi` and `ref_super` separately.

## 3. 5-Rung INT8 Ablation Ladder & Ship Selection

1. **Single subsystem `S_i` (Phase B):** Rank heavy subsystems top-down; split analytic `base_i(p)` + smooth residual `teacher_i(p)` over `p ∈ [0,1]^4`. Benchmark excised (`base` only) and matched tiled teacher first.
2. **Full 5-rung INT8 ladder (Phase C):** Evaluate every mode across all 5 rungs with fixed budget and held-out splits using **Sobol/Halton coverage + residual importance sampling (`importance.f32`) + guarded Levenberg-Marquardt (LM) / QAT**:
   **`840 B (w=20) → 1,104 B (w=24) → 2,088 B (w=36) → 3,848 B (w=52) → 4,920 B (w=60)`**
   *(Add `8,160 B / w=80` only if `4,920 B` fails `D <= 1.0` or gains `>= 0.8 dB`.)*
   ```sh
   for B in 840 1104 2088 3848 4920; do
     ./relic autoresearch --target material --teacher teachers/S_i.wgsl \
       --budget $B --trials 24 --max-seconds 60 --out dist/S_i_b$B
   done
   ./relic bake --target light --min-psnr 42 --max-ms 0.5 --coarse-grid 6 --out dist/S_i_plan
   ```
   Verify every rung under `climb.mjs` `isolated()` single-GPU lock with Metal ↔ WebGPU `∞ dB` parity and `0` WebGL. A duplicate model across two caps counts as one model.
3. **Ship selection criterion:** Minimize held-out `L_q = Charb(log(1+HDR)) + 0.2(1-SSIM) + 0.1 L_temporal + λ E_spec` ranked by `J = L_q + 10·max(0, t_p95/14.0 - 1)^2 + 0.05·max(0, t_pass/(3·t_ALU) - 1)`. **Ship the highest visual quality candidate (lowest `D`/`L_q`) that holds 60 FPS (`p95 <= 16.67 ms`) and clears `D <= 1.0`.** Report the smallest rung within `D <= min(1, D_best + 0.05)` as optional compact knee and score frontiers by 3D hypervolume over `(log2(bytes), GPU_ms_p95, D)`. **Honestly report negative Mode 1 results** and ship the analytic/tiled baseline whenever it beats neural on speed or fidelity.

## 4. Engine Invariants, Empirical Bounds & Stacking (M5 Pro)

- **Architecture & packing:** Recurrent `16 -> w -> w -> w -> 4` MLP (`w % 4 == 0`); `w×w` body runs twice with sign-flipped FiLM on **`p.w`** (`t = ±(2*p.w - 1)`). `packed_bytes = w*(w+22)`; shared trunk `w*(w+16)` B (`w >= 52`); adapter `6*w` B (`312/360 B`). INT8 `round(128 + 160*x)`; reject Metal decode divergence `> 0.05 dB`. Use `unpack4x8unorm` + `2×2` stride; ban large inline weight arrays (`t_pass > 3·t_ALU` spill alarm).
- **Input packing:** Global continuous conditioning (time, sun, wetness) in **`p.w`**; coupled pairs in `(p.x, p.y)`; lift hard discontinuities into `base(p)` or `// --- residual ---`; bias signed outputs `0.5 + 0.5*v`.
- **Empirical sweet spots (M5 Pro):** `qat_start = 0.84–0.88`, `8k–14k` cosine steps (5% warmup), `lr = 0.0055–0.0065`, `residual_weight = 0.0` (max PSNR) or `0.4–0.8` (peaky lobes), `tail_weight = 0.0`, sampling `error-guided-r2` (localized peaks) or `error-guided-r3` (smooth global fields)—never `uniform`.

| Subsystem / Class | `base(p)` Split | `f` [L..R] | Knee (M5 Pro ms @ 1080p 6px) | Data Preset |
|---|---|---:|---|---|
| **Smooth light / SSGI / Inverse** | Direct diffuse + analytic visibility (`residualBase`) | **2** `[2..3]` | `3848 B` (0.31 ms) / `840 B` w/ base (0.094 ms) | `error-guided-r3` |
| **Fluid advection** (`sim`) | Mean drift + low-freq flow (`+0.5` bias) | **2** `[2..3]` | `4920–8160 B` (0.42–0.70 ms) | `qmc-boundary` → `r3` |
| **Clouds / Fire / SSS / Ocean** | Beer-Lambert single scatter / wrapped diffuse | **3** `[2..4]` | `2088–3848 B` (0.16–0.31 ms) | `residual-guided` → `r2/r3` |
| **Anisotropic BRDF / Normals** | Single-scatter Charlie/GGX or analytic height | **3–5** `[3..6]` | `2088–3848 B` (0.16–0.31 ms) | `residual-guided` → `r2` |
| **Micro-relief / Caustics / Portals** | Low-freq albedo/Snell/Schwarzschild + `exact_mask` | **5–6** `[4..7]` | `4920 B` (0.42 ms) + 1–4 exact cells | `qmc-boundary` / `residual` → `r2` |

- **Stacking, adapters & MoE expert banks:** Sum parallel residuals `base(p) + ΔA(p) + ΔB(p)` in FP32; fuse stacked `@compute` passes `<= 2.5 ms` total (`--emit tally,pulse`); train downstream B on INT8-decoded `A_q(p)`; test shared-trunk adapters (`--shared-trunk --rooms ...`) with shuffled-adapter negative control (`<= 0.02` regression). For multi-regime / multi-scale scenes, prefer homogeneous `K × 840 B` or `K × 1,104 B` (`<= 27 KB` FP32 uniform) expert banks via `bank.mjs` + `web/expert-bank.{js,wgsl}` indexed strictly as `BANK[expId * STRIDE]` (**NEVER** `switch`, which hits a `77.6×` divergence cliff vs `+0.6%`; see [docs/expert-banks.md](../../docs/expert-banks.md)). Single-property edit: `node teachers/edit-fit.mjs --from ... --set wetness=0.96 --out dist/clay-02` → `./relic verify --out dist/clay-02`.

## 5. Private Eval Hygiene & Visual Proof

- **Strict local-only eval hygiene:** Keep all private / third-party visual evals strictly inside `.scratch/eval-*/`. **Never commit or push unlicensed third-party code, shaders, or assets** to the repository.
- **Deterministic 1080p60 Before/After capture:** `autoresearch` runs Pulse (`winner` preset, 180 frames @ `1920×1080@60`, `webgl_contexts=0`; retry with `node capture.mjs RUN_DIR`). For scene evals, capture both frozen variants from loopback through one deterministic rig (`examples/cinema/capture.mjs <shot> NEW_DIR`, or `--climb CLIMB.json`):
```sh
pulse capture relic "$REF_URL" 360 --target landscape -o ref.mp4
pulse capture relic "$CAND_URL" 360 --target landscape -o winner.mp4
for m in ref winner; do pulse verify $m.mp4 --width 1920 --height 1080 --fps 60 --frames 360; done
ffmpeg -i ref.mp4 -i winner.mp4 -filter_complex 'vstack=inputs=2,pad=1920:2560:0:200' -c:v libx264 -crf 16 -pix_fmt yuv420p compare.mp4
```
**Every handoff must attach:** (1) synchronized 1080p60 top-bottom Before/After video (`ref_hi` top / candidate bottom, `webgl_contexts=0`), and (2) compact diff-stats table (`bytes`, `PSNR`, `SSIM`, `D`/FLIP, isolated `GPU p50/p95 ms`, `FPS`, speedup vs dense & same-grid tiled, motion state, device).
