# Cloud flight

Serve the repository root with `python3 -m http.server 18673 --bind 127.0.0.1` and open [the sky](http://127.0.0.1:18673/examples/clouds/) in Chrome with WebGPU. The tour flies through the bank, turns beyond the towers and returns from the other side.

- Drag to look around or Shift-drag to orbit a point three units ahead.
- Fly with W/S, strafe with A/D and descend or climb with Q/E. Scroll or pinch to fly along the view direction.
- Space freezes or resumes time. You can still move through the frozen sky. R returns to the start of the tour.

A startup compute pass runs the [Relic volume model](../../web/volume/model/relic.json) with 3,936 INT8 weights over a 64 × 64 × 16 table of sun depth, view angle and density. RGB holds decoded scattering and alpha holds predicted light transmission.

Each frame rebuilds a 144 × 72 × 144 world-space field. Rising, wind-driven noise erodes overlapping cumulus lobes and a broad anvil. A widening channel displaces density around the flight axis and two counter-rotating vortices roll its edges. This is an analytic wake tied to the camera and its horizontal travel heading. It has no persistent fluid simulation or stored trail.

Each canvas pixel marches up to 92 steps through that field, skipping empty space and stopping at opacity. Five samples toward the sun estimate optical depth for the neural lookup. The shadow samples see the same split as the camera. All assets load locally. The canvas caps its longest side at 1920 pixels.

For deterministic capture, open `?fixed` and call `window.clouds.draw(seconds)` before reading the canvas. For live timing, omit the query and measure the change in `window.clouds.frames` over elapsed time. Await `window.clouds.ready()` to drain submitted GPU work.
