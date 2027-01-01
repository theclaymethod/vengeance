# Relic × Aether Forest Trail

The visual inspiration for this autumn drive is [foresttrail.pages.dev](https://foresttrail.pages.dev/). This implementation generates its own 4WD wagon, terrain, trees, leaves, rocks, lighting and sound locally. It loads no assets from the reference site.

Serve the repository root with `python3 -m http.server 18432 --bind 127.0.0.1` and open [Forest Trail](http://127.0.0.1:18432/examples/forest-trail/) in Chrome with WebGPU. The wagon cruises on its own. Use WASD or the arrow keys to take over, and drag to look around it. On a touchscreen, drag on the left to drive and on the right to look. Cruise hands the wheel back. Open **Light** to change the weather or the sun’s azimuth. Sound starts muted and adds wind, birds, the engine and wet tires.

Under **Light**, pick Overcast Mist, Golden Hour, Dawn or Dusk, or open the page with `?light=mist`, `golden`, `dawn` or `dusk`. Overcast Mist is the default. The headlights burn at dusk and run as low beams at dawn. The taillights glow only at dusk.

## Mud and wagon

A compute pass updates a 256 × 2,560 texture every frame. Each texel stores mud displacement, ripple height, ripple speed and freshness. The tires press lugged tracks, push up berms and start waves in the puddles. Fresh mud slumps, then recovers slowly. The two ruts are shallow and part of the terrain, so water stands along most of their floors and leaves damp rims and exposed tread around it. The trail repeats every 64 units, so the wagon meets its own tracks on the next lap.

Four independent springs carry the wagon over the same height function that the GPU draws ([grove.js](grove.js) mirrors [common.wgsl](common.wgsl), so change both together). Up to 8,192 droplets follow the wheels. Grass leans away from the wagon and springs back.

## Ground textures

The ground shader adds the sharp chevron lugs as height, so they hold their edges where they break the water. Loam crumbs and grit come from a 512 × 512 normal and height map that [grove.js](grove.js) draws at load. Squeeze folds beside the ruts and the ripples on the water sample the Relief tile from [teachers/relief.blood](../../teachers/relief.blood), a 1,400-byte Relic struct field decoded once into a 256 × 256 texture.

Each headlight is an analytic cone. It lights the ground, trunks, rocks and haze, and casts no shadows.

## Light

The four lights share one 3,536-byte INT8 trunk and add a 312-byte FiLM adapter each, 4,784 bytes. With the 1,400-byte relief tile the network weights come to 6,184 bytes (6.04 KiB). The shaders, Wasm decoder, textures built at load time and the palettes in [trail.js](trail.js) are separate.

One inference per 6 × 6 screen pixels takes canopy gaps, sun alignment, height above ground and 16 shadowed samples along the view ray. Its three outputs drive indirect fill, leaf transmission and air scattering. Each network learns the analytic teacher in [rooms](rooms). Colors, sun height, fog density and grade come from the palette, not from the network.

Golden Hour trains the trunk and matches its teacher at 48.9 dB on held-out points. The other three fit only their adapters and reach 35.6 dB (mist), 35.5 dB (dawn) and 35.3 dB (dusk). Metal and WebGPU outputs are identical for all four.

Rebuild from this directory after `./build.sh` at the repository root.

```sh
mkdir -p .relic && cp ../../.relic/runtime.wasm .relic/
../../relic bake --shared-trunk --rooms golden,mist,dawn,dusk --target light --emit tally --out model
../../relic bake --struct ../../teachers/relief.blood --budget 1536 --emit tally --out model/relief
```

## Lens

Temporal accumulation settles the edges, soft shadows and dithered window glass. The depth of field weights four taps by focus and brightness into a half-size image, gathers a 41-tap disc, then resolves it with four more taps. A tap counts only when its blur circle reaches the pixel, so the background cannot bleed over the wagon. A filmic curve finishes the frame.

On an M1 Max in headless Chrome 159 at 1920 × 1080, five-second drives averaged 60 FPS under all four lights, with no frame arriving later than 25 ms. Rendering 150 frames back to back cost about 5.3 ms per frame.

For a clean four-second capture, append `?film` and call `forestFrame(i / 60)` in sequence for frames 0 through 239. `forestLight('dusk')` switches the light. Read the canvas in the same task after each draw so that the current WebGPU texture is still available.
