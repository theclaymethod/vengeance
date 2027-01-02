# Relic Teacher Architecture (`rsp-v1`) & Offline Catalog

Relic separates **offline truth generation** (path tracers, differentiable physics solvers, procedural material synthesizers, and reference WGSL shaders) from **online neural shader distillation** (840–4,920 B INT8 networks in Blood/Metal/WebGPU). Every offline teacher communicates with Relic through one immutable, hash-verified binary contract: the **`rsp-v1` sample pack**.

---

## 1. The `relic teacher` CLI

`relic teacher` is wired directly into the `relic` binary (`src/main.blood` → `teacher.mjs` → `teachers/adapters/`).

```sh
relic teacher list [--json]
relic teacher bake [<spec.json>] [--teacher <name>] [--shader <path>] [--recipe <name>] --out <pack_dir>
relic teacher pack <native_artifact> --adapter <name> --out <pack_dir> [--base <base.f32|wgsl>] [--recipe <name>]
relic teacher inspect <pack_dir> [--json]
relic teacher verify <pack_dir> [--json]
relic teacher dispatch <spec.json> --host smarty [--out <pack_dir>]
```

| Subcommand | Purpose |
| --- | --- |
| `list` | Probes host capabilities (Apple Silicon Metal, CPU/RAM) and all adapters (`wgsl`, `self-distill`, `physika`, `bloodshot`, `cycles`, `astro-sim`, `warp`, `taichi`, `genesis`, `matduet`). Prints a table or `--json`. |
| `bake` | Runs the adapter named in `<spec.json>` (or `--teacher`) and writes an immutable `rsp-v1` sample pack, frozen `ref_hi/` plates, and a canonical `relic-provenance-v1` honesty receipt. |
| `pack` | Ingests an existing native artifact (`.vsim`, `.exr`/`.rgba`, `.npy`/`.f32`, `.json`, `.wgsl`, or Blender `.py`) into `rsp-v1`, pairing it with an optional `--base` analytic baseline. |
| `inspect` | Zero-load inspection of `manifest.json` headers, `relic-provenance-v1` receipt, split counts, file sizes, and expected SHA-256 digests. |
| `verify` | Enforces every `rsp-v1` invariant (schema, digests, byte lengths, finite floats, non-negative importance, disjoint split keys, frozen `ref_hi/` hashes, and `relic-provenance-v1` receipt). Exits nonzero on any violation. |
| `dispatch` | Emits a T3 Smarty dispatch manifest (`environmentId: "78eeee5d-d941-4f0d-9d1c-8c43f8fef4e3"`) with git branch sync steps, without attempting `ssh smarty`. |

### Example WGSL bake & verify

```json
{
  "adapter": "wgsl",
  "shader": "teachers/light.wgsl",
  "num_samples": 4096,
  "seed": 42,
  "gain": 1.0,
  "use_residual_base": true,
  "byte_budget_hint": 3848,
  "ref_hi": { "width": 128, "height": 72 }
}
```

```sh
./relic teacher bake spec.json --out .scratch/light-pack
./relic teacher inspect .scratch/light-pack --json
./relic teacher verify .scratch/light-pack
```

---

## 2. `rsp-v1` Sample-Pack Specification

An `rsp-v1` pack is a self-contained, immutable directory:

```text
<pack_dir>/
  manifest.json       # Schema, provenance, units, coord frame, splits, digests
  features.f32        # Little-endian float32 [N × D_in]
  base.f32            # Little-endian float32 [N × D_out] (analytic baseline)
  target.f32          # Little-endian float32 [N × D_out] (offline teacher truth)
  importance.f32      # Little-endian float32 [N] (non-negative residual weights)
  splits.bin          # uint8 [N] split codes
  ref_hi/             # Frozen reference plates (.ppm / .rgba / .json), hashed in manifest
```

### Manifest Schema (`manifest.json`)

Every `rsp-v1` manifest MUST include:

- `schema`: `"rsp-v1"`
- `teacher`: adapter identifier (`wgsl`, `self-distill`, `physika`, `bloodshot`, `cycles`, `astro-sim`, `warp`, `taichi`, `genesis`, `matduet`)
- `version`: semantic or container version string
- `seed`: integer RNG/sampling seed
- `units`: non-empty string or object declaring physical units (e.g. `{"length":"m","angle":"rad","radiance":"linear_rgb","time":"s"}`)
- `coord_frame`: coordinate convention (e.g. `"normalized-xyzw"`, `"right-handed-z-up"`, `"right-handed-y-up"`, `"rusinkiewicz"`)
- `num_samples`: integer `N > 0`
- `feature_spec`: `{ "dim": D_in, "names": [...], "dtype": "f32" }`
- `target_spec`: `{ "dim": D_out, "names": [...], "dtype": "f32", "residual_space": "target_minus_base" }`
- `analytic_base_id`: identifier of the analytic baseline (e.g. `"teachers/light.wgsl#residualBase"`)
- `analytic_base_sha256`: 64-char lowercase hex SHA-256 of the analytic base source or buffer
- `byte_budget_hint`: positive integer or array of budget rungs (e.g. `3848` or `[840, 1104, 2088, 3848, 4920]`)
- `splits`: `{ "codes": {...}, "counts": {...}, "keys": { "<split>": [...] } }`
- `ref_hi`: `{ "dir": "ref_hi", "plates": { "<filename>": "<sha256>" } }`
- `digests`: SHA-256 map for all five binary files (`features.f32`, `base.f32`, `target.f32`, `importance.f32`, `splits.bin`)
- `provenance`: canonical `relic-provenance-v1` honesty receipt (modeled on `astro-sim`'s `frame.provenance.to_json()`):
  ```json
  {
    "schema": "relic-provenance-v1",
    "teacher": "self-distill",
    "teacher_version": "1.0.0",
    "recipe": "light.wgsl",
    "seed": 42,
    "host": "Dummy.local",
    "backend": "metal",
    "sample_count": 4096,
    "input_dim": 4,
    "output_dim": 3,
    "sample_sha256": "<64-char hex binding all 5 binary sample files>",
    "source_sha256": "<64-char hex of teacher shader/artifact>",
    "generated_at": "2027-01-01T00:00:00.000Z"
  }
  ```

### Split Codes (`splits.bin`)

| Code | Name | Role |
| ---: | --- | --- |
| `0` | `train` | Primary optimization set (Sobol/Halton + residual importance). |
| `1` | `val` | Hyperparameter, width, and early-stopping selection. |
| `2` | `heldout_path` | Unseen camera/ray/rollout trajectories. |
| `3` | `heldout_light` | Unseen light directions, colors, or HDR environments. |
| `4` | `heldout_asset` | Unseen geometry, material parameters, or boundary conditions. |

### Verification Invariants (`relic teacher verify`)

`relic teacher verify <pack_dir>` enforces all of the following and exits nonzero on any failure:

1. Valid `manifest.json` containing every required field with valid types and hex SHA-256s.
2. All five binary files exist, match exact byte sizes (`features.f32 = N*D_in*4`, `base.f32 = N*D_out*4`, `target.f32 = N*D_out*4`, `importance.f32 = N*4`, `splits.bin = N`), and match `manifest.digests`.
3. Zero `NaN` or `±Inf` in `features.f32`, `base.f32`, `target.f32`, `importance.f32`, and every residual `target[i] - base[i]` is finite.
4. All `importance.f32` entries are `>= 0`.
5. Every byte in `splits.bin` is in `{0, 1, 2, 3, 4}`, `train` is non-empty, at least one `heldout_*` split is non-empty, observed counts match `manifest.splits.counts`, and `manifest.splits.keys` has **zero overlap** between any two splits.
6. `ref_hi/` exists and every plate listed in `manifest.ref_hi.plates` exists on disk with a matching SHA-256 hash.
7. `manifest.provenance` is a valid `relic-provenance-v1` receipt: `teacher`, `seed`, `sample_count`, `input_dim`, and `output_dim` match the manifest, `source_sha256` is a 64-char hex SHA-256, `generated_at` is a valid ISO-8601 timestamp, and `sample_sha256` matches the canonical SHA-256 computed across all five binary sample files.

---

## 3. Offline Teacher Catalog

| Teacher | Adapter | Capabilities | Adapter Status | Primary Host | License | Operational & Sandbox Constraints |
| --- | --- | --- | --- | --- | --- | --- |
| **Relic WGSL** (`teachers/*.wgsl`) | `wgsl` | Metal compute evaluation of `base`/`residualBase`/`teacher`, Sobol/Halton sampling, `ref_hi` PPM plates | **Ready** (end-to-end local Metal) | Local Apple Silicon (`Metal`) | MIT | Supports Relic WGSL subset (`fn` at col 0, `// --- residual ---`, `// --- teacher ---`). |
| **Relic Self-Distillation** | `self-distill` | Heavy/high-SPP or multi-band WGSL/Metal reference shaders (high-step raymarchers, high-SPP path tracers, wide reference MLPs) → deterministic `rsp-v1` packs for tighter downstream `840–4,920 B` INT8 budgets | **Ready** (local Metal on Dummy & Smarty via `wgsl.mjs`) | Local Apple Silicon (`Metal`) / **Smarty (M5 Pro)** | MIT | Reuses `teachers/adapters/wgsl.mjs` out of the box; also packs pre-evaluated `.npy`/`.f32` teacher dumps. |
| **`bcjordan/astro-sim`** | `astro-sim` | 6 astrophysics & optical recipes (`EarthOrbitRecipe`, `KerrWavefrontTracer`, `HLLCSolver`, `ISMTurbulenceRecipe` / `adding_doubling_slab`, `blackbody_bt2020`, `FourierPSFPass`), GPU/CPU backends (`cuda`, `metal`, `webgpu`, `cpu`), and `frame.provenance.to_json()` honesty receipt | **Pack ready** (`.npy`/`.f32`/`.rgba`/`.json`); bake when `astro_sim` installed | **Smarty (M5 Pro)** / Linux CUDA | MIT | Probes `ASTRO_SIM_PYTHON`, `/Users/clayton/dev/teachers/.venv/bin/python`, `python3`; returns structured `pack-only` diagnostic with Smarty dispatch instructions when not installed locally. |
| **`voyager-so/physika`** | `physika` | Fluid/cloth/MPM/XPBD physics bake, `--json` inspect/bake/`export-vdb`, `.vsim` binary/JSON column reader | **Pack ready** (pure-Node `.vsim`); CLI bake on Smarty | **Smarty (M5 Pro)** | MIT / Apache-2.0 (upstream) | Dispatch heavy fluid/whitewater rollouts to Smarty via `relic teacher dispatch --host smarty`. |
| **`iamNCJ/MatDuet` + `diff-bpy`** | `matduet` | Procedural Blender node-graph material synthesis & differentiable BRDF/SVBRDF maps | **Pack ready**; sandbox-gated bake | **Sandboxed Linux / Docker** | Research / Apache-2.0 (upstream) | **SECURITY CRITICAL:** MatDuet executes **untrusted agent-generated Python (`bpy`)**. Never run on Dummy or Smarty with host credentials. Adapter refuses `bake` unless `RELIC_MATDUET_SANDBOX=1` inside a credential-free, network-restricted container. |
| **Bloodshot (MetalRT)** | `bloodshot` | Hardware MetalRT path tracing, linear HDR `.rgba`/`.exr` plates, multi-bounce GI/caustics | **Ready** (when `bloodshot` installed) | **Smarty (M5 Pro)** | Internal / Proprietary | Preferred offline 3D path tracer on Apple Silicon; export linear float32 `.rgba` or EXR AOVs. |
| **Blender Cycles / Mitsuba** | `cycles` | Unbiased spectral/RGB path tracing, multi-layer EXR AOVs, Principled/custom BSDFs | **Ready** (when `blender` installed) | **Smarty (M5 Pro)** | GPL-3.0 (Blender) / BSD-3 (Mitsuba) | Use headless `blender --background --python ...` with Metal backend on Smarty; freeze seed & color management (`Raw` / linear Rec.709). |
| **NVIDIA Warp / Taichi / Genesis** | `warp`, `taichi`, `genesis` | Differentiable continuum/rigid/fluid/cloth physics, GPU kernels, `.npy`/`.f32` rollout export | **Pack ready** (pure-Node `.npy`/`.f32`); bake when Python pkg installed | **Linux CUDA** (Warp/Genesis) or **Smarty M5 Pro** (Taichi Metal) | Apache-2.0 (Warp/Taichi/Genesis) | Save C-contiguous `<f4` `.npy` `[N, D_in + D_out]` or raw `.f32` tables for zero-dependency `pack`. |
| **`vgpu-prism` / `r3v`** | via `wgsl` / `bloodshot` pack | Spectral dispersion, prism caustics, and Metal/WebGPU cross-validated reference renders | Reference pipeline (`pack`) | **Smarty (M5 Pro)** | Internal / MIT | Export linear spectral-integrated RGB `.rgba` + analytic Snell/Fresnel base into `rsp-v1`. |
| **JONSWAP FFT** | via `wgsl` / `physika` pack | Ocean gravity-capillary wave spectrum, directional spreading, foam/whitewater Jacobian crests | Reference pipeline (`pack`) | Local Metal / **Smarty (M5 Pro)** | Public domain / MIT | Keep JONSWAP FFT displacement + analytic normal as `base.f32`; distill only breaking/foam/subsurface residual. |

### Verified Smarty M5 Pro Teacher Capability Matrix (`2027-01-01`)

Verified live on **Smarty** (`Mac17,8`, Apple M5 Pro, 18 CPU cores, 20 GPU cores, **Metal 4**, 64 GB unified memory, macOS 27.3.1):

| Teacher | Status | Smarty Path / Venv | Backend | Live Smoke Test |
| --- | --- | --- | --- | --- |
| `bloodshot` | `RUNNABLE` | `/Users/clayton/dev/bloodshot/scripts/bloodshot` | **MetalRT** | `307/307` GPU tests passed (`0 failed`). |
| `physika` | `RUNNABLE` | `/Users/clayton/dev/teachers/.venv/bin/python` (`physika==0.5.0`) | **Metal** (`libphysika_cloth.dylib`) / 18-thread CPU | 10-frame `.vsim` bake in **0.279 s** (92.9 KB, `ok: true`). |
| `cycles` | `RUNNABLE` | `/Applications/Blender.app/Contents/MacOS/Blender` (`5.3.0`) | **Metal** (M5 Pro 20-core GPU) | Headless 64×64 4-SPP Metal render in **0.64 s**. |
| `taichi` | `RUNNABLE` | `/Users/clayton/dev/teachers/.venv/bin/python` (`taichi==1.7.4`) | **Metal** | `ti.init(arch=ti.metal)` kernel in **0.068 s**. |
| `genesis` | `RUNNABLE` | `/Users/clayton/dev/teachers/.venv/bin/python` (`genesis-world==1.8.0`) | **Metal** | `gs.init(backend=gs.metal)` 5-step scene in **26.9 s** (run in separate process from `taichi` to avoid LLVM option collision). |
| `warp` | `RUNNABLE` | `/Users/clayton/dev/teachers/.venv/bin/python` (`warp-lang==1.20.1`) | **CPU** (`arm`; no macOS GPU backend) | `@wp.kernel` CPU smoke in **0.751 s**. |
| `diff-bpy` / `MatDuet` | `RUNNABLE` (`diff-bpy`) / `SANDBOX-ONLY` (`MatDuet`) | `/Users/clayton/dev/teachers/.venv-diffbpy/bin/python` (`Python 3.13`, `bpy==5.2.0`, `torch==2.16.0`) | **Metal (PyTorch MPS)** | 50-step differentiable shader Adam fit in **2.441 s** (`final_loss=0.003786`); outer MatDuet agent loop intentionally disabled outside credential-free sandbox. |
| `wgsl` / `relic` | `RUNNABLE` | `/Users/clayton/dev/vengeance/relic` (Blood `0.0.30`) | **Metal 4 / Chrome 159 WebGPU** | `./build.sh` clean, `.relic/runtime.wasm` 4,554 B zero imports. |

### Smarty Dispatch Protocol

Never run `ssh smarty` directly. Use `relic teacher dispatch <spec.json> --host smarty` to emit a structured T3 dispatch manifest targeting Smarty (`environmentId: "78eeee5d-d941-4f0d-9d1c-8c43f8fef4e3"`), syncing commits via Git (`Dummy <-> GitHub <-> Smarty`) before running `relic teacher bake` and `relic teacher verify` on Smarty.

---

## 4. Curated WebGPU & Shader Reference Catalog

> **Strict provenance & repository policy:** External sites listed below are **private local visual evals and architectural references only**. Never scrape, mirror, vendor, or commit third-party site assets, shaders, or bundles into this repository.

| Reference | Provenance | Visual & Shader Study Takeaways |
| --- | --- | --- |
| `island.davidbalzan.com` | David Balzan — WebGPU procedural island | Layered shoreline bathymetry, foam run-up coupling, horizon atmospheric haze, and clean camera-space water absorption transitions. |
| `mitte.ai/azer/inside-the-human-head` | Mitte / Azer — interactive WebGPU volumetric/surface study | Subsurface translucency under grazing rim lighting, organic micro-relief continuity, and tight frame-budget post-processing. |
| `vgpu.sh/registry` | vGPU shader & compute registry | Composable WGSL compute pass idioms, workgroup shared-memory tiling, and clean buffer-binding layouts across WebGPU devices. |
| `webgpu.toys/still` | WebGPU Toys — `still` | Quiet studio still-life lighting: soft area-light penumbras, subtle indirect bounce tinting, and low-noise analytic + residual shading. |
| `webgpu.toys/vitrine` | WebGPU Toys — `vitrine` | Glass vitrine refraction, internal reflections, chromatic dispersion envelopes, and caustic focus stability under camera motion. |
| `webgpu.toys/fissure` | WebGPU Toys — `fissure` | Deep relief parallax occlusion mapping (POM), grazing-angle self-shadowing, and footprint-filtered micro-cracks without aliasing. |
| `webgpu.toys/moss` | WebGPU Toys — `moss` | Fuzzy/velvety micro-fiber scattering, dual-scale normal/roughness transitions, and soft ambient occlusion in crevices. |
| `prelight` | Prelight — real-time lighting & look-dev reference | Studio key/fill/rim light ratios, linear-to-display tone-mapping separation, and specular highlight energy conservation before bloom. |
| `corsavento.com` | Corsa Vento — automotive WebGPU showcase | Clearcoat dual-lobe BRDF, grazing Fresnel reflection sharpness, wheel-arch ambient occlusion, and clean silhouette anti-aliasing. |
| `ravine.diffusion-0070.chatgpt.site` | Ravine — procedural canyon & atmospheric study | Stratified cliff displacement, aerial perspective depth cueing, and sun-shaft scattering decoupled from terrain albedo. |
| `alpine-viper.pages.dev` | Alpine Viper — high-speed flight & cloud WebGPU study | Tilted smoothstepped 3D cloud sampling, HUD readability over bright HDR sky, Mach/buffet camera cues, and 60 FPS frame pacing. |
| `highpass.alexmichael.net` | High Pass — automotive WebGPU reflection & driving study | Time-sliced double-buffered `256²` `rgba16float` live car cubemap probe + coarse-mip local bounce (`mix(ambient, probe*PI, 0.65)`), dual-lobe clearcoat (`0.045` over `0.42–0.74` metallic base) + specular AA, mip-locked (`fwidth`) `0.6 mm` metallic flakes + angle-dependent paint flop + premultiplied car glass + rain beads, analytical overhead streetlamp ribbon, two-regime damp/puddle normal flattening (97%), and 4-term chase camera. Also wrapped as reusable Relic teacher `teachers/pilots/07-highpass-automotive.wgsl` (Techniques #1 & #5). |
