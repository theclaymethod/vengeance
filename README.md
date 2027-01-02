# Relic v2

Bake a Blood function or a smooth lighting, simulation or material field into an INT8 neural shader. Blood trains the model, writes matching Metal and WGSL kernels, and builds the zero-import WASM decoder. The browser runs inference on WebGPU. No CDN or WebGL fallback.

## Quick start

On Apple Silicon, install Blood 0.0.30, Apple command-line tools, wasm-ld (or Rust’s bundled linker), Node 22, Google Chrome and agent-browser. Chrome needs WebGPU timestamp queries for verification. Set `CHROME` to override the executable. Keep the binary beside its assets in this checkout.

```sh
./build.sh
export PATH="$PWD:$PATH"
mkdir -p .scratch/demo && cd .scratch/demo
relic init
relic bake
relic verify
python3 -m http.server 8080 --bind 127.0.0.1
```

Open [the starter](http://127.0.0.1:8080/). Run `relic watch` in the project directory to update the bundle on save. Reload the page after an edit. Watch waits for two stable reads, then uses 384 quantized updates from the last successful model. A cold bake uses 1,600 Adam updates with INT8 rounding in the last third. Watch and the library report native metrics immediately. Run `relic verify` to attach fresh Chrome measurements. The CLI bake command already does both.

In one project, overlapping `bake` and `verify` commands run one at a time because they share native replay files in `.scratch`. Watch releases the lock between updates and applies the latest stable edit when the project is free. Separate project directories can run in parallel.

## Record a hill climb

Run `relic autoresearch --target light --budget 1024 --trials 2 --max-seconds 5 --out dist/light` with Pulse on your PATH. Each completed search records the saved winner once, even if the baseline wins. The CLI prints the path to a three-second WebGPU movie under `dist/light/capture-*/`. Capture time is separate from the search limit. See the [autoresearch guide](skills/relic-autoresearch/SKILL.md) for the fixed input sweep and how to retry capture without training again.

To try an editable material from this checkout, run `node teachers/edit-fit.mjs --out dist/clay-01`. Then run `node teachers/edit-fit.mjs --from dist/clay-01/teacher.wgsl --set wetness=0.96 --out dist/clay-02`. Each revision saves the source, fitted scattering and analytic highlights. Run `./relic verify --out dist/clay-02` in the original checkout to compare the exported Metal and WebGPU shaders. Search scores use validation views. The independent result is in `certificate.json`.

## Offline teachers (`rsp-v1`) & neural techniques

Use `relic teacher` to probe host adapters, bake or pack offline truth into immutable `rsp-v1` sample packs, verify pack invariants, or emit a Smarty dispatch manifest:

```sh
relic teacher list [--json]
relic teacher bake <spec.json> --out <pack_dir>
relic teacher pack <native_artifact> --adapter <name> --out <pack_dir>
relic teacher inspect <pack_dir> [--json]
relic teacher verify <pack_dir>
relic teacher dispatch <spec.json> --host smarty
```

- [Offline Teachers & `rsp-v1` Reference](docs/teachers.md) — `relic teacher` CLI, `rsp-v1` pack specification, offline teacher catalog (WGSL, Physika, Bloodshot, Cycles, Warp/Taichi/Genesis, MatDuet), Smarty dispatch, and curated WebGPU visual references.
- [Neural Lighting & Simulation Techniques](docs/techniques.md) — The six `840–4,920 B` INT8 residual techniques (hybrid BRDF, shared-trunk FiLM GI, iterative-solver surrogate, refractive caustics, band-limited glints/POM, and subspace secondary motion), plus the 5-rung ablation gate and `rsp-v1` training handshake.
- [Architecture ablations](docs/techniques/INDEX.md#architecture-ablations-relic-h2h-arch) — `relic techniques --archs` lists `hashgrid`, `atrous`, `convgru`, `curl`, `tilemoe`, `film` and `threert`. `relic h2h arch --model <id> --out <dir>` runs one through the external `research/architectures/run.mjs` harness and reports no metrics itself. `relic h2h arch --pareto` compares finished CPU reports and measured mobile/desktop timings by exact Pareto dominance.
- [Multi-Scale Neural Layering](docs/multiscale.md) — Reusable `1 mm → 100+ km` floating-origin (`Float64 → Float32` split), `C²` logarithmic band solver, `fwidth` Nyquist footprint gating, and concatenated INT8 stack loader (`web/multiscale.js`, `web/multiscale.wgsl`).

## Explore the WebGPU examples

Serve this checkout with `python3 -m http.server 17907 --bind 127.0.0.1` and open [the homepage](http://127.0.0.1:17907/) in a WebGPU browser to play the live demos and walk the gallery. Add `?bundle=./dist/relic.json` to view a baked field instead. See the full [examples directory](examples/README.md) (backed by [`examples/catalog.json`](examples/catalog.json)).

- [Tide](http://127.0.0.1:17907/examples/tide/) · Stir a bioluminescent shoreline. [Source](examples/tide/)
- [Wet asphalt](http://127.0.0.1:17907/examples/asphalt/) · Steer through the rain, switch cars and pause to inspect the tire wakes. [Source](examples/asphalt/)
- [Pool](http://127.0.0.1:17907/examples/pool/) · Make ripples, go underwater and compare the light patterns with a traced reference. [Source and training](examples/pool/)
- [Statue](http://127.0.0.1:17907/examples/statue/) · Change the floor from crimson to emerald and watch light bounce onto the sculpture. [Source and training](examples/statue/)
- [Maverick](http://127.0.0.1:17907/examples/maverick/) · Fly a canyon run lit through a small cloud-scattering network. [Source](examples/maverick/)
- [Slop City](http://127.0.0.1:17907/examples/slop-city/) · Drive or web-swing down a rainy avenue. Bake its materials first. [Source](examples/slop-city/)
- [Paper Alchemy](http://127.0.0.1:17907/examples/origami/) · Fold one sheet between Butterfly, Lotus, Plane and Cat. [Source](examples/origami/)
- [Cascade](http://127.0.0.1:17907/examples/cascade/) · Orbit ribbons of cubes, prisms and spheres lit by a small neural field. [Source](examples/cascade/)
- [Tidal glaze](http://127.0.0.1:17907/examples/relief/) · Compare a Blood reference and typed neural shader under moving light. [Source](examples/relief/)
- [SDF Singularity](http://127.0.0.1:17907/examples/sdf-singularity/) · Race five rivals through five worlds joined by spherical gates. [Source](examples/sdf-singularity/)
- [Wormhole Tokyo](http://127.0.0.1:17907/examples/wormhole-tokyo/) · Light two beacons in Kyoto, then fly through the sphere into Tokyo. [Source](examples/wormhole-tokyo/)
- [The Relay](http://127.0.0.1:17907/examples/the-relay/) · Scrub a Mars rover sequence from a short film. Build its scenery first. [Source](examples/the-relay/)

Pool and Statue are standalone WebGPU studies with custom networks. Tide, Wet asphalt, Paper Alchemy, Cascade, and Tidal glaze demonstrate reusable Relic passes and baked fields. Sibling and hosted showcase demos (Arrow over Black Sand, Pocket Tokyo, Pillars of Creation, and Sunspire Citadel) are linked from [`examples/catalog.json`](examples/catalog.json) and [`examples/README.md`](examples/README.md) without copying their engines into this repository.

## Studio lighting in Blood

[studio/](studio/README.md) holds the declarative `vgpu` layer over bgpu with the PBR studio and grading shaders. It is a separate Blood workspace, so `./build.sh` does not build it.

## Run water and volume lighting

[Tide](examples/tide/README.md) shows how to stir a glowing shoreline using a WebGPU device and command encoder. The [volume lighting pass](web/volume/README.md) is available separately.

## Relight a learned surface

[Wet asphalt](examples/asphalt/README.md) uses the relief field as a roadbed for rain, tire wakes and reflected traffic. Pause a pass to inspect the depth and flow underneath each car.

[Try Tidal glaze](examples/relief/README.md) from this checkout. Drag the light across a Blood reference and a typed neural shader, inspect the predicted normal, height and roughness maps, then adapt the WGSL or Pulse recipe. The example reports angular error and shows where the repeating tile breaks down.

## Set a quality floor and a GPU time budget

For a standalone screen field, ask Blood for the fastest measured schedule meeting both bounds. This example requests at least 38 dB RGB PSNR and at most 1 ms median Metal GPU time at 1080p.

```sh
relic bake --target light --min-psnr 38 --max-ms 1 --coarse-grid 6 --out dist/light
relic verify --out dist/light
```

The library uses the same planner. Call it inside the same `provide` block as `.run()`. The CLI also replays in Chrome.

```blood
relic.Relic.target(.Light).coarseGrid(6).output("dist/light").plan(38.0,1.0)?
```

- **Search.** Blood trains up to five widths under the byte cap. It ranks a 4 × 4 grid of cells by squared RGB error, then tries routing the highest-error cells to the original teacher for the smallest and most accurate models. Each quadrant is neural, exact (all teacher samples), or hybrid (both). Neighboring tiles use the same decision at shared endpoints. Exact still interpolates between endpoints at the requested pitch.
- **Selection.** Up to 16 schedules run on one Metal device in alternating order. Each gets two warm-ups and seven timed command buffers. The planner filters the measured quality/time Pareto frontier and selects the fastest qualifying schedule. The budget covers the tiled GPU pass at z = 0.43 and w = 0.57. It excludes training, upload, readback and presentation. Chrome timestamps are independent.
- **Error.** Calibration compares bilinearly reconstructed RGB to the dense teacher at 16,384 random pixels with varying z and w. After selection, both 24,576 fresh grid samples and the ordinary 8,192 held-out point predictions must meet the floor. These are empirical, pooled measurements. Individual views and pixels can be worse. A failed search or independent validation exits nonzero before writing the bundle. Only the bounded set of candidates was searched.
- **Diagnostics.** `plan.json` records the device, limits, per-cell squared error sums, raw times, frontier membership and zero-based selected index. Match its `manifest_crc32` against the bytes of `relic.json`. Cells are row-major from the top left, with bit zero of `exact_mask` at the top left. A set bit runs the teacher. A zero mask omits the teacher code. The optional `// --- residual ---` section before the teacher defines `residualBase(p)` for planned bakes. The light example integrates the union of three sphere silhouettes over 16 strips of the sun disk. It weights ambient light by projected solid angle and learns the remaining error against the original 128 paths.
- **Replay.** `certificate.json` includes five moving 1080p views with paired same-grid timings, dense-reference PSNR, frame-difference RMSE and bitwise Metal/WebGPU checks. Single-target replay writes `.scratch/light-comparison.png` and `.scratch/light-weakest.png`. The latter shows the motion frame with the lowest `matched_psnr` against the equal-grid teacher. `frame_psnr` always uses the dense teacher. The existing point PSNR caps perfect agreement at 200 dB. Use the grid PSNR to see interpolation error.

Use the updated [loader](web/relic.js) with planned version 3 bundles. Call `await field.render(canvas, z, w)` with normalized coordinates. For custom tiled dispatches, the uniform ends with one extra float4 containing z, w, 0, 0 after the decoded weights. Legacy screen and typed bundles keep their original layout. Planning supports `--budget` and `--emit` and is separate from watch, adapters, shared rooms and typed fields.

## Bake a typed Blood function

```sh
relic bake --struct teachers/surface.blood --out dist/surface --emit tally,pulse
relic verify --out dist/surface
```

[The example](teachers/surface.blood) maps six values to five. Change the two records and the body of `teacher` together. Blood compiles and runs the function locally. Only bake source you trust. Outside the checkout the sampler prefers the installed Blood 0.0.30 toolchain. Set `BLOOD` to an executable path to select a compiler explicitly. Use a standalone, standard-library Blood file with a namespace and no `main`. The CLI finds the record names from the function signature.

```blood
namespace glaze

@derive(Copy)
pub struct Sample { uv:[f32;2], wet:bool }
@derive(Copy)
pub struct Glaze { shine:f32, albedo:[f32;2] }

pub fn teacher(p:Sample) -> Glaze {
    Glaze { shine:if p.wet { 0.8 } else { 0.2 }, albedo:p.uv }
}
```

Use flat records with 1–32 lanes each. Supported fields are `f32`, `bool` and arrays of two, three or four `f32` values. Use identifiers valid in Blood, WGSL and Metal. Keep floats in [0,1]. Boolean lanes use 0 or 1 and threshold at 0.5. The generated `neural` function takes and returns named structs. The manifest's `schema.input` and `schema.output` preserve field order and lane counts. The model includes every lane in training and reports error across every output.

```js
import {loadRelic} from './web/relic.js'
const field = await loadRelic('./dist/surface/relic.json')
const [r,g,b,roughness,sheen] = await field.evaluate(
  new Float32Array([0.2,0.7, 0.3,0.4,0.9, 1]))
field.uniform.destroy()
```

Pass one or more rows packed without padding. Point fields expose `evaluate`. The screen targets below expose `render` and support a coarse grid, watch and room adapters. Typed verification regenerates the shaders and replays 8,192 points against the teacher snapshot and labels cached under `.relic/`. Re-bake after changing the teacher or moving to a new project.

## Share one trunk across rooms

```sh
relic bake --shared-trunk --rooms dawn,dusk --emit tally,pulse
relic verify --out dist/rooms
```

Each name selects `rooms/NAME.json` with a gain and, optionally, `rooms/NAME.wgsl` in place of the selected target's teacher. The first room learns the stem and recurrent matrix. Later rooms freeze both and fit the FiLM coefficients and output head. Put a representative room first. The example uses two gains on the same geometry.

The default light collection stores one 3,536-byte trunk in `dist/rooms/weights.int8.bin` and a 312-byte `adapter.int8.bin` in each room directory. The sim and material defaults use 360-byte adapters. Load `dist/rooms/dusk/relic.json` as usual and keep the parent directory intact. `rooms.json` lists the rooms and byte counts. These sizes cover packed parameters. Each room also has its own shaders, manifest, decoder and certificate.

## Export to Tally and Pulse

```sh
relic bake --emit tally --emit pulse
```

Both options add files to the standard bundle. Use either one alone or combine them as `--emit tally,pulse`.

- **Tally** gets `tally.wgsl`. Concatenate `field.tally` with the particle compute shader and bind `field.uniform` at group 0, binding 0. The screen targets expose `eval_neural_particle_light(pos,density,light_dir)` and `neural_curl(p,time)`. The first maps local XY, density and light alignment into the field and returns luminance. The second rotates points by an angle sampled from the red channel. Both functions sample the baked field. Typed fields expose their own `neural(input)` instead.
- **Pulse** gets `pulse.metal`. Load the source with Metal's `makeLibrary` and select `pulseField`. For a screen target, bind decoded float weights at buffer 0 and a writable 1920 × 1080 RGBA texture at texture 0. Dispatch 1920 × 1080 **one-dimensional** threads in groups of 64. This matches the reference slice. For other frame sizes and animation, call `neural(float4(uv,z,w),weights)` from a custom kernel. For a typed field, buffer 0 holds decoded weights followed by packed input rows, buffer 1 receives the output rows and each thread evaluates one row.

## Display a screen field

The WebGPU `render(canvas)` path evaluates shared grid points once and interpolates directly in the display pass. At a six-pixel pitch it stores 321 × 181 RGBA32F values (929,616 bytes) in place of a full intermediate 1080p frame (33,177,600 bytes). The exported `tiled` compute entry point remains available when you need all pixels in a buffer. Baked shader files and certificates are unchanged.

## Pick a screen field

| Target | Teacher | Width / frequency | Packed weights |
|---|---|---:|---:|
| light | 128 paths, up to three diffuse bounces | 52 / 2 | 3,848 B |
| sim | 72 midpoint steps through moving vortices | 60 / 2 | 4,920 B |
| material | 144 microfacet and scattering samples | 60 / 5 | 4,920 B |

Edit `scene.json` to change gain in (0, 4], or edit the selected file in `teachers/`. Keep the base and teacher functions and their separator. Default bakes include only the analytic base and learned residual. Planned bakes can also include the teacher for exact regions. Write simple WGSL functions with signatures on their own lines at column zero, inferred locals and shared Metal math operations. The translator handles this subset. Each function takes normalized XYZW and returns RGB. The fourth input is continuous. The velocity example stores signed components with a 0.5 bias.

`--budget` caps packed weights at 1,024–8,192 bytes. Smaller budgets narrow the hidden layer in multiples of four. Defaults use the winning configurations of the 432-trial compiler study. Each run trains one model. The FiLM layer modulates a shared transform twice with opposite signs. Inputs stay floating point. `--coarse-grid` sets a spacing of 1–32 pixels, default 6. Each group of 64 lanes shares an 8 × 8 lattice and fills 7 × 7 cells bilinearly. These kernels target smooth 1920 × 1080 slices at z = 0.43 and w = 0.57. Keep sharp visibility and silhouettes in the renderer.

## Use the bundle

```js
import {loadRelic} from './web/relic.js'
const field = await loadRelic('./dist/relic.json')
await field.render(document.querySelector('canvas'))
```

Serve over HTTPS or localhost. Pass an existing GPUDevice as the second argument to share a device. The returned `code` and `uniform` expose the WGSL and decoded weights for custom pipelines. The starter displays **WebGPU required** when no adapter exists.

Screen fields keep one grid of neural samples per field. Repeating a view on any canvas redraws the image using that grid. Changing either view coordinate recomputes it. If your own code writes decoded weights into the uniform, call `field.invalidate()` before the next render. Use `field.destroy()` to release the grid and uniform when the screen field is no longer needed. Typed fields evaluate each supplied batch independently and still use `field.uniform.destroy()` for cleanup.

- `relic.json` specifies the target, layout, pitch, budget and checksums. Version 1 uses offset INT8, decoded as (byte − 128) / 160 in stem, body, FiLM and head order. This is a new format. Keep older Lightfit and BNC1 files with their original loaders.
- `weights.int8.bin`, `runtime.wasm`, `shader.wgsl` and `shader.metal` travel with the manifest. The 8 KiB cap applies to packed weights. WASM has a separate 12 KiB cap. Decoded weights use four bytes each.
- For a standalone adapter with a local copy of the trunk, bake a parent, edit the room, then run `relic bake --target light --adapter dist --out dist/room2`. Use the same target and width. The room directory contains a byte-identical copy of the frozen stem and recurrent matrix, plus `adapter.int8.bin` for the two modulation vectors and four-channel head. Deduplicate the trunk when deploying multiple rooms. The local files are self-contained. The adapter adds 312 or 360 bytes at the default widths.
- `certificate.json` records empirical errors and, following Chrome verification, GPU timings and parity. CRCs detect accidental mixing. Only load trusted shaders and WASM.

## Import from Blood

Add `pkg`, `loader` and `vgpu-metal` to the workspace alongside your app. Declare the two path dependencies and FFI permission as in the root package. Start in an initialized project directory with `.relic/runtime.wasm`.

```blood
provide { std.Unsafe, std.sys.Host, vgpu_metal.Metal, relic.Blas } {
    relic.Relic.target(.Light).budget(8192).coarseGrid(6).run()?
}
```

Chain `.output(path)`, `.adapter(parent)` and `.emit("tally").emit("pulse")` before `.run()`. Use `.sharedTrunk(["dawn","dusk"])` or `.bakeStruct("teachers/surface.blood")` as the final call for those workflows. Set the collection output with `.output("dist/rooms")`. See [the builder](pkg/src/relic.blood) and [CLI](src/main.blood) for effects and errors.

## Measurements

Chrome 159 on an Apple M1 Max, 1080p, six-pixel grid. The links include the raw samples from the proof run. Timing varied across replays, especially for the dense simulation.

| Target | Held-out PSNR | SSIM | Dense teacher → baked | Speedup | Equal spacing | Metal ↔ Chrome |
|---|---:|---:|---:|---:|---:|---:|
| [light](results/light.json) | 38.33 dB | 0.9848 | 17.478 → 0.887 ms | 19.7× | 0.81× | ∞ dB |
| [sim](results/sim.json) | 36.68 dB | 0.9725 | 48.852 → 1.186 ms | 41.2× | 1.55× | ∞ dB |
| [material](results/material.json) | 35.13 dB | 0.9867 | 36.152 → 1.190 ms | 30.4× | 1.27× | ∞ dB |

The [typed surface](results/surface.json) reached 49.51 dB on the held-out set. All 40,960 output values matched across backends. The [dawn](results/dawn.json) and [dusk](results/dusk.json) adapters reached 39.64 and 37.19 dB on their own held-out points. This run measures two gains on a shared scene. It does not compare generalization against a joint model.

## Reproduce the proof

From the checkout after building, or from the initialized project with relic on PATH, run

```sh
for t in light sim material; do
  relic bake --target "$t" --out "dist/$t" --emit tally,pulse
done
relic bake --struct teachers/surface.blood --out dist/surface --emit tally,pulse
relic bake --shared-trunk --rooms dawn,dusk --emit tally,pulse
relic verify --all
```

The final command checks the three screen targets, plus the surface and room examples when present in those directories. It writes `.scratch/relic-v2-proof.png` and the original `.scratch/relic-proof.png`. Run `node chrome.mjs --serve` from the checkout after replay to inspect the comparison and toggle the analytic base. Each verification creates fresh 1080p float readbacks under `.scratch`. They are disposable.

- Training uses 16,384 points. Verification rereads the exported bytes, checks generated code against local sources, recomputes native errors, and compares them with the saved certificate. PSNR pools unit-peak RGB errors on 8,192 held-out points. p99 uses each point’s worst channel. SSIM averages 8 × 8 luminance windows on a 96 × 64 slice. Jitter is RMS second difference over eight 513-position sweeps. A flat step changes every channel by less than 10⁻⁷.
- Chrome compares 6,220,800 RGB floats per kernel before display. Both dense and tiled outputs must match exactly on the verifying device. Exact matches use the JSON string `"Infinity"`. A separate sweep checks 150 distinct scanlines. Neither backend agreement nor sampled errors guarantee accuracy between samples.
- Timings are medians of five alternating, warmed GPU timestamp passes. Readback and presentation are excluded. The certificate also reports submission-to-completion times. Speedup compares dense teacher to tiled model. Check `matched_speedup` for the teacher at equal spacing, which can be faster and more accurate.

MIT. Based on blood-neural-compiler at bb9c5c5a and the workflow in blood-neural-bake at 0fb983c5. The vendored blood-vgpu Metal package comes from ef59c505 with a local queue-drain update for Blood 0.0.28.
