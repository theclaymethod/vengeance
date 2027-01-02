# Slop City

A WebGPU drive down a 182 m avenue. From the Relic root

```sh
python3 -m http.server 17907 --bind 127.0.0.1
```

Open [Slop City](http://127.0.0.1:17907/examples/slop-city/).

## Set up

`materials.bin` is 9,442,359 bytes and is not committed. Bake it on Apple Silicon with MLX and NumPy.

```sh
uv run --with mlx --with numpy python examples/slop-city/materials.py
```

`avenue` is the committed corridor cut from the seed 3107 city pack. Regenerate it only after changing [the Blood generator](pack/main.blood) or [the vehicle mesh](mesh.cpp). It needs Blood 0.0.30, Xcode Clang and about 3 GB in `.scratch`.

```sh
python3 examples/slop-city/prepare.py
```

## Drive

The city opens in Neon. Open **Scene** to choose Dry, Rain, Puddles, Night rain, Fog, Neon or Noir to replay the same 182 m drive through two junctions. Press Drive or steer to take over. Use WASD, arrows or the touch pedals and steering buttons. R replays the current weather. Manual acceleration includes water drag. The replay holds the same speed profile in all seven modes for comparison. Night rain uses the rain simulation, a separate nighttime reflection field, moving headlight and brake-light pools, and live wet-road reflections. Fog uses dry-road handling.

The browser replans the packed grid into neighborhoods when it loads. The drive passes walk-ups and corner shops, a garden court, an arcaded transit hall with a clock tower facing a sunken plaza, then a park with a pond before downtown. Courtyard blocks, long slabs, brownstone rows, stepped and brutalist towers, a spire and twin towers vary the skyline. Edit the block table in [urban.js](urban.js) to change a district, then regenerate all four reflection fields. Trees, swing anchors and both alternate skylines follow the new layout.

Choose **Neon** (`?road=neon`) for a dense district under a rain-veiled moon: stepped ziggurats, concrete monoliths, buildings on stilts, skybridges, stacked Japanese signs, holograms, media walls, food carts and lantern strings. **Noir** (`?road=noir`) builds the same dense canyon without the holograms, under a silver moon. Its towers keep five-step crowns, a third of the upstairs signs and podium shops are dark, and the middle skybridge sits higher so the moon stays in view. The shader grades masonry to charcoal and every sign, window, livery and headlamp to amber or ivory. Tail lamps and traffic signals keep their colour. In both, the moon has its true angular size and is the street's key light: it sits 16° up, a degree off the avenue, and its shadow map, wet-road glitter, leaf edges and backlit rain all use `moonDir` in [drive.wgsl](drive.wgsl). Both use rain physics and the same attachment walls. The additional architecture is visual scenery, so the swing does not attach to it or collide with it. It is built in [districts.js](districts.js).

Shops, a cinema, a hotel, the terminal, kiosks and bus shelters line the route. The `businesses` and `leases` tables in [signage.js](signage.js) set each tenant's name, trade, awning, signs and position. All names are invented. Some shops stay dark in Noir. To add lettering, edit [signs.py](signs.py) and run `uv run --with pillow python examples/slop-city/signs.py` on macOS. It uses system fonts and writes both `signs.png` and its index, `signs.json`. If `signs.png` fails to load, Neon and Noir are disabled and the other modes show painted signs without words. [people.js](people.js) places the pedestrians, who stay on the pavement and do not collide with anything. Regenerate all four reflection fields after changing shops or signs.

Choose **Swing** to launch from the car and automatically chain lines between building façades. Hold **Space** (touch **Web**) to take over, release to coast and tuck, and hold again to catch the next wall. A/D steer, W pumps and S dives. **Back to car** returns to the parked vehicle. Use `?swing` to start in the air.

Choose **Wingsuit** (`?wingsuit`) to start on the rear ramp of a twin-boom transport 262 m up. Space (touch **Jump**) leaves early, otherwise you go after two seconds. A/D bank, S dives for speed and W flares to slow the sink. Steer nothing and it flies two wide turns, dives and flares on its own. Inside the street, about 23 m up, the wings zip shut and the first web line catches with the same position and velocity. Once low and close you can press Space to catch early. If you hold Dive through the catch, release it and press again to dive out of the swing. R or the **Wingsuit** button drops again.

The glide is guided. The flight lane narrows into the avenue as you descend, and the sink rate is steered to arrive at the entry point, so dive and flare change speed and timing more than the destination. There is no building collision on the way down. [Blood](swing/motion.blood) owns the flight, the blend into the swing pose, and the billowed wing fabric. [The transport mesh](transport.js) flies on the same interpolated clock as the jumper. [wingsuit.js](wingsuit.js) holds the inputs, the scripted line and the camera. The high view extends the street grid with world-anchored towers out to 2.27 km. The [cloud bank](cloud-bank.wgsl) spans 143–224 m and uses Maverick’s seeded volume noise, 4,920-byte Cloud Lab scattering pack and lighting kernel. The three Maverick files it needs are copied byte for byte into [cloud/](cloud/), so a staged Slop City folder carries its own cloud dependencies. The cloud pass marches at quarter width and height and composites against full-resolution depth.

The swing follows the same 182 m corridor. [Blood](swing/motion.blood) runs two 120 Hz physics substeps per 60 Hz game tick. It releases on the rising side of the arc as the line angles behind the player. Letting go carries the current velocity into flight. The cable bows until it takes weight. Pumping adds speed along the tangent near the bottom. The leading knee folds under load, the legs sweep through after the torso, and the free arm spreads on the fall. The module writes the articulated pose directly into the WebGPU segment buffer source. [The browser](swing.js) handles wall selection, vehicle and street contacts, and the chase camera.

Rebuild the zero-import module with Blood 0.0.30 and `wasm-ld` from the repository root.

```sh
cd examples/slop-city/swing
blood check && blood lint
blood build --target wasm32-unknown-unknown --emit cdylib --opt s -o swing.wasm
```

If `wasm-ld` is not on `PATH`, point `BLOOD_WASM_LD` at one, for example the copy under a Rust toolchain's `gcc-ld`.

The lock ranks reachable façades by heading, steering input, distance and height. It checks the cable against building volumes and keeps the chosen point fixed until release. A spring and damper apply tension along the line, with powered take-up for low catches. The chase camera trails acceleration and banks under load. Speed widens the lens and adds peripheral blur and a vignette. The system reduced-motion setting disables these camera effects. The character uses two-link arm and leg solutions, velocity-driven lean, a procedural tuck and a trailing scarf. The street bounds and approximate vehicle roofs constrain movement. There is no free-roaming building collision or cable wrapping.

Open **Scene** to adjust motion blur, focus and bloom. The default adds peripheral blur as the car accelerates or the swing speeds up. Off (0°), Crisp (90°), Cinematic (180°), Smooth (270°), Full (360°) and custom angles replace it. For example, open `/examples/slop-city/?road=neon&shutter=180`. The shutter exposes `angle / (360 × frame rate)` seconds of the last displayed frame interval. Reduced motion disables both motion effects. Extra focus and bloom controls start off. Neon and Noir stretch bright halos horizontally.

For a scripted moving shot, set these values before drawing. Distances are camera-space metres. Aperture is an artistic blur multiplier from 0 to 16.

```js
window.shutterAngle = 180 // 0 disables motion blur, undefined restores the default
const lens = window.cinema_post
lens.dof('follow', 4) // track the car or swinging subject
lens.bloom(0.72, 0.45) // threshold 0–1, intensity 0–2
lens.grade({ exposure: 0.15, vignette: 0.2, grain: 0.04 })
```

Use `lens.dof([x, y, z], 4)` to track a world point or `lens.dof(25, 4)` for a fixed plane. `lens.rack_focus(6, 90, 0.2, 0.8)` pulls focus between those distances over the middle 60% of the drive. `lens.shot(t)` overrides route progress with normalized shot time, and `lens.shot(null)` restores the route clock. Calling `dof` cancels the pull. `lens.reset()` invalidates motion history for a manual cut. Reset the optics with `lens.dof(8, 0)`, `lens.bloom(0.72, 0)` and `lens.grade()`.

WebGPU reconstructs positions from the main depth buffer, applies the previous camera and rigid traffic poses, and rejects samples across depth and object boundaries. It preserves the rig, cable and player car during motion blur. All filtering precedes the HTML controls. The single-frame approximation caps trails at 64 pixels and defocus at 19 pixels. It cannot reveal occluded surfaces or recover independent motion in reflections, wheels, rain or leaves. The adjustable Camera bloom reads the resolved frame, before the film pass in Neon and Noir and after it in the other modes. The car and traffic step at 30 Hz with the water, and the display draws interpolated poses between steps, one step behind. In measurement mode, inspect `drive.state.shutterSeconds`, `shutterHistoryValid` and `focusDistance` after drawing.

Neon and Noir render linear light, and [lens.wgsl](lens.wgsl) develops it: bloom, red film halation, grain and the print curve, all before tone mapping. Each look is a profile in [shot_profiles.blood](shot_profiles.blood). After an edit, regenerate the JSON that the page loads.

```sh
cd examples/slop-city
blood run shot_profiles.blood > shot_profiles.json
```

The pass has no ties to this scene. Any WebGPU page that renders linear light into an `rgba16float` texture can use it. Start from `neutral`. `display` passes finished colour through untouched, which is how the daylight modes use it.

```js
import { createLens } from '../slop-city/lens.js'
const lens = await createLens(device, navigator.gpu.getPreferredCanvasFormat())
lens.develop(encoder, sceneTexture, context.getCurrentTexture().createView(), 'neutral', seconds)
```

Trucks, vans, buses and double-deckers share the lanes with the cars. Trains cross the avenue on two viaducts, and small flying vehicles pass overhead. [fleet.js](fleet.js) lists each vehicle as a short table of boxes and wheels, and the vertex shader expands it. `extent(slot)` gives the half-width, end reaches and height used by collisions, tyres and the swing. `viaduct` gives the position and heights of both crossings. The swing does not collide with the viaducts yet.

In Neon and Noir the road stores how much its slopes vary inside each mip level and turns that into roughness, so distant asphalt stays satin instead of sparkling. Puddles sit above the gaps between the stones, so the shader gives back the reflection those gaps would have hidden. Lane markings are filtered to the pixel size, and worn tracks and oil follow the lanes. These techniques follow [mrdoob/slop-newyork](https://github.com/mrdoob/slop-newyork) (MIT).

This street view draws a subset of the city with a WebGPU material pass, 4× MSAA, one shadow map and wet-only half-resolution planar reflections. It uses the Blood city pack, wheel geometry and signal timing. Traffic follows scripted lanes. Contact with another car limits forward travel, with no rigid-body crash model.

Use **Next car** to cycle through fastback, saloon, hatch and touring bodies without restarting. The URL records the current model and seed, for example `?car=saloon&seed=221`. The seed varies width, roof height, rake, overhang, paint, finish and wheels. Traffic uses the same generator.

The WebGPU avenue grows trees from the city pack’s trunk positions. Each seed controls branching, crown shape, leaf distribution and color. The renderer builds four twig textures at startup and uses the same wind motion for the main camera, shadow map and wet reflections.

Brick, limestone, cast concrete, paving, asphalt and window glass use neural textures. Run `python3 examples/slop-city/materials.py` with MLX and NumPy to regenerate `materials.bin` from seamless procedural examples. Each material has its own 4 → 16 → 8 decoder. WebGPU expands the learned codes at startup into ten mip levels starting at 512 × 512 with color, two surface slopes, roughness, occlusion and deposits.

For an existing 8,393,784-byte bake, append `--heights-only` to the setup command to preserve all learned weights and codes.

The final 1,048,575 bytes hold ten mip levels of R8 depth for brick, limestone and concrete in that order at each level. The teacher supplies the same bevels, pits and grooves used for the slopes. Close vertical walls trace the view ray through roughly 9 mm of mortar or 4 mm of formwork relief. The sun, moon and nearest lamp trace back out from the hit. Only their direct terms receive the shadow. The view trace takes up to 12 steps, each light up to five. It fades from 5 to 12 m and sooner for coarse footprints and grazing angles. Glass, metal spandrels and wet reflections skip the trace. Relief stays within the original face silhouette.

Storefronts, signs and awnings draw in their own pipelines. Shop windows trace shallow rooms with stock, counters and staff. In Neon and Noir, upper windows trace a separate room in the local coordinates of each façade. Ceiling lights, blinds, desks and monitors sit at different depths behind reflective glass. As the projected window shrinks, the shader fades to the cheaper window shading. Arched bays keep their lattice. After changing the materials, regenerate the reflection field below.

Paint and glass sample a baked field along the 182 m route. A small neural decoder reconstructs sharp and soft reflections from four channels per sample. This captures static surroundings including the sky overhead. For nearby traffic, the shader traces a single reflected ray against simplified bodies and sloped cabins from the live vehicle stream. It uses the closest hit, fades it out between 9 and 13 m, and keeps the baked field beyond that. The wet road still reflects the full vehicle meshes. After dark, paint and glass also trace the real signs, tubes and shopfronts. [cards.js](cards.js) sorts them into 4 m bins along each side of the street, and a reflected ray crosses at most twelve bins to find the nearest one, then reads the same lettering atlas as the sign itself. Shop interiors are simplified, and awnings, holograms and media walls are left to the baked field. To regenerate [the field](avenue.bin) for a different city pack, run `python3 examples/slop-city/reflections.py` with the Relic root served on port 17907, Chrome installed and MLX, NumPy, Pillow and Playwright available. Pass `--url` for a custom port. Repeat with `--night` to regenerate `night.bin`. Use `--district neon` and `--district noir` for the two alternate skylines. The game loads all four fields and switches the active decoder when the lighting changes.

The street plan and joint-first weathering take inspiration from [maxliebscher/GroundsJS](https://github.com/maxliebscher/GroundsJS) (Apache-2.0). The avenue falls 2% from its crown into gutter strips with recessed inlets. The inlets collect water in the closed simulation. A camera-centred 192 × 320 RG8 texture carries swept tire paths and expanding rain rings over a static far surface. The WGSL shader uses the same surface labels to place grit, wear and damp edges.

The CPU advances paired water buffers at 30 Hz on a 68 × 896 grid of 25 cm cells. Moving tires push water across cell faces. Parked tire patches and the grid perimeter block flux. A five-unit ReLU fit estimates hydrostatic pressure with a residual capped at 4% of analytic pressure. Upwind transfers debit and credit the same volume and limit each face to 24% of its donor depth. Spray follows the velocity field as visual tracers, without removing liquid. The GPU samples depth, slope and foam for the road.
