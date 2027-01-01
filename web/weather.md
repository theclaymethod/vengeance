# Wet Asphalt on WebGPU

Serve the repository root and open [Wet Asphalt](../examples/asphalt/index.html?seed=221).
The [scene guide](../examples/asphalt/README.md) describes the controls.

## Package the scene

Preserve the trailing slash on `examples/asphalt/` or serve its `index.html`.
The page resolves shader and model URLs relative to the document. Keep these
files under the same base path.

- `examples/asphalt/` needs index.html, road.js, traffic.js, bodies.js, wheels.js,
  common.wgsl, water.wgsl, traffic.wgsl and road.wgsl.
- Its `metro/` directory needs fleet.bin, metro.wgsl and night.bin.
- Its `relief/` directory needs vengeance.json, runtime.wasm, shader.wgsl,
  weights.int8.bin and tally.wgsl.
- `../../web/` needs vengeance.js and six new files, weather-camera.js,
  weather-shutter.js, weather-shutter.wgsl, weather-optics.js,
  weather-optics.wgsl and weather.wgsl.

Use HTTPS or localhost, JavaScript module MIME types and application/wasm.
No new model binaries or Python runtime are needed for playback.

## Use the lens in a second WebGPU renderer

Create one instance per camera. Supply pre-grade RGB and positive camera-space
depth in alpha in the same units as focus. Keep the HUD outside this pass.

```js
import {createOptics, dof, bloom} from './weather-optics.js'
import {rack_focus} from './weather-camera.js'

const lens = await createOptics(device, canvasFormat)
function shoot(encoder, outputView, shotTime, carZ, roadZ) {
  lens.resize(width, height)
  renderScene(encoder, lens.target) // rgba16float scene with depth in alpha
  const focus = rack_focus(carZ, roadZ, 0.48, 0.86, shotTime)
  lens.encode(encoder, outputView, {
    ...dof(focus, 0.85), ...bloom(1, 0.23)
  })
}
// Call lens.destroy() when retiring this camera.
```

Use normalized shot time for the example. The fifth argument samples the
smoothstep transition. The street uses simulation seconds throughout and
interpolates inverse distances. Recompute carZ after each camera move.
Reflections use surface depth, with a 0.93 m focus floor in this shot.
This does not model focus behind a mirror. The 16-tap gather rejects depth
jumps and caps the radius at 16 pixels. Bloom uses a soft threshold and a
quarter-resolution buffer with brightness-weighted depth. Thin edges and
mixed coverage can still leak. The resolve applies the street's vignette,
tone curve and deterministic grain once. Some source colors are already
clamped. This is not a full linear HDR pipeline.

With both strengths zero, render directly with the original grade. When
porting to Pulse or Hemoglobin, pass the same focus, aperture, threshold,
intensity and shot time. Only this WebGPU implementation was exercised.

## Expose moving surfaces

Use `createShutter()` from weather-shutter.js. Call
`sample({time, angle, frameRate, poses, camera})` once per rendered pose.
The adapter expects seconds, degrees, frames per simulation second, four
packed vehicles (x, z, signed direction, distance travelled) and a translating
camera [x, y, z]. It returns four camera-relative xyz displacements with
wheel travel in w. Exposure lasts `angle / (360 * frameRate)` seconds.
The presets are Off 0°, Crisp 90°, Cinematic 180°, Smooth 270°, Full 360°
and Custom 0–360°. Call `reset()` on cuts, pause, resume, resize and seeks.
For arbitrary camera rotations, project both transforms in the host renderer.

Supply weather-shutter.wgsl with a premultiplied color layer and a matching
motion texture containing exposure displacement in pixels, positive depth and
coverage. Call `shutterLayer(layer, motion, sampler, uv, enabled)` separately
for the real and reflected cameras. The nine-tap filter uses the current
frame, rejects coverage, depth and direction discontinuities and caps travel
at 32 pixels. It cannot reconstruct hidden surfaces. Wheel rotation excludes
the caliper. Project lamp motion again across the mirror plane to widen the
specular lobe. Road texture, wave slopes and the HUD stay instantaneous.
The auxiliary four-sample attachment and two resolves cost 48 bytes per
pixel when either lens effects or shutter requires them.

## Compare the light calculation

The same mesh lamp positions drive the rain, reflected light and fog.
Only the homogeneous single-scatter integral uses fitted quadrature.
The beam shape, rain brightness, attenuation, occlusion and specular streaks
are analytic approximations. The existing neural wet-night probes and
pavement relief are separate models.

Run `uv run --with numpy --with scipy python web/weather-fit.py` from the root.
The four positions and weights fit 8,192 rays. Against 128-point integration
on 32,768 held-out rays, relative L1 was 0.00803%. Against the 16-point
interactive reference on a separate moving source over 48 frames, relative
L1 was 0.0144% and temporal error RMS was 0.00000217. These are medium-only
measurements. On a 1280 × 720 Touring replay with seed 221, dolly on, fog 75
and frame 68 at 60 Hz, 24 of 2,764,800 displayed RGB channels differed from
Numerical by one 8-bit level. All other channels matched.

## Frame cost on Apple M1 Max

Chrome WebGPU, 1280 × 720, Fastback (`?car=fastback&seed=221`) with dolly, fog 48 and rain 81.
Two runs in reverse order used matching 60 Hz timestamps, discarding the
first 14 frames of each pass and retaining 192 samples per setting. Times
include JavaScript, water and drawing through queue completion. They are
neither isolated shader timings nor presentation FPS. The last column uses
paired frame differences against fitted lighting with all lens effects off.

| Setting | Median / p95 ms | Added median / p95 ms |
| --- | --- | --- |
| Moving lights off | 3.0 / 3.4 | −0.7 / −0.2 |
| Fitted | 3.7 / 4.0 | 0 / 0 |
| Numerical | 4.4 / 4.8 | 0.7 / 1.3 |
| 180° | 3.8 / 4.3 | 0.1 / 0.7 |
| 360° | 3.7 / 4.4 | 0.1 / 0.7 |
| Rack focus | 3.8 / 4.6 | 0.1 / 1.0 |
| Bloom 0.23 | 3.8 / 4.9 | 0.2 / 1.2 |
| 180°, rack and bloom | 4.0 / 5.5 | 0.3 / 1.9 |

At frame 62 the reflected-light crop changed by 3.56 and 6.03 levels RMS
at 180° and 360° versus Off. The lower-left road crop stayed below 0.02.
Pause, first resume frame and replay start matched Off exactly. Inspect
moving frames to judge exposure. The camera travels while the lens pulls
from 8.04 m at frame 16 through 2.84 m at 62 to 0.93 m at 88.
