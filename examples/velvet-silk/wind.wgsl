// Cloth in moving air, solved as a departure from the baked drape on a coarse grid.
// Wind, contact and step limits follow the cloth solver of voyager-so/physika (MIT or Apache-2.0).
// The drape already balances gravity, so only the change in gravity's pull is left to solve.
struct Air { drift: vec3f, dt: f32, flow: vec3f, speed: f32 }
struct Knot { p: vec3f, hang: f32, held: f32, body: f32, rest: f32, lie: f32, reach: f32, area: f32, down: f32, across: f32 }
struct Motion { u: vec3f, v: vec3f }
// The closest velvet to one tile of silk. `far` turns motion at each corner of the tile into a gap.
struct Touch { n: vec3f, gown: u32, far: vec4f, at: vec2f, gap: f32, pad: f32 }
struct Grip { stone: vec4f, velvet: vec4f }
struct Box { lo: vec3f, hi: vec3f }

const GOWN = vec2i(112, 56);
const SASH = vec2i(26, 150);
const SPLIT = GOWN.x * GOWN.y;
const COUNT = SPLIT + SASH.x * SASH.y;
const GOWN_FINE = vec2i(448, 224);
const SASH_FINE = vec2i(104, 600);
const FINE_SPLIT = GOWN_FINE.x * GOWN_FINE.y;
const FINE = FINE_SPLIT + SASH_FINE.x * SASH_FINE.y;
// Rows that drape.swift pins at the shoulder and the hip.
const SHOULDER = 209.0;
const CLASP = 308.0;
const PLINTH = vec2f(0.86, 0.16);

// Kilograms per square metre, and half the density of air.
const SILK = 0.10;
const VELVET = 0.40;
const HALF_AIR = 0.6;
// Contact pressure over cloth mass, in m/s2. Infinite at zero gap whatever this is.
const FIRM = 220.0;
// Silk and velvet start to push at REACH and are never allowed within KEEP.
const REACH = 0.0155;
const CORE = 0.0060;
const KEEP = 0.0055;

struct Site { silk: bool, at: vec2i }
fn site(i: i32) -> Site {
  if (i < SPLIT) { return Site(false, vec2i(i % GOWN.x, i / GOWN.x)); }
  return Site(true, vec2i((i - SPLIT) % SASH.x, (i - SPLIT) / SASH.x));
}
// -1 past an edge.
fn index(silk: bool, at: vec2i) -> i32 {
  if (silk) { return select(-1, SPLIT + at.y * SASH.x + at.x, all(at >= vec2i(0)) && all(at < SASH)); }
  return select(-1, at.y * GOWN.x + (at.x + GOWN.x) % GOWN.x, at.y >= 0 && at.y < GOWN.y);
}
fn near(silk: bool, at: vec2i) -> i32 {
  if (silk) { return index(true, clamp(at, vec2i(0), SASH - 1)); }
  return index(false, vec2i(at.x, clamp(at.y, 0, GOWN.y - 1)));
}
fn fineIndex(silk: bool, at: vec2i) -> i32 {
  if (silk) { return FINE_SPLIT + min(at.y, SASH_FINE.y - 1) * SASH_FINE.x + clamp(at.x, 0, SASH_FINE.x - 1); }
  return min(at.y, GOWN_FINE.y - 1) * GOWN_FINE.x + (at.x + GOWN_FINE.x) % GOWN_FINE.x;
}
// Fine points per knot, and the other way round.
fn pitch(silk: bool) -> vec2f { return select(vec2f(4.0, 223.0 / 55.0), vec2f(103.0 / 25.0, 599.0 / 149.0), silk); }

// ---- What the cloth can touch. The figure matches drape.metal. ----

fn ellipsoid(p: vec3f, c: vec3f, r: vec3f, tilt: f32) -> f32 {
  let d = p - c;
  let q = vec3f(cos(tilt) * d.x - sin(tilt) * d.z, d.y, sin(tilt) * d.x + cos(tilt) * d.z);
  let a = length(q / r);
  return a * (a - 1.0) / max(length(q / (r * r)), 1e-5);
}
fn limb(p: vec3f, a: vec3f, b: vec3f, ra: f32, rb: f32) -> f32 {
  let d = b - a;
  let t = saturate(dot(p - a, d) / dot(d, d));
  return length(p - a - d * t) - mix(ra, rb, t);
}
fn blend(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
fn figure(p: vec3f) -> f32 {
  var d = ellipsoid(p, vec3f(0.035, 0.012, 0.985), vec3f(0.178, 0.130, 0.150), 0.17);
  d = blend(d, ellipsoid(p, vec3f(0.012, 0.0, 1.17), vec3f(0.112, 0.090, 0.17), 0.0), 0.07);
  d = blend(d, ellipsoid(p, vec3f(-0.022, 0.0, 1.345), vec3f(0.152, 0.110, 0.165), -0.13), 0.07);
  d = blend(d, ellipsoid(p, vec3f(-0.024, 0.010, 1.462), vec3f(0.190, 0.078, 0.060), -0.14), 0.07);
  d = blend(d, ellipsoid(p, vec3f(-0.092, -0.080, 1.352), vec3f(0.070, 0.064, 0.068), 0.0), 0.035);
  d = blend(d, ellipsoid(p, vec3f(0.046, -0.080, 1.334), vec3f(0.070, 0.064, 0.068), 0.0), 0.035);
  d = blend(d, limb(p, vec3f(-0.024, 0.012, 1.44), vec3f(-0.034, 0.0, 1.64), 0.074, 0.052), 0.06);
  d = blend(d, limb(p, vec3f(0.110, 0.0, 0.95), vec3f(0.10, 0.02, 0.05), 0.095, 0.05), 0.05);
  d = blend(d, limb(p, vec3f(-0.058, -0.02, 0.95), vec3f(-0.125, -0.19, 0.53), 0.097, 0.066), 0.05);
  return blend(d, limb(p, vec3f(-0.125, -0.19, 0.53), vec3f(-0.14, -0.02, 0.05), 0.064, 0.045), 0.03);
}
fn stone(p: vec3f) -> f32 {
  let q = vec2f(length(p.xy) - PLINTH.x, max(p.z, -p.z - PLINTH.y));
  let block = min(max(q.x, q.y), 0.0) + length(max(q, vec2f(0.0)));
  return min(block, p.z + PLINTH.y);
}
const E = vec2f(0.001, -0.001);
fn stoneNormal(p: vec3f) -> vec3f {
  let n = E.xyy * stone(p + E.xyy) + E.yyx * stone(p + E.yyx) + E.yxy * stone(p + E.yxy) + E.xxx * stone(p + E.xxx);
  return n / max(length(n), 1e-7);
}
fn figureNormal(p: vec3f) -> vec3f {
  let n = E.xyy * figure(p + E.xyy) + E.yyx * figure(p + E.yyx) + E.yxy * figure(p + E.yxy) + E.xxx * figure(p + E.xxx);
  // Opposing surfaces cancel on the ridge between them.
  return n / max(length(n), 1e-7);
}

// ---- Contact laws, in u = gap / layer. ----

// Derivatives of the barrier -(u - 1)^2 ln u: no force at one, no end to it at zero.
fn barrier1(u: f32) -> f32 { return -2.0 * (u - 1.0) * log(u) - (u - 1.0) * (u - 1.0) / u; }
fn barrier2(u: f32) -> f32 { let a = (u - 1.0) / u; return -2.0 * log(u) - 4.0 * a + a * a; }
// A barrier alone is a spring, and cloth would bounce on it. While the gap closes from `start` this brakes as hard as the
// damper that just stops it. It has an exact energy, so an implicit step can only lose speed to it.
fn brake1(u: f32, start: f32) -> f32 { return select(0.0, (3.0 * u - 2.0 - 1.0 / u) * (start - u), u < start); }
fn brake2(u: f32, start: f32) -> f32 { return select(0.0, 1.0 / u + 2.0 - 3.0 * u + (1.0 / (u * u) + 3.0) * (start - u), u < start); }
// Push (below zero opens the gap) and stiffness. Under `low` the law goes on straight, so Newton never meets the pole.
fn law(u: f32, layer: f32, start: f32, soft: f32) -> vec2f {
  if (u >= 1.0) { return vec2f(0.0); }
  let low = clamp(0.3 * start, 0.003, 0.1);
  if (u > start && soft > 0.0) {
    // Steps this short would hand back all the barrier stored, so it lets go as slowly as it was pressed. It only ever
    // pushes: cloth the wind lifts is free at once.
    let s = max(start, low); let slow = soft * (1.0 / s + 2.0 - 3.0 * s);
    let f = barrier1(max(u, low)) + slow * (u - start);
    return select(vec2f(0.0), FIRM * vec2f(f, (barrier2(max(u, low)) + slow) / layer), f < 0.0);
  }
  let e = max(u, low);
  let k = barrier2(e) + soft * brake2(e, start);
  return FIRM * vec2f(barrier1(e) + soft * brake1(e, start) + k * (u - e), k / layer);
}

// ---- Runs once: sample the drape and measure what hangs, what rests and how much cloth there is. ----

@group(0) @binding(0) var<storage, read_write> made: array<Knot>;
@group(0) @binding(1) var<storage, read> home: array<vec4f>;

fn drape(silk: bool, at: vec2f) -> vec3f {
  let f = max(at * pitch(silk), vec2f(0.0));
  let b = vec2i(f); let w = fract(f);
  return mix(mix(home[fineIndex(silk, b)].xyz, home[fineIndex(silk, b + vec2i(1, 0))].xyz, w.x),
    mix(home[fineIndex(silk, b + vec2i(0, 1))].xyz, home[fineIndex(silk, b + vec2i(1, 1))].xyz, w.x), w.y);
}
// Gathered cloth is longer than the straight line between its knots, and the wind can open it that far.
fn woven(silk: bool, at: vec2i, way: vec2f) -> f32 {
  var sum = 0.0; var last = drape(silk, vec2f(at));
  for (var k = 1; k <= 8; k++) { let p = drape(silk, vec2f(at) + way * f32(k) / 8.0); sum += distance(p, last); last = p; }
  return sum;
}
@compute @workgroup_size(64) fn survey(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  if (i >= COUNT) { return; }
  let s = site(i); let at = vec2f(s.at);
  let row = at.y * 599.0 / 149.0;
  var k: Knot;
  k.p = drape(s.silk, at);
  k.body = figure(k.p);
  k.rest = max(stone(k.p), 0.003);

  // Length of cloth hanging free below this point. Gravity pulls the grid straight in proportion to it.
  let down = select(1, -1, s.silk && row < SHOULDER);
  var last = k.p;
  for (var y = s.at.y + down; y >= 0 && y < select(GOWN.y, SASH.y, s.silk); y += down) {
    let p = drape(s.silk, vec2f(at.x, f32(y)));
    if (stone(p) < 0.03) { break; }
    k.hang += max(last.z - p.z, 0.0);
    last = p;
  }
  if (s.silk) {
    let swag = smoothstep(SHOULDER - 26.0, SHOULDER - 6.0, row) * (1.0 - smoothstep(CLASP + 4.0, CLASP + 22.0, row));
    k.held = swag * mix(0.35, 1.0, smoothstep(0.065, 0.025, k.body));
    if (abs(row - SHOULDER) < 7.0 || abs(row - CLASP) < 6.0) { k.held = 2.0; }
    if (swag > 0.5) { k.hang = min(k.hang, 0.25); }
  } else {
    k.held = smoothstep(0.045, 0.014, k.body) * smoothstep(0.55, 0.95, k.p.z);
    // The clasp pins the velvet beneath it too.
    let clasp = distance(k.p, vec3f(0.22, -0.11, 0.95));
    k.held = max(k.held, smoothstep(0.26, 0.12, clasp));
    if (s.at.y < 2 || clasp < 0.11) { k.held = 2.0; }
  }
  k.down = woven(s.silk, s.at, vec2f(0.0, 1.0));
  k.across = woven(s.silk, s.at, vec2f(1.0, 0.0));
  for (var t = 0; t < 6; t++) {
    let a = RING[t]; let b = RING[(t + 1) % 6];
    if (index(s.silk, s.at + a) < 0 || index(s.silk, s.at + b) < 0) { continue; }
    k.area += length(cross(drape(s.silk, wrapped(s, a)) - k.p, drape(s.silk, wrapped(s, b)) - k.p)) / 6.0;
  }

  // Stone carries the share `lie` of this knot's weight. Its layer is as thick as makes the barrier carry exactly that
  // where the drape left it, so lying cloth starts in balance, falls back when lifted and keeps its folds.
  k.lie = smoothstep(0.060, 0.012, k.rest);
  k.reach = min(k.rest, 0.012);
  if (k.lie > 0.01) {
    var lo = 0.3; var hi = 1.0;
    for (var n = 0; n < 20; n++) { let u = 0.5 * (lo + hi); if (-FIRM * barrier1(u) > 9.81 * k.lie) { lo = u; } else { hi = u; } }
    k.reach = k.rest / lo;
  }
  made[i] = k;
}
fn wrapped(s: Site, o: vec2i) -> vec2f {
  let q = s.at + o;
  return vec2f(vec2i(select((q.x + GOWN.x) % GOWN.x, q.x, s.silk), q.y));
}
// The six triangles around a knot, as the spokes between them.
const RING = array<vec2i, 6>(vec2i(1, 0), vec2i(1, 1), vec2i(0, 1), vec2i(-1, 0), vec2i(-1, -1), vec2i(0, -1));

// ---- Once a frame: the air at every knot. ----

@group(0) @binding(0) var<uniform> air: Air;
@group(0) @binding(1) var<storage, read> knots: array<Knot>;
@group(0) @binding(2) var<storage, read> before: array<Motion>;
@group(0) @binding(3) var<storage, read_write> gusts: array<vec4f>;
@group(0) @binding(4) var grain: texture_3d<f32>;
@group(0) @binding(5) var grainSampler: sampler;

// Eddies ride the mean flow. Stone slows the lowest half metre, and cloth heaped on it shelters itself.
@compute @workgroup_size(64) fn stir(@builtin(global_invocation_id) g: vec3u) {
  if (i32(g.x) >= COUNT) { return; }
  let k = knots[g.x]; let p = k.p + before[g.x].u;
  let broad = textureSampleLevel(grain, grainSampler, (p * 1.5 - air.drift * 1.5) / 64.0, 0.0).xyz - 0.5;
  let small = textureSampleLevel(grain, grainSampler, (p * 5.0 - air.drift * 5.0) / 64.0 + 0.37, 0.0).xyz - 0.5;
  let calm = mix(0.35, 1.0, smoothstep(-0.05, 0.5, p.z)) * (1.0 - select(0.25, 0.72, i32(g.x) >= SPLIT) * k.lie);
  gusts[g.x] = vec4f((air.flow + air.speed * (broad * vec3f(2.0, 2.4, 1.2) + small * 1.5)) * calm, 0.0);
}

// ---- One step, part one: wind, weight and weave. Every knot reads its neighbours' last state. ----

@group(0) @binding(3) var<storage, read_write> after: array<Motion>;
@group(0) @binding(4) var<storage, read> gust: array<vec4f>;

fn inverse(x: vec3f, y: vec3f, z: vec3f) -> mat3x3f {
  let a = cross(y, z); let b = cross(z, x); let c = cross(x, y);
  return transpose(mat3x3f(a, b, c)) * (1.0 / dot(x, a));
}
fn outer(n: vec3f, k: f32) -> mat3x3f { return mat3x3f(n * n.x * k, n * n.y * k, n * n.z * k); }
fn eye(k: f32) -> mat3x3f { return mat3x3f(k, 0.0, 0.0, 0.0, k, 0.0, 0.0, 0.0, k); }

@compute @workgroup_size(64) fn blow(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  if (i >= COUNT) { return; }
  let k = knots[i]; let s = site(i);
  if (k.held > 1.5) { after[i] = Motion(vec3f(0.0), vec3f(0.0)); return; }
  let dt = air.dt; let old = before[i];

  // A triangle feels the pressure of the air across it and a little friction of the air along it. The strength |u| is from
  // the start of the step, so the rest is linear in velocity and can be solved for: it only ever takes speed out of the
  // difference to the wind, however hard that blows.
  var wind = mat3x3f();
  {
    var p: array<vec3f, 6>; var w: array<vec3f, 6>; var there: array<bool, 6>;
    for (var t = 0; t < 6; t++) {
      let j = index(s.silk, s.at + RING[t]);
      there[t] = j >= 0;
      if (there[t]) { let m = before[j]; p[t] = knots[j].p - k.p + m.u - old.u; w[t] = gust[j].xyz - m.v; }
    }
    let mine = gust[i].xyz - old.v;
    for (var t = 0; t < 6; t++) {
      let o = (t + 1) % 6;
      if (!there[t] || !there[o]) { continue; }
      let c = cross(p[t], p[o]); let l = length(c);
      if (l < 1e-9) { continue; }
      let n = c / l; let u = (mine + w[t] + w[o]) / 3.0;
      let along = 0.02 * length(u);
      wind += (eye(along) + outer(n, 1.17 * max(abs(dot(u, n)), 0.25) - along)) * (l / 6.0);
    }
    wind *= HALF_AIR / (select(VELVET, SILK, s.silk) * k.area);
  }

  // Tension from hanging weight, plus bending that remembers the drape, plus drag inside the weave.
  let bend = select(1.1, 0.15, s.silk); let rub = select(9.0, 4.0, s.silk);
  var a = vec3f(0.0, 0.0, -9.81 * k.lie) - old.u * select(1.6, 0.5, s.silk) * (1.0 - k.lie);
  var push = vec3f(0.0); var drag = vec3f(0.0); var sides = 0.0;
  let ahead = old.u + old.v * dt;
  for (var c = 0; c < 8; c++) {
    let o = array<vec2i, 8>(vec2i(0, -1), vec2i(0, 1), vec2i(-1, 0), vec2i(1, 0), vec2i(-1, -1), vec2i(1, -1), vec2i(-1, 1), vec2i(1, 1))[c];
    let j = index(s.silk, s.at + o);
    if (j < 0) { continue; }
    let other = before[j]; let rest = knots[j].p - k.p;
    let len = max(length(rest), 0.004);
    if (c < 4) {
      let pull = select(bend, bend + 9.81 * 0.5 * (k.hang + knots[j].hang), c < 2);
      a += (other.u - old.u) * pull / max(len * len, 3e-4);
      // Threads rub on each other. Slow sliding between them nearly sticks, which is what brings hanging cloth to rest.
      let slide = other.v - old.v;
      drag += slide * (1.0 + 12.0 * smoothstep(0.10, 0.0, length(slide))); sides += 1.0;
    }
    // Between the drape's own spacing and the length of the thread the cloth opens easily. Past that it barely stretches.
    // Shortening just buckles into folds too fine for this grid.
    var full = select(k.across, knots[j].across, c == 2);
    if (c < 2) { full = select(k.down, knots[j].down, c == 0); }
    // Both ends must agree on a thread's length, or pulling on it would make energy.
    if (c > 3) { full = 0.5 * (length(vec2f(k.down, k.across)) + length(vec2f(knots[j].down, knots[j].across))); }
    full = max(full, len);
    let d = rest + other.u + other.v * dt - ahead;
    let now = length(d);
    // reel() holds the thread down each column. The rest sum to 0.56: every correction also feeds the next step through
    // velocity, and from 2/3 on neighbours would overshoot each other for ever.
    let taut = select(select(0.05, 0.18, c < 4), 0.0, c < 2);
    push += d / max(now, 1e-5) * (max(now - full, 0.0) * taut + clamp(now - len, -len, full - len) * select(0.004, 0.02, now < len));
  }
  a += drag / max(sides, 1.0) * rub;

  let bound = 1400.0 * min(k.held, 1.0);
  let m = wind * dt + eye(1.0 + dt * mix(select(1.2, 0.5, s.silk), 14.0, min(k.held, 1.0)) + dt * dt * bound);
  let v = inverse(m[0], m[1], m[2]) * (old.v + (a - old.u * bound + wind * gust[i].xyz) * dt);
  after[i] = Motion(old.u + v * min(1.0, 9.0 / max(length(v), 1e-5)) * dt + push, v);
}

// ---- Part two: thread down each column does not stretch. Solved exactly along the whole length, so a gust at the hem
// is felt at the pin in the same step. ----

@group(0) @binding(5) var<storage, read_write> line: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> reelPull: array<f32>;

@compute @workgroup_size(1) fn reel(@builtin(workgroup_id) g: vec3u) {
  let silk = i32(g.x) >= GOWN.x;
  let wide = select(GOWN.x, SASH.x, silk);
  // The clasp pins row 77 of the sash, so the two sides of it are separate threads.
  let column = i32(g.x) - GOWN.x; let tail = column >= SASH.x;
  let rows = select(GOWN.y, select(78, SASH.y - 77, tail), silk);
  let first = select(i32(g.x), SPLIT + select(column, column - SASH.x + 77 * SASH.x, tail), silk);
  // line: direction of the thread below each knot, and the eliminated upper diagonal. pull: its tension.
  var p = knots[first].p + after[first].u; var free = select(1.0, 0.0, knots[first].held > 1.5);
  var above = vec4f(0.0); var carried = 0.0; var gripped = 0.0;
  for (var r = 0; r < rows - 1; r++) {
    let i = first + r * wide;
    let q = knots[i + wide].p + after[i + wide].u; let loose = select(1.0, 0.0, knots[i + wide].held > 1.5);
    let d = q - p; let len = length(d); let over = len - max(knots[i].down, distance(knots[i].p, knots[i + wide].p));
    var now = vec4f(d / max(len, 1e-6), 0.0); var t = 0.0; var on = 0.0;
    // A link just short of its length counts too, or tightening its neighbour would stretch it and the two would take turns.
    if (over > -0.02 * len && free + loose > 0.0) {
      // `above.w` holds the eliminated coefficient still to be scaled by the angle between the two threads.
      let side = -free * dot(now.xyz, above.xyz) * gripped;
      let pivot = free + loose + 0.12 - side * above.w * side;
      now.w = 1.0 / pivot; t = (over - side * carried) * now.w; on = 1.0;
    }
    line[i] = now; reelPull[i] = t;
    above = now; carried = t; gripped = on; p = q; free = loose;
  }
  // A little give in the thread and three quarters of each correction keep links at their limit from taking turns.
  var below = 0.0; var under = vec3f(0.0);
  for (var r = rows - 2; r >= 0; r--) {
    let i = first + r * wide;
    let n = line[i];
    let w = select(1.0, 0.0, knots[i + wide].held > 1.5);
    let t = select(0.0, max(reelPull[i] + n.w * w * dot(n.xyz, under) * below, 0.0), n.w > 0.0);
    after[i + wide].u += 0.75 * w * (under * below - n.xyz * t);
    below = t; under = n.xyz;
  }
  if (knots[first].held <= 1.5) { after[first].u += 0.75 * under * below; }
}

// ---- Part three: contact. Barrier, brake and friction in one small Newton solve per knot. ----

@group(0) @binding(4) var<storage, read> touches: array<Touch>;
@group(0) @binding(7) var<storage, read_write> grips: array<Grip>;

struct Meeting { n: vec3f, gap: f32, layer: f32, start: f32, soft: f32, share: f32, pace: f32 }
fn meeting(n: vec3f, gap: f32, layer: f32, share: f32) -> Meeting {
  let start = min(gap / layer, 1.0);
  return Meeting(n, gap, layer, start, 2.0 * sqrt(layer / FIRM) / air.dt, share, 0.0);
}
// Friction is a spring until it gives. `eps` is how far that spring goes before the cloth slides.
fn cling(force: f32, slip: vec3f, eps: f32) -> f32 {
  let l = length(slip);
  return force * select((2.0 - l / eps) / eps, 1.0 / max(l, 1e-9), l >= eps);
}
// What a pair remembers: how far it has given, and for how long it has held.
fn keep(slip: vec3f, n: vec3f, eps: f32, age: f32) -> vec4f {
  let flat = slip - n * dot(slip, n); let l = length(flat);
  return vec4f(flat * min(1.0, eps / max(l, 1e-9)), select(0.0, age + air.dt, l < eps));
}

@compute @workgroup_size(64) fn press(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  if (i >= COUNT) { return; }
  let k = knots[i]; let s = site(i); let old = before[i];
  if (k.held > 1.5) { return; }
  let aim = after[i].u - old.u; let way = length(aim);
  let p = k.p + old.u;
  var all: array<Meeting, 6>; var n = 0;
  var grip = grips[i];

  // Friction on stone and on the figure. Static until it slips, then a little weaker.
  var hold = 0.0; var floorN = vec3f(0.0, 0.0, 1.0);
  let toStone = stone(p);
  if (toStone - way < k.reach) {
    let m = meeting(stoneNormal(p), toStone, k.reach, 1.0);
    hold = -law(m.start, m.layer, 1.0, 0.0).x; floorN = m.n;
    all[n] = m; n++;
  }
  if (p.z > 0.0 && p.z < 1.75 && dot(p.xy, p.xy) < 0.14) {
    let reach = clamp(k.body, 0.004, 0.010); let body = figure(p);
    if (body - way < reach) {
      let m = meeting(figureNormal(p), body, reach, 1.0);
      let force = -law(m.start, m.layer, 1.0, 0.0).x;
      if (force > hold) { hold = force; floorN = m.n; }
      all[n] = m; n++;
    }
  }
  let eps = select(0.0012, 0.0004, s.silk);
  hold *= select(0.62, 0.34, s.silk) * select(0.8, 1.0, grip.stone.w > 0.0);
  let was = grip.stone.xyz - floorN * dot(grip.stone.xyz, floorN);

  // Silk on velvet. Pile bends about a millimetre before the silk slides over it.
  var nap = 0.0; var napN = vec3f(0.0); var carried = vec3f(0.0);
  if (s.silk) {
    for (var c = 0; c < 4; c++) {
      let o = vec2i(c & 1, c >> 1); let j = index(true, s.at - o);
      if (j < 0) { continue; }
      let t = touches[j - SPLIT];
      if (t.gap > 0.5) { continue; }
      let b = vec2i(i32(t.gown) % GOWN.x, i32(t.gown) / GOWN.x);
      var u = vec3f(0.0); var v = vec3f(0.0);
      for (var q = 0; q < 4; q++) {
        let e = vec2i(q & 1, q >> 1); let m = before[near(false, b + e)];
        let w = select(1.0 - t.at, t.at, e == vec2i(1)); u += m.u * w.x * w.y; v += m.v * w.x * w.y;
      }
      let gap = t.far[o.y * 2 + o.x] + dot(t.n, old.u - u) - CORE;
      if (gap - way - length(v) * air.dt > REACH - CORE) { continue; }
      var m = meeting(t.n, gap, REACH - CORE, 0.5);
      let force = -law(m.start, m.layer, 1.0, 0.0).x * m.share;
      if (force > nap) { nap = force; napN = t.n; carried = v * air.dt; }
      // The velvet moves on during the step.
      m.pace = dot(t.n, v); m.gap -= m.pace * air.dt;
      all[n] = m; n++;
    }
  }
  nap *= 0.45;
  let lag = grip.velvet.xyz - napN * dot(grip.velvet.xyz, napN) - carried;

  var x = aim;
  if (n > 0) {
    let inertia = 1.0 / (air.dt * air.dt);
    for (var step = 0; step < 5; step++) {
      var force = (x - aim) * inertia; var h = eye(inertia);
      for (var c = 0; c < n; c++) {
        let m = all[c];
        let l = law((m.gap + dot(m.n, x)) / m.layer, m.layer, max(m.start, 0.003), m.soft) * m.share;
        force += m.n * l.x; h += outer(m.n, l.y);
      }
      if (hold > 0.0) {
        let slip = was + x - floorN * dot(x, floorN); let f = cling(hold, slip, eps);
        force += slip * f; h += eye(f) + outer(floorN, -f);
      }
      if (nap > 0.0) {
        let slip = lag + x - napN * dot(lag + x, napN); let f = cling(nap, slip, 0.0011);
        force += slip * f; h += eye(f) + outer(napN, -f);
      }
      x -= inverse(h[0], h[1], h[2]) * force;
    }
  }
  grip.stone = select(vec4f(0.0), keep(was + x, floorN, eps, grip.stone.w), hold > 0.0);
  grip.velvet = select(vec4f(0.0), keep(lag + x, napN, 0.0011, grip.velvet.w), nap > 0.0);
  grips[i] = grip;
  var v = x / air.dt;
  // Coming out of something it was pushed into is a correction, not a throw.
  for (var c = 0; c < n; c++) { if (all[c].start < 0.02) { v -= all[c].n * max(dot(v, all[c].n) - all[c].pace - 0.3, 0.0); } }
  after[i] = Motion(old.u + x, v);
}

// ---- How far each knot may go. The drape's own points and threads are checked, not the coarse grid. ----

@group(0) @binding(0) var<storage, read> began: array<vec4f>;
@group(0) @binding(1) var<storage, read> motion: array<Motion>;
@group(0) @binding(2) var<storage, read_write> stride: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> limits: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> tally: array<atomic<u32>, 8>;
@group(0) @binding(5) var<storage, read_write> sizes: array<array<u32, 3>, 7>;
@group(0) @binding(6) var<storage, read> weave: array<Knot>;
// The share of its motion each knot keeps, and how far its folds want to open.
@group(0) @binding(7) var<storage, read_write> kept: array<vec2f>;

@compute @workgroup_size(64) fn loosen(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  if (i >= COUNT) { return; }
  let s = site(i); let k = weave[i]; let p = k.p + motion[i].u;
  // Folds too fine for this grid open as the thread between the knots pulls straight, and close again when it slackens.
  var open = 0.0; var room = 0.02;
  for (var c = 0; c < 4; c++) {
    let j = index(s.silk, s.at + array<vec2i, 4>(vec2i(0, -1), vec2i(0, 1), vec2i(-1, 0), vec2i(1, 0))[c]);
    if (j < 0) { continue; }
    let rest = distance(k.p, weave[j].p);
    let full = array<f32, 4>(weave[j].down, k.down, weave[j].across, k.across)[c];
    let spare = max(full - rest, 0.0);
    open += saturate((distance(p, weave[j].p + motion[j].u) - rest) / max(spare, 1e-4)) * spare / full; room += spare / full;
  }
  let goal = 0.92 * smoothstep(0.1, 0.8, open / room) * (1.0 - min(k.held, 1.0)) * smoothstep(0.01, 0.08, length(motion[i].u));
  kept[i] = vec2f(1.0, began[i].w + clamp(goal - began[i].w, -0.025, 0.025));
  stride[i] = vec4f(motion[i].u, kept[i].y);
}
// Each knot takes the least that any tile it carries allows.
@compute @workgroup_size(64) fn tighten(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  if (i >= COUNT) { return; }
  let s = site(i); let c = vec2i(vec2f(s.at) * pitch(s.silk) / 4.0);
  var least = 1.0;
  for (var y = -4; y <= 2; y++) { for (var x = -4; x <= 2; x++) {
    let j = index(s.silk, c + vec2i(x, y));
    if (j >= 0) { least = min(least, bitcast<f32>(atomicLoad(&limits[j]))); }
  } }
  if (least < 1.0) {
    kept[i].x *= least;
    stride[i] = mix(began[i], vec4f(motion[i].u, kept[i].y), kept[i].x);
  }
}
@compute @workgroup_size(64) fn freeze(@builtin(global_invocation_id) g: vec3u) {
  if (i32(g.x) >= COUNT) { return; }
  stride[g.x] = began[g.x];
  kept[g.x].x = 0.0;
}
fn gate(open: bool) {
  let n = select(0u, 1u, open);
  sizes[0] = array<u32, 3>(159u * n, 1u, 1u);
  sizes[1] = array<u32, 3>(2543u * n, 1u, 1u);
  sizes[2] = array<u32, 3>(159u * n, 1u, 1u);
  sizes[3] = array<u32, 3>(2u * n, 1u, 1u);
  sizes[4] = array<u32, 3>(3900u * n, 1u, 1u);
}
// Another round only if the last one found cloth too close.
@compute @workgroup_size(1) fn again() {
  let bad = atomicExchange(&tally[0], 0u);
  if (bad > 0u) { atomicAdd(&tally[1], 1u); }
  atomicMax(&tally[2], bad);
  gate(bad > 0u);
}
// Still too close after every round: this stretch of time does not happen.
@compute @workgroup_size(1) fn last() {
  let bad = atomicExchange(&tally[0], 0u);
  if (bad > 0u) { atomicAdd(&tally[3], 1u); }
  gate(bad > 0u);
}

@group(0) @binding(0) var<storage, read_write> commitStart: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> result: array<Motion>;
@compute @workgroup_size(64) fn commit(@builtin(global_invocation_id) g: vec3u) {
  if (i32(g.x) >= COUNT) { return; }
  result[g.x].u = stride[g.x].xyz;
  result[g.x].v *= kept[g.x].x;
  commitStart[g.x] = stride[g.x];
}

// ---- Carry the motion to the full drape with a cubic B-spline. ----

@group(0) @binding(0) var<storage, read> paces: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> moved: array<vec4f>;
@group(0) @binding(3) var<storage, read> folds: array<vec4f>;

fn spline(f: f32) -> vec4f {
  let g = 1.0 - f;
  return vec4f(g * g * g, 3.0 * f * f * f - 6.0 * f * f + 4.0, 3.0 * g * g * g - 6.0 * g * g + 4.0, f * f * f) / 6.0;
}
struct Support { knot: array<i32, 16>, share: array<f32, 16> }
fn support(i: i32) -> Support {
  let silk = i >= FINE_SPLIT; let wide = select(GOWN_FINE.x, SASH_FINE.x, silk); let k = select(i, i - FINE_SPLIT, silk);
  let f = vec2f(vec2i(k % wide, k / wide)) / pitch(silk);
  let b = vec2i(f + 1e-4); let w = max(f - vec2f(b), vec2f(0.0)); let x = spline(w.x); let y = spline(w.y);
  var s: Support;
  for (var n = 0; n < 16; n++) { s.knot[n] = near(silk, b + vec2i(n & 3, n >> 2) - 1); s.share[n] = x[n & 3] * y[n >> 2]; }
  return s;
}
// w: how far the cloth has left the place its light was baked for.
@compute @workgroup_size(64) fn carry(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  if (i >= FINE) { return; }
  let s = support(i);
  var u = vec4f(0.0);
  for (var n = 0; n < 16; n++) { u += paces[s.knot[n]] * s.share[n]; }
  moved[i] = vec4f(home[i].xyz + u.xyz - folds[i].xyz * u.w, smoothstep(0.03, 0.30, length(u.xyz)));
}
// Runs once: what the grid cannot hold of the drape.
@group(0) @binding(4) var<storage, read_write> creases: array<vec4f>;
@compute @workgroup_size(64) fn crease(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  if (i >= FINE) { return; }
  let s = support(i);
  var p = vec3f(0.0);
  for (var n = 0; n < 16; n++) { p += weave[s.knot[n]].p * s.share[n]; }
  creases[i] = vec4f(home[i].xyz - p, 0.0);
}

// ---- Cloth near the stone, on the 96 by 96 grid of the baked contact shade. ----

@group(0) @binding(0) var<storage, read> lying: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> cover: array<atomic<u32>>;
@group(0) @binding(2) var<storage, read_write> shade: array<vec4f>;
const PLOTS = 96;
@compute @workgroup_size(64) fn rain(@builtin(global_invocation_id) g: vec3u) {
  if (i32(g.x) >= FINE) { return; }
  let p = lying[g.x].xyz; let c = vec2i(floor((p.xy - vec2f(-1.7, -2.0)) / 3.4 * f32(PLOTS)));
  let w = smoothstep(0.12, 0.02, stone(p));
  if (w > 0.0 && all(c >= vec2i(0)) && all(c < vec2i(PLOTS))) { atomicAdd(&cover[c.y * PLOTS + c.x], u32(w * 64.0)); }
}
// x: how much of the baked shade still has its cloth. y: shade under cloth that lies somewhere new. z: cloth here at rest, plus one.
@compute @workgroup_size(64) fn soften(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  if (i >= PLOTS * PLOTS) { return; }
  let c = vec2i(i % PLOTS, i / PLOTS);
  var sum = 0.0;
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let q = clamp(c + vec2i(x, y), vec2i(0), vec2i(PLOTS - 1));
    sum += f32(atomicLoad(&cover[q.y * PLOTS + q.x])) / 64.0 * exp(-0.35 * f32(x * x + y * y));
  } }
  var rest = shade[i].z - 1.0;
  if (rest < 0.0) { rest = sum; }
  shade[i] = vec4f(mix(1.0, saturate(sum / max(rest, 0.01)), smoothstep(0.5, 8.0, rest)), saturate((sum - rest) / 60.0), rest + 1.0, 0.0);
}
@compute @workgroup_size(64) fn sweep(@builtin(global_invocation_id) g: vec3u) {
  if (i32(g.x) < PLOTS * PLOTS) { atomicStore(&cover[g.x], 0u); }
}

// ---- Boxes around every four by four tile of the drape, over the whole step. ----

@group(0) @binding(0) var<storage, read> origin: array<vec4f>;
@group(0) @binding(1) var<storage, read> next: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> boxes: array<Box>;

@compute @workgroup_size(64) fn enclose(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  if (i >= COUNT) { return; }
  let s = site(i);
  var b = Box(vec3f(1e9), vec3f(-1e9));
  for (var y = 0; y <= 4; y++) { for (var x = 0; x <= 4; x++) {
    let j = fineIndex(s.silk, s.at * 4 + vec2i(x, y));
    b.lo = min(b.lo, min(origin[j].xyz, next[j].xyz)); b.hi = max(b.hi, max(origin[j].xyz, next[j].xyz));
  } }
  boxes[i] = b;
  atomicStore(&limits[i], bitcast<u32>(1.0));
}
// Velvet again in blocks of eight by eight tiles, stored after the tiles.
const BLOCKS = 98;
@compute @workgroup_size(64) fn group(@builtin(global_invocation_id) g: vec3u) {
  let i = i32(g.x);
  if (i >= BLOCKS) { return; }
  var b = Box(vec3f(1e9), vec3f(-1e9));
  for (var k = 0; k < 64; k++) {
    let c = boxes[(i / 14 * 8 + k / 8) * GOWN.x + i % 14 * 8 + k % 8];
    b.lo = min(b.lo, c.lo); b.hi = max(b.hi, c.hi);
  }
  boxes[COUNT + i] = b;
}

// ---- One group per silk tile: find the velvet near it, note the closest, and limit whoever would come too close. ----

@group(0) @binding(4) var<storage, read> bounds: array<Box>;
@group(0) @binding(5) var<storage, read_write> meets: array<Touch>;
@group(0) @binding(6) var<storage, read> base: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> counts: array<atomic<u32>, 8>;

const ROOM = 128u;
var<workgroup> blocks: array<u32, 98>;
var<workgroup> blockCount: atomic<u32>;
var<workgroup> tiles: array<u32, ROOM>;
var<workgroup> tileCount: atomic<u32>;
var<workgroup> closest: atomic<u32>;
var<workgroup> broken: atomic<u32>;
fn apart(a: Box, b: Box, room: f32) -> bool { return any(a.lo - room > b.hi) || any(b.lo - room > a.hi); }

// The nearest point of a triangle.
fn onTriangle(p: vec3f, a: vec3f, b: vec3f, c: vec3f) -> vec3f {
  let u = b - a; let v = c - a; let w = p - a;
  let d1 = dot(u, w); let d2 = dot(v, w);
  if (d1 <= 0.0 && d2 <= 0.0) { return a; }
  let d3 = d1 - dot(u, u); let d4 = d2 - dot(u, v);
  if (d3 >= 0.0 && d4 <= d3) { return b; }
  let vc = d1 * d4 - d3 * d2;
  if (vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0) { return a + u * (d1 / (d1 - d3)); }
  let d5 = d1 - dot(u, v); let d6 = d2 - dot(v, v);
  if (d6 >= 0.0 && d5 <= d6) { return c; }
  let vb = d5 * d2 - d1 * d6;
  if (vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0) { return a + v * (d2 / (d2 - d6)); }
  let va = d3 * d6 - d5 * d4;
  if (va <= 0.0 && d4 >= d3 && d5 >= d6) { return b + (c - b) * ((d4 - d3) / max((d4 - d3) + (d5 - d6), 1e-20)); }
  return a + (u * vb + v * vc) / max(va + vb + vc, 1e-20);
}
// The way from the nearest point of edge cd to that of edge ab.
fn between(a: vec3f, b: vec3f, c: vec3f, d: vec3f) -> vec3f {
  let u = b - a; let v = d - c; let w = a - c;
  let uu = max(dot(u, u), 1e-12); let vv = max(dot(v, v), 1e-12); let uv = dot(u, v); let uw = dot(u, w); let vw = dot(v, w);
  let even = uu * vv - uv * uv;
  var s = 0.0;
  if (even > 1e-6 * uu * vv) { s = saturate((uv * vw - uw * vv) / even); }
  let t = saturate((uv * s + vw) / vv);
  s = saturate((uv * t - uw) / uu);
  return w + u * s - v * t;
}
// Points move straight during the step, so two convex sets a plane keeps apart at both ends are apart all the way.
// Returns what share of their motion silk and velvet can keep. Whoever moves away keeps all of it.
fn allowed(a: f32, b: f32, aMove: f32, bMove: f32, dist: f32) -> vec2f {
  let least = min(KEEP, 0.95 * dist);
  let end = a - b;
  if (end >= least) { return vec2f(1.0); }
  let t = saturate(1.0 - 1.05 * (least - end) / max(max(aMove, 0.0) + max(bMove, 0.0), 1e-9));
  return select(vec2f(1.0), vec2f(t), vec2f(aMove, bMove) > vec2f(0.0));
}
fn span(n: vec3f, q: ptr<function, array<vec3f, 4>>) -> vec2f {
  let d = vec4f(dot(n, (*q)[0]), dot(n, (*q)[1]), dot(n, (*q)[2]), dot(n, (*q)[3]));
  let lo = min(d.xy, d.zw); let hi = max(d.xy, d.zw);
  return vec2f(min(lo.x, lo.y), max(hi.x, hi.y));
}
fn parted(way: vec3f, a0: ptr<function, array<vec3f, 4>>, a1: ptr<function, array<vec3f, 4>>, b0: ptr<function, array<vec3f, 4>>, b1: ptr<function, array<vec3f, 4>>) -> bool {
  let n = way / max(length(way), 1e-9);
  let a = span(n, a0); let b = span(n, b0); let c = span(n, a1); let d = span(n, b1);
  return min(a.x - b.y, c.x - d.y) >= KEEP || min(b.x - a.y, d.x - c.y) >= KEEP;
}

@compute @workgroup_size(64) fn meet(@builtin(workgroup_id) g: vec3u, @builtin(local_invocation_index) l: u32) {
  let tile = i32(g.x); let at = vec2i(tile % SASH.x, tile / SASH.x) * 4;
  let box = bounds[SPLIT + tile];
  for (var b = l; b < u32(BLOCKS); b += 64u) {
    if (!apart(box, bounds[u32(COUNT) + b], REACH)) { blocks[atomicAdd(&blockCount, 1u)] = b; }
  }
  workgroupBarrier();
  let many = atomicLoad(&blockCount) * 64u;
  for (var k = l; k < many; k += 64u) {
    let b = blocks[k / 64u]; let c = k % 64u;
    let j = (b / 14u * 8u + c / 8u) * u32(GOWN.x) + b % 14u * 8u + c % 8u;
    if (!apart(box, bounds[j], REACH)) {
      let slot = atomicAdd(&tileCount, 1u);
      if (slot < ROOM) { tiles[slot] = j; } else { atomicAdd(&counts[4], 1u); }
    }
  }
  workgroupBarrier();
  let total = min(atomicLoad(&tileCount), ROOM);

  let q = at + vec2i(i32(l) % 4, i32(l) / 4 % 4); let part = i32(l) / 16;
  let here = all(q < SASH_FINE - 1);
  // Tiles are listed in whatever order the GPU found them, so equal distances go to the lower one. Every run then moves alike.
  var best = 1.0; var bestTile = 0; var bestN = vec3f(0.0); var bestAt = vec2i(0); var keepAll = 1.0; var hit = false;
  if (here && total > 0u) {
    var a0: array<vec3f, 4>; var a1: array<vec3f, 4>;
    for (var c = 0; c < 4; c++) { let j = fineIndex(true, q + vec2i(c & 1, c >> 1)); a0[c] = origin[j].xyz; a1[c] = next[j].xyz; }
    // Silk and velvet blown along together do not approach each other.
    let together = 0.25 * (a1[0] - a0[0] + a1[1] - a0[1] + a1[2] - a0[2] + a1[3] - a0[3]);
    let lo0 = min(min(a0[0], a0[1]), min(a0[2], a0[3])); let hi0 = max(max(a0[0], a0[1]), max(a0[2], a0[3]));
    let lo1 = min(min(a1[0], a1[1]), min(a1[2], a1[3])) - together; let hi1 = max(max(a1[0], a1[1]), max(a1[2], a1[3])) - together;
    let still = Box(lo0, hi0); let swept = Box(min(lo0, lo1), max(hi0, hi1));
    let reached = Box(min(lo0, lo1 + together), max(hi0, hi1 + together));
    for (var k = 0u; k < total; k++) {
      let t = i32(tiles[k]); let bound = bounds[t];
      if (apart(still, bound, REACH) && apart(reached, bound, KEEP)) { continue; }
      let corner = vec2i(t % GOWN.x, t / GOWN.x) * 4;
      var held = vec2f(1.0);
      for (var x = 0; x < 4; x++) {
        let o = corner + vec2i(x, part);
        if (o.y >= GOWN_FINE.y - 1) { continue; }
        var b0: array<vec3f, 4>; var b1: array<vec3f, 4>;
        for (var c = 0; c < 4; c++) { let j = fineIndex(false, o + vec2i(c & 1, c >> 1)); b0[c] = origin[j].xyz; b1[c] = next[j].xyz; }
        let low0 = min(min(b0[0], b0[1]), min(b0[2], b0[3])); let high0 = max(max(b0[0], b0[1]), max(b0[2], b0[3]));
        if (!apart(still, Box(low0, high0), REACH)) {
          for (var c = 0; c < 2; c++) {
            let w = a0[0] - onTriangle(a0[0], b0[0], b0[3], b0[1 + c]); let d = length(w);
            if (d < best || (d == best && t < bestTile)) { best = d; bestTile = t; bestN = w / max(d, 1e-7); bestAt = o; }
            let z = onTriangle(b0[0], a0[0], a0[3], a0[1 + c]) - b0[0]; let e = length(z);
            if (e < best || (e == best && t < bestTile)) { best = e; bestTile = t; bestN = z / max(e, 1e-7); bestAt = o; }
          }
        }
        let low1 = min(min(b1[0], b1[1]), min(b1[2], b1[3])) - together; let high1 = max(max(b1[0], b1[1]), max(b1[2], b1[3])) - together;
        if (apart(swept, Box(min(low0, low1), max(high0, high1)), KEEP)) { continue; }
        // Most pairs have a plane between them from start to end, square to one of the two cloths or to the line joining them.
        if (parted(cross(b0[3] - b0[0], b0[2] - b0[1]), &a0, &a1, &b0, &b1) || parted(a0[0] + a0[3] - b0[0] - b0[3], &a0, &a1, &b0, &b1)
          || parted(cross(a0[3] - a0[0], a0[2] - a0[1]), &a0, &a1, &b0, &b1)) { continue; }
        // Points against triangles, both ways.
        for (var c = 0; c < 4; c++) { for (var h = 1; h < 3; h++) {
          var w = a0[c] - onTriangle(a0[c], b0[0], b0[3], b0[h]); var d = length(w); var n = w / max(d, 1e-9);
          held = min(held, allowed(dot(n, a1[c]), max(dot(n, b1[0]), max(dot(n, b1[3]), dot(n, b1[h]))), dot(n, a0[c] - a1[c]),
            max(dot(n, b1[0] - b0[0]), max(dot(n, b1[3] - b0[3]), dot(n, b1[h] - b0[h]))), d));
          w = onTriangle(b0[c], a0[0], a0[3], a0[h]) - b0[c]; d = length(w); n = w / max(d, 1e-9);
          held = min(held, allowed(min(dot(n, a1[0]), min(dot(n, a1[3]), dot(n, a1[h]))), dot(n, b1[c]),
            max(dot(n, a0[0] - a1[0]), max(dot(n, a0[3] - a1[3]), dot(n, a0[h] - a1[h]))), dot(n, b1[c] - b0[c]), d));
        } }
        // Edges against edges: four sides and the diagonal of each quad.
        for (var c = 0; c < 5; c++) { for (var h = 0; h < 5; h++) {
          const SIDES = array<vec2i, 5>(vec2i(0, 1), vec2i(0, 2), vec2i(0, 3), vec2i(1, 3), vec2i(2, 3));
          let e = SIDES[c]; let f = SIDES[h];
          let w = between(a0[e.x], a0[e.y], b0[f.x], b0[f.y]); let d = length(w); let n = w / max(d, 1e-9);
          held = min(held, allowed(min(dot(n, a1[e.x]), dot(n, a1[e.y])), max(dot(n, b1[f.x]), dot(n, b1[f.y])),
            max(dot(n, a0[e.x] - a1[e.x]), dot(n, a0[e.y] - a1[e.y])), max(dot(n, b1[f.x] - b0[f.x]), dot(n, b1[f.y] - b0[f.y])), d));
        } }
      }
      if (held.y < 1.0) { atomicMin(&limits[t], bitcast<u32>(held.y)); }
      keepAll = min(keepAll, held.x); hit |= any(held < vec2f(1.0));
    }
  }
  // Share the least over the group. Workgroup memory starts at zero, so these count down from the top.
  atomicMax(&closest, 0xffffffffu - ((u32(min(best, 0.06) * 1e6) << 6u) | l));
  if (keepAll < 1.0) { atomicMin(&limits[SPLIT + tile], bitcast<u32>(keepAll)); }
  if (hit) { atomicAdd(&broken, 1u); }
  workgroupBarrier();
  if (l == 0u) {
    let n = atomicLoad(&broken); if (n > 0u) { atomicAdd(&counts[0], n); }
    atomicMax(&counts[5], 0xffffffffu - ((0xffffffffu - atomicLoad(&closest)) >> 6u));
  }
  if (((0xffffffffu - atomicLoad(&closest)) & 63u) != l) { return; }
  var t = Touch(bestN, 0u, vec4f(0.0), vec2f(0.0), best, 0.0);
  if (best < REACH * 2.0) {
    let f = vec2f(bestAt) / pitch(false); let b = vec2i(f); t.at = f - vec2f(b); t.gown = u32(b.y * GOWN.x + b.x);
    var u = vec3f(0.0);
    for (var c = 0; c < 4; c++) { let e = vec2i(c & 1, c >> 1); let w = select(1.0 - t.at, t.at, e == vec2i(1)); u += base[near(false, b + e)].xyz * w.x * w.y; }
    for (var c = 0; c < 4; c++) { t.far[c] = best + dot(bestN, u - base[near(true, at / 4 + vec2i(c & 1, c >> 1))].xyz); }
  } else { t.gap = 1.0; }
  meets[tile] = t;
}
