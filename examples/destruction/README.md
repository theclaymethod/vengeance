# Destruction v6 · Cairnmaw

Serve the repository root with `python3 -m http.server 17907 --bind 127.0.0.1` and open [Cairnmaw](http://127.0.0.1:17907/examples/destruction/) in a browser with WebGPU. You drive a stone colossus through a city at dusk.

| Action | Keyboard and mouse | Touch |
|---|---|---|
| Walk and turn | WASD or arrows | Drag the left side |
| Look and zoom | Drag, scroll | Drag the right side |
| Swipe | Click or J | Swipe button |
| Stomp, tail, roar | Space, E, R | Buttons |

Buildings are grids of bays. A bay falls when it loses its path to the ground, and a tower drops whole once less than 52% of its ground floor survives. Falling masonry can knock loose the bays it lands against. The collision model is a rubble heightfield with no block-to-block solver, so debris can overlap.

The creature is a smooth union of tapered capsules, posed on the CPU and ray marched in one bounded draw. The existing 3,960-byte Relic field (`teacher.blood`, `model/`) predicts ambient light and sun visibility on a 48 × 16 × 48 grid over the city from block and dust occupancy.

Append `?fixed` to stop the clock, then call `kaiju.advance(seconds, {move, turn})` and `kaiju.begin('stomp')` for repeatable captures.

Rebuild the field from the repository root with `./relic bake --struct examples/destruction/teacher.blood --budget 4096 --out examples/destruction/model --emit tally`.

General ideas of driving a giant creature and cutting the supports out of towers come from [xikhar/kaijuchaos](https://github.com/xikhar/kaijuchaos). No code, assets or characters were taken from it.
