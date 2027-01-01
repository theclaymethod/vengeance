# Singularity

From Kyoto, look through the sphere into Tokyo. Once you arrive, a new gate opens toward the limestone grotto. Light two beacons per world and fly through the gates to restore the Singularity Core.

```sh
bun install --frozen-lockfile
bun run dev
```

Open http://127.0.0.1:8974 in Chrome with hardware WebGPU. The game shows **WebGPU required** when no suitable adapter is available. It has no WebGL fallback.

- **Touch** — Drag the scene to look. Tap **Fly** to advance about a metre, or hold it while steering with another finger. Tap a beacon to light it. Tap a gate or **Dive** to charge it and cross. **Auto-tour** visits all eight beacons.
- **Desktop** — Use WASD, Q/E for altitude, and drag or use the arrows to look. L toggles the lantern. H hides the HUD. Escape stops a flight. **Auto-Fly** runs the tour.
- **Both** — Approach a beacon to light it. Circle either side of a gate, stop in the throat to look around, or turn back through the same opening. Each world retains its beacons. Use **Lantern** for warm moving light. The **Neural Portal** button switches between neural and dual geometry rendering without restarting.

For a static mount, run `bun run build` and serve `index.html`, `controls.bundle.js`, `game.js`, `renderer.js`, `networks.js`, `materials.js`, `worlds.js`, `scene.wgsl` and `assets/` together under `/experiments/singularity/`. Redirect the bare directory URL to the trailing slash. Use HTTPS or localhost. All resource URLs are relative.

## Crossing a gate

From Kyoto, the distant sphere shows a narrow cone about 7.4 degrees either side of its axis, which lands entirely on the far end of Tokyo's alley. A cross street closes that end with a lit corner shop, neighbouring shopfronts and two rows of towers. Each tower is one box. The shader hashes its lit windows.

The neural path samples one fitted entrance field from a distance. Between 7 and 4.6 metres from the sphere center it blends into the full-resolution live destination. Both views use the same camera rays. Dual geometry uses the live view throughout. Neither path renders another portal inside the destination.

The two mouths meet at antipodal points. Movement splits at the sphere intersection and carries the remaining step into the other world. Release the movement keys at the seam to stay there. Looking around does not select a different gate while you are in the throat.

Near the seam, the camera renders both streets with extra space around the viewport. The shader uses the Ellis profile `r(l) = sqrt(b0² + l²)` to expand the transmitted cone to a hemisphere at zero proper distance. It compresses the elliptic integral into the available camera views, a finite-view approximation. Both halves bend symmetrically as the views exchange roles. Inward speed drives a radial wave farther out.

Two reusable slots hold the active and adjacent 3,156-byte INT8 lighting networks and decoded 12 × 4 × 16 volumes. Both are ready before crossing. The GPU keeps one angular field and shares scratch color, depth and glow buffers between views. The two finished images stay separate for throat compositing. The return gate stays open until the tour ends. All meshes and CPU weights stay resident.

## Measurements

These figures predate Tokyo's junction, which adds 6,068 triangles to that world. Chrome 159.0.8154.113 with Apple Metal at 1920 × 1080. The benchmark samples distant views. The two paths converge to the same live render near the horizon.

| Path | FPS | Mean GPU time | Draws | Destination draws |
| --- | ---: | ---: | ---: | ---: |
| Neural | 59.94 | 5.29 ms | 6–7 | 0 |
| Dual geometry | 59.94 | 8.42 ms | 11–12 | 5–6 |

Lantern-on tours averaged 59.96 fps on desktop and 60.00 fps in Chrome touch emulation at 390 × 844 CSS pixels. Both tours lit all eight beacons. Across the three inter-world crossings on each tour, the longest animation-frame interval was 16.8 ms. No interval in those windows exceeded 25 ms. No WebGL contexts or page or console errors were recorded. These measurements cover browser cadence on the Mac GPU, not physical display timing or a physical phone.

## Reproduce

The fitted weights are included. Keep the local server running. Optional tooling uses Python 3.12, MLX on Apple silicon, installed Google Chrome and macOS Georgia and Arial fonts. Set PORT to override 8974.

```sh
uv venv --python 3.12
uv pip install -r requirements.txt
# Optional refit, in order
.venv/bin/python fit.py
.venv/bin/python measure.py bake
.venv/bin/python fit.py lens
# Benchmark and capture
.venv/bin/python measure.py
.venv/bin/python measure.py capture
.venv/bin/python proof.py
```

[Raw measurements](results.json) include timestamp samples, lighting preparation callbacks, draw counts, touch behavior and crossing intervals. The six-panel proof is written to `.scratch/singularity-continuous-proof.png`. All captures and training views stay local.
