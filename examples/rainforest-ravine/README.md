# Rainforest Ravine — Pure-WebGPU Relic Neural 1-for-1

A pure-WebGPU, zero-3D-asset neural shader 1-for-1 recreation inspired by the **"Ravine"** procedural WebGPU rainforest canyon & waterfall demo shared by **[@socialfi_sensei](https://x.com/socialfi_sensei)** ([original post](https://x.com/socialfi_sensei/status/2138511422778929270), live demo at `https://ravine.diffusion-0070.chatgpt.site`).

> **Credit:** Visual composition, rainforest ravine framing, central waterfall plunge pool, mossy right-bank stone arch, sandy cobble cove, overhanging palms/vines, and underwater Snell's-window dive concept inspired by [@socialfi_sensei](https://x.com/socialfi_sensei/status/2138511422778929270). All WGSL shaders, procedural geometry, neural radiative transfer teacher, and WebGPU host code in this directory are authored from scratch for Relic (`vengeance`).

## How it renders

No meshes, textures or images ship with the demo. Everything is generated at load (about 2 s on an M5 Pro):

1. `world.js` meshes a rock SDF with sparse surface nets, then scatters ferns, shrubs, palms, bamboo, ivy, lianas, moss sprigs, stones and leaf litter over it from a fixed seed.
2. `bake.wgsl` evaluates the INT8 neural field into three 32³ lookup volumes (foliage, mist, lagoon), and bakes tiling noise, a moss texture, and a sky-visibility + bounce light volume.
3. `renderer.js` draws each frame: half-res water mirror, 4x MSAA scene (`scene.wgsl`), then half-res fog, sunbeams and ambient occlusion, bloom and the grade (`post.wgsl`).

Sunlight is art-directed. Plants inside the `GAPS` corridors in `world.js` cast no shadow, and the near bank and cove use projected dapples, because the real cliffs would leave them dark.

## Neural Radiative Transfer Bundle (`bundle/`)

Trained via `vengeance autoresearch` (error-guided sampling + cosine QAT, strictly under the 8 KB budget) from `teacher.wgsl`:

- **Unified 4D Radiance Field `p ∈ [0,1]^4`:**
  - `p.x`: Nonlinearly warped optical depth / foliage thickness / water depth (`τ = 4.4x² + 0.72x`)
  - `p.y`: `0.5 · dot(V, L) + 0.5` (forward-scatter sunbeams, backlit fern translucency, underwater caustic shafts)
  - `p.z`: `0.5 · dot(N, L) + 0.5` or vertical canyon elevation (`0 = pool`, `1 = sunlit canopy crown`)
  - `p.w`: Continuous medium regime driving recurrent FiLM (`±r.w`) across **mossy rainforest foliage GI/SSS** (`0.0–0.35`), **8-order Mie waterfall mist & sunbeams** (`0.35–0.68`), and **Petzold emerald lagoon & underwater caustics** (`0.68–1.0`)
- **Packed INT8 Size:** **`2,904 B`** (`w = 44`, `f = 5`, `weights.int8.bin`), verified & decoded at startup via zero-import Blood `runtime.wasm` (CRC32-checked).
- **Held-Out Quality (`bundle/autoresearch.json`):**
  - **PSNR:** **`49.42 dB`** (`+5.17 dB` over `44.25 dB` uniform baseline)
  - **SSIM:** **`0.9979`**
  - **p95 error:** `0.0086` · **max error:** `0.0266` (down from `0.1174` baseline)
  - **Winning recipe:** `error-guided-r2`, `14,000` steps, `lr = 0.0055`, cosine schedule, `qat_start = 0.88`, `residual_weight = 0.4`

## Runtime & Verification (Smarty, Apple M5 Pro, Headless Chrome WebGPU)

- **Renderer:** Pure WebGPU (`0` WebGL contexts, `0` console errors, `0` WebGPU validation errors, `0` external network requests).
- **Performance:** **`60 FPS`** at **`1920×1080`** in all four modes (`59.98–60.03` averaged over 200 frames, vsync-capped). GPU time per frame: hero `12.9 ms`, dive `11.0 ms`, tour `10.4 ms`, basin `9.2 ms`.
- **Interactive Modes:**
  - `Hero Ravine` (`?mode=hero`): Establishing ravine framing matching the opening shot
  - `Canyon Tour` (`?mode=tour`): 12-second glide over the emerald pool, underwater dive, and resurface at the waterfall
  - `Underwater Dive` (`?mode=dive`): Submerged Snell's window + turquoise underwater god-rays
  - `Waterfall Basin` (`?mode=basin`): Close-up basin framing
  - `WASD / QE` + pointer drag for free exploration; `H` or `?hud=0` hides the HUD for clean captures. `?t=4.2` freezes time at one moment.

## Re-bake & Run Locally

```sh
# Re-fit the INT8 neural bundle with Relic autoresearch
./vengeance autoresearch --target material \
  --teacher examples/rainforest-ravine/teacher.wgsl \
  --budget 2904 --trials 24 --max-seconds 60 \
  --out examples/rainforest-ravine/bundle

# Serve locally (pure WebGPU, 0 external requests)
python3 -m http.server 8080 --directory examples/rainforest-ravine
# Open http://127.0.0.1:8080/index.html
```
