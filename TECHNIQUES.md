# What to hold fixed while improving a scene

Change one thing per comparison. Save the seed, camera, simulation tick, light and reference image. Compare the output that reaches the viewer, then measure the GPU pass you changed. Report startup, steady frames and presentation separately. [Field performance](web/field-performance.md) shows why faster inference can leave frame time unchanged.

## Materials under raking light

Start with physically based rendering (PBR) in linear light. Separate base color from lighting. Set the specular color from the material, vary highlight width and reflection blur together with roughness, and conserve energy as Fresnel reflectance rises. Inspect highlights before bloom and tone mapping.

Use self-shadowed parallax occlusion mapping (POM) where an oblique view resolves shallow relief. Set height in the same units as the surface. Trace the view ray to the first crossing, refine the bracket, then read color, roughness and normal at that hit. Trace toward each important light through the same field. A blocked light loses its direct contribution, leaving bounce and other lights intact.

Compute the pixel footprint before divergent tracing. Bound grazing travel, filter the height field and fade to filtered normals and roughness as detail disappears. Keep silhouettes in geometry. Check seams, a moving highlight, light reversal, and the transition to distant detail at phone and desktop sizes. Compare paired frames at fixed exposure and record GPU cost with motion running.

- Follow [Maverick](examples/maverick/world.wgsl) for projected cliff strata and [The Relay](examples/the-relay/mars.wgsl) for soil layers. Keep atmospheric scattering separate.
- Follow [Slop City](examples/slop-city/drive.wgsl) for sun and streetlight visibility across masonry and [Pool](examples/pool/moss.wgsl) for stone lips that reveal water on a miss.
- In [Origami](examples/origami/paper.wgsl), keep the folds in the mesh and resolve compression along the creases. In [Velvet and Silk](examples/velvet-silk/cloth.wgsl), check the highlight along and across the yarn. In [Cascade](examples/cascade/scene.wgsl), preserve the real bevels and inspect the paint as blocks turn. Avoid carving artificial grooves into smooth finishes.

## Fit the car before adjusting the light

In [bodies.js](examples/asphalt/bodies.js), pin the axles and preserve circular tire clearance. Scale the floor and each overhang independently. Let the seed vary the beltline and roof rake. Transform normals with the inverse transpose of the deformation gradient so a change in silhouette also moves the highlight.

Measure the packed vertices after deformation. Use bumper extrema for length, twice the painted half-width excluding mirrors, the crown above ground for height, and the sum of the nearest and farthest absolute tire Z values for wheelbase. The five [reference bodies](examples/asphalt/README.md) at seeds 0, 1, 42, 221 and 65535 were within 1 mm of all four targets. That tolerance says nothing about the likeness of the glass or trim.

Open the [turntable](examples/asphalt/index.html?car=aero&view=turntable&seed=221). Repeat with seed 42 at the same scale. Inspect side, front and rear quarter for clipped tires, floating trim and broken reflections. Then compare the street and mirror at the same simulation tick. Rotate the spokes and rotor by distance traveled, keeping the caliper fixed to the axle.

## Give the drop and the ring one landing event

Use the world-space cell and cycle as the key in [rainEvent](examples/asphalt/common.wgsl). The streak approaches the next impact and the ring ages from the last one. Use the same jitter, rainfall threshold and clock for both. Scrub through impact with the camera moving. The ring should start where the drop ends. Rain enters the [water budget](examples/asphalt/water.wgsl) once. The ring only changes the reflection normal.

Reflect the camera across the water plane. Reuse the live transforms, wheel geometry and spray state. Perturb projected coordinates with surface slopes, then vary blur and strength with roughness and wetness. For wet asphalt or black sand, try half width and height for the HDR mirror, keeping depth and coverage attachments at matching dimensions. Compare near-wheel gaps and thin spray against full resolution. The [Asphalt renderer](examples/asphalt/road.js) currently uses full resolution. The sprint’s wet street and coastal prototypes used half resolution.

## Separate haze, exposure and focus

For a BR2049-style sodium-lit street, put amber light in the sources. Keep dark objects near the lens readable. Attenuate distant radiance by exp(−extinction × distance) and add scattered light along the path. Apply fog once per path, including reflected vehicles. Compare [fitted scattering](web/weather.wgsl) to numerical integration with the same lights before tuning bloom.

Follow the [camera recipe](web/weather.md). Keep linear HDR color and positive forward depth in metres. Exposure in seconds is `angle_degrees / (360 * fps)`. At 24 fps, 180° gives 1/48 s. Reproject the moving camera and objects separately, reset history on cuts and disable motion on pause. Rack focus from the lamp to its reflected image. Inspect foreground edges with bloom off before grading and drawing the HUD.

## Spend the neural budget on the residual

| Problem | Keep explicit | Fit or cache |
| --- | --- | --- |
| Translucency | Density, optical paths and extinction | [Volume scattering](web/volume/README.md), 3,936 INT8 weights |
| Indirect light | Receiver geometry and analytic base | [Penumbra and indirect residual](teachers/light.wgsl), 3,848 packed bytes in the local bake |
| Surface normals | Tangent frame, normalization and relighting | [Tidal Glaze](examples/relief/README.md), 8,160 packed bytes for tilt, height and roughness |
| Material edits | Spatial inputs and light direction | [Statue](examples/statue/README.md) folds FiLM scale and bias into weights once per edit |
| Inverse recovery | Calibrated lights, diffuse least squares and chroma | Fit normal and albedo corrections plus roughness from nine brightness residuals and the baseline. Score on separate lights |

The 8 KiB limit applies to packed Relic weights. Count the decoder, shaders, metadata and expanded buffers separately. Statue uses 35.45 KiB of FP32 weights. The standalone recovery demo uses 22,096 FP32 bytes. Neither demonstrates an 8 KiB inverse model.

Run `./relic verify --out dist/relief` with the matching replay. Check teacher error separately from backend agreement. The relief certificate matched 32,768 raw Metal and WebGPU components exactly. That comparison ends before texture filtering. For periodic fields, check both joins and all four corners after baking. Correct the prediction at the border, never the reference or the error colors.

Use [loadRelic](web/relic.js) with the renderer’s device. Stop scheduling work on device loss. Discard resources and reload on a new device. Exercise loss during loading, pipeline creation and readback. If no adapter exists, show “WebGPU required”.

## Make the network beat the plain version

Time the tiled analytic teacher and fit a small linear baseline before spending neural bytes. Ship whichever is faster and closer to the reference. On foam denoising, 216 B of fitted linear filter matched 4,704 B of INT8. Score the rendered frame too: a 53 dB wet-clay field produced a 23.8 dB frame when sharp detail lacked `tile-residual`.

Quote p50 and p95 with paused or moving state. Foam Mode 2 fit 60 FPS at a locked state and ran near 33 FPS with water moving. The [climb results and matched capture steps](skills/relic-autoresearch/SKILL.md#start-from-what-the-climbs-showed) list the sources and conditions.

## Preserve continuity in folds and moving water

[Origami](web/origami.js) subdivides one sheet along every crease. Rotate adjacent panels around shared hinges, preserve sheet UVs and pass through flat when changing destinations. The [1,001-pose sweep per shape](examples/origami/README.md) found coincident shared vertices and edge drift below 9.3 × 10⁻⁸ world units. Reverse the sweep too. Collision clearance needs its own check.

For bioluminescent water, backtrace emission through the previous velocity field, mix a little neighboring light, decay it and inject flashes at agitation or wakes. Transport foam separately. Seed it on compressing crests and shallow run-up, then let it decay faster than the glow. Keep the timestep fixed and ping-pong the fields. Pause after a stroke to check that shading stays attached to the water. Compare numerical and learned pressure from identical incoming states, then compare long rollouts for drift.
