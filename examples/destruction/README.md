# Destruction v5 · Mech impact

Serve the repository root with `python3 -m http.server 17907 --bind 127.0.0.1` and open [the tower](http://127.0.0.1:17907/examples/destruction/) in Chrome with WebGPU. Move horizontally to steer the sun. Scrubbing pauses the five-second loop. Play resumes and Replay starts over. For deterministic capture, append `?fixed` and call `scene.draw(seconds)` between 0 and 5.

The 50 floors span 150 m, with 15 m per scene unit. At startup, frame.js integrates an equal-mass shear building at 480 Hz. Each diaphragm couples to its neighbours through springs and dashpots. Excess drift permanently deforms the connections and reduces their stiffness. The mech applies a lateral load starting at 0.74 s. The first connection reaches 12 cm of plastic slip at 1.325 s. Sampling the displacement and strain history at 60 Hz keeps seeks repeatable.

The 200 Voronoi facade cells, ten slab bays per story and central shaft release in sequence. The upper block rotates together before the split travels up the cantilever. Free fall uses 9.81 m/s². A slower compaction front approximates floor resistance and limits downward travel as slabs stack. The five-second clip ends mid-collapse. The frame parameters, tilt, compaction and street-level dust venting are artistic approximations. There is no pairwise debris collision solver.

The 3,960-byte Relic field has four outputs. The advance pass samples stress from contact load, support and confinement to drive buckling and release delays. The lighting pass projects the moving facade and shaft bounds onto a 48 × 32 × 40 grid, then predicts ambient light, sun visibility and scattering. A geometric series estimates successive scattering in the dust. The surface shader integrates up to 15 samples along each view ray. Stress is a learned analytic approximation, not a finite-element solution.

The WebGPU burst kernel emits 6,144 dust puffs, 3,072 glass shards and 3,072 concrete chips over the moving collapse front. The renderer reads them directly as instanced triangles. Dust density feeds the neural occlusion field and attenuates both the exposed interior and the debris behind the plume.

Rebuild from the repository root with `./relic bake --struct examples/destruction/teacher.blood --budget 4096 --out examples/destruction/model --emit tally`. The certificate compares the field with the analytic teacher and checks Metal and WebGPU parity.
