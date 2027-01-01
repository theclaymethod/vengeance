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
- Three bandits patrol above the cloud deck. One missile or three cannon hits destroy a target. They leave the tour alone.
- Drag from anywhere to steer. Hold a second finger for boost and slide it vertically to trim throttle.
- G or the GCAS button toggles automatic pull-up. Terrain warnings stay active either way. Steep dives and cliff faces can exceed the available recovery distance.

## Cloud hunt

Taking control closes the cloud deck over the canyon and sends one bandit onto your tail.

1. **Lock.** A ring fills around the flight path marker while the bandit can see you, over 2.8 seconds. Arrows on the ring point at the bandit or its missile. It only fires when the missile needs more than 2.4 seconds to arrive.
2. **Hide.** Get cloud between you and the bandit, in the direction the warning shows. That breaks the lock and blinds a missile already in flight. Canyon walls block its view too. Flares (X or the Flares button) decoy a missile in its last 2.4 seconds. You carry six.
3. **Ambush.** Breaking a lock inside cloud makes the bandit overshoot above the deck. For seven seconds your seeker is wider, longer and locks in 0.22 seconds. Punching up through the cloud top restarts that clock.

Three missile hits bring you down. Clearing all three bandits rearms the flares, repairs the hull and brings another flight.

Cloud wets the wings, so vortices thicken inside it and trail on for a few seconds after you leave. It also adds light turbulence.

`prefers-reduced-motion` removes camera shake, speed streaks and edge blur, stops the boost zoom from overshooting, and turns off turbulence and hit jolts.

| File | Contents |
| --- | --- |
| `hornet.js` | Airframe, control surfaces, cockpit, pilot, stores and nozzles |
| `bake.wgsl` | Startup compute bake of the eroded heightfield, sun shadows, ambient occlusion, rock grain, bedded-rock relief and talus |
| `world.wgsl` | Sky, bedded rock, talus, snow, ray-marched river reflections, canyon-floor fog and layered haze |
| `jet.wgsl` | Paint, metal, pilot gear, canopy, self-shadow, vortex ribbons and over-wing vapour |
| `clouds.wgsl` | Quarter-resolution cloud march with route gates and displaced vapour |
| `post.wgsl` | Afterburner plumes, speed effects, bloom and tone map |
| `hud.js` | Chase-camera projection, pitch ladder, ceiling, seeker and threat ring |
| `combat.js`, `combat.wgsl` | Patrol, pursuit, acquisition, flares, projectile simulation and depth-tested effects |
| `cover.js` | CPU copy of the cloud density in `clouds.wgsl`, used for sightlines. Change both together |
| `bandit.js` | Su-57-inspired enemy mesh in local metres, +Z forward, and its per-target instance frames |
| `bandit.wgsl` | Splinter livery, gold canopy, vectoring nozzles and plumes |
| `flight.js` | Flight path, chase camera springs and render passes |
| `audio.js` | Synthesized turbine, burner and wind |

At startup `scatter.wgsl` bakes the Relic Cloud-Lab pack (`weights.int8.bin`, 4,920 bytes, offset 128 and scale 1/160) into a 32×16×64 RGBA16F lookup texture. `cloud-light.wgsl` interpolates height and sky visibility and adds direct sunlight.

The flight model is an arcade approximation. The drawing buffer is capped at 1920×1200 pixels.

For a deterministic capture, open `/?replay`. `window.seek(metres)` jumps along the route, `window.advance()` renders one 60 Hz frame and `window.view = { azimuth, elevation, distance, fov, aim }` orbits the jet.
