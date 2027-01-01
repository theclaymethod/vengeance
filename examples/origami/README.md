# One sheet, four shapes

Serve the Relic root with `python3 -m http.server 9462 --bind 127.0.0.1`. Open [Paper Alchemy](http://127.0.0.1:9462/examples/origami/) in a WebGPU browser. Choose Butterfly, Lotus, Plane or Cat. Drag horizontally or use the slider to reverse the current transition. Switching shapes mid-fold changes only the destination beyond the flat pose. With the paper focused, use left/right arrows or Home/End. Reduced motion makes shape choices instant and leaves scrubbing available.

The initial pair is Butterfly and Lotus. The original capture URLs `?fold=0`, `?fold=0.5` and `?fold=1` retain the orange plane, square and cat. The canvas exposes its current position through `data-fold`.

## Reuse

Import `fold` from `web/origami.js`. Pass a normalized position from 0 to 1, for example `fold(t, "butterfly", "lotus")`. Omitting both names preserves the plane-to-cat API. Each result is an unindexed Float32Array of 320 triangles in fixed order, five values per vertex (x, y, z, u, v). Y points up and Z toward the viewer. A single diamond is subdivided along all four crease patterns. The plane opens its wings, keel and corner tucks. After the flat midpoint the tips fold inward and a coupled hinge raises the ears. The butterfly closes two mirrored pairs of wing folds around a shared spine. For the lotus, 32 radial facets first raise the bowl and then pinch eight petals. Both constructions preserve the angle between each pair of bounding rays. Global translation centers the bounds. The camera reframes without scaling individual panels.

The same vertices feed the depth map and two-sided paper pass. Ink and fibers use sheet coordinates. The simulation models ideal thin panels with small gaps at folded layers. It uses prescribed hinge angles and has no collision solver. Very narrow overlaps can soften in the shadow filter.

## Paper and foil

The folds set the silhouette. Near a crease, [the paper shader](paper.wgsl) traces the eye ray into a compressed strip, refines the first crossing and checks that point against the light. The reverse face sees the raised side of the strip. The depth of 0.00147 sheet units matches the peak slope of the existing Gaussian crease profile. Relief fades as the footprint grows. Fiber normals stay attached to the sheet.

Scrub Butterfly toward Lotus under the fixed light. The gold border should catch a narrower highlight than the rough paper and reflect the studio when it turns away. Check both faces as the tips fold. The studio fill is an approximation.

## Local verification

Across 1,001 positions per shape, shared vertices coincided and UVs stayed fixed. Maximum edge drift was below 9.3e-8 world units. Reversing the path reproduced the same positions within 1e-6. This checks seams and rigidity, not collision clearance.

Chrome WebGPU checks covered rapid selection changes, touch cancellation and resizing, keyboard navigation, reduced motion, idle submissions and capture URLs. Mobile checks used touch emulation at 390 × 844, 320 × 568 and 568 × 320.
