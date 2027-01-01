# Relic examples

Serve the repository root with a local HTTP server and open `/` in a WebGPU browser to view the homepage and all in-repo examples:

```sh
python3 -m http.server 17907 --bind 127.0.0.1
```

The machine-readable directory lives in [`catalog.json`](catalog.json). Follow the [PBR and parallax workflow](../TECHNIQUES.md#materials-under-raking-light) when changing a material.

## Flagship Showcases

| Example | Summary | Notes |
|---|---|---|
| [Tide](tide/) | Stir the shoreline and watch bioluminescent trails drift between rocks. | [README](tide/README.md) |
| [Wet asphalt](asphalt/) | Steer through rain, switch cars, and pause to inspect tire wakes and reflections over a learned roadbed. | [README](asphalt/README.md) |
| [Pool](pool/) | Make ripples, go underwater, and compare neural caustics against a traced reference. | [README](pool/README.md) |
| [Maverick](maverick/) | Fly a Super Hornet through a canyon and up through a cloud deck lit by a 4,920-byte INT8 scattering network. | [README](maverick/README.md) |
| [Slop City](slop-city/) | Drive or web-swing down an avenue through rain, fog, neon and noir. | [README](slop-city/README.md) · needs `materials.bin` |
| [Velvet and Silk](velvet-silk/) | Raise the wind on a velvet gown and silk sash, then turn the light across them. | [README](velvet-silk/README.md) |
| [Paper Alchemy](origami/) | Fold one sheet between Butterfly, Lotus, Plane, and Cat with reversible scrubbing. | [README](origami/README.md) |
| [Cascade](cascade/) | Orbit ribbons of cubes, prisms and spheres lit by a small neural field. | [README](cascade/README.md) |
| [SDF Singularity](sdf-singularity/) | Race five rivals through five worlds joined by spherical gates. | [README](sdf-singularity/README.md) |
| [Wormhole Tokyo](wormhole-tokyo/) | Light two beacons in Kyoto, then fly through the sphere into Tokyo. | [README](wormhole-tokyo/README.md) |
| [The Relay](the-relay/) | Scrub a Mars rover sequence from THE RELAY by dereknee. | [README](the-relay/README.md) · needs `relay_world.bin.gz` |

## Educational Primitives

| Example | Summary | Notes |
|---|---|---|
| [Statue](statue/) | Switch the floor between crimson and emerald and watch dynamic indirect color bounce onto the sculpture. | [README](statue/README.md) |
| [Tidal glaze](relief/) | Drag light across a Blood reference and a typed neural shader, inspecting normal, height, and roughness maps. | [README](relief/README.md) |
| [Spectral glass](spectral-glass/) | Steer a lamp and see a prism split the beam into colors. | [README](spectral-glass/README.md) |

## Sibling and hosted showcase demos

These live in their own repositories or on `claytonkim.com/experiments/*` and are referenced here without duplicating their engines or trained weights.

| Demo | Live URL | Local repo | Local dev |
|---|---|---|---|
| Arrow over Black Sand | [claytonkim.com/experiments/arrow](https://claytonkim.com/experiments/arrow) | `../arrow-neural-webgpu` | `python3 -m http.server 8000 --bind 127.0.0.1` |
| Pocket Tokyo | [claytonkim.com/experiments/pocket-tokyo](https://claytonkim.com/experiments/pocket-tokyo) | `../neural-pocket-tokyo` | `python3 -m http.server 58263 --bind 127.0.0.1` |
| Pillars of Creation | [claytonkim.com/experiments/pillars](https://claytonkim.com/experiments/pillars) | `../blood-pillars-of-creation` | `web/viewer.html` (after Blood build) |
| Sunspire Citadel | [claytonkim.com/experiments/sunspire](https://claytonkim.com/experiments/sunspire) | `~/os/site/apps/portfolio/public/experiments/sunspire-webgpu` | Hosted in `os/site` at `/experiments/sunspire` |
