# Fireflight

Serve the Relic root with `python3 -m http.server 18739 --bind 127.0.0.1` and open [the campfire](http://127.0.0.1:18739/examples/fire/) in Chrome with WebGPU. Drag to orbit, pinch or scroll to zoom, or toggle wind. Pause keeps camera and lighting comparisons available.

[Clean orbit](http://127.0.0.1:18739/examples/fire/?clean&orbit) hides controls for capture. Add `&fixed&frames=41` to stop on a reproducible frame at a 1/60 s simulation step. The canvas caps its longest side at 1920 pixels.

Adapted from the sibling Fireflight renderer in `visual-fire`. A 64³ grid advects fuel, heat and soot using heat-dependent lift and turbulent flow. Combustion drives emission and modulates 320 sparks. The moving area light casts shadows from six logs. Its path is scripted. The simulation uses a prescribed velocity field without a pressure solve.

The [shared Relic model](../../web/volume/model/relic.json) uses 3,936 bytes of INT8 weights to predict scattering on a 32³ grid from current smoke, optical depths, light and view. Both the plume and nearby surfaces sample this grid. The surface bounce is an approximation from the radiance above each receiver. Flame emission and direct shadows are procedural.

**Numerical** evaluates the original scattering equations. **Split** shows neural on the left and numerical on the right. **Leaks** amplifies signed mean scattering error sixfold through the smoke, orange for excess and blue for deficit. It excludes surface and flame contributions.

For GPU timing, inspect `window.fire.timings[0]` for recent neural frame durations in milliseconds on adapters with timestamp queries. It excludes presentation. Use `window.fire.frames` over wall time for animation rate.
