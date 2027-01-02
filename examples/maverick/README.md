# Maverick

An F/A-18 Super Hornet dives from altitude into a canyon, runs it low, lights the burners and climbs out through a cloud deck that parts around it. WebGPU only, with no external assets.

Serve this directory from localhost in Chrome with hardware WebGPU enabled.

```sh
python3 -m http.server 47918 --bind 127.0.0.1
```

Open http://127.0.0.1:47918/. The opening tour flies the canyon. Press P or steer to take control. P in free flight levels the wings and holds the current altitude. R restarts the tour at any time. A crash restarts it by itself after about five seconds.

- A/D or left/right roll. S or up pulls back, W or down pushes forward. A tap nudges and a hold builds to full travel. Let go and the jet rolls level, then eases its nose to the horizon. Q/E apply rudder.
- F/C increase/decrease throttle. Hold B for the speed brake. Shift fires the afterburner and overrides braking. N mutes audio, which starts on the first key or canvas touch.
- Follow the mint chevrons through the arch, tunnel and ring. The right scale shows radar altitude above terrain and a ceiling 55 metres above the route. Amber means above ceiling.
- Keep a bandit inside the seeker cone for 0.52 seconds. The diamond shrinks, turns red and the pulsing tone steadies. M, a canvas tap or the Missile button launches a tracking missile. Space fires a 20 mm burst, with lead assistance near the nose. Press X for flares or Z for chaff, or tap the corresponding button.
- Three bandits patrol above the cloud deck. One missile or three cannon hits destroy a target. They leave the tour alone.
- Drag from anywhere to steer. Sideways distance sets the bank angle, so holding still holds the turn. Hold a second finger for boost and slide it vertically to trim throttle.
- G or the GCAS button toggles automatic pull-up. Terrain warnings stay active either way. Steep dives and cliff faces can exceed the available recovery distance.

## Flight feel

In free flight the control surfaces move first. Angular acceleration limits how fast a bank or pitch can reverse. Pulling hard slows the roll, and sustained turns cost speed. Roll splits the stabilators and trailing edges. Braking lifts both ailerons, lowers the inner flaps and turns the rudders inward. The nozzle petals open with afterburner. The engine spools up after the throttle moves. Banking turns the nose without a pull. Bank settles near 79° and climb or dive near 65°, so loops and full rolls are not possible. These are gameplay settings, not measured Super Hornet flight data. The opening tour retains its scripted trajectory.

## Impacts

Terrain, bandits and the last missile hit all destroy the jet. Each crash flashes, burns and leaves black smoke rising. Time slows while the fireball opens, then the picture fades and the tour restarts.

An explosion is sixteen fuel pockets, not one sphere. Most light at once, three cook off late and four smoulder low. Each pocket keeps its own temperature, drag and lift, and inherits some of the momentum of whatever blew up. The shader joins them into one volume, carries billows on two octaves of curl noise and colours the fire with Planck's law. Cold air quenches the skin to soot first, so the last fire shows through the creases. The blast also lights the canyon, clouds and aircraft, and sends out a shock ring that starts near Mach 2. These are visual settings, not a fluid simulation.

Steer at any point to take control again. Earlier missile hits burst against the airframe and slow time briefly, but the jet keeps flying. Only a collision with a bandit ahead counts, so a pursuer cannot ram you.

## Cloud hunt

Taking control closes the cloud deck over the canyon and sends one bandit onto your tail.

1. **Lock.** A ring fills around the flight path marker while the bandit can see you, over 2.8 seconds. Arrows on the ring point at the bandit or its missile. It only fires when the missile needs more than 2.4 seconds to arrive.
2. **Hide or decoy.** Get cloud between you and the bandit. Canyon walls block its view too. The game alternates heat and radar missiles. Flares produce a bright fan that distracts heat seekers. Chaff spreads a reflective cloud that distracts radar seekers. The matching button lights up during the incoming missile’s response window. You start with six of each.
3. **Ambush.** Breaking a lock inside cloud makes the bandit overshoot above the deck. For seven seconds your seeker is wider, longer and locks in 0.22 seconds. Punching up through the cloud top restarts that clock.

Three missile hits bring you down. Clearing all three bandits replenishes both decoys, repairs the hull and brings another flight.

Cloud wets the wings, so vortices thicken inside it and trail on for a few seconds after you leave. It also adds light turbulence.

Speed pulls the chase camera back even in an unpowered dive. Afterburner adds a second kick.

`prefers-reduced-motion` removes camera shake, speed streaks and edge blur, stops the boost zoom from overshooting, and turns off turbulence, hit jolts, slow motion and the shock-wave ripple. Explosions are dimmer and have no flash or shock ring.

| File | Contents |
| --- | --- |
| `hornet.js` | Airframe, control surfaces, cockpit, pilot, stores and nozzles |
| `bake.wgsl` | Startup compute bake of the eroded heightfield, sun shadows, ambient occlusion, rock grain, bedded-rock relief and talus |
| `world.wgsl` | Sky, bedded rock, talus, snow, ray-marched river reflections, canyon-floor fog and layered haze |
| `jet.wgsl` | Paint, metal, pilot gear, canopy, self-shadow, vortex ribbons and over-wing vapour |
| `clouds.wgsl` | Quarter-resolution cloud march with route gates and displaced vapour |
| `post.wgsl` | Afterburner plumes, speed effects, bloom and tone map |
| `blast.wgsl` | Startup noise bakes and the half-resolution ray march of fire and soot, clipped by scene depth |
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

For rear-view lighting checks, use an azimuth of 0.45 or −0.48 radians, elevation 0.17, distance 38, aim −7 and a 43° field of view. Watch the snow line as the camera crosses multiples of four metres along Z. The terrain grid stays aligned to world coordinates. Moving a stretched grid with the camera resamples the distant ridges and makes stationary sunlight appear to flicker.
