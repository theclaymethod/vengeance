# Vengeance

Bake a smooth four-input field into an INT8 neural shader. Blood trains the model, writes matching Metal and WGSL kernels, and builds the zero-import WASM decoder. The browser runs inference on WebGPU. No CDN or WebGL fallback.

## Quick start

On Apple Silicon, install Blood 0.0.28, Apple command-line tools, wasm-ld (or Rust’s bundled linker), Node 22, Google Chrome and agent-browser. Chrome needs WebGPU timestamp queries for verification. Set `CHROME` to override the executable. Keep the binary beside its assets in this checkout.

```sh
./build.sh
export PATH="$PWD:$PATH"
mkdir -p .scratch/demo && cd .scratch/demo
vengeance init
vengeance bake --target light
vengeance verify
python3 -m http.server 8080 --bind 127.0.0.1
```

Open [the starter](http://127.0.0.1:8080/). Run `vengeance watch --target light` in the project directory to update the bundle on save. Reload the page after an edit. Watch waits for two stable reads, then uses 384 quantized updates from the last successful model. A cold bake uses 1,600 Adam updates with INT8 rounding in the last third. Watch and the library report native metrics immediately. Run `vengeance verify` to attach fresh Chrome measurements. The CLI bake command already does both.

## Pick a field

| Target | Teacher | Width / frequency | Packed weights |
|---|---|---:|---:|
| light | 128 paths, up to three diffuse bounces | 52 / 2 | 3,848 B |
| sim | 72 midpoint steps through moving vortices | 60 / 2 | 4,920 B |
| material | 144 microfacet and scattering samples | 60 / 5 | 4,920 B |

Edit `scene.json` to change gain in (0, 4], or edit the selected file in `teachers/`. Keep the two functions and separator. The prefix defines the cheap analytic base. Only this prefix and the learned residual enter the runtime. Write simple WGSL functions with signatures on their own lines at column zero, inferred locals and shared Metal math operations. The translator handles this subset. Each function takes normalized XYZW and returns RGB. The fourth input is continuous. The velocity example stores signed components with a 0.5 bias.

`--budget` caps packed weights at 1,024–8,192 bytes. Smaller budgets narrow the hidden layer in multiples of four. Defaults use the winning configurations of the 432-trial compiler study. Each run trains one model. The FiLM layer modulates a shared transform twice with opposite signs. Inputs stay floating point. `--coarse-grid` sets a spacing of 1–32 pixels, default 6. Each group of 64 lanes shares an 8 × 8 lattice and fills 7 × 7 cells bilinearly. These kernels target smooth 1920 × 1080 slices at z = 0.43 and w = 0.57. Keep sharp visibility and silhouettes in the renderer.

## Use the bundle

```js
import {loadVengeance} from './web/vengeance.js'
const field = await loadVengeance('./dist/vengeance.json')
await field.render(document.querySelector('canvas'))
```

Serve over HTTPS or localhost. Pass an existing GPUDevice as the second argument to share a device. The returned `code` and `uniform` expose the WGSL and decoded weights for custom pipelines. Destroy the uniform when done. The starter displays **WebGPU required** when no adapter exists.

- `vengeance.json` specifies the target, layout, pitch, budget and checksums. Version 1 uses offset INT8, decoded as (byte − 128) / 160 in stem, body, FiLM and head order. This is a new format. Keep older Lightfit and BNC1 files with their original loaders.
- `weights.int8.bin`, `runtime.wasm`, `shader.wgsl` and `shader.metal` travel with the manifest. The 8 KiB cap applies to packed weights. WASM has a separate 12 KiB cap. Decoded weights use four bytes each.
- To share a trunk, bake a parent, edit the room, then run `vengeance bake --target light --adapter dist --out dist/room2`. Use the same target and width. The room directory contains a byte-identical copy of the frozen stem and recurrent matrix, plus `adapter.int8.bin` for the two modulation vectors and four-channel head. Deduplicate the trunk when deploying multiple rooms. The local files are self-contained. The adapter adds 312 or 360 bytes at the default widths.
- `certificate.json` records empirical errors and, following Chrome verification, GPU timings and parity. CRCs detect accidental mixing. Only load trusted shaders and WASM.

## Import from Blood

Add `pkg`, `loader` and `vgpu-metal` to the workspace alongside your app. Declare the two path dependencies and FFI permission as in the root package. Start in an initialized project directory with `.vengeance/runtime.wasm`.

```blood
provide { std.Unsafe, std.sys.Host, vgpu_metal.Metal, vengeance.Blas } {
    vengeance.Vengeance.target(.Light).budget(8192).coarseGrid(6).run()?
}
```

Use `.output(path)` and `.adapter(parent)` before `.run()` to customize the destination and frozen trunk. See [the builder](pkg/src/vengeance.blood) and [CLI](src/main.blood) for effects and errors.

## Measurements

Chrome 159 on an Apple M1 Max, 1080p, six-pixel grid. The links include the raw samples from the proof run. Timing varied across replays, especially for the dense simulation.

| Target | Held-out PSNR | SSIM | Dense teacher → baked | Speedup | Equal spacing | Metal ↔ Chrome |
|---|---:|---:|---:|---:|---:|---:|
| [light](results/light.json) | 38.33 dB | .9848 | 21.754 → 1.178 ms | 18.5× | 0.93× | ∞ dB |
| [sim](results/sim.json) | 36.68 dB | .9725 | 78.035 → 1.157 ms | 67.5× | 1.60× | ∞ dB |
| [material](results/material.json) | 35.13 dB | .9867 | 51.591 → 1.139 ms | 45.3× | 1.40× | ∞ dB |

## Reproduce the proof

From the checkout after building, or from the initialized project with vengeance on PATH, run

```sh
for t in light sim material; do
  vengeance bake --target "$t" --out "dist/$t"
  vengeance verify --out "dist/$t"
done
vengeance verify --all
```

The final command writes `.scratch/vengeance-proof.png`. Run `node chrome.mjs --serve` from the checkout after replay to inspect the comparison and toggle the analytic base. Each verification creates fresh 1080p float readbacks under `.scratch`. They are disposable.

- Training uses 16,384 points. Verification rereads the exported bytes, checks generated code against local sources, recomputes native errors, and compares them with the saved certificate. PSNR pools unit-peak RGB errors on 8,192 held-out points. p99 uses each point’s worst channel. SSIM averages 8 × 8 luminance windows on a 96 × 64 slice. Jitter is RMS second difference over eight 513-position sweeps. A flat step changes every channel by less than 10⁻⁷.
- Chrome compares 6,220,800 RGB floats per kernel before display. Both dense and tiled parity must reach 40 dB. Exact matches use the JSON string `"Infinity"`. A separate sweep checks 150 distinct scanlines. Neither backend agreement nor sampled errors guarantee accuracy between samples.
- Timings are medians of five alternating, warmed GPU timestamp passes. Readback and presentation are excluded. The certificate also reports submission-to-completion times. Speedup compares dense teacher to tiled model. Check `matched_speedup` for the teacher at equal spacing, which can be faster and more accurate.

MIT. Based on blood-neural-compiler at bb9c5c5a and the workflow in blood-neural-bake at 0fb983c5. The vendored blood-vgpu Metal package comes from ef59c505 with a local queue-drain update for Blood 0.0.28.
