# Tide

From the Relic root, run `python3 -m http.server 17907 --bind 127.0.0.1`.
Open [Tide](http://127.0.0.1:17907/examples/tide/) in a WebGPU browser.
Everything loads locally. If reduced motion is on, press **Resume** first.

Tap the near water or drag with one or two fingers. Lift either finger to
let its trail drift and fade while the other keeps stirring. Switching between **Learned** and **Numerical**
changes future steps and keeps the current water state. For a controlled
comparison start two instances from rest with identical input.

## Touch and glow

`touch.js` and `touch.wgsl` add a 512 × 320 grid (1.6 cm cells, 120 Hz) over
x from −4 to 4 m and z from 1 to 6 m. It belongs to this example, on top of the
shared water solver, which still receives the same strokes.

- A pressed finger is a moving hollow with a raised rim and a small bow wave.
  Lifting it lets the water rebound.
- Plankton keep a short flash, a slower afterglow and a light reserve that
  drains when stirred and refills over about seven seconds.
- Glow breaks into filaments and grains and passes through a filmic curve, so
  strong strokes keep their texture instead of clipping to flat cyan.
- Still water has sparse blinks and faint lapping at the rocks.

The waves are a plain damped wave equation, so long and short ripples travel at
the same speed.

### Credit

The finger hollow and bow wave, the flash, afterglow and reserve model, the
blue emission ramp and the filmic curve are adapted from
[Glowing Plankton](https://github.com/aureliengmz/Glowing-plankton) by
Aurélien Gmz ([@Aurelien_Gz](https://x.com/Aurelien_Gz), Lumaris), studied at
commit [c324005](https://github.com/aureliengmz/Glowing-plankton/tree/c324005acc6c01a8ce7f3bfbf085be79a236331f).
See the [live demo](https://aureliengmz.github.io/Glowing-plankton/) and
[its MIT license](GLOWING-PLANKTON-LICENSE). The WGSL here was rewritten for
WebGPU. No textures, rocks or other assets were taken. The filmic curve is
Krzysztof Narkowicz's ACES approximation.

## Reuse the water pass

Keep the relative paths under `web/`, including the shaders, model, license
and `relic.js`. From this directory, with your own GPUDevice:

```js
import {createTide} from '../../web/tide.js'

const water = await createTide(device)

function frame(secondsSinceLastFrame, point, stroke) {
  const encoder = device.createCommandEncoder()
  water.advance(encoder, secondsSinceLastFrame, {point, stroke})
  // Sample water.state in your render pass here.
  device.queue.submit([encoder.finish()])
}
```

Call `advance` once per submission because uniforms use queue writes.
Submit in order. Call `water.destroy()` when finished.

- `advance` takes elapsed seconds and returns simulated seconds. It carries
  fractional ticks at 90 Hz and drops time beyond five ticks per call.
  Use `drive` from 0 (no incoming waves) to 1. The default is 0.7.
- Pass a fresh `[x,z]` in metres, x from −6 to 6 and z from 0 to 8.
  Use null on release and change the stroke ID on each press.
  Keep a tap pending until at least one simulation tick has elapsed.
- For two contacts pass `strokes: [first, second]` instead of `point` and
  `stroke`. Each slot is null or `{point, stroke, start}`. The optional
  `start` is where the contact first landed, so a fast swipe can be drawn
  even if it ends before the first tick. Keep slot indices stable until
  release, including when the other slot is empty.
- `state` is a 576 × 384 RGBA16Float texture. R is surface displacement,
  GB are face discharges per tick, A is emission strength (can exceed 1).
  UV is `[x/12 + 0.5, z/8]`. Foam is separate at `foam[layer]`.
- The trained nine-ReLU flux approximation replaces the numerical drag
  and pressure update. Both paths constrain dry cells and share transport.
  Stirring and wave compression excite a tracer that moves with flow and
  background drift, mixes and retains 98.6% per tick before new emission.
  This is a stylized shallow-water effect. The glow is procedural.

Water defaults to learned flux. Pass `learned: false` to `advance` to use
the numerical reference. Both water paths took about 0.20 ms at the median
for two simulation ticks on M1 Max Chrome, excluding display and uploads.

## Local WebGPU comparison

On Dummy in Chrome, one tap at [0,3] with drive zero gave total learned
emission 12.26, 6.80, 1.16 and 0.095 at ticks 1, 61, 181 and 361.
Its centroid moved from (287.4,143.9) to (293.6,133.6) in cells.
At tick 361 relative L2 error against the numerical field was 1.40%
for displacement and 0.058% for emission.

Water and shoreline adapted from neural-physics-lab Tide (22e5127).
See the [Tide license](../../web/tide/LICENSE).
