# Change the glaze without retraining the surface

[Compare the finishes](./) after running the commands below. This example refits 80 roughness coefficients in an existing Tidal Glaze shader. You can move the light, view the exact requested finish, compare Metal and Core ML, and download the improved packed weights. Tilt and height stay identical.

## Run on Apple silicon

Use the [relief recipe](../relief/README.md) first. It prepares the 80-wide field in `dist/relief`. Then run from the root of the Vengeance checkout with Swift and the Apple SDK installed.

```sh
examples/metal-fit/run.sh
python3 -m http.server 9157 --bind 127.0.0.1
```

Open [the viewer](http://127.0.0.1:9157/examples/metal-fit/) with WebGPU. The ordinary Metal fit needs no Python packages. To include Core ML, install the optional model builder and run the comparison from the same directory.

```sh
uv venv --python 3.12 .scratch/fit-env
uv pip install --python .scratch/fit-env/bin/python coremltools==9.0 numpy==2.6.0
PYTHON=.scratch/fit-env/bin/python examples/metal-fit/run.sh --coreml
```

For your own finish pass a file after the optional flag. Supply exactly 256 × 256 little-endian float32 roughness values in [0,1], with U increasing first, V increasing up, sampled at texel centers. Use a map registered to the existing relief. The default target is `0.18 + 0.58 × (1 − height²)` from the Blood reference tile. This example fits a known map. It does not infer a surface from a single photograph.

## What changes

The Swift host taps the final hidden layer of the locally generated Metal shader. It requires the current Tidal Glaze layout and executes the local shader source. Only run it with trusted project artifacts. The same fixed permutation selects 4,096 texels to fit and 61,440 to score.

- Metal forms the small matrix of feature and target products with MPS. One compute group minimizes squared error over the packed weight lattice in 24 sweeps. The default path reuses the model's hidden layers.
- Optional [Core ML updates](https://developer.apple.com/documentation/coreml/mlupdatetask/) use the same Metal features. A separate updatable linear readout trains with Adam for 12 epochs, then rounds to the same weight lattice. Core ML selects available compute units. This is no evidence of Neural Engine training.
- Both paths replay the exported values through the same generated Metal kernel. The browser independently checks the errors and the unchanged tilt and height channels with WebGPU. A candidate is available only if its withheld roughness error beats the starting finish. The viewer serves a fixed snapshot and evaluates the material once per variant when loaded. Turning the light reuses those maps.

On an M1 Max with the supplied reference, root mean squared error on the 0–1 roughness scale was 0.13119 before fitting, 0.01181 with Metal and 0.01470 with Core ML. These are values on one tile. The hidden features already represent its geometry. Compare quality within this task. The Metal kernel time and the complete Core ML update time cover different work.

## Use the result

The output directory is `.scratch/metal-fit/`. Each run replaces the example's prior candidates. `result.json` identifies successful fits. The 8,160-byte `metal.int8.bin` or `coreml.int8.bin` contains the full network. Its final 320 bytes are 80 rows in channel order. Only the fourth weight of each row can change. Keep the original signed-off bundle intact. That bundle's checksum and certificate describe the original finish.

For a live preview, load the original typed field, then update its GPU uniform with the fitted coefficients as in [show.js](show.js). In Metal pass the decoded floats to the original `pulseField` kernel. Decode each byte as `(byte - 128) / 160`. This is a specialized material example. General Blood bakes still use the existing BLAS trainer.
