# SDF Singularity

Race five rivals over three laps of a banked ribbon through a wet torii canyon, the flooded floor of a limestone sea cave, a sunlit concrete arcade, a wind-carved sandstone slot and an ice cathedral under the aurora. The game generates the track, car, scenery and pickups procedurally with zero imported 3D models. Each spherical gate bends the view of the next track. The camera slows at the narrowest point and accelerates through the exit. The tunnel uses ray intersections and a visual lens effect. Hold **V** after a crossing to see the exit contract behind you.

## Play

Use Bun, Python 3 and Chrome with hardware WebGPU. Run these commands from this directory, then open <http://127.0.0.1:8947/>.

```sh
bun run dev
```

- The game follows the display pixel ratio, including across monitors and browser zoom changes. WebGPU texture and storage limits are the only resolution cap. Higher density costs GPU time.
- Drag **Noon → Lanterns** with a mouse or finger. With the slider focused, use the arrow keys for fine changes or Home and End for the endpoints. Press **[** or **]** while steering or in cinema mode. The setting lasts through laps and track changes. Reloading starts at noon.
- Open **Shutter** beside the daylight slider. **Original** keeps speed-based peripheral blur. Choose **Off** (0°), **Crisp** (90°), **Cinematic** (180°), **Smooth** (270°), **Full** (360°), or enter a custom angle. Larger angles expose more of one frame's movement. Reduced motion disables both shutter and peripheral blur, along with speed streaks and color fringing. It also halves the boost zoom and camera pullback.
- **Bloom** adjusts highlight glow from 0% to 200%. The default is 100%. Both controls update the shareable address.
- Open [Cinema mode](http://127.0.0.1:8947/?cinema) for a frameless view. A portrait viewport raises the camera aim and widens the vertical field of view. Keyboard controls still work.
- **Settings** holds steering, sound, lighting and camera controls. Autopilot starts on. Steer with **A/D** or **←/→**, or carve harder with the left and right airbrakes **Q/E**. Any driving input takes control. Airbrake flaps lift off the engine cowls in a carve, highest on the inside of the turn.
- On touch, drag a thumb anywhere on the left half of the screen. Where it lands is neutral. Steering and banking grow with distance and reach full lock at 72 px. Flick to drift, and ease back toward neutral to release. Hold **Drift** to slide at any steering angle, and **Boost** with the same thumb.
- On a phone, **Tilt steer** in Settings switches to motion steering; iOS asks for permission first, and the page must be served over HTTPS or localhost. Roll the phone to steer and bank. The angle you hold when you switch it on is neutral, and **Recenter** resets it. A thumb drag blends over tilt and wins at full travel. Keyboard steering overrides both. Drift and Boost work as usual.
- Follow a pod closely, cross the gold chevrons or carve along the inside of a bend to refill the cyan bar. Hold **Space** or **Boost** to spend it. Release before the orange heat bar fills or the turbine cuts power until it cools. Scraping the rail bleeds speed.
- **R** or **Restart** resets the field on the same seed. The finishing order freezes after lap three. Rivals adjust pace by up to 76 km/h with distance. The 33% wider deck fits six abreast. Side hits exchange lateral momentum while preserving forward speed. Hold an airbrake until the low wing skims the deck to throw sparks.
- Boost widens the lens and lets the racer pull ahead of the camera. The camera skims the deck, rises when a crest would hide the road, and recenters at each gate.
- Collect the blue **Surge** for extra speed. The purple **Magnet** pulls the next pickup toward you and activates boost strips from any lane. The gold **Overdrive** gives the strongest kick.
- **New track** generates a new course immediately. Copy the address to share the same five sectors. The default is `?seed=6231`. Each lap repeats the same course.
- Your best lap for each seed stays in this browser. Race the cyan ghost on your next lap. S1–S5 show sector times on the first lap, then differences against your best lap (negative is faster). If storage is unavailable, your best lasts until you leave the track.
- **Sound** starts off. Turn it on to hear the motor, turbine whine, wind, boost, passing arches, pod impacts, wing scrapes and gate crossings. Web Audio synthesizes everything locally.
- The HUD speed uses six metres per spline unit. Each sector spans 432 units.
- **Direct** skips neural lighting. **Neural lighting** restores learned bounce lighting and volumetric scattering. Both modes use the same direct lighting, materials, portal and display transform.

The five-sector course stores records under `singularity:v3:` by seed. Earlier records stay untouched.

## Camera controls and studio capture

Open [a cinematic replay](http://127.0.0.1:8947/?studio&cinema&shutter=180&bloom=1) to step the camera manually. Omit `shutter` for the original speed effect. A numeric `shutter` is clamped to 0–360 degrees. The `bloom` multiplier is clamped to 0–2 and scales the existing highlight pass before tone mapping. You can set `window.shutterAngle` (degrees or `undefined`) and `window.bloomIntensity` directly before drawing.

A custom HUD can omit the entire camera effects panel and use the URL or script controls. To expose the controls, include the Shutter button, its matching exposure popover and all the inputs from `index.html`. The daylight slider is independent.

The shutter follows the previous camera transform and current surface depth. It rejects samples across silhouettes and keeps the destination view, craft and controls sharp. At 60 steps per second, 180° gives 1/120 second of exposure. Read `race.state.shutterHistoryValid` and `race.state.shutterSeconds` after drawing. The first frame, a repeated timestamp, a large time or distance jump, a new seed, a resize, a view or shutter switch, and a sector crossing clear the exposure. Call `race.gpu.resetHistory()` before a manual cut, especially a small forward seek.

Studio and measurement sessions also expose depth of field. A normal race keeps it off. In the browser console after the scene loads, run

```js
race.dof(12, 0.16)
race.rack_focus(5, 45, 0.15, 0.85)
for (let frame = 0; frame < 120; frame++) {
  race.advance(1 / 60)
  race.render(frame / 119)
  await race.gpu.device.queue.onSubmittedWorkDone()
}
race.dof()
```

`race.dof(focus, aperture)` sets a positive axial focus distance and nonnegative pupil diameter in track units. Calling it cancels an active rack. The no-argument form restores focus 12 and aperture 0. `race.rack_focus(from, to, start, end)` interpolates between two positive distances over a normalized interval within 0–1. Supply a normalized clip time to `race.render(t)` or omit it to follow progress through the current sector. Use `?studio` for deterministic stepping. With `?measure` alone the race keeps advancing.

## Shipping build

Run `bun run build` with a fresh `dist/` directory and serve that directory over HTTPS. Bun bundles the game and combines the WGSL sources. The teacher and benchmark stay in the source checkout. There are no third-party requests, portal textures or mesh assets.

| File | Raw bytes | Gzip bytes |
|---|---:|---:|
| index.html | 3,389 | 1,451 |
| style.css | 8,894 | 2,801 |
| race.js | 25,188 | 11,270 |
| scene.wgsl | 41,610 | 17,008 |
| lighting.bin | 1,088 | 1,027 |
| **Total** | **80,169** | **33,557** |

Measured with Bun 1.4.4 and Apple gzip per file, excluding HTTP headers.

```sh
bun run build
wc -c dist/*
for file in dist/*; do gzip -n -9 -c "$file"; done | wc -c
```

### Three-lap build performance

On Dummy, headless Chrome ran the packed build at 1920×1080 with neural lighting, autopilot, HUD and five rivals on seed 6231. After 50 GPU samples, one circuit covered 2,233 animation intervals at 60.00 FPS. The longest interval was 16.8 ms. WebGPU timestamps averaged 9.30 ms with a p95 of 14.94 ms. Fourteen seconds of boosted airbrake weaving with the flaps open also held 60.00 FPS, both at 1920×1080 and on an emulated 390×844 phone at 1170×2532. No WebGL contexts, page errors or console errors were observed. The fixed-step studio capture was separate.

## Lighting

Four WebGPU compute passes write directly to the canvas. The renderer uses WebGPU compute throughout.

1. **Trace** follows the banked spline and marches the scene SDF at native resolution. A ray through a gate tests the foreground first, then continues in the next seeded world. Signed depth identifies the visible side.
2. **Light** integrates a 48-sample analytic fog profile up to the first hit on a six-pixel grid. A shared 16-input, 20-wide FiLM network applies one weight matrix twice with opposite modulation. It predicts RGB bounce and a signed correction for occluded fog. The INT8 model expands once on load. Each world's adapter takes 44 bytes including its scale.
3. **Shade** uses four depth-weighted grid taps and rejects samples across the portal rim. It adds full-resolution material and lighting detail. Direct mode skips the grid, bounce and shafts while retaining the same primary lights, materials, reflections and display transform.
4. **Finish** adds wet reflections, motion blur, bloom, the lens rim, craft SDF and fitted ACES display transform. Only the benchmark traces bounce rays or marches shadows through fog.

| World | Lighting detail |
|---|---|
| Torii Canyon | Amber lantern halos in rain, lacquer bleed and boost-dependent blue and amber exhaust spill |
| Karst Grotto | Wavelength-offset moving caustics on the ceiling and floor, turquoise water scatter and skylight shafts |
| Oculus Speedway | Warm vault bounce, widening aperture penumbras and dust lit through the arcade |
| Antelope Slot Canyon | Raking sunlight through a winding roof slot and red sandstone bounce across the folded walls |
| Glacial Cathedral | Blue transmission through ice ridges and moving emerald and violet reflections on meltwater |

Each destination camera converges to the incoming view at the gate. The same spline, time, exposure and adapter become the main view on crossing. The rear view shows the previous mouth closing over 32 units.

## Moving light

The race clock drives motion. A separate time-of-day control sends the same four values to both sides of the gate on each draw. Each world projects the moving light through its own openings. The sky, haze, wet highlights, craft shadow and volumetric shafts follow the key. As the light cools, lamps take over in Torii Canyon and the aurora appears above the ice.

The 1,088-byte model remains the one trained for the original lighting. The lighting grid uses the moving shaft integral as an input. The shader scales the predicted bounce with the sky color, surface orientation and local light sources. This is an approximation. The model has no trained time-of-day input. Direct mode skips that correction along with neural lighting.

Primary rays can now travel 188 units and take up to 1,536 steps at grazing angles. The teacher uses the same primary limit.

### Live sweep measurements before the three-lap update

Packed build, seed 6231, neural lighting, HUD visible, autopilot, Apple M1 Max and headless Chrome 159.0.8154.113. After 48 GPU samples, a browser frame callback moved the slider back and forth by one percentage point per frame and dispatched its input event. The run covered 2,160.49 units. Each of the 2,119 intervals had one GPU queue submission and a changed slider value. A separate live check used mouse dragging, emulated touch dragging, arrows, Home, End and bracket keys.

| Canvas | FPS | GPU samples | Mean GPU | GPU p95 | Longest frame interval |
|---|---:|---:|---:|---:|---:|
| 1920×1080 | 60.00 | 2,117 | 7.505 ms | 10.617 ms | 16.8 ms |
| 1080×1920 | 60.00 | 2,119 | 5.084 ms | 7.084 ms | 16.8 ms |

These are animation frame intervals and GPU timestamps, excluding physical presentation. Timestamp readback can skip submissions while a mapping is pending. Other processes, including a video encode during the landscape run, shared the machine. Each lap used one WebGPU context, zero WebGL contexts and zero render passes.

At both resolutions, the last preview frame and first destination frame matched pixel for pixel at all five gates at 0%, 46%, 72%, 85% and 100%. The comparison held the camera and clock fixed at each crossing and copied the canvas texture at the boundary minus 1e-10 units and at the boundary. At 13 units before each gate, both the center and outer scenery changed between noon, 72% and lantern light. Source and packed canvases also matched for 30 views at 384×216 across the five gates, three light settings and both lighting modes.

## Original benchmark at `a14cd98`

The remaining quality scores, static-light timings and portrait capture describe the original five-world release. Reproducing them needs that revision from the standalone project history. Running the source benchmark on this branch uses the new geometry limits and defaults to noon. Its results will differ.

Serve the source checkout with `bun run dev`. Use Python 3.12, Chrome with hardware WebGPU and GPU timestamps, and MLX on Apple Silicon. Set `SDF_ORIGIN` to override the server address. Scoring uses the checked-in model unless you refit it first.

```sh
uv venv --python 3.12
uv pip install -r requirements.txt
# Optional refit
.venv/bin/python fit.py sample train
.venv/bin/python fit.py score
```

Training samples 30 seeded views per world at 48 paths per hit. Three further views per world at 192 paths measure RGB field error. The display benchmark uses 15 independent 1920×1080 views. Every mode starts from the same primary hit, normal and camera. The reference traces 48 cosine-weighted paths per surface hit with up to three diffuse bounces. It marches SDF shadows from illuminated volume samples toward the light. Change `SDF_PATHS` to vary the reference sample count.

The comparison tests the learned indirect and volumetric terms against this finite-sample teacher. All modes share the direct shading model. The reference and neural versions also share analytic effects such as caustic dispersion, ice transmission, exhaust falloff and the water scatter approximation. These are artistic approximations. The benchmark does not establish physically exact refraction or subsurface transport.

After a warm-up in each mode, the benchmark waits for each GPU submission to complete and measures elapsed wall time separately from GPU timestamps. It averages 12 frames per view for Direct and Neural and two per view for Reference. Screenshots are outside the timed interval. PSNR pools unit-range RGB squared error. SSIM averages luminance similarity in non-overlapping 8×8 windows. [Quality data](quality.json) lists Direct then Neural in each display score pair. Rows follow course order.

The following historical measurements predate rival pods. Measured on Apple M1 Max at 1920×1080 in headless Chrome 159.0.8154.113. Uncapped FPS here measures completed queue submissions per second. The next table measures live race cadence.

| Mode | Uncapped FPS | Mean GPU | RGB PSNR | Luma SSIM | Active model |
|---|---:|---:|---:|---:|---:|
| Direct | 165.06 | 4.945 ms | 14.64 dB | 0.7552 | 0 B |
| Neural | 155.60 | 5.358 ms | 32.76 dB | 0.9624 | 1,088 B |
| Reference | 1.28 | 780.942 ms | — | — | 0 B |

### Original full-lap timing and portal continuity

Headless Chrome 159.0.8154.113 on Apple M1 Max, seed 6231, packed build, autopilot, no held boost. Each run used one WebGPU context, zero WebGL contexts, zero render passes and zero imported 3D models. No console or page errors were recorded.

| Mode | Canvas | Intervals | FPS | Mean GPU | GPU p95 | Longest interval | Gate intervals over 25 ms |
|---|---|---:|---:|---:|---:|---:|---:|
| Neural | 1920×1080 | 2,119 | 60.00 | 6.279 ms | 8.782 ms | 16.8 ms | 0 |
| Neural | 1080×1920 | 2,119 | 60.00 | 7.816 ms | 11.862 ms | 16.8 ms | 0 |
| Direct | 1920×1080 | 2,119 | 60.00 | 6.473 ms | 8.723 ms | 16.8 ms | 0 |

These are requestAnimationFrame intervals. Physical display presentation is outside the measurement. GPU times span trace through finish and exclude presentation. Clock and load vary across runs. Use the interleaved benchmark above for comparisons between lighting modes.

Open `/dist/?cinema&measure` at each canvas size. For Direct, select the Direct radio before warm-up ends. Begin recording at 48 GPU samples and continue for 2,160 units of `race.state.travel` without screenshots. Include six intervals on either side of each sector change. The five values per `race.gpu.samples` row are total, trace, light, shade and finish milliseconds. Readback skips frames while a previous mapping is pending.

For a separate check, open `/dist/?studio&cinema`. Set time to 6.7, boost to 0.9 and lane and lean to zero. For each multiple of 432 from 432 through 2,160, render at the boundary minus 1e-10 units and at the boundary. Copy the current canvas texture immediately after each draw. All ten pairs matched exactly across the two resolutions.

The 35-second portrait take uses the same studio mode and 1080×1920 canvas. Advance 60 simulation steps at 1/60 second for the lead-in. Render the first frame, then advance exactly one step per frame through frame 2,099. The five crossings occur at zero-based frames 369, 793, 1,216, 1,640 and 2,064. The silent H.264 capture uses the normal autopilot and course boost pads. [Run data](results.json) includes the interval summaries, boundary checks and decoded luma around each gate.
