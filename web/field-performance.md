# Sharing input loads in typed WebGPU fields

The WebGPU loader pairs adjacent groups of four hidden outputs so one
input vector feeds two accumulators. Each output still visits weights in
the original order. This applies to widths 48 and 80 with the matching
Blood v2 hidden loops and an embedded Tally prefix. The original shader
passes checksum validation before scheduling. The returned WGSL can
therefore differ from the file on disk. Bundle files, output heads,
Metal shaders and numerical solvers are unchanged.

## What improved on Dummy

Chrome WebGPU, checkout 822fd13, 31 December 2026. After eight warmups,
alternate the order of the original and paired pipelines for 256 draws
per variant. Time the compute pass with GPU timestamps. Compare every
eighth pair by copying the entire RGBA16Float result and comparing bits.
All 32 pairs per scene matched.

- **Cloud** uses the learned solver, a 64³ density field from the demo at
  time i/10 seconds, its initial lamp and a 32³ lighting cache. Median
  lighting time fell from 0.918 to 0.822 ms and p95 from 0.929 to 0.837 ms.
  The worst sample increased from 1.53 to 1.92 ms. The default numerical
  solver gets no benefit.
- **Wet Asphalt** bakes the 256² road relief once. Repeated dispatches
  isolate that work. Median fell from 2.416 to 2.120 ms and p95 from
  3.352 to 2.808 ms. Compilation and asset loading are excluded, so this
  does not establish faster startup or playback.

For both views, advance the example at fixed 60 Hz through frame 143
at 1280 × 720. The original and paired screenshots matched byte for byte.
In original / paired / paired / original order, 128 frames per run after
16 warmups, p95 from frame callback to queue completion was 2.1 / 1.8 /
3.1 / 1.9 ms for Cloud and 3.5 / 3.7 / 4.0 / 4.3 ms for Asphalt.
This includes CPU overhead and excludes display presentation. There was
no consistent whole-frame improvement. An earlier browser run still used
the cached loader and was discarded. Check the paired loop is present
in the actual shader module before timing.

Expanding the entire input loop changed some half-float values and more
than doubled the road bake median. Four simultaneous output groups also
slowed the road bake. Recheck on other adapters before widening coverage.

## Where the other studies transfer

- **Materials and lighting.** Statue and the lighting lab can compare
  material-conditioned indirect light against fixed camera references.
  Recovered surfaces can feed a baked relief atlas like Asphalt's. Keep
  direct shadows separate when measuring learned indirect light.
- **Volumes.** Fireflight and Cloud share a scattering model. Use the
  media lab's held-out views to check radiance and transmittance separately.
  Fireflight has its own shader path and needs an independent measurement.
- **Physics.** Pool and Tide can replay identical disturbances while
  measuring the water step separately from beam lighting and foam.
  Arrow's spray and mirrored sand need moving-frame comparisons, since
  a small reflection cost can disappear inside a heavy particle frame.

Only Cloud and Wet Asphalt were timed in this comparison.
