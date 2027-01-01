---
name: relic-autoresearch
description: "Develop Relic PBR materials with self-shadowed parallax occlusion mapping, fit and minimize INT8 neural shaders, compare bounded searches, and review each winner’s Pulse movie."
---

# Relic autoresearch

Build with `./build.sh` in the checkout. Put Node, Pulse with `capture relic`, ffprobe, and WebGPU-capable Chrome on the capture machine. Use `./relic` here or the installed `relic` command in an initialized project.

## Required for every scene climb and evaluation

1. **Freeze the copied base before changing it.** Pin the source revision and assets. Use the original WebGPU implementation or a verified 1-for-1 WebGPU port as `ref_hi`. Record the build, simulation inputs, seed, timestep, camera and lighting path, resolution, device and reference frames. Require zero WebGL contexts and the Phase A depth and silhouette checks. If the source is unavailable for reuse or parity fails, report the blocker and stop. A recreated scene cannot stand in for the original.
2. **Remove one subsystem at a time.** Replay the same inputs for the intact reference, the excised version, the analytic or tiled baseline and every INT8 candidate. Run **840 → 1,104 → 2,088 → 3,848 → 4,920 B** for each evaluated mode. Keep the training budget and held-out sequence fixed. Save requested budgets and actual encoded bytes separately. A repeated model at two budget caps counts as one model.
3. **Use Mode 2 when real-time work limits fidelity.** Keep `ref_hi` frozen. Generate aligned offline targets from the same initial conditions and forcing. Use MPM/FEM for deformable solids and contact, FLIP for liquids, or high-samples-per-pixel path tracing for lighting. Save solver settings, sample counts, units and frame alignment with `ref_super`. Train the residual or super-resolution field using only inputs available at runtime. Hold out whole trajectories or lighting paths. Score against both references separately.
4. **Keep a comparable record even when the network loses.** For each variant record the source revision, changed subsystem, mode, target, actual bytes, held-out frame PSNR and SSIM, GPU p50/p95 ms, frame count, WebGL context count and failures. Measure moving scenes on the same device outside capture. Attach a synchronized top-bottom movie with `ref_hi` above the selected candidate. If none passes, show the best failed candidate and label the failure. Missing rungs, measurements or video make the evaluation incomplete. Promotion is a separate decision.

## Set the material standard before fitting

“I want everything to look like PBR Materials with hyperrealistic Parallax Occlusion Mapping”

Apply this to every scene and include it in each look-development brief. Follow the [material workflow](../../TECHNIQUES.md#materials-under-raking-light). Name the surface, its physical depth and the camera angle that exposes it. Keep roughness, Fresnel response, normals, first-hit visibility and self-shadowing consistent in the analytic reference. Fit the expensive residual only after that reference holds up in motion.

Compare the same close and grazing views with relief off and on, then move the light and camera independently. Report which surfaces use traced depth, real geometry or filtered subpixel detail, plus frame cost and any visible failure. A normal map alone does not qualify as POM.

## Every completed hill climb records its winner

```sh
./relic autoresearch --target light --budget 1024 --trials 2 --max-seconds 5 --out dist/light
```

The command saves the certified bundle and `autoresearch.json`, then runs Pulse once, including when the baseline wins. Each budget in a sweep gets its own movie. Do not repeat a successful field capture. The separate paired scene movie below is still required. Capture runs outside the search time limit and needs no `--emit` flag.

Relic uses Pulse’s `winner` preset from `~/dev/pulse/launch/relic/capture.mjs`. For another checkout set `PULSE_RELIC_CAPTURE` to that script’s absolute path. Pulse owns the preset in `launch/relic/MANIFEST.yaml` and writes `capture.json` alongside the movie. Relic checks the movie’s SHA-256 against this receipt. CLI-only installations without the default script use `pulse capture relic` directly and produce the movie without the preset receipt. A failed or explicitly configured missing preset stops the command.

Review the printed `capture-*/relic.mp4` under the output directory. Pulse records 180 silent frames at 1920×1080 and 60 fps with zero WebGL contexts. The viewer evaluates the saved INT8 shader at every pixel while Blood sweeps its last two inputs on Pulse’s fixed clock. This shows the fitted field in isolation. It does not reconstruct a host scene or replace the quality metrics.

A capture failure exits nonzero and preserves the bundle. Fix the reported dependency or device problem and retry just the recording from the checkout with `node capture.mjs dist/light` (use the actual run directory). Each attempt writes to a fresh directory. Use the path from the successful receipt, since older movies may belong to earlier winners.

## Reserve views before fitting

Freeze the reference, camera, light paths, exposure, byte budget and timing gate first. Hold out complete views and trajectories, including grazing reflections. A different point seed alone still leaks a fixed image grid. Mine errors on training samples only. Rank trials on validation, check decoded parity separately, then certify the frozen winner. Read the split coordinates in `autoresearch.json`. Winner and gain are validation results. Report final error from `certificate.json` separately. The older benchmark tables below used the selection set for scoring and are search hints only.

If a certificate changes the next edit, retire those views for final evaluation. The CLI's deterministic split repeats across invocations. Keep an independent scene-level camera and lighting sequence sealed across edits. Check linear highlight energy, motion and frame cost there before promotion. A field certificate alone cannot establish scene parity or speed.

## Edit one material property, then refit

From the checkout root, start with the single tire impression in wet clay. Review the first movie and validation residual before deciding which control to change.

```sh
node teachers/edit-fit.mjs --out dist/clay-01
node teachers/edit-fit.mjs --from dist/clay-01/teacher.wgsl --set wetness=0.96 --out dist/clay-02
./relic verify --out dist/clay-02
```

Each fresh directory keeps the editable teacher and edit arguments beside the fit. Use `--set pigment=0.35` for a separate color edit. Keep the track coordinates, light and eye fixed for comparisons. Here xy spans the tread, z sweeps the light and w sweeps the eye. Keep sharp tread edges and the wet specular lobe in `base`. The network replaces only the 96-sample scattering integral. If a highlight moves incorrectly, correct the analytic surface before spending more bytes. For broad color errors, edit the scattering teacher and refit. Compare each fit against its own edited reference. A change in art direction invalidates a cross-revision PSNR ranking.

For standalone HDR searches, add `// relic: tile-residual` beside `// relic: hdr` when the base contains sharp detail. This samples the residual on the coarse grid and restores the analytic base at each output pixel. The planned path keeps its existing full-color schedule. Compare `browser.frame_psnr` with `browser.dense_psnr` after replay. If both the tiled teacher and the fit lose highlights, repair the sampling schedule first. Judge speed against the same-grid teacher using `browser.matched_speedup`. A value below one means the teacher is faster. Do not claim a speed win based on the dense comparison alone.

This procedural material exercise does not measure tire dynamics or recover a real scene. Repeat final evaluation on the actual host geometry. On HDR fields check for preserved values above one before display mapping, and use a fixed reference white when comparing errors.

## Start from what the climbs showed

Read from the reports under `.scratch/` on 2027-01-01. Nothing was re-run. The folders are untracked, so recheck a number while its report exists. None of these runs computed the defect gate `D`, so none passed the full ship gate below.

1. **Time the tiled teacher first, and ship it if it wins.** Network rungs lost to it on speed and fidelity in Fissure, Corsavento and foam Mode 1. Wet clay's tiled teacher was also faster. A comparison against the dense teacher alone hides this.
2. **Keep the sharp lobe analytic and fit only the broad scattering.** With `// relic: tile-residual`, wet clay reached 53.0 dB (field) and 52.0 dB (browser frame) at 2,088 B.
3. **Check the rendered frame, not only the field.** The same wet-clay fit without `tile-residual` scored 53.0 dB on the field and 23.8 dB on the frame. Its tiled teacher also scored 23.9 dB, so the sampling schedule was at fault.
4. **Fit a linear baseline before training a network.** On foam denoising, a 216 B linear filter matched the INT8 networks up to 4,704 B. A float width-64 network tied too (24.22 against 24.24 dB), so change the features or filter structure before adding bytes.
5. **Use 2,088 B as a comparison point within the full ladder.** In Fissure, Corsavento and foam, larger rungs bought little or nothing on screen.
6. **Report FPS with its percentile and motion state.** Give p50 and p95, paused or moving, machine and load.

| Run | Headline figure and what it means | What beat or limits it |
| --- | --- | --- |
| Fissure, `eval-fissure/metrics_summary.json` | 3,848 B: 171.8 FPS is **p50** (5.82 ms). p95 is 7.07 ms, or 141 FPS. 72.5 dB against the dense teacher | Tiled teacher: 4.12 ms p50, 83.3 dB. Original: 4.07 ms |
| Corsavento, `eval-maybegall/metrics_summary.json` | 2,088 B: 181 FPS from `gpu_ms` 5.53. p95 is 5.85 ms. 61.4 dB frame | Tiled teacher: 4.80 ms, 82.2 dB. Dense teacher: 5.26 ms |
| Low Orbit, `eval-low-orbit/diff-stats.md` | 84 FPS is the **20-wide** rung's median on a shared M1 Max. The named 36-wide winner ran at 73 FPS | Tiled, no network: 42.1 dB against the original; networks about 37.5 dB. Timings come from different runs |
| Foam Mode 2, `eval-foam/diff-stats-mode2.md` | 2,088 B: 16.0 / 16.5 ms p50/p95 at a locked simulation state. 26.9 dB against the original | Water moving: 29.9 / 30.7 ms (`diff-stats-denoiser.md`). 840–4,920 B all score 26.9 dB |
| Wet clay, `clay/*/certificate.json` | 2,088 B on M1 Max, wetness 0.72 and 0.96: 55.0 and 53.0 dB field | Tiled teacher is faster (`matched_speedup` 0.73 and 0.92) |

Use Mode 2 to recover reference quality that the tiled path loses, not as a speed claim. On foam it moved 21.2 dB to 26.9 dB, but target, sampling and tile size changed together, so the network alone is not credited. Its normalized field PSNR was only about 22.7 dB.

Repeat timings on a quiet GPU. Foam's `bench_results.json` and `metrics_summary.json` disagree widely for the same rungs (4,920 B p95: 24.8 against 14.5 ms). Discard runs that lose the device.

## Capture a matched comparison

The automatic `relic.mp4` shows the fitted field alone. For a scene claim, capture the reference and candidate through one rig.

1. Freeze scene state, seed, camera path, light, exposure, DPR and frame count. Serve both variants from trusted loopback URLs.
2. Drive animation from `requestAnimationFrame`, `performance.now()` or `Date.now()`. Pulse steps those at 60 Hz. Timers, workers, network requests and random numbers need their own control.
3. Capture each variant with the same command, then verify both:

```sh
pulse capture relic "$REF_URL" 360 --target landscape -o ref.mp4
pulse capture relic "$CANDIDATE_URL" 360 --target landscape -o winner.mp4
for m in ref winner; do pulse verify $m.mp4 --width 1920 --height 1080 --fps 60 --frames 360; done
ffmpeg -i ref.mp4 -i winner.mp4 -filter_complex 'vstack=inputs=2,pad=1920:2560:0:200' -c:v libx264 -crf 16 -pix_fmt yuv420p compare.mp4
```

Require `webgl_contexts=0` on both. Keep the reference on top. Take timings from a separate GPU benchmark, never from capture playback. For the catalog scenes, [examples/cinema/capture.mjs](../../examples/cinema/capture.mjs) already fixes the random stream and shot list: `node examples/cinema/capture.mjs <shot> NEW_DIR`.

## Engine Invariants (Do Not Re-derive)

- **Architecture:** Fixed 3-hidden-layer recurrent MLP (`16 -> w -> w -> w -> 4`), where the `w×w` body executes twice with sign-flipped FiLM modulation driven by **`p.w`** (`t = ±(2*p.w - 1)`).
- **16-lane input feature vector:** `[r, sin(f*r), cos(f*r), (1, r.x*r.y, r.z*r.w, r.x*r.w)]` where `r = 2*p - 1 ∈ [-1, 1]^4`.
- **Byte formula:** `packed_bytes = w * (w + 22)` (`w % 4 == 0`, `--budget 1024..8192`).
  - Shared trunk (`stem + body`): `w * (w + 16)` B.
  - Per-variant adapter (`film + head`): **`6 * w` B** (**312 B** at `w=52` / 3,848 B; **360 B** at `w=60` / 4,920 B).
- **INT8 quantization:** `master ∈ [-0.7, 0.7]` packs to `round(128 + 160*x)`, step size `1/160 = 0.00625`. Unmarked teachers keep unit-range output. For linear radiance add a standalone `// relic: hdr` before `fn base` and remove any upper clamp inside the teacher. Keep HDR through scoring and export. Only the movie preview compresses highlights.
- **Parity gate:** `autoresearch` rejects any candidate whose Metal INT8 decode diverges from training by `> 0.05 dB` and requires strictly beating baseline PSNR within budget.

---

## 1. Automated High-Fidelity → Minimal Neural Reduction (Ablation + Autoresearch Hill-Climb)

Never guess a minimal neural architecture up front—you will either underfit the look or over-budget bytes into INT8 quantization noise. Always reduce **top-down from a frozen high-fidelity reference** through structured one-subsystem ablations paired with `autoresearch`, then run the complete ascending byte-budget ladder.

### Phase A: Exact 1-for-1 Baseline First (`ref_hi` Lock)
1. **Never re-author a reference scene from scratch by eye.** Rebuilding a scene visually introduces silent scale, FoV, unit, and camera drift (e.g., turning a full-size car into a 1/10 RC toy) and invalidates every downstream perceptual metric.
2. **Clone/port 1-for-1 into pure WebGPU (`ref_hi`):** Port the original scene's exact geometry, world scale, camera intrinsics/extrinsics, physical units, exposure/tonemap, and DPR into a pure-WebGPU `ref_hi` with **`0` WebGL contexts**. Render across canonical views plus stress angles (grazing silhouettes, forward-scatter peaks, time extremes) and record baseline GPU ms and VRAM per subsystem.
3. **Verify the `ref_hi` Lock before stripping a single line of shader code:**
   - **Depth-buffer error:** `p99 ≤ 0.5%`
   - **Silhouette IoU:** `≥ 0.995`
   - If either check fails, fix the port—do **not** begin ablation or training.

### Phase B: One-Subsystem-at-a-Time Ablation + Autoresearch Replacement
Rank heavy subsystems from **highest GPU/VRAM cost downward** (e.g., multi-bounce GI → volumetric octaves → micro-relief/LUT atlases → advection solver steps). Use the **Preset Playbook Table (Section 3)** instead of blind search. For **one subsystem `S_i` at a time**:
1. **Ablate & Split:** Strip `S_i` from the real-time shader into its preset analytic `base_i(p)` (direct lobes, primary visibility, Beer-Lambert extinction) and isolate `S_i` as `teacher_i(p)` over normalized `p ∈ [0, 1]^4` (Section 4).
2. **Replace via `autoresearch`:** Time the matched tiled calculation first. Fit the broad residual at every Phase C budget before choosing a candidate.
3. **Gate Against `ref_hi`:** Enforce the **Hard Binary Gates & Worst-Defect Gate `D ≤ 1.0`** (Section 2) plus full-scene visual diff against `ref_hi` (`relic verify`).
   - *If parity fails:* Do **not** proceed to `S_{i+1}`. Lift the offending discontinuity into `base_i(p)` / `// --- residual ---`, raise `rw ∈ [0.4, 0.8]` for peak defects, or route 1–4 worst 4×4 cells with `bake --min-psnr --max-ms`.
4. **Lock & Cascade:** Keep `S_i`'s **INT8-decoded** output active when training downstream coupled subsystem `S_{i+1}` (Section 9 co-evolution) so quantization errors never compound silently.

### Phase C: Measure the complete ladder
Run this sweep inside Phase B for each subsystem. Additional budgets are optional and cannot replace a required measurement.

```sh
# 1) Hold the teacher and search limits fixed.
for B in 840 1104 2088 3848 4920; do
  relic autoresearch --target material --teacher teachers/S_i.wgsl \
    --budget $B --trials 24 --max-seconds 60 --out dist/S_i_b$B
done

# 2) Separate light example for Metal planning only.
relic bake --target light --min-psnr 42 --max-ms 0.5 --coarse-grid 6 --out dist/S_i_plan
```

| Ladder Rung | Width `w` | M5 Pro ms (1080p 6px) | When to Step Down Further vs. Lock Here |
|---|---:|---:|---|
| **`8160 B`** | 80 | ~0.70 ms | Drop immediately unless `4920 B` fails `D ≤ 1.0` or it beats `4920 B` by `≥ 0.8 dB` (`clouds` +1.51, `sim` +0.87 dB). |
| **`4920 B`** | 60 | 0.42 ms | Lock for high-frequency `material` (42.02 dB) or turbulent `sim`; step down for volumetric/lighting. |
| **`3848 B`** | 52 | ~0.31 ms | **Lock if using `--shared-trunk` (312 B adapters)** or `light`/`ocean` saturation (42.82 / 50.26 dB). |
| **`2088 B`** | 36 | ~0.16 ms | **Default knee for standalone volumetric/SSS/ocean/sheen** (`clouds` 51.32, `ocean` 48.61, `sss` 45.76 dB). |
| **`1104 B`** | 24 | 0.11 ms | Lock for ultra-compact micro-fields (`clouds` 49.86, `ocean` 47.50 dB) or dense multi-pass stacks. |
| **`840 B`** | 20 | 0.094 ms | Viable **only** with strong analytic `residualBase` (`light`: 47.39 dB!) or 1–2 exact cells via `plan`. |

**Knee-Lock Rule (Highest-Quality-at-60-FPS Default):** By default, ship the **highest visual quality (lowest `D`)** among all passing rungs (all hard binary gates + `D ≤ 1.0`) that hold **≥ 60 FPS (`GPU_ms_p95 ≤ 16.67 ms`)**—do **not** sacrifice visual fidelity just to shrink a few extra kilobytes when frame-budget headroom remains. Report the smaller `D ≤ min(1, D_best + 0.05)` rung only as the optional compact knee when stacking multiple passes or targeting tight WebGPU budgets.

### Mode 2: Teacher Super-Resolution (`ref_super`)
Enter **Mode 2** either intentionally (to upgrade visual realism past the original real-time shader) or **automatically** when `PSNR(teacher_tiled, ref_hi) < 35 dB` or Mode 1 economics fails (`p95(MLP) ≥ 0.8 × p95(replaced)`):
1. **Upgrade / Lock the Target (`ref_hi` or `ref_super`):** Starting from the exact 1-for-1 `ref_hi` geometry/camera/scale lock, either train directly on `ref_hi` (if `teacher_tiled` failed the 35 dB ceiling) or crank an offline teacher past real-time limits—real multi-bounce raycasting, high-step volumetric scattering, path-traced GI at **1–5 FPS offline**. Keep tiled inputs as conditioning and preserve the analytic `base(p)` split + 4D input normalization.
2. **Bake Down to 60 FPS INT8:** Run `autoresearch` + `bake` directly against `ref_hi`/`ref_super` targets (`teacher_tiled` warm-start only, annealed to `0`) and ship the **lowest-`L_q` passing rung** holding `D ≤ 1.0` and ≥ 60 FPS (`GPU_ms_p95 ≤ 16.67 ms`; soft target `≤ 14.0 ms`).
3. **Eval Comparison Protocol (`skill-eval-loop`):** Test **two-stage** (lock 1-for-1 Parity `ref_hi` Pareto winner first, then run Super-Resolution `ref_super` Pareto) vs. **direct Super-Resolution** (keep the original reference lock and train directly on `ref_super` without a neural warm start) across the **6-scene suite** so `skill-eval-loop` determines the winning path empirically. Score both paths with the unified gates (Section 2), final `D` against `ref_super`, GPU `p95` ms, total bytes, and wall-clock bake time.

### Required Visual Deliverable (Every Ablation Handoff)
Every ablation or super-resolution handoff **must** include:
1. **Top-bottom Before/After comparison video:** original/reference (`ref_hi` or original shader) on **top**, selected candidate on **bottom** (same camera path, exposure, and frame pacing).
2. **Compact diff-stats table:** `bytes`, `GPU ms (p95)`, `FPS`, and `D` / `FLIP` / `SSIM` (plus PSNR as diagnostic only).

---

## 2. Unified Hill-Climbing Mechanism, Pre-Bake Gates & Objective Spec

Use this unified evaluation and search contract for every scene reduction, adapter check, and model × skill benchmark. **PSNR and `MSE(neural, teacher_tiled)` are diagnostic only**—never ship or gate on them alone.

### 4 Ordered Pre-Bake Gates (Must Pass Before Training)
Run these in order before spending GPU minutes on training:
1. **Ceiling & Mode Gate:** Check `PSNR(teacher_tiled, ref_hi) ≥ 35 dB` (no dropped specular, HDR clamping, or energy damping `< 1.0`). If `< 35 dB`, repair the teacher or transition to **Mode 2 (Teacher Super-Resolution)**: train directly on `ref_hi`/`ref_super` while keeping tiled inputs as conditioning.
2. **Representation Gate:** Condition only on production scene mesh/geometry, live moving camera, real depth/normals, and animated UVs. Never train on synthetic proxy geometry (e.g., 4 spheres) or frozen screen-space `uv`.
3. **Economics Gate:** Benchmark `analytic` vs `excised` vs **random-weight smallest MLP** before training. For Mode 1 (acceleration), require `p95(MLP) < 0.8 × p95(replaced)`. If inference exceeds 80% of removed work, skip Mode 1 acceleration (keep **Mode 2** quality search eligible).
4. **Substitution Gate (Call-Graph + Ablation):** Assert the replaced ALU/sample is deleted from patched WGSL and verify via **stubbing**: replacing the old function with a no-op stub must leave rendered pixels unchanged.

### Architecture & Representation Search Space
- **Factorized space:** `{analytic, tiled, LUT, MLP} × {joint, neural diffuse + analytic anisotropic specular} × {inline, dedicated compute} × {1×1, 2×2, 4×4 stride} × {f16, unpack4x8unorm}`.
- **Mutation bounds:** Custom WGSL/host search mutates `width ∈ {8, 16, 24, 36, 52}` and `depth ∈ {1, 2, 3}` (standard `relic` CLI runs stay on the `w % 4 == 0` ladder in Section 5).
- **Seed & spill ban:** Always seed dedicated compute with **`unpack4x8unorm` + `2×2` stride**. **Ban large inline weight arrays** (register-spill hazard).

### Hard Binary Gates (Any Failure = Score `0`)
1. **`0` WebGL contexts** (pure WebGPU runtime end-to-end).
2. **`0` hidden LUTs / uncompressed weights** (all neural state accounted for in declared byte budget).
3. **`ref_hi` lock verified:** depth-buffer error `p99 ≤ 0.5%` and silhouette `IoU ≥ 0.995`.
4. **All 4 Pre-Bake Gates passed** (ceiling/mode, representation, economics, call-graph substitution).
5. **Measured runtime:** 600-frame GPU `p95 ≤ 16.67 ms` (60 FPS hard ceiling) **and**, in Mode 1, strictly faster than the tiled teacher (`teacher_tiled_ms > neural_ms`).
6. **Worst-defect gate:** **`D ≤ 1.0`**.

### Worst-Defect Gate `D`
$$D = \max\!\left(\frac{\text{FLIP}_{p99}}{0.15},\ \frac{\text{worst\_5\%\_64x64\_patch\_LPIPS}}{0.12},\ \frac{\text{highlight\_relMSE}}{0.05},\ \frac{\text{edge\_FLIP}}{0.12},\ \frac{\text{flow\_warped\_motion\_residual}}{0.025}\right)$$
- Pass requires **`D ≤ 1.0`** (every sub-term `≤ 1.0`). Track PSNR alongside `D` as a diagnostic scalar only.

### Inner-Loop Hill-Climb Objective, Ranking & Selection
- **Quality loss `L_q` (evaluated against `ref_hi` / `ref_super` with INT8 fake-quantization; `teacher_tiled` may warm-start only if annealed to `0`, never enters selection):**
  $$\mathcal{L}_q = \text{Charb}(\log(1 + \text{HDR})) + 0.2\,(1 - \text{SSIM}) + 0.1\,\mathcal{L}_{\text{temporal}} + \lambda\,\mathcal{E}_{\text{spec}}(\text{top } 5\% \text{ specular})$$
  *(Add `Sobel ∇` + `LPIPS` in full-scene perceptual sweeps.)*
- **Mutation ranking objective `J`:**
  $$J = \mathcal{L}_q + 10\,\left[\max\!\left(0,\ \frac{t_{p95}}{14.0} - 1\right)\right]^2 + 0.05\,\max\!\left(0,\ \frac{t_{\text{pass}}}{3\,t_{\text{ALU}}} - 1\right)$$
  - Soft latency hinge begins at **`14.0 ms`** (preserving 2.67 ms jitter headroom under 60 FPS).
  - **`t_pass > 3 × t_ALU`** triggers the **spill alarm** (move inline weights to dedicated compute + `unpack4x8unorm`). When native compiler stats expose register spill bytes `s`, add `0.01·log(1 + s)`.
- **Final selection rule:** Select $\arg\min \mathcal{L}_q(\text{held-out})$ across **all candidates (including analytic & LUT baselines)** subject to: all Hard Binary Gates, `D ≤ 1.0`, `t_p95 ≤ 16.67 ms` (`≤ 14.0 ms` when strict jitter margin is required), and `L_q(held-out) ≤ L_q(teacher_tiled)` in Mode 1. **Ship the best analytic candidate if no neural candidate qualifies.**

### Pareto Frontier & Knee
- Score the byte/speed/quality frontier by **normalized 3D hypervolume** over **`(log2(bytes), GPU_ms_p95, D)`** across **`840 B → 1104 B → 2088 B → 3848 B → 4920 B`** (add `8160 B` when `4920 B` fails `D ≤ 1.0` or in `ref_super` mode).
- **Default winner selection (Highest-Quality-at-60-FPS):** pick the **lowest `L_q` / `D`** among all passing candidates holding **`GPU_ms_p95 ≤ 16.67 ms`** (preferring `≤ 14.0 ms` headroom). Record the smallest passing rung with `D ≤ min(1, D_best + 0.05)` only as the optional compact knee for multi-pass stacks.

### `312 B` Multi-Lighting Adapters Eval
- Evaluate on **sealed unseen lightings** + **disjoint camera paths** (never reuse training viewpoints or light rigs).
- Report **zero-shot** vs. **`k`-frame fitted** metrics separately.
- Include a **shuffled-adapter negative control** (must degrade markedly to prove adapter signal) and enforce **original-lighting regression `≤ 0.02`**.

### Model × Skill Benchmark (`skill-eval-loop`)
- Report the **geometric mean** across the **6-scene suite** plus **paired skill-on vs. skill-off lift** across **3 seeds**.

---

## 3. Predetermined Optimization Paths & Subsystem Presets

The historical budgets below describe prior runs. Always measure the complete Phase C ladder.

| Subsystem | Default `base(p)` Split | Historical budget | Empirical `f` `[L..R]` | Data-Sampling Preset | Step-Down Path |
|---|---|---:|---|---|---|
| **`ssgi-indirect`** | Direct diffuse lobe + analytic ambient/visibility (`residualBase` if planned) | `4920 B` (`w=60`) | **`2`** `[2..3]` | `error-guided-r3` | `4920 B → 3848 B → 2088 B → 840 B` *(w/ `residualBase`)* |
| **`volumetric-clouds`** | Beer-Lambert single scatter + sky ambient | `4920 B` (`w=60`) | **`3`** `[3..4]` | `residual-guided` *(refine `error-guided-r2`)* | `4920 B → 2088 B → 1104 B` |
| **`foliage-gi-bounce`** | Direct leaf diffuse + thin-slab Beer transmission + sky fill | `4920 B` (`w=60`) | **`2–3`** `[2..3]` | `error-guided-r3` | `4920 B → 3848 B → 2088 B → 1104 B` |
| **`water-caustics`** | Analytic Snell refraction + Fresnel reflect + Reinhard-compressed radiance | `4920 B` (`w=60`) | **`5–6`** `[4..7]` | `residual-guided` | `4920 B → 3848 B → 2088 B` *(+ `exact_mask` peak cells)* |
| **`subsurface-sss`** | Wrapped diffuse + thin Beer-Lambert attenuation | `4920 B` (`w=60`) | **`3`** `[2..3]` | `error-guided-r3` | `4920 B → 2088 B → 1104 B` |
| **`micro-relief-normal`** | Analytic base height/normal (`0.5 + 0.5*N`) + low-freq albedo/cosine shade | `4920 B` (`w=60`) | **`5–6`** `[4..6]` | `qmc-boundary` *(refine `error-guided-r2`)* | `4920 B → 3848 B → 2088 B` |

---

## 4. Host-Agent Decision Tree

### Step 1: Design the Teacher (`base(p)` Split + 4D Input Normalization)
1. **Put every sharp geometric discontinuity and cheap analytic trend in `base(p)`** (or `// --- residual ---` `residualBase(p)` for planned bakes). The MLP must learn only the **smooth, bounded residual** `teacher(p) - base(p) ∈ [-0.5, 0.5]`.
   - *Empirical proof (`teachers/light.wgsl`):* Moving analytic 16-strip sun-cone visibility into `residualBase(p)` jumps held-out quality from **38.18 dB** (`w=52`, 3,848 B) to **47.39 dB** at **`w=20` (840 B, 0.094 ms Metal)**—a **+9.21 dB** gain at 4.6× fewer bytes.
2. **Pack `p ∈ [0, 1]^4` intentionally:**
   - Put the **global continuous conditioning parameter** (time, sun elevation, material blend, roughness/wetness) in **`p.w`**—it directly drives both FiLM modulation passes (`±r.w`) and cross-terms `r.z*r.w`, `r.x*r.w`.
   - Put **coupled spatial or angular pairs** in `(p.x, p.y)`—boundary probes explicitly oversample `(p.x, p.y)` grazing/forward-scatter corners, and the feature map includes `r.x*r.y`.
   - Warp heavy-tailed physical variables nonlinearly inside the shader (e.g., `tau = 6.8*p.x*p.x + 1.15*p.x`, `thickness = 0.10 + 2.5*p.y*p.y`) so gradients stay uniform across `[0, 1]`.
   - Avoid discontinuous branches (`if`) or hard kinks in the residual; replace step edges with `smoothstep` or lift them into `base(p)`.
   - Encode signed outputs (velocities, normals) with a `0.5` bias (`0.5 + 0.5*v`) and keep outputs inside `[0, 1]`.

### Step 2: Classify the Domain & Pick Starting Bounds
Start from the **Preset Playbook Table (Section 3)**, then cross-check Section 5 (measured bounds) and Section 8 (full 12-class taxonomy) to select initial `(budget, f, strategy)`:
- **Smooth lighting / fluid advection** (`light`, `sim`) -> `f ∈ [2, 3]`, run the full ladder.
- **Volumetric / subsurface / ocean scattering** (`clouds`, `sss`, `ocean`) -> `f = 3`, run the full ladder.
- **Sharp micro-relief / specular / high-frequency BRDF** (`material`, anisotropic relief) -> `f ∈ [5, 6]` at `w ≤ 60` (`f = 8` only at `w = 80`), isolate sharp highlights first and sweep the residual over the full ladder.

### Step 3: Run GEPA-Style Pareto Sweep (Quality × Bytes × GPU ms)
Do **not** optimize a single scalar at one budget. Map the frontier with bounded searches and a separate planning pass:
```sh
# 1) Measure all five budget caps.
for B in 840 1104 2088 3848 4920; do
  relic autoresearch --target material --teacher teachers/my_field.wgsl \
    --budget $B --trials 24 --max-seconds 60 --out dist/sweep_b$B
done

# 2) Map quality vs. Metal GPU ms (adds 4x4 hybrid exact_mask frontier)
relic bake --target light --min-psnr 42 --max-ms 0.5 --coarse-grid 6 --out dist/planned
```

### Step 4: Stopping Conditions (Ship Gate)
After the full evaluation, promote a bundle only when **all** hold:
1. All **Hard Binary Gates** pass (`0` WebGL contexts, `0` hidden LUTs/weights, `ref_hi` lock verified, 600-frame GPU `p95 ≤ budget` and, for Mode 1, faster than the tiled teacher) and **`D ≤ 1.0`** (Section 2).
2. Bundle is the **highest visual quality (lowest `D`)** passing rung holding **`GPU_ms_p95 ≤ 16.67 ms`** (≥ 60 FPS), with diagnostic PSNR/SSIM/`max_error` showing no boundary/corner spikes.
3. Stacked GPU pass time stays within the 60 FPS frame budget (Section 9).
4. Handoff attaches the **top-bottom Before/After comparison video** and **compact diff-stats table** (`bytes`, `GPU ms`, `FPS`, `D`/FLIP/SSIM).

---

## 5. Empirical Left & Right Bounds (Smarty Apple M5 Pro)

Measured across **25 bounded `autoresearch` runs (600 trials)** covering all 6 Smarty teacher classes at `1104 B (w=24)`, `2088 B (w=36)`, `3848 B (w=52)`, `4920 B (w=60)`, and `8160 B (w=80)` (`--trials 24 --max-seconds 60`, frozen 8,192-point + 8×513-track + 96×64-grid hold-out).

### Per-Domain Empirical Bounds (Historical 4,920 B Baseline and Budget Scaling)

| Teacher Class | Optimal `f` [L..R] | Baseline (4920 B*) PSNR / SSIM / Max | Winner (4920 B*) PSNR / SSIM / p95 / Max | Gain (dB) | `1104 B` (`w=24`) PSNR / Max | `2088 B` (`w=36`) PSNR / Max | `8160 B` (`w=80`) PSNR / Max | Phase-2 Data Winner | Overall Data Winner |
|---|---|---|---|---:|---|---|---|---|---|
| **Smooth Lighting** (`teachers/light.wgsl`) | **2** `[2..3]` (`f=8`: -1.97 dB) | 38.18 / .9827 / .1374 | **42.87** / .9940 / .0187 / .0592 | **+4.68** | 39.14 / .1032 | 41.20 / .0656 | 42.94 / .0525 (+0.07) | `error-guided` | `error-guided-r3` |
| **Fluid Dynamics** (`teachers/sim.wgsl`) | **2** `[2..3]` (`f=8`: -1.21 dB) | 36.71 / .9732 / .1482 | **41.74** / .9915 / .0213 / .0518 | **+5.03** | 36.21 / .0951 | 38.48 / .0947 | 42.61 / .0418 (+0.87) | `qmc-boundary` | `error-guided-r3` |
| **Sharp Micro-Relief** (`teachers/material.wgsl`) | **5–6** `[4..6]` (`w=80`: `f=8`) | 35.22 / .9876 / .1315 | **42.02** / .9965 / .0211 / .0849 | **+6.79** | 38.54 / .0784 | 39.51 / .0725 | 42.30 / .0636 (+0.28) | `residual-guided` | `error-guided-r2` |
| **Volumetric Clouds** (`teachers/clouds.wgsl`) | **3** `[3..4]` (`f=2`: -2.08 dB) | 44.22 / .9960 / .1863 | **51.83** / .9986 / .0063 / .0359 | **+7.60** | 49.86 / .0517 | 51.32 / .0306 | 53.34 / .0312 (+1.51) | `error-guided` | `error-guided` / `r2` |
| **Random-Walk SSS** (`examples/sss/.../teacher.wgsl`) | **3** `[2..3]` (`f=8`: -1.10 dB) | 40.07 / .9922 / .1691 | **47.04** / .9969 / .0128 / .0540 | **+6.97** | 43.92 / .0703 | 45.76 / .0510 | 47.38 / .0374 (+0.34) | `error-guided` | `error-guided-r3` |
| **Breaking-Wave Ocean** (`examples/ocean/.../teacher.wgsl`) | **3** `[2..3]` (`f=8`: -2.13 dB) | 41.67 / .9932 / .1938 | **50.26** / .9978 / .0079 / .0343 *(w=52, 3848 B)* | **+8.59** | 47.50 / .0436 | 48.61 / .0500 | 50.23 / .0351 (-0.03) | `residual-guided` | `error-guided-r2` |

*\*Note:* `light` default ceiling is `3848 B (w=52)` where it hits **42.82 dB** / SSIM 0.9938 / max 0.0564 (+4.64 dB)—within 0.05 dB of `4920 B`. On `ocean` at `--budget 4920`, Phase 1 automatically chose narrower `w=52 (3848 B)` over `w=60` and beat `8160 B (w=80)`!

### Hyperparameter Left & Right Bounds

| Knob | Left Bound (Underfit / Fragile) | Sweet Spot (Empirical Optimum) | Right Bound (Collapse / Saturation) | Empirical Evidence |
|---|---|---|---|---|
| **Fourier `f`** | `f = 1` (-0.86 to -1.97 dB everywhere) | `2` (light/sim), `3` (clouds/sss/ocean), `5–6` (micro-relief) | `f ≥ 4` on smooth/volumetric; `f ≥ 7` on `material` at `w ≤ 60` | Higher `f` requires wider `w` (`material`: `w=24→f=4`, `w=60→f=5`, `w=80→f=8`). |
| **Width `w` / Bytes** | `w = 24` (`1104 B`, ~0.10 ms); `w=20` (`840 B`) only with strong `residualBase` | `w = 36` (`2088 B`) compact elbow; `w = 52..60` (`3848..4920 B`) main knee | `w = 80` (`8160 B`): saturates on `ocean` (-0.03 dB), `light` (+0.07 dB), `material` (+0.28 dB), `sss` (+0.34 dB) | INT8 rounding noise scales with parameter count; only `clouds` (+1.51 dB) & `sim` (+0.87 dB) justify 8 KiB. |
| **QAT Onset (`qat_start`)** | `≤ 0.70` (baseline `0.667` snaps weights before features form) | **`0.84 – 0.88`** (25/25 winners!) | `> 0.92` (<800 QAT steps fails to absorb `1/160` step shock) | Leaves ~85% clean FP32 convergence + 1,280–1,680 low-LR STE steps. |
| **Steps & Schedule** | `≤ 3200` steps or linear decay (loses 2–5 dB) | **`8,000 – 14,000`** steps, cosine w/ 5% warmup + coprime batch shuffle | `> 16,000` diminishing returns (<0.2 dB) & overfits hot pool | `12k–14k` wins 23/25 runs; `8k` wins 2/25 (`clouds` 4920 B, `light` 8192 B). |
| **Peak LR** | `≤ 0.0045` (under-converges in ≤14k steps) | **`0.0055 – 0.0065`** (25/25 winners!) | **`≥ 0.008`** destabilizes STE QAT | `lr=0.008` loses to `0.006` in 15/25 runs (avg -0.25 dB, up to -1.39 dB on `clouds`). |
| **`residual_weight` (`rw`)** | `0.0` (best for global PSNR: 17/25 winners) | `0.0` (PSNR) or **`0.4 – 0.8`** (minimax `max_error` on peaky fields) | **`≥ 1.0`** starves interior MSE (-0.46 to -0.88 dB on 5/6 domains) | At 12k steps (`b=4920`), `rw=0.8` cuts `max_error` 14–31% on `clouds`/`sss`/`ocean`/`material` for 0.1–0.8 dB PSNR. |
| **`tail_weight`** | `0.0` (25/25 winners) | **`0.0`** | `≥ 0.12` (never wins; quadratic outlier gradients fight INT8 STE) | Use hard-example sampling (`error-guided-r2`), not quadratic loss weighting. |

---

## 6. Training-Data Strategy: What Wins Per Domain & Why

Phase-2 head-to-head at fixed `(f, w)` (`b=4920`, 3,600 steps) + full 24-trial outcomes:

| Strategy | Composition | `light` PSNR/Max | `sim` PSNR/Max | `material` PSNR/Max | `clouds` PSNR/Max | `sss` PSNR/Max | `ocean` PSNR/Max | When It Wins & Why |
|---|---|---:|---:|---:|---:|---:|---:|---|
| **`uniform`** (16k) | Pure PRNG `[0,1]^4` | 40.97 / .0883 | 39.22 / .0979 | 38.48 / .1358 | 46.18 / .1250 | 43.40 / .1015 | 46.62 / .0795 | **Never wins overall (0/25).** Starves grazing/silhouette faces; 1.5–5.6× worse `max_error`. |
| **`qmc-boundary`** (24k) | 70% 4D R4 Kronecker + 30% warped edge/corner probes | 40.99 / .0805 | **39.48** / .0956 | 39.30 / .0957 | 48.50 / .0518 | 44.03 / .0853 | 45.56 / .0936 | **Best cold-start explorer.** Wins Phase 2 at tiny `w=24` (5/6 domains) & uniformly textured `sim` (`w=60`). |
| **`residual-guided`** (24k) | 45% QMC + 15% bnd + 40% top `\|teacher - base\|` | 41.32 / .0777 | 39.13 / .0763 | **39.35** / .0938 | 50.07 / .0777 | 44.33 / .0802 | **48.10** / .0516 | **Wins Phase 2 on sparse, high-amplitude lobes** (`material` GGX spikes, `ocean` backlit wave crests) without needing an anchor net. |
| **`error-guided`** (24k) | 42% QMC + 10% bnd + 30% worst anchor err + 18% jittered (`0.025`) | **41.41 / .0662** | 39.23 / **.0619** | 39.23 / **.0687** | **50.29 / .0417** | **44.36 / .0552** | 47.70 / **.0436** | **Crushes `max_error` in 20/24 cells.** Targets steep *gradient transitions* (shadow penumbras, `g=0.92` cloud silver-lining). |
| **`error-guided-r2`** (32k) | Fresh 49k pool mined by Phase-2 winner, `jitter=0.018` | 42.39 / .0498 | 41.46 / .0490 | **42.02** / .0849 | 51.71 / .0421 | 46.12 / .0435 | **50.26** / .0343 | **Universal champion (14/25 wins).** Best right bound for localized-peak fields (`material`, `clouds`, `ocean`). |
| **`error-guided-r3`** (32k) | Round-3 hotspot mining, `jitter=0.012` | **42.87** / .0592 | **41.74** / .0518 | 40.84 / .0666 | 50.32 / .0509 | **47.04** / .0540 | 49.65 / .0346 | **Wins 9/25 on smooth/global fields** (`light`, `sim`, `sss`). Can over-concentrate & regress -0.6 to -1.5 dB on peaky `material`/`clouds`/`ocean`. |

---

## 7. GEPA-Style Pareto Frontier Mapping (Quality × Bytes × GPU ms)

Treat fitting as **multi-objective frontier discovery**, not single-scalar hill-climbing. Three coupled Pareto axes determine what ships:

### Axis A: Quality vs. Byte Budget vs. Metal GPU ms (1080p, 6 px Tiled Grid)
Measured directly via `bake --min-psnr --max-ms` on Smarty (**Apple M5 Pro**) and README benchmarks (**Apple M1 Max**):

| Width `w` | Packed Bytes | Metal ms (M5 Pro, 1080p 6px) | Ref ms (M1 Max, 1080p 6px) | Typical Sweet-Spot Role |
|---:|---:|---:|---:|---|
| **20** | 840 B | **0.092 – 0.105 ms** | ~0.25 ms | Only viable with strong analytic `residualBase` (`light`: 47.39 dB!) or hybrid exact cells. |
| **24** | 1,104 B | **0.098 – 0.115 ms** | ~0.30 ms | Ultra-compact micro-fields (`clouds` 49.86 dB, `ocean` 47.50 dB); +10–15 stacked passes fit easily. |
| **32–36** | 1,728–2,088 B | **0.118 – 0.175 ms** | ~0.45–0.55 ms | **Pareto elbow for volumetric/SSS/ocean** (`clouds` 51.32 dB, `ocean` 48.61 dB, `sss` 45.76 dB). |
| **40** | 2,480 B | **0.191 – 0.194 ms** | ~0.65 ms | Mid-tier hero surface when `w=36` shows boundary ringing. |
| **52** | 3,848 B | **~0.31 ms** | **0.89 ms** | **Shared-trunk minimum** (312 B adapters) & `light`/`ocean` saturation point (42.82 / 50.26 dB). |
| **60** | 4,920 B | **0.416 – 0.421 ms** | **1.19 ms** | **Higher-capacity comparison** (360 B adapters); saturates `material` (42.02 dB) & `sss` (47.04 dB). |
| **80** | 8,160 B | **~0.68 – 0.75 ms** | ~2.0 ms | Only justify for `clouds` (53.34 dB) or turbulent `sim` (42.61 dB); negative ROI on `ocean`/`light`. |

### Axis B: PSNR vs. `max_error` Frontier (`residual_weight`)
Inspect the full `autoresearch.json` leaderboard, not just `#0` (top PSNR). Often trial `#19` (`rw=0.8`) or `#20` (`rw=0.4`) sits on the **minimax Pareto frontier**—trading `< 0.5 dB` average PSNR to chop `max_error` by **15–31%** (e.g., `clouds` 51.71 dB / max 0.0421 vs. 51.30 dB / **max 0.0290**; `sss` 46.12 dB / max 0.0435 vs. 45.95 dB / **max 0.0349**). Choose `rw = 0.4..0.8` whenever bright silhouettes or specular rims are hero-visible.

### Axis C: Neural vs. Hybrid Exact Routing (`bake --min-psnr --max-ms`)
When a tiny spatial region (e.g., a caustic hotspot or hard shadow penumbra) caps global PSNR, do **not** double network width across the whole screen. Run `bake --min-psnr DB --max-ms MS`: it evaluates a 4×4 cell lattice and promotes only the worst 1–4 cells (`exact_mask`) to the exact teacher.
- *Measured on M5 Pro (`light`):* `w=20` neural = 47.20 dB @ **0.094 ms** -> 2 exact cells = 48.36 dB @ **0.257 ms** -> 4 exact cells = 49.66 dB @ **0.347 ms** -> all exact = 55.16 dB @ **0.636 ms**.

---

## 8. Complete Teacher-Class Taxonomy (12 Classes)

Rows 1–6 are **empirically measured on Smarty**; rows 7–12 map the **Dummy production classes** onto the exact same frequency/sampling/budget laws.

| Class (Provenance) | 4D Input Packing `p.xyzw` | Analytic `base(p)` Split | `f` Bounds | Budget Knee | Data Strategy | Primary Failure Watch-out |
|---|---|---|---|---|---|---|
| **1. Smooth Lighting** *(Smarty: `light.wgsl`)* | `xy`=receiver UV, `z`=occluder height, `w`=sun orbit | Direct lobe + analytic visibility (`residualBase` if planned) | **2** `[2..3]` | `3848 B` (`840 B` w/ `residualBase`) | `error-guided-r2/r3` | Hard shadow edges left in residual starve at `f ≥ 5`. |
| **2. Fluid Advection** *(Smarty: `sim.wgsl`)* | `xyz`=3D space, `w`=time | Mean drift + low-freq base flow (`+0.5` bias) | **2** `[2..3]` | `4920–8160 B` | `qmc-boundary` → `error-guided-r3` | High `rw ≥ 0.8` hurts uniform turbulence; watch temporal `delta_rmse`. |
| **3. Sharp Micro-Relief** *(Smarty: `material.wgsl`)* | `xy`=surface UV, `z`=eye azim, `w`=light azim | Low-freq albedo veining + cosine shade | **5–6** (`8` @ `w=80`) | `4920 B` | `residual-guided` → `error-guided-r2` | `f ≤ 3` blurs GGX lobes; `r3` over-concentrates. |
| **4. Volumetric Clouds** *(Smarty: `clouds.wgsl`)* | `x`=sun `tau`, `y`=`0.5·(V·L)+0.5`, `z`=alt, `w`=sun elev | Beer-Lambert single scatter + sky ambient | **3** `[3..4]` | `2088–4920 B` (`8160` hero) | `error-guided` / `r2` | Forward-scatter silver-lining corner `(p.x→0, p.y→1)` explodes under `uniform`. |
| **5. Random-Walk SSS** *(Smarty: `sss`)* | `x`=`N·L`, `y`=thickness, `z`=`V·(-L)`, `w`=material blend | Wrapped diffuse + thin Beer-Lambert term | **3** `[2..3]` | `2088–4920 B` | `error-guided-r2/r3` | Material blend kinks at `p.w=0.5`; use `rw=0.6–0.8` if backlit rim `max_error` spikes. |
| **6. Ocean Wave SSS** *(Smarty: `ocean`)* | `x`=crest thinness, `y`=`V·(-L)`, `z`=`N·L`, `w`=sun elev | Deep/shallow tint + wrapped diffuse | **3** `[2..3]` | `2088–3848 B` | `residual-guided` → `error-guided-r2` | Saturates by `w=52` (3,848 B); `w=80` adds zero PSNR. |
| **7. Surface Normals / Relief** *(Dummy: Tidal Glaze)* | `xy`=UV/ripple phase, `z`=wetness/slope, `w`=time/tide | Analytic base height/normal (`0.5 + 0.5*N`); renormalize in host | **4–5** `[3..6]` | `2088–3848 B` | `qmc-boundary` → `error-guided-r2` | Quantized normal jitter amplifies specular sparkle; pack tangent-space `(nx, ny)` with high `z`, enforce low `delta_rmse`. |
| **8. Inverse Material Recovery** *(Dummy: 9-light → 0.115°)* | Photometric ratios / typed struct (`--struct`, 1–32 lanes) | Analytic Lambertian normal estimate; neural predicts angular residual | **2** (`field.blood` fixed `f=2`) | `3848–4920 B` | Low-discrepancy + grazing-angle probes | Guard against `acos`/pole singularities near `N.z→0`; train on tangent-plane `(du, dv)` rather than Euler angles. |
| **9. Anisotropic Micro-Fiber BRDF** *(Dummy: Velvet & Silk, 2 KB)* | `x`=`N·H` or `T·H`, `y`=`N·L`, `z`=`N·V`, `w`=aniso/sheen | Analytic single-scatter Charlie/GGX lobe; **2 KB (`w=36`)** learns multi-scatter residual | **3–4** `[3..5]` | **`2088 B`** (`w=36`) | `residual-guided` → `error-guided-r2` | Grazing retro-reflection (`N·V→0`) needs boundary probes + `rw=0.4–0.6`; never learn primary specular peak inside 2 KB. |
| **10. Spectral Caustics / Dispersion** *(Dummy: Spectral Glass)* | `xy`=screen/refract UV, `z`=IOR/thickness, `w`=incident angle | Analytic Snell refraction + Fresnel reflect; neural learns RGB caustic residual | **5–6** `[4..7]` | `4920–8160 B` | `residual-guided` → `error-guided-r2` | Extreme peak-to-mean ratio: compress caustic radiance with Reinhard `c/(1+k*c)` in teacher and invert in host; use `rw=0.6–0.8`. |
| **11. Volumetric Fire / Destruction Dust & Stress** *(Dummy)* | `x`=density/optical depth, `y`=temp or stress, `z`=phase/alt, `w`=time/age | Blackbody emission ramp + Beer extinction | **3–4** `[2..5]` | `2088–4920 B` | `error-guided-r2` | Tone-map HDR fire (`rad/(1+k*rad)`) before `[0,1]` clamp; sharp shockfronts belong in analytic SDF/mask, not MLP. |
| **12. Neural Portals** *(Dummy: Singularity)* | `xy`=ray impact `(b, φ)`, `z`=spin/mass, `w`=view angle | Analytic Schwarzschild deflection + event-horizon mask; neural learns photon-ring/lensing residual | **4–6** `[3..6]` | `4920 B` + hybrid `exact_mask` | `error-guided-r2` | Photon-sphere divergence at `r → r_ph`: warp radial coord logarithmically (`log(r - r_ph)`) and route the core ring via `exact_mask`. |

---

## 9. Stacking & Co-Evolution Distillation (Multi-Layer Shaders @ 60 FPS)

Real scenes compose multiple effects (e.g., **global lighting + wet reflections + rain ripples + material sheen**). Naive serial stacking fails because each INT8 network injects `±0.003125` weight noise that gets amplified by `f` inside downstream `sin(f*(2x-1))` layers.

### 1. Avoid Compounding INT8 Error: Three Composition Rules
1. **Prefer Additive Residual Composition over Serial Chaining:**
   Evaluate independent layers in parallel against **exact analytic coordinates** `p` and sum residuals in FP32 inside the host shader:
   `color = clamp(base_scene(p) + Δlight(p) + Δwet(p) + Δsheen(p), 0, 1)`.
   Quantization noise adds in variance (`√K`), never multiplicatively.
2. **Use Shared Trunk + 312 B Adapters for Coupled Lighting/Look Variants:**
   When multiple states share spatial structure (dawn/dusk rooms, dry/wet glaze, clean/damaged material, calm/storm ocean), bake one frozen trunk (`stem + body`: 3,536 B @ `w=52`, 4,560 B @ `w=60`) and swap **312 B / 360 B** `film + head` adapters:
   ```sh
   relic bake --target light --shared-trunk --rooms dry,wet,rain --emit tally,pulse --out dist/rooms
   # Or add a variant later to an existing parent trunk:
   relic bake --target light --adapter dist/rooms/dry --out dist/rooms/storm
   ```
   - Put the **highest-complexity / broadest-coverage state first** (`rooms[0]`) so the frozen `stem + body` captures every required spatial basis.
   - **Invariant:** Shared trunks require `w ≥ 52` (`--budget ≥ 3848`).
3. **Co-Evolve Coupled Serial Layers (Student-on-Quantized-Student):**
   When Layer B genuinely depends on Layer A's output (e.g., *wet reflections* reading *neural rain-ripple normals*, or *material sheen* reading *neural indirect irradiance*):
   - **Round 1 (Independent):** Fit Layer A with `autoresearch`, freeze its **INT8-decoded** output `A_q(p)`.
   - **Round 2 (Downstream Distillation):** Generate Layer B's teacher targets using **`A_q(p)`** (NOT exact `teacher_A(p)`) as input! Layer B automatically learns to cancel Layer A's systematic INT8 bias instead of amplifying it.
   - **Round 3 (Co-Evolution, if joint error > target):** Unfreeze Layer A for a short cosine fine-tune (`3,200` steps, `lr=0.002`, `qat_start=0.75`) against joint composite loss `‖compose(A, B) - compose_teacher‖`, then re-polish Layer B's adapter (`384–1,600` steps).

### 2. Freeze Trunk vs. Co-Evolve Decision Rule

| Coupling Type | Strategy | Extra Storage | Why |
|---|---|---:|---|
| **Same geometry, different lighting/gain/mood** (dawn/dusk, wet/dry) | **Freeze shared trunk** (`--shared-trunk`) | **312–360 B / variant** | FiLM (`±r.w`) + 4-ch head re-weights shared spatial features with zero trunk drift. |
| **Orthogonal physics on same geometry** (lighting + material sheen) | **Parallel additive passes** (separate `base(p)` splits) | `2–4 KB / layer` | Zero cross-layer error amplification; each layer uses its own optimal `f` (e.g. `f=2` light + `f=5` sheen). |
| **Cascade dependency** (rain ripples → wet specular → fog) | **Co-evolve** (train B on quantized `A_q`, joint polish) | `2–4 KB` + `312 B` | Compensates upstream INT8 bias; prevents `sin(f*x)` error blowup. |

### 3. 60 FPS `@compute` Pass Budgeting
- **Total 60 FPS frame budget:** `16.67 ms`. Reserve **`≤ 2.5 ms`** (15%) for all stacked neural shader passes combined (leaving ≥ 14 ms for geometry, shadow maps, post, and presentation).
- **Pass math at 1080p (`--coarse-grid 6`, 64-lane tiled workgroups):**
  - On **Apple M5 Pro**: `w=24` = **0.11 ms**, `w=36` = **0.16 ms**, `w=52` = **0.31 ms**, `w=60` = **0.42 ms**.
    - Example 4-layer stack (`light w=52` + `wet w=36` + `ripples w=24` + `sheen w=36`) = `0.31 + 0.16 + 0.11 + 0.16 =` **0.74 ms** (4.4% of 60 FPS!).
  - On **Apple M1 Max / WebGPU**: scale ~2.8× (`w=52` = 0.89 ms, `w=60` = 1.19 ms) -> cap stacks to **2–3 passes** or increase `--coarse-grid` to `8–12` px on smooth lighting/fog layers (`pitch^2` fewer MLP evaluations!).
- **Fuse when possible (`--emit tally,pulse`):** Call multiple `neural_*` functions inside a **single** host `@compute` / Metal kernel reading one concatenated `W` uniform buffer to eliminate extra dispatch barriers and full-screen VRAM write/read round-trips.

---

## 10. Anti-Patterns & Failure Modes (Observed Traps)

0. **Re-authoring `ref_hi` by eye instead of 1-for-1 porting:** Rebuilding geometry/camera visually causes scale and framing drift (e.g., full-size car vs. 1/10 RC toy) and invalidates `D`. *Fix:* Port exact geometry, scale, camera, units, exposure, and DPR into pure WebGPU (`0` WebGL) and pass depth `p99 ≤ 0.5%` + silhouette `IoU ≥ 0.995` first.
1. **High `f` aliasing smooth fields:** Using `f=5` (default `--target material`) on smooth lighting, fluids, clouds, SSS, or ocean drops PSNR by **1.0–2.1 dB** and introduces high-frequency ripple. *Fix:* Sweep `f ∈ [2..6]`; lock `f=2` for smooth/fluid, `f=3` for volumetric/SSS/ocean.
2. **Uniform sampling starving corners/grazing angles:** Default `bake` uses 16k uniform PRNG points, leaving `max_error` at **0.13–0.24** on silver-lining clouds, backlit ocean crests, and shadow silhouettes. *Fix:* Always run `autoresearch` (`error-guided-r2` cuts `max_error` 2–6×).
3. **QAT onset too early (`qat_start ≤ 0.70`) or LR too high (`lr ≥ 0.008`):** Snaps weights onto the `0.00625` INT8 lattice before hidden features form; `lr=0.008` regresses 60% of runs (up to -1.39 dB). *Fix:* Cosine schedule with `lr ∈ [0.0055, 0.0065]` and `qat_start ∈ [0.84, 0.88]`.
4. **Over-budgeting width into quantization saturation:** Blindly setting `--budget 8192 (w=80)` wastes 66% more bytes and ~1.7× GPU ms for **-0.03 dB** on `ocean` and **+0.07 dB** on `light`. *Fix:* Check the `2088 / 3848 / 4920 / 8192 B` Pareto curve first.
5. **Over-aggressive `residual_weight ≥ 1.0` or `tail_weight > 0`:** Starves bulk interior accuracy (-0.5 to -0.9 dB) and destabilizes STE gradients. *Fix:* Keep `rw ∈ [0.0, 0.8]` and `tail_weight = 0.0`.
6. **Over-concentrating Round-3 mining (`error-guided-r3`) on peaky specular/radiance fields:** Narrow `jitter=0.012` overfits isolated spikes and drops PSNR by 0.6–1.5 dB on `material`, `clouds`, and `ocean`. *Fix:* Prefer `error-guided-r2` on localized-peak domains; use `r3` on smooth global fields (`light`, `sim`, `sss`).
7. **Forgetting analytic discontinuities in `base(p)`:** Forcing an 8 KB INT8 MLP to learn hard occluder silhouettes, HDR un-tonemapped spikes, or photon-ring singularities wastes capacity that a 10-line analytic `base(p)` resolves for free (+9.2 dB proved on `light`).
8. **Chaining quantized shaders blindly:** Feeding `neural_A(p)` directly into `neural_B` without co-evolution multiplies `1/160` quantization noise by `f`. *Fix:* Compose additively or train B on INT8-decoded `A_q`.
9. **No additive bakes:** Run the **Substitution Gate** (Section 2): assert the old ALU/sample is deleted in patched WGSL and stubbing the replaced function leaves rendered pixels unchanged.
10. **Skipping the Economics Gate:** Never distill a cheap analytic loop without checking random-weight MLP headroom (`p95(MLP) < 0.8 × p95(replaced)`); if it fails, skip Mode 1 acceleration and either ship analytic or switch to **Mode 2 (Teacher Super-Resolution)**.
11. **Baking a degraded `teacher_tiled` (`< 35 dB` vs `ref_hi`):** Never train on or select against a proxy teacher that drops specular energy, clamps HDR, or damps energy `< 1.0`. Repair the teacher or enter Mode 2 (train on `ref_hi`, keep tiled inputs as conditioning), and split glossy/anisotropic metals into neural diffuse + analytic anisotropic specular.
12. **Proxy geometry, frozen `uv`, or large inline weight arrays:** Never train on synthetic proxies (e.g., 4 spheres) or frozen screen-space `uv`, and never inline large weight arrays into fragment shaders (watch the `3× ALU` spill alarm; prefer dedicated compute + `unpack4x8unorm` + `2×2` stride).
