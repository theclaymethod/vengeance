# Cascade

Inspired by [Pollen](https://webgpu.toys/pollen), a WebGPU piece by [@luisbizarro](https://x.com/luisbizarro/status/2135213122294296743). The ribbons, shaders and meshes here are an independent implementation.

From the Relic root, run `python3 -m http.server 18741 --bind 127.0.0.1` and open [Cascade](http://127.0.0.1:18741/examples/cascade/) in Chrome with WebGPU. Drag to orbit, scroll to zoom, and select Replay to reset the camera and flow. All requests stay on the serving origin.

## How it works

Each frame, 3,072 compute workgroups evaluate 393,216 seeded trajectories. Shapes stream along six undulating ribbons of cubes, triangular prisms or spheres. A Pareto size distribution spans dust to large blocks. Shapes that leave the end of a ribbon recycle at the start with a new seed. Large shapes use a spatial hash to find neighbors and relax overlaps. They keep their offsets between frames and reset when the ribbon loops or the camera timeline jumps. This is approximate separation. Small grains still follow analytic paths and can overlap.

Every body contributes to a 120 × 60 × 40 density grid before a frustum test. The GPU packs visible instances into seven indirect draws: three rounded meshes for large shapes, three low-polygon meshes for dust, and a middle level for spheres. Three more indirect draws fill a 2,048-pixel shadow map.

The light pass samples neighboring cells and marches ten steps toward the moving key. A 1,728-byte INT8 Relic field maps local density, light-path density, height and sun elevation to ambient exposure, visibility and indirect light. The analytic teacher approximates repeated diffuse returns with a geometric series. The shadow map adds contact detail below grid scale. The surface pass reflects a softbox and side light in the plastic. Nearby blockers cast tighter shadows. Grains under five projected pixels use a single filtered shadow lookup.

Color follows height within each ribbon, from pale at the top to dark underneath. Every five seconds a new palette travels along the ribbons and tints the backdrop.

Rebuild from the repo root with `./relic bake --struct examples/cascade/teacher.blood --budget 2048 --out examples/cascade/model --emit tally`. The [certificate](model/certificate.json) measures agreement with the teacher and native/browser parity.

## Capture and performance

Append `?fixed` and call `scene.draw(frame / 60)` for frames 0 through 299. Read the canvas immediately after each draw. In either mode, `scene.count` gives the simulated population and `await scene.visible()` returns the seven post-cull counts.

Before the spatial hash and plastic shading changes, Chrome 159 on Apple M1 Max measured 60.00 FPS over 6.5 seconds of live requestAnimationFrame playback at 1920 × 1080, with 4x MSAA. The 95th percentile interval was 16.7 ms. The final wide frame submitted 240,905 instances. Canvas instrumentation recorded one WebGPU context, zero WebGL contexts, zero console errors and zero external requests. The fixed-time video is a separate capture.
