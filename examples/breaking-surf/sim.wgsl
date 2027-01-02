// Live shallow-water basin in front of the headland: a 320x320 finite-volume solve of depth and velocity, with
// foam, turbulence and spray carried by the flow. The blast enters only as overpressure on the surface.
struct Step {
  clock: f32, age: f32, roar: f32, dt: f32,       // age: primary active age (or max active), roar: legacy flag
  hero: vec4f,                                    // x, z, yaw, step number
  renew: vec4f,                                   // restart drift phase A, restart drift phase B, particle count
  imp0a: vec4f,                                   // dir_x, dir_z, cone_half_angle, strength
  imp0b: vec4f,                                   // age, duration, front_speed, mode_flag (0=cone, 1=roar)
  imp1a: vec4f,
  imp1b: vec4f,
  imp2a: vec4f,
  imp2b: vec4f,
}
@group(0) @binding(0) var<uniform> S: Step;
@group(0) @binding(1) var bedIn: texture_2d<f32>;      // rest bed height, absorbing rim
@group(0) @binding(2) var waterIn: texture_2d<f32>;    // surface height, velocity across and along, foam
@group(0) @binding(3) var airIn: texture_2d<f32>;      // turbulence, spray, spray lift, breaking rate
@group(0) @binding(4) var driftIn: texture_2d<f32>;    // how far the flow has carried the surface, two phases
@group(0) @binding(5) var waterOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var airOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var driftOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var smooth_: sampler;
@group(0) @binding(9) var bedOut: texture_storage_2d<rgba16float, write>;
struct Drop { pos: vec3f, life: f32, vel: vec3f, size: f32 }
@group(0) @binding(10) var<storage, read_write> drops: array<Drop>;

const N = 320;
const DX = 2.;
const BEHIND = 110.;
const G = 9.81;
const DRY = .05;
const FASTEST = 55.;

fn hash(p: vec2f) -> f32 { let q = fract(p * vec2f(.1031, .1030)); let d = dot(q.xyx, q.yxy + 33.33); return fract((q.x + q.y + 2. * d) * (q.y + d)); }
fn hash4(p: vec2f) -> vec4f {
  var q = fract(p.xyxy * vec4f(.1031, .1030, .0973, .1099)); q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}
fn value(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2f(1., 0.)), u.x), mix(hash(i + vec2f(0., 1.)), hash(i + 1.), u.x), u.y);
}
fn rough(p: vec2f) -> f32 { return value(p) * .55 + value(p * 2.1 + 7.3) * .29 + value(p * 4.3 + 1.9) * .16; }
// Basin metres: x across the punch (screen left positive), y along it.
fn metres(p: vec2i) -> vec2f { return (vec2f(p) + .5 - vec2f(f32(N) * .5, 0.)) * DX - vec2f(0., BEHIND); }

fn headlandWall(p: vec2f) -> f32 {
  let back = -p.y; let t = clamp(back, 4., 110.);
  return length(vec2f(back - t, p.x)) - mix(6.2, 34., smoothstep(4., 110., t)) - 3.5;
}
@compute @workgroup_size(8, 8) fn survey(@builtin(global_invocation_id) id: vec3u) {
  let p = metres(vec2i(id.xy));
  var bed = -9. - 24. * smoothstep(-18., 80., p.y) + (rough(p / 46.) - .5) * 9. + (rough(p / 15. + 40.) - .5) * 3.4;
  bed = mix(bed, 14., smoothstep(2.5, -2.5, headlandWall(p)));
  let rim = min(min(p.x + 320., 320. - p.x), min(p.y + BEHIND, 640. - BEHIND - p.y));
  textureStore(bedOut, id.xy, vec4f(bed, 1. - smoothstep(4., 60., rim), 0., 0.));
}
@compute @workgroup_size(8, 8) fn flood(@builtin(global_invocation_id) id: vec3u) {
  textureStore(waterOut, id.xy, vec4f(max(0., textureLoad(bedIn, id.xy, 0).x), 0., 0., 0.));
  textureStore(airOut, id.xy, vec4f(0.)); textureStore(driftOut, id.xy, vec4f(0.));
}

// Overpressure on the sea in metres of water head for a single Blood-driven strike impulse.
fn evalImpulse(p: vec2f, a: vec4f, b: vec4f) -> f32 {
  let strength = a.w;
  let age = b.x;
  let dur = b.y;
  if (strength <= .5 || age < 0. || age > dur + 3.5) { return 0.; }
  let speed = max(b.z, 40.);
  if (b.w > .5) {
    // Spherical Roar: 360-degree radial blast wall
    let r = length(p); let bearing = p / max(r, 1.);
    let ragged = rough(bearing * 3.1 + vec2f(40., age * .35)) - .5;
    let reach = 20. + 74. * (1. - exp(-age * .85)) * (1. + ragged * .22);
    let beat = .70 + .30 * sin(age * 7.);
    let held = smoothstep(0., .2, age) * (1. - smoothstep(dur * .42, dur, age));
    return strength * held * beat * (1. - smoothstep(reach - 22., reach + 14., r));
  }
  // Directional shockwave cone (Left Jab, Right Cross, or Charged Heavy Punch)
  let dir = normalize(vec2f(a.x, max(a.y, .1)));
  let perp = vec2f(dir.y, -dir.x);
  let along = dot(p, dir);
  let across = dot(p, perp);
  let since = age - max(along, 0.) / speed;
  let fadeStart = dur * .38;
  let held = smoothstep(0., min(.28, dur * .22), since)
           * (1. - smoothstep(fadeStart, dur, since + min(1.3, dur * .45) * (rough(p / 60.) - .5)))
           * (.74 + .26 * sin(since * 7.5 + 1.));
  if (held <= 0.) { return 0.; }
  let coneScale = clamp(a.z / .46, .28, 1.35);
  let edge = rough(vec2f(along / 52. + 20. * step(0., across), age * .55 + 3.)) - .5;
  let width = (5. + 6. * coneScale + (34. * coneScale + tan(clamp(a.z, .10, .80)) * .11 * max(along, 0.)) * (1. - exp(-since * 1.05))) * (1. + .24 * edge);
  let q = across / max(width, 2.5);
  let farEnd = mix(175., 480., saturate((strength - 65.) / 90.));
  return strength * held * exp(-q * q) * smoothstep(-8., 8., along) * (1. - smoothstep(farEnd * .68, farEnd, along)) * (.94 + .12 * rough(p / 23. + age));
}

fn overpressure(p: vec2f) -> f32 {
  return evalImpulse(p, S.imp0a, S.imp0b) + evalImpulse(p, S.imp1a, S.imp1b) + evalImpulse(p, S.imp2a, S.imp2b);
}

struct Cell { q: vec4f, sx: vec4f, sy: vec4f } // surface, depth, velocity and their limited slopes
fn tap(p: vec2i) -> vec4f {
  let c = clamp(p, vec2i(0), vec2i(N - 1)); let w = textureLoad(waterIn, c, 0); let b = textureLoad(bedIn, c, 0).x;
  let h = max(w.x - b, 0.);
  return vec4f(max(w.x, b), h, select(w.yz, vec2f(0.), h < DRY));
}
fn limited(a: vec4f, b: vec4f) -> vec4f {
  let s = select(vec4f(0.), sign(a), a * b > vec4f(0.));
  return s * min(min(abs(a), abs(b)) * 1.6, abs(a + b) * .5);
}
var<private> near: array<vec4f, 25>; // the 5x5 neighbourhood, read once
fn survey5(p: vec2i) {
  for (var y = -2; y <= 2; y++) { let span = 2 - abs(y); for (var x = -span; x <= span; x++) { near[(y + 2) * 5 + x + 2] = tap(p + vec2i(x, y)); } }
}
fn cell(o: vec2i) -> Cell {
  let at = (o.y + 2) * 5 + o.x + 2; let c = near[at];
  if (c.y < DRY) { return Cell(c, vec4f(0.), vec4f(0.)); }
  let sx = limited(c - near[at - 1], near[at + 1] - c);
  let sy = limited(c - near[at - 5], near[at + 5] - c);
  let k = S.dt * .5 / DX;
  let fill = -(c.z * sx.y + c.y * sx.z + c.w * sy.y + c.y * sy.w) * k;
  let turn = -(c.z * sx.zw + c.w * sy.zw + G * vec2f(sx.x, sy.x)) * k;
  let rise = max(fill, -c.y * .5);
  return Cell(c + vec4f(rise, rise, turn), sx, sy);
}
struct Face { flux: vec3f, low: f32, high: f32, bedLow: f32, bedHigh: f32, hLow: f32, hHigh: f32 }
// HLL flux after Audusse's hydrostatic reconstruction, so still water over rough rock stays still.
fn face(a: vec4f, b: vec4f) -> Face { // surface, depth, normal velocity, tangential velocity
  let hA = max(a.y, 0.); let hB = max(b.y, 0.); let zA = a.x - hA; let zB = b.x - hB; let z = max(zA, zB);
  let h1 = max(0., a.x - z); let h2 = max(0., b.x - z);
  let c1 = sqrt(G * h1); let c2 = sqrt(G * h2);
  let s1 = min(min(a.z - c1, b.z - c2), 0.); let s2 = max(max(a.z + c1, b.z + c2), 0.);
  let f1 = vec3f(h1 * a.z, h1 * a.z * a.z + .5 * G * h1 * h1, h1 * a.z * a.w);
  let f2 = vec3f(h2 * b.z, h2 * b.z * b.z + .5 * G * h2 * h2, h2 * b.z * b.w);
  let u1 = vec3f(h1, h1 * a.z, h1 * a.w); let u2 = vec3f(h2, h2 * b.z, h2 * b.w);
  let f = (s2 * f1 - s1 * f2 + s1 * s2 * (u2 - u1)) / max(s2 - s1, 1e-4);
  return Face(f, .5 * G * (hA * hA - h1 * h1), .5 * G * (hB * hB - h2 * h2), zA, zB, hA, hB);
}
fn swizzled(q: vec4f) -> vec4f { return vec4f(q.xy, q.w, q.z); }
fn foamAt(p: vec2i) -> f32 { return textureLoad(waterIn, clamp(p, vec2i(0), vec2i(N - 1)), 0).w; }
// Second-order upwind transport keeps foam streaks from smearing into fog.
fn carried(p: vec2i, axis: vec2i, courant: f32) -> f32 {
  let w = select(-1, 1, courant >= 0.); let c = abs(courant); let o = axis * w;
  let f0 = foamAt(p); let up = foamAt(p - o); let far = foamAt(p - 2 * o); let down = foamAt(p + o);
  let lean = vec2f(limited(vec4f(f0 - up), vec4f(down - f0)).x, limited(vec4f(up - far), vec4f(f0 - up)).x);
  return -c * ((f0 + .5 * (1. - c) * lean.x) - (up + .5 * (1. - c) * lean.y));
}
fn incoming(p: vec2f) -> vec3f {
  var w = vec3f(0.);
  let trains = array<vec4f, 4>(vec4f(.24, -.97, 118., 1.15), vec4f(-.30, -.95, 83., .80), vec4f(.52, -.85, 61., .55), vec4f(-.05, -1., 171., .9));
  for (var i = 0; i < 4; i++) {
    let k = 6.2831853 / trains[i].z;
    let a = trains[i].w * sin(k * (dot(trains[i].xy, p) - 14.2 * S.clock) + f32(i) * 2.1);
    w += vec3f(a, trains[i].xy * a * .66);
  }
  return w;
}
// Half-float storage would otherwise swallow increments smaller than its own rounding.
fn dither(v: vec4f, r: vec4f) -> vec4f { return v + (r - .5) * exp2(floor(log2(max(abs(v), vec4f(1e-4)))) - 10.); }

@compute @workgroup_size(8, 8) fn advance(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy); let at = metres(p); let dt = S.dt; let k = dt / DX;
  let was = textureLoad(waterIn, p, 0); let ground = textureLoad(bedIn, p, 0);
  survey5(p); let now = near[12];
  let me = cell(vec2i(0)); let l = cell(vec2i(-1, 0)); let r = cell(vec2i(1, 0)); let d = cell(vec2i(0, -1)); let u = cell(vec2i(0, 1));
  let west = face(l.q + l.sx * .5, me.q - me.sx * .5); let east = face(me.q + me.sx * .5, r.q - r.sx * .5);
  let south = face(swizzled(d.q + d.sy * .5), swizzled(me.q - me.sy * .5)); let north = face(swizzled(me.q + me.sy * .5), swizzled(u.q - u.sy * .5));
  let gain = -k * (east.flux.x - west.flux.x + north.flux.x - south.flux.x);
  let h = max(now.y + gain, 0.);
  var push = now.zw * now.y;
  push.x -= k * (east.flux.y + east.low - west.flux.y - west.high + north.flux.z - south.flux.z);
  push.y -= k * (north.flux.y + north.low - south.flux.y - south.high + east.flux.z - west.flux.z);
  push.x += k * G * .5 * (west.hHigh + east.hLow) * (west.bedHigh - east.bedLow);
  push.y += k * G * .5 * (south.hHigh + north.hLow) * (south.bedHigh - north.bedLow);
  var v = select(push / max(h, DRY), vec2f(0.), h < DRY);

  var load = vec2f(0.);
  if (S.imp0a.w > .5 || S.imp1a.w > .5 || S.imp2a.w > .5) {
    load = vec2f(overpressure(at + vec2f(DX, 0.)) - overpressure(at - vec2f(DX, 0.)), overpressure(at + vec2f(0., DX)) - overpressure(at - vec2f(0., DX))) / (2. * DX);
  }
  v -= G * load * dt * smoothstep(DRY, .6, h);
  let speed0 = length(v);
  v /= 1. + dt * (G * .0011 * speed0 / pow(max(h, .15), 1.3333) + .012);
  v *= min(1., FASTEST / max(length(v), 1e-3));
  let calm = incoming(at); let soak = ground.y * dt * 5.;
  var surface = select(ground.x + h, was.x + gain, h > DRY && was.x > ground.x);
  surface = mix(surface, calm.x, soak); v = mix(v, calm.yz, soak);

  let spread = (r.q.z - l.q.z + u.q.w - d.q.w) / (2. * DX);
  let curl = (r.q.w - l.q.w - u.q.z + d.q.z) / (2. * DX);
  let slope = length(vec2f(r.q.x - l.q.x, u.q.x - d.q.x)) / (2. * DX);
  let speed = length(v); let froude = speed / sqrt(G * max(h, .3));
  let wet = smoothstep(.1, .8, h);
  let breaking = wet * saturate(smoothstep(.45, 2.2, -spread) + .35 * smoothstep(.9, 1.9, slope) * smoothstep(5., 16., speed)
    + .30 * smoothstep(1.4, 3., froude) * smoothstep(9., 24., speed));

  let fresh = textureLoad(airIn, p, 0);
  let back = (vec2f(p) + .5 - v * k) / f32(N);
  let churn = textureSampleLevel(airIn, smooth_, back, 0.).x;
  var turb = churn + dt * (breaking * 3.4 * (1. - churn) + .25 * abs(curl) * wet * (1. - churn) - churn * .30);
  var foam = was.w + carried(p, vec2i(1, 0), v.x * k) + carried(p, vec2i(0, 1), v.y * k);
  foam += dt * (breaking * 3.6 * (1. - foam) + .42 * turb * turb * (1. - foam) - foam * (.09 + .15 * (1. - turb)) - max(spread, 0.) * foam * .6 - foam * .14 * smoothstep(.45, 1.3, slope) * (1. - breaking));

  let gale = v * .45 + vec2f(2.5, -4.5) - clamp(load * 9., vec2f(-26.), vec2f(26.));
  let mist = textureSampleLevel(airIn, smooth_, (vec2f(p) + .5 - gale * k) / f32(N), 0.);
  let peak = (4. * now.x - l.q.x - r.q.x - u.q.x - d.q.x) / (DX * DX);
  let thrown = wet * max(smoothstep(.35, 1.9, -spread) * smoothstep(5., 19., speed), smoothstep(.12, .55, peak) * smoothstep(7., 20., speed) * smoothstep(3., 12., now.x));
  let spray = mist.y + dt * (thrown * 4.5 - mist.y * .38);
  let lift = mix(mist.z, 3. + .028 * speed * speed, saturate(dt * 5. * thrown));
  let quiet = 1. - ground.y;
  let rnd = hash4(vec2f(p) + S.hero.w * vec2f(7.13, 3.77));
  textureStore(waterOut, p, dither(vec4f(surface, v, clamp(foam, 0., 1.)), rnd));
  textureStore(airOut, p, vec4f(clamp(turb, 0., 1.) * mix(1., quiet, dt), clamp(spray, 0., 4.) * mix(1., quiet, dt * 3.), lift, mix(fresh.w, breaking, .35)));

  let drift = textureSampleLevel(driftIn, smooth_, back, 0.) + vec4f(v, v) * dt;
  textureStore(driftOut, p, drift * vec4f(vec2f(1. - S.renew.x), vec2f(1. - S.renew.y)));
}

// Water torn off breaking crests, thrown with the crest's own velocity and then left to drag and gravity.
@compute @workgroup_size(64) fn scatter(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= u32(S.renew.z)) { return; }
  var b = drops[id.x]; let dt = S.dt; let rnd = hash4(vec2f(f32(id.x) * .617, S.hero.w * 1.31));
  let side = vec2f(cos(S.hero.z), -sin(S.hero.z)); let ahead = vec2f(sin(S.hero.z), cos(S.hero.z));
  if (b.life > 0.) {
    let drag = (.55 / (b.size + .25));
    b.vel += dt * (vec3f(0., -G, 0.) + (vec3f(side * 2.5 - ahead * 4.5, 0.).xzy - b.vel) * drag * .5);
    b.pos += b.vel * dt; b.life -= dt;
    let rel = b.pos.xz - S.hero.xy; let uv = (vec2f(dot(rel, side), dot(rel, ahead)) + vec2f(f32(N) * DX * .5, BEHIND)) / (f32(N) * DX);
    if (b.pos.y < textureSampleLevel(waterIn, smooth_, uv, 0.).x - 1.) { b.life = 0.; }
  } else {
    let c = vec2i(rnd.xy * f32(N)); let air = textureLoad(airIn, c, 0); let w = textureLoad(waterIn, c, 0);
    let speed = length(w.yz);
    if (air.w * smoothstep(5., 20., speed) > rnd.z * .9) {
      let more = hash4(rnd.zw * 517.3 + 3.); let m = metres(c) + (more.xy - .5) * DX; let world = side * m.x + ahead * m.y;
      let flow = (side * w.y + ahead * w.z) * (.55 + .7 * more.z);
      b.pos = vec3f(S.hero.x + world.x, w.x + .5, S.hero.y + world.y);
      b.vel = vec3f(flow.x, (.16 + .5 * more.w * more.w) * speed + 2., flow.y) + (vec3f(rnd.w, more.x, more.y) - .5) * 5.;
      b.size = .05 + .36 * pow(more.y, 4.); b.life = 1.3 + 2.4 * more.z;
    }
  }
  drops[id.x] = b;
}
