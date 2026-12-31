# One sheet, two shapes

Serve the Vengeance root with `python3 -m http.server 9462 --bind 127.0.0.1`. Open [Paper Alchemy](http://127.0.0.1:9462/examples/origami/) in a WebGPU browser. Choose Cat or Plane, drag horizontally, or use the slider. With the paper focused, use left/right arrows or Home/End. Reduced motion makes shape choices instant and leaves scrubbing available.

Use `?fold=0`, `?fold=0.5` or `?fold=1` to start at a particular pose. The canvas exposes its current position through `data-fold`.

## Reuse

Import `fold(t)` from `web/origami.js` with a normalized position from 0 to 1. Each result is an unindexed Float32Array of 76 triangles in fixed order, five values per vertex (x, y, z, u, v). Y points up and Z toward the viewer. A single diamond is subdivided along both sets of creases. The plane opens its wings, keel and corner tucks. After the flat midpoint the tips fold inward and a coupled hinge raises the ears. Global translation centers the bounds. The camera reframes without scaling individual panels.

The same vertices feed the depth map and two-sided paper pass. Ink and fibers use sheet coordinates. The simulation models ideal thin panels with small gaps at folded layers. It uses prescribed hinge angles and has no collision solver. Very narrow overlaps can soften in the shadow filter.

## Local verification

Across 1,001 poses the largest edge-length change from the flat pose was 7.24e-8 world units, shared points coincided exactly and UVs stayed fixed. A separate 101-pose intersection check reported no proper crossings. Sampling cannot prove clearance for every intermediate pose.

At 1120 × 700 in Chrome, 101 scrub positions took 0.8 ms median and 1.4 ms p95 from animation callback through GPU queue completion. These wall times include browser work and GPU isolation was unconfirmed. At 568 × 320 the minimum projected clearance to the heading, controls or viewport edge was 18.3 CSS pixels. Mobile checks used touch emulation.
