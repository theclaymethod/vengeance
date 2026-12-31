# Bend paper and titanium

From the Vengeance root run `python3 -m http.server 9453 --bind 127.0.0.1` and open [the example](http://127.0.0.1:9453/examples/deformation/) in a WebGPU browser.

Drag up or down on either surface and release. Move Light to inspect the folds and reflection bands. Focus the canvas and use left or right to move the bend, up or down to pull. Escape or Reset restores the light and shape. Reduced motion skips the rebound.

Both studies use 32 offsets from `web/deform.js`. The sheet spreads each pull over more neighbors. The shaders derive normals from the displaced surface and approximate the shadow on the floor. These are procedural materials. Paper Alchemy keeps its own neural lighting.

- Call `hold(index, displacement)` during a drag, then `release()` and `step(elapsedSeconds)` until motion stops. Upload the final zero offsets. Each step processes at most 50 ms in increments no longer than 1/240 s.
- Pass normalized top-left coordinates to the picker on pointer down. Its draw callback renders a single depth-tested pixel, encoding index + 1 in red. Zero means a miss. Ignore results from an ended gesture.

## Local check

Chrome at 1120 × 700, controlled frame timestamps, center drag 84 pixels upward. At 30, 60 and 120 Hz, titanium returned to zero in 1.27, 1.25 and 1.24 seconds. Paper took 0.97, 0.93 and 0.92 seconds. Neither submitted more work during the idle sample.

Median / p95 milliseconds for the 60 Hz release, from frame callback through queue completion, were 1.1 / 1.6 for titanium and 0.9 / 1.3 for paper. Cursor upload through four-byte pick readback took 1.1 / 1.3 and 0.9 / 1.0 respectively across 23 picks per material after two warmups. These include browser overhead. GPU isolation was unconfirmed. Touch checks used Chrome emulation at 390 × 844.
