# Tidal glaze

Run from the Relic checkout with the [quick start dependencies](../../README.md#quick-start).

```sh
./build.sh
./relic bake --struct teachers/relief.blood --out dist/relief --emit tally,pulse
node examples/relief/prepare.mjs
python3 -m http.server 9130 --bind 127.0.0.1
```

Open [the comparison](http://127.0.0.1:9130/examples/relief/). Drag down for grazing light or use the direction and elevation sliders. Change repeats to inspect the same ridge across tile boundaries. Edit `bend`, `ridge` or `swell` in [the teacher](../../teachers/relief.blood) and rerun the middle two commands. Keep the four outputs in [0,1]. To replay without training, replace the bake command with `./relic verify --out dist/relief`. Run prepare immediately after either command, before another typed bake overwrites the local replay.

## What the model learns

Blood samples 16,384 UV pairs from a known height function. The network learns two negative slopes, height and roughness. The slopes come from the analytic derivatives of the height in tile units. High ridges are polished by design. The example does not infer physical properties from images or simulate material dynamics.

The [viewer](view.js) bakes the emitted Tally function into an atlas. The reference comes directly from the same Blood source at the same 256 × 256 texel centers. Both layers use RGBA16F storage and bilinear repeat sampling. [Lighting](glaze.wgsl), clay color, fine grain and reflections are shared analytic shading. This is bump mapping. Height changes color, with no displaced silhouette, parallax or self-shadowing. For this periodic teacher, the [atlas bake](glaze.wgsl) splits the predicted endpoint difference equally between opposite edges. The correction fades to zero over 1/32 of a tile (eight texels here). Apply U first, then evaluate the V correction on those U-corrected values to keep corners consistent. Only the border needs extra evaluations. The reference stays untouched. The amber error map shows angles after filtering, saturating at 3°.

On the included teacher, 8,192 separate UVs gave **0.713° mean**, **1.555° p95** and **3.212° maximum** angular error between normalized vectors before border correction and filtering. Height and roughness mean absolute errors were 0.00261 and 0.00332. The bake checked all 32,768 Metal outputs against Chrome WebGPU. See `dist/relief/metrics.json` and `certificate.json` for your run.

The measured 8,160 INT8 bytes decode to 32,640 bytes of floats. The manifest, weights, decoder, WGSL and Tally source together are 15,169 uncompressed bytes. This excludes the app, loader and comparison data. A raw 256² four-channel tile uses 262,144 bytes at 8 bits per channel or 1,048,576 bytes as the float32 reference. The two live RGBA16F layers together use 1,048,576 bytes. These sizes do not compare equal quality or establish speed. The analytic function is simple and may be preferable.

To check the join, read back the learned RGBA16F layer. Decode unit normals, extrapolate to each edge with 1.5 times the nearest normal minus 0.5 times the next, then compare opposite sides. On the included bake, the mean length of that difference across 512 pairs fell from 0.0328 to 0.00164. Mean angular error versus the float reference over all 65,536 texel centers fell from 0.708° to 0.694°. This checks values at the join, not the continuity of their derivatives.

## WGSL and Tally

Load the bundle on your device. This example assumes paths relative to the checkout root. Reserve group 0 binding 0 for the decoded uniform. Other bindings are yours.

```js
import {loadRelic} from './web/relic.js'
const field = await loadRelic('./dist/relief/relic.json', device)
const module = device.createShaderModule({code: field.tally + '\n' + yourShader})
const weights = {binding: 0, resource: {buffer: field.uniform}}
// Include weights in your group 0 entries. Destroy field.uniform after the last submission.
```

For raw predictions, with U rightward and V upward, evaluate in a compute pass or at the particle UV. Transform the tangent normal to your lighting frame.

```wgsl
let p = neural(Patch(fract(uv)));
let n = normalize(vec3f(4.0 * p.tilt - 2.0, 1.0));
let normalRGB = n * 0.5 + 0.5;
let height = p.height;
let roughness = p.roughness;
```

## Render a film frame with Metal

After baking with `--emit tally,pulse`, run this on Apple Silicon with Swift and FFmpeg installed.

```sh
swift examples/relief/frame.swift | ffmpeg -f rawvideo -pixel_format rgba -video_size 1080x1440 -i - -frames:v 1 dist/relief/glaze.png
```

[The renderer](frame.swift) reads the trusted local Pulse export and weights. It shares the straight-line `normal` and `glaze` function bodies from [glaze.wgsl](glaze.wgsl). Keep those two functions free of nested blocks. The small adapter translates vector constructors and local declarations only. Both renderers write float values directly into a 256² RGBA16F atlas, then sample with bilinear repeat. Explicit half conversion before storage changes the highlights. The output is already display-encoded RGBA8. Avoid applying gamma a second time.

For a matching browser view, use the neural canvas at 1080 × 1440 backing pixels with direction 118°, elevation 14° and five repeats. On an M1 Max with Chrome 159, 81 of 1,555,200 pixels differed by one 8-bit level at most (95.47 dB RGB PSNR). This compares the captured canvas and native frame before film encoding. It covers one light and one view.

## Evaluate individual points with Pulse and Metal

Compile the emitted `pulse.metal` with Metal. This Swift example uses a trusted local bundle. Supply packed float UV pairs in [0,1]. The generated kernel has no bounds guard, so dispatch exactly one thread per pair.

```swift
import Foundation
import Metal

func relief(_ device: MTLDevice, _ uv: [Float]) throws -> [Float] {
    precondition(!uv.isEmpty && uv.count % 2 == 0)
    let dir = URL(fileURLWithPath: "dist/relief", isDirectory: true)
    let source = try String(contentsOf: dir.appendingPathComponent("pulse.metal"), encoding: .utf8)
    let library = try device.makeLibrary(source: source, options: nil)
    let kernel = try device.makeComputePipelineState(function: library.makeFunction(name: "pulseField")!)
    let bytes = try Data(contentsOf: dir.appendingPathComponent("weights.int8.bin"))
    let rows = uv.count / 2
    let values = bytes.map { (Float($0) - 128) / 160 } + uv
    let input = values.withUnsafeBytes {
        device.makeBuffer(bytes: $0.baseAddress!, length: $0.count, options: .storageModeShared)!
    }
    let output = device.makeBuffer(length: rows * 16, options: .storageModeShared)!
    let command = device.makeCommandQueue()!.makeCommandBuffer()!
    let pass = command.makeComputeCommandEncoder()!
    pass.setComputePipelineState(kernel)
    pass.setBuffer(input, offset: 0, index: 0)
    pass.setBuffer(output, offset: 0, index: 1)
    pass.dispatchThreads(MTLSize(width: rows, height: 1, depth: 1),
                         threadsPerThreadgroup: MTLSize(width: 64, height: 1, depth: 1))
    pass.endEncoding()
    command.commit()
    command.waitUntilCompleted()
    if let error = command.error { throw error }
    return Array(UnsafeBufferPointer(start: output.contents().assumingMemoryBound(to: Float.self),
                                     count: rows * 4))
}
```

Each output row is `tilt.x, tilt.y, height, roughness`. Decode the normal as above. Reuse the pipeline and buffers for repeated work.
