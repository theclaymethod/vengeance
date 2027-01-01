# Maverick

An F/A-18 Super Hornet dives from altitude into a canyon, runs it low, lights the burners and climbs out through a cloud deck that parts around it. WebGPU only, with no external assets.

Serve this directory from localhost in Chrome with hardware WebGPU enabled.

```sh
python3 -m http.server 47918 --bind 127.0.0.1
```

Open http://127.0.0.1:47918/. The opening tour flies the canyon. Press P or steer to take control. P in free flight levels the wings and holds the current altitude. R restarts the tour after impact or at any time.

- A/D or left/right roll. S or up pulls back, W or down pushes forward. Release to hold attitude. Q/E apply rudder.
- F/C increase/decrease throttle. Hold Shift for afterburner. N mutes audio, which starts on the first key or canvas touch.
- Follow the mint chevrons through the arch, tunnel and ring. The right scale shows radar altitude above terrain and a ceiling 55 metres above the route. Amber means above ceiling.
- Keep a bandit inside the seeker cone for 0.52 seconds. The diamond shrinks, turns red and the pulsing tone steadies. M, a canvas tap or the Missile button launches a tracking missile. Space fires a 20 mm burst, with lead assistance near the nose. X dispenses flares. Weapons work in the tour and free flight.
- Each leg has three patrolling targets. One missile or three cannon hits destroy a target. The patrols do not fire back yet. Flares are visual only.
- Drag from anywhere to steer. Hold a second finger for boost and slide it vertically to trim throttle.
- G or the GCAS button toggles automatic pull-up. Terrain warnings stay active either way. Steep dives and cliff faces can exceed the available recovery distance.

`prefers-reduced-motion` removes camera shake, speed streaks and edge blur, and stops the boost zoom from overshooting.

| File | Contents |
| --- | --- |
| `hornet.js` | Airframe, control surfaces, cockpit, pilot, stores and nozzles |
| `bake.wgsl` | Startup compute bake of the eroded heightfield, sun shadows, ambient occlusion, rock grain and talus |
| `world.wgsl` | Sky, bedded rock, talus, snow, ray-marched river reflections and layered canyon haze |
| `jet.wgsl` | Paint, metal, pilot gear, canopy, self-shadow, vortex ribbons and over-wing vapour |
| `clouds.wgsl` | Quarter-resolution cloud march with route gates and displaced vapour |
| `post.wgsl` | Afterburner plumes, speed effects, bloom and tone map |
| `hud.js` | Chase-camera projection, pitch ladder, ceiling and seeker |
| `combat.js`, `combat.wgsl` | Patrol, acquisition, projectile simulation and depth-tested effects |
| `bandit.js` | Su-57-inspired enemy mesh in local metres, +Z forward, and its per-target instance frames |
| `bandit.wgsl` | Splinter livery, gold canopy, vectoring nozzles and plumes |
| `flight.js` | Flight path, chase camera springs and render passes |
| `audio.js` | Synthesized turbine, burner and wind |

At startup `scatter.wgsl` bakes the Relic Cloud-Lab pack (`weights.int8.bin`, 4,920 bytes, offset 128 and scale 1/160) into a 32×16×64 RGBA16F lookup texture. `cloud-light.wgsl` interpolates height and sky visibility and adds direct sunlight.

The flight model is an arcade approximation. The drawing buffer is capped at 1920×1200 pixels.

For a deterministic capture, open `/?replay`. `window.seek(metres)` jumps along the route, `window.advance()` renders one 60 Hz frame and `window.view = { azimuth, elevation, distance, fov, aim }` orbits the jet.
