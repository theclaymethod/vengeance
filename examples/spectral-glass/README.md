# Spectral glass

Serve the repository root with `python3 -m http.server 17907 --bind 127.0.0.1` and open [the prism](http://127.0.0.1:17907/examples/spectral-glass/). Move the pointer vertically to steer the oscillating lamp. For fixed-time capture append `?fixed` and call `scene.draw(seconds)`.

This approximates the sibling vgpu-prism optical bench. The central ray refracts at two planar interfaces with index 1.52. A Relic model fits the integrated intensity of 32 spectral bands across the beam as a function of aperture coordinate and fan spread. WebGPU evaluates the model into a 256 × 128 lookup texture on startup. The moving beam samples this texture without stochastic rays or temporal history. The fan width is art-directed. Internal reflections and additional bounces are omitted.

Rebuild from the repository root with `./relic bake --struct examples/spectral-glass/teacher.blood --budget 8192 --out examples/spectral-glass/model --emit tally`. The certificate measures agreement with the analytic teacher, not with ray-traced images.
