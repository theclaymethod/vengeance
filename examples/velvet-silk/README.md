# Velvet and silk

A headless gown of black velvet and a pleated crimson silk sash move in a live breeze under one slow grazing light. Drag to orbit, and scroll or pinch to move closer. **Wind** runs from still air to a mean of 3.2 m/s, with gusts up to 5.2. **Light** stops the sweep and turns the lamp while the cloth keeps moving. **Pause** freezes both. **First bounce** turns the network off.

From the repository root, run `python3 -m http.server 17907 --bind 127.0.0.1` and open [the sculpture](http://127.0.0.1:17907/examples/velvet-silk/). It needs WebGPU. There is no WebGL path and no request leaves the page's own origin.

## Bullet time

**Bullet time** plays a six-second shot on a loop; `?cinema` starts in it. A gust takes the sash, the cloth's clock drops to 0.08× for nearly three seconds while the camera circles behind the figure, and then it lets go. The rim lamp stays behind the gown as the camera moves, and lifts the velvet's edge while time is held. The other views look as they did.

Orbit, zoom or a named view takes the camera from the shot and leaves the slowed time running. **Wind** scales the gust, **Light** holds the key where you put it, and **Pause** stops the shot. Press the button again to leave.

A tall screen, such as 9:16, gets its own camera path, framed around the cloth.

[cinema.js](cinema.js) holds the camera path, the time curve and the gust. Slowed frames are split into whole substeps of at most 1/960 s, so slow motion advances evenly. In an earlier build, across two passes at the default and full wind settings, no edge of the drawn silk crossed the drawn velvet at any of 48 sampled moments.

## Ensemble

**Ensemble** stands three figures in a row, and `?cinema&ensemble` starts them in their own eight-second shot. The button reloads the page. One gust crosses the row, reaching each figure 0.38 s after the last, and the clock drops to 0.08× once every sash is out. The figures share one drape, turned differently on three plinths: oxblood velvet with crimson silk, black with champagne, and midnight blue with crimson. Each has its own solver and lamps.

To keep three affordable, their solvers step 480 times a second instead of 960, distant gowns are drawn at every fourth point and sashes at every second one, soft shadows take fewer samples, distant pile is not drawn, and fuzz and contact shade are refreshed one figure at a time. Each light uses a 2,048 × 2,048 shadow map. Distant sashes use the same mesh for their visible folds, shadows and reflections. Silk does not feel a neighbouring figure. The spacing and wind heading keep the sashes clear of the other gowns.

## What the network does

Both cloths are slabs of tiny fibre flakes ([SGGX](https://research.nvidia.com/publication/2015-08_sggx-microflake-distribution)). Velvet fibres stand up and lean along the nap. Silk has crimson warp, a cooler weft and a thin finish that shifts its highlight hue with angle.

The first mirror-like bounce has a closed form, so [cloth.wgsl](cloth.wgsl) evaluates it directly and keeps its highlights sharp. Two small networks learn the rest from [random walks](walk.metal): the dyed body colour and every later bounce between fibres. Each maps 12 symmetric light and view features through 24 and 24 units, so swapping light and view gives the same answer. Together they are **2,024 bytes** of INT8 weights.

Error against 8,192 unseen direction pairs at 4,096 walks each, as total absolute error over total reference:

| | Velvet | Silk |
|---|---:|---:|
| First bounce only | 39.7% | 41.1% |
| First bounce + network | 5.9% | 1.2% |
| The learned part alone | 15.0% | 2.9% |
| Two runs of the reference, learned part | 5.7% | 3.3% |

Silk is at the noise floor of its reference. Velvet is not: its learned part is dark and peaks sharply at grazing angles.

## How the cloth moves

[wind.wgsl](wind.wgsl) solves the motion live on 10,172 knots, 960 times a second. It solves only the departure from the baked drape, which already balances gravity. Three parts of it come from the cloth solver in [Physika](https://github.com/voyager-so/physika):

- **Wind you cannot blow up.** Each triangle feels 1.17 times the dynamic pressure of the air across it and 0.02 times that of the air along it. Every knot gathers its six triangles into a 3 × 3 matrix and solves for its new velocity, so a stronger gust only pulls the cloth closer to the speed of the air.
- **Contact without bounce.** A barrier pushes harder the closer cloth comes to stone, figure or velvet, and a brake with an exact energy takes the speed out of a landing. Each contact remembers how far it has slipped, so cloth on stone stays put until the wind beats friction.
- **A limit on every step.** 120 times a second or more, every silk point and thread of the full drape is tested against the velvet near it. An `atomicMin` shortens the motion of whichever side would come within 2.5 mm, up to eight rounds. If that were not enough, that stretch of time is skipped.

Two things differ from Physika. Its barrier is soft enough here that it would still return some of the energy, so ours also lets go slowly. And each column of thread is solved in one sweep from pin to hem, which keeps 99% of silk links within 1.1% of their length at full wind.

A cubic B-spline carries the motion to all 162,752 drape points. Folds finer than the grid open as the thread pulls straight and close again when it slackens. [prepare.wgsl](prepare.wgsl) then subdivides the drape every frame, so positions, normals and tangents come from one surface. Contact shade and red light leave the stone with the silk that cast them.

### What was checked

| | Result |
|---|---|
| Drawn silk triangles against drawn velvet triangles, 75 moments over 30 s at full wind | No crossings, closest 2.3 mm |
| Loose cloth dropped 150 mm onto the stone at 1.7 m/s | Rebounds 1.6 mm (27 mm without the brake) |
| Whole drape falling when full wind stops, 605 landings | Cloth rises 6 mm after touching down at the median, 56 mm at most |
| Lying cloth, 5 s after the wind stops | 99% moves under 0.1 mm a frame |
| Four times full wind, 12.8 m/s | Stays finite, but silk stretches visibly |

Limits: silk does not collide with itself. Silk feels the velvet, but pushes back on it only through the step limit.

The solver starts paused under reduced motion. It stops nine seconds after the wind does, and a still page draws nothing.

## What is baked

[drape.swift](drape.swift) drops 162,752 particles over an unseen figure with a Metal cloth solver. [transport.swift](transport.swift) then traces sky visibility and the light silk throws onto nearby cloth and stone, as spherical harmonics that follow the moving key. `drape.bin` holds the shape and lighting in 608 KB. Movement, shadows, silk threads, the velvet pile and the floor reflection are computed live.

The light levels are set by eye, not measured. Velvet gets a higher exposure than silk, and the key dims as it swings behind the camera.

## Rebuild

On Apple Silicon, from this directory:

```sh
swift drape.swift ../../.scratch/drape 5
swift transport.swift ../../.scratch/drape model
uv run --with mlx --with numpy train.py model
```

Keep the constants in [fibres.metal](fibres.metal) and `glint` in [cloth.wgsl](cloth.wgsl) identical, then retrain after changing them.

## Speed

These historical single-figure measurements predate the changes to pile, shadows and silk. They do not describe the three-figure view.

Chrome 159 on an M1 Max at 1920 × 1080 with 4× multisampling, full wind, three runs on a quiet GPU: 85 to 87 FPS for the sculpture, 91 to 95 for silk and 78 to 79 for velvet, with no late frames. GPU time was at most 14.2 ms at the 95th percentile. The cloth takes 3.2 ms of each 60 Hz frame.

Bullet time in the same setup, three runs with no other GPU work: 83 to 88 FPS over the shot, 78 to 80 while the gust runs at full speed and 87 to 92 in slow motion. GPU time was at most 14.7 ms at the 95th percentile, and the longest frame took 26 ms. Another heavy GPU job running alongside can halve these rates.

## Credit

The wind, contact and step-limit methods follow the cloth solver of [voyager-so/physika](https://github.com/voyager-so/physika) by Voyager, read at commit [6f44e4c](https://github.com/voyager-so/physika/tree/6f44e4c79b9a0908db9e74eb79b541f6fdeb0ec2/cloth). Its cloth library is dual-licensed under MIT or Apache-2.0. The barrier and brake formulas in `wind.wgsl` are its own, rewritten in WGSL. Its [notice](LICENSE-physika) travels with them.
