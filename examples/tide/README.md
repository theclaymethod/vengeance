# Tide and Cloud

From the Vengeance root, run `python3 -m http.server 17907 --bind 127.0.0.1`.
Open [Tide](http://127.0.0.1:17907/examples/tide/) in a WebGPU browser.
Everything loads locally. If reduced motion is on, press **Resume** first.

Tap the near water or drag with one or two fingers. Lift either finger to
let its trail drift and fade while the other keeps stirring. Tap **Cloud**
and tap or drag to place the light, even while paused. Pause the cloud to compare
**Learned** and **Numerical** on the same density field. Switching Tide
changes future steps and keeps the current water state. For a controlled
comparison start two instances from rest with identical input.

## Use the passes separately or together

Keep the relative paths under `web/`, including the WGSL, model files,
licenses and `vengeance.js`. Serve over localhost or HTTPS. In a module
next to this README, given a GPUDevice and your own density texture:

```js
import {createTide} from '../../web/tide.js'
import {createVolumeLight} from '../../web/volume.js'

const water = await createTide(device)
const light = await createVolumeLight(device, density, {size: 32})

function frame(secondsSinceLastFrame, point, stroke) {
  const encoder = device.createCommandEncoder()
  water.advance(encoder, secondsSinceLastFrame, {point, stroke})
  // Encode any updates to your density texture before lighting it.
  light.encode(encoder, {lamp: [-0.34, 0.13, 0.1]})
  // Sample water.state and light.cache in your render pass here.
  device.queue.submit([encoder.finish()])
}
```

Call each instance once per submission because uniforms use queue writes.
Submit in order. Call `water.destroy()` and `light.destroy()` when finished.
You own the device and input density. The example uses independent scenes,
so only the visible scene advances.

### Water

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

### Volume lighting

Supply a filterable 3D texture with TEXTURE_BINDING usage and density in red
from 0 to 1. Update its contents in place. The example fills 64³ voxels.
The output side length must be divisible by four and defaults to 32.
`cache` is a 3D RGBA16Float texture with linear RGB radiance and sampled
density in alpha. Integrate extinction and tone map in your renderer.
The example adds fine density detail during display.

Positions use a cube from −1 to 1. Defaults are eye [0,0,−3], lamp [0,0,0]
and sun direction [−0.7,0.56,−0.5]. Both paths sample eight points per
optical-depth ray. The 3,936 INT8 weights approximate the numerical
scattering function using six inputs. Neither path simulates gas motion
or maintains lighting history. The numerical reference is approximate.
There is no measured speed advantage implied by the solver names.

## Choosing a path

Water defaults to learned flux. Volume lighting defaults to the numerical
reference. Pass `learned: true` or `learned: false` to either call to override
it. Each example remembers its own selection for the current visit. Moving
the lamp on a paused cloud reuses the existing density texture.

On M1 Max Chrome, three alternating runs of 84 measured samples per path
used two water ticks per sample and one 32³ lighting update over the same
64³ cloud. Both water medians were about 0.20 ms. The numerical light pass
took about 0.07 ms at the median versus 0.33 ms learned. Timestamp resolution
was about 0.066 ms and some short samples rounded to zero. These are pass
timings, excluding display and uploads. Recheck on the target device.

## Local WebGPU comparison

On Dummy in Chrome, one tap at [0,3] with drive zero gave total learned
emission 12.26, 6.80, 1.16 and 0.095 at ticks 1, 61, 181 and 361.
Its centroid moved from (287.4,143.9) to (293.6,133.6) in cells.
At tick 361 relative L2 error against the numerical field was 1.40%
for displacement and 0.058% for emission.

With the example lamp and cloud times 0, 3 and 6 seconds, all 32³ alpha
values matched at each time. For density above 0.02, total absolute RGB
error divided by total numerical RGB was 3.47%, 3.07% and 2.48%.
These are cache comparisons before display on one GPU. Touch was emulated.

Water and shoreline adapted from neural-physics-lab Tide (22e5127).
Scattering uses the Fireflight smoke model and its numerical teacher.
See [Tide license](../../web/tide/LICENSE) and
[Fireflight license](../../web/volume/model/LICENSE).
