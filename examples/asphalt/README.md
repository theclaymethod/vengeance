# Wet asphalt

Serve the Vengeance root with `python3 -m http.server 17907 --bind 127.0.0.1`
and open [the street](http://127.0.0.1:17907/examples/asphalt/) in a WebGPU browser.
The example includes the models, shader and fleet. Playback needs no build.

## Try a pass

1. Switch to ¼× and watch the approaching car displace two streams of water.
   Drag near the headlights to steer within the lane. On the focused road
   the left and right arrow keys steer too. Touch the foreground to stir it.
2. Pause and choose Fastback, Saloon, Hatch or Touring to compare the
   first approaching car at the same instant. The other cars rotate through
   the remaining body styles. Use `?car=saloon&seed=221` to repeat a setup.
3. Switch between Street, Water depth, Flow and Road relief.
   These show the same instant. The overhead views fit the simulated strip
   to the screen. White marks are the four tire contacts on each vehicle.
4. Turn down the rain while running to watch water drain. Changing rain
   while paused replaces the water with a fresh starting depth at that
   intensity while preserving the cars' positions. Replay starts the
   drive from the beginning at the chosen rainfall and speed.
   Reduced motion opens paused.

## Follow the headlights

Pause as the car approaches. Switch **Fitted** to **Off** to see which
lights belong to traffic. The city stays on. Switch to **Numerical** for
the slower fog reference. Fog changes the air immediately. Rain changes
both the streaks and the amount of water on the street.

For a moving shot, choose **Cinematic 180°**, open **Camera & effects**,
enable **Camera dolly**, choose **Rack car to puddle**, set Bloom to 0.23
and press Replay. The camera travels 1.35 m. Focus follows the headlamp,
moves to the road where its reflection lands, then returns to the next car.
**Track car** skips the puddle. **Manual** measures forward depth in metres.
Aperture controls the blur radius. Lower the bloom threshold to admit more
highlights. Shutter, dolly, focus and bloom start off. Pause clears shutter
motion so a still frame stays sharp.

See the [WebGPU integration and measurements](../../web/weather.md) for
the reusable effects, limitations and dependencies.

## What runs on the GPU

The existing Vengeance relief model runs once on a 256 × 256 grid. Its
height contributes to the roadbed, and its slope and roughness break up
the reflections. The learned surface is synthetic. It is shared with Glaze
and has not been fitted to a road scan.

Water runs in two WebGPU compute passes per 1/90 second tick. Each of the
384 × 640 cells spans two centimetres. The first pass updates four outgoing
flows using inertia, free-surface height differences, damping, tire contact
and touch. Outflow is limited to available depth. The second gathers those
same transfers, adds rain and drains water at the verges and through a
distributed sink. Local depth, road height, surface dampness and recent
disturbance share a texture. The app caps catch-up at five ticks per frame.

Traffic uses Metropolis body meshes, seeded proportions and car paint.
One instanced wheel mesh supplies the beveled spokes, rim, lugs and
drilled rotor in both the street and mirror passes. Distance traveled
sets the spin angle. The brake caliper stays fixed to the axle. A neural decoder fitted to nighttime views from 18 of 24 positions
along the Metropolis avenue supplies reflections on the cars. Nearby moving cars contribute
through the city shader’s vehicle proxies. The shader adds direct street lighting and
headlights separately so they move with the traffic.

The pavement uses a separate mirrored render of the moving fleet.
The road pass perturbs reflections using the simulated surface gradients.
The spray pass reads local depth near each wheel and draws ballistic drops.
Two sizes of wind-driven rain fall through the same depth buffer as the cars.
Larger drops and their expanding rings share a landing time and position.
Over standing water, some impacts throw a small droplet back into the air.
The rings perturb reflection normals without adding mass to the water grid.
The water solver accounts for rainfall separately.
Glare, far-road water beyond 12.8 metres, airborne spray and falling streaks
are visual approximations. This is a shallow-water simulation with tuned
rain and drying rates. It doesn't resolve a 3D liquid volume or exchange
water mass with airborne spray.

## When a reflection looks wrong

Check the silhouette first. A painted wheel face cannot show the gap
between the spokes and the brake disc as the car passes. Pause the
Fastback at seed 221 and compare the same instant after changing the
car. The caliper should remain fixed while the spokes turn.

If the shape is right but storefronts look stale on the paint or rims,
recapture the wet avenue and refit the night field. Compare both decoders
against the **same** new panoramas. On 31 December 2026 the original and
refitted fields gave these mean absolute errors in 8-bit color levels
on reserved positions 8–10 and 14–16, indexed from zero.

| Reflection | Original | Refit |
| --- | ---: | ---: |
| Sharp | 1.47 | 0.47 |
| Rough | 0.93 | 0.37 |

The packed field stayed at 1,475,120 bytes. These numbers measure the
decoder at known probe locations. They cannot tell you whether a moving
reflection slides on the road. For that, compare the mirrored camera,
surface slopes and tire contact at matching simulation ticks.

The [WebGPU measurements](../../web/field-performance.md) cover a
separate cost. The road relief is evaluated once during startup.

## Rebuild the assets

The original Metropolis checkout is optional. To recapture the night street,
use its `bench/metro/drive` folder with the generated city pack and serve it
with `python3 serve.py`. Run `uv run --with mlx --with numpy --with pillow --with playwright python reflections.py --night`
on Apple Silicon with Chrome installed. From the Vengeance root, use
`python3 examples/asphalt/prepare.py --city /path/to/blood-vgpu` with
`clang++` to refresh the fleet, probe field and shared WGSL.

The capture excludes moving cars. Each of 24 positions contributes a
192 × 80 panorama with sharp and blurred targets. The trainer reserves two
groups of three positions, then encodes all 24 after fitting. The 560-byte
decoder and 1,474,560-byte feature grid are stored together in `metro/night.bin`.
The held-out check measures color reconstruction at known probe positions.
It does not test novel camera synthesis or the final composited image.

To rebuild the pavement, run
`./vengeance bake --struct teachers/relief.blood --out dist/relief --emit tally,pulse`
and copy runtime.wasm, shader.wgsl, tally.wgsl, vengeance.json and weights.int8.bin
from that directory to this example’s `relief/` directory.
