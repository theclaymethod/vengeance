// Wet Dog Shake. Prepended at load: dog.wgsl (relicDogFur) and the shared constants from app.js.

struct Frame {
  viewProj: mat4x4f,
  mirrorProj: mat4x4f,
  sunProj: mat4x4f,
  keyProj: mat4x4f,
  eye: vec3f, time: f32,
  right: vec3f, aspect: f32,
  up: vec3f, tanHalf: f32,
  forward: vec3f, pixel: f32,
  shake: f32, env: f32, wet: f32, front: f32,
  rain: f32, yaw: f32, pitch: f32, blink: f32,
  shakeStart: f32, shakeSpan: f32, children: f32, height: f32,
  cycle: f32, calm: f32, shells: f32, simSpan: f32,
  simSteps: f32, simReset: f32, yaw0: f32, pitch0: f32,
  calm0: f32,
}

struct Lock {
  root: vec3f, radius: f32,
  normal: vec3f, span: f32,
  color: vec3f, ao: f32,
  curl: f32, wave: f32, phase: f32, u: f32,
  ang: f32, twist: f32, head: f32, ear: f32,
  tail: f32, seed: f32, leader: f32, rank: f32,
  off: array<vec4f, 7>,
}

struct Guide {
  p: array<vec4f, 8>,
  normal: vec4f,
  tune: vec4f,
}

// World-space pendulum chain of one lock: node positions and velocities. Node 0 is the follicle.
struct Chain { p: array<vec4f, 8>, v: array<vec4f, 8> }

// Everything that drives the skeleton at one instant.
struct Beat { shake: f32, env: f32, time: f32, calm: f32, yaw: f32, pitch: f32, wet: f32, front: f32, ears: vec4f }

struct Rig { u: f32, twist: f32, head: f32, ear: f32, tail: f32 }

@group(0) @binding(0) var<uniform> W: array<vec4f, 962>;
@group(0) @binding(1) var<uniform> F: Frame;
@group(0) @binding(2) var<storage, read> locks: array<Lock>;
@group(0) @binding(3) var<storage, read_write> guidesOut: array<Guide>;
@group(0) @binding(4) var<storage, read> guides: array<Guide>;
@group(0) @binding(5) var<storage, read_write> ptsOut: array<vec4f>;
@group(0) @binding(6) var<storage, read> pts: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> fieldOut: array<vec4f>;
@group(0) @binding(8) var<storage, read> field: array<vec4f>;
@group(0) @binding(9) var<storage, read_write> dropsOut: array<vec4f>;
@group(0) @binding(10) var<storage, read> drops: array<vec4f>;
@group(0) @binding(11) var smooth_: sampler;
@group(0) @binding(12) var garden: texture_2d<f32>;
@group(0) @binding(13) var sunMap: texture_depth_2d;
@group(0) @binding(14) var keyMap: texture_depth_2d;
@group(0) @binding(15) var coat: texture_2d<f32>;
@group(0) @binding(16) var flowAo: texture_2d<f32>;
@group(0) @binding(17) var slate: texture_2d<f32>;
@group(0) @binding(18) var mirror: texture_2d<f32>;
@group(0) @binding(19) var tile: sampler;
@group(0) @binding(20) var<uniform> earSwing: array<vec4f, EAR_SAMPLES>;
@group(0) @binding(21) var<storage, read_write> chains: array<Chain>;
@group(0) @binding(22) var<storage, read_write> tipsOut: array<vec4f>;
@group(0) @binding(23) var<storage, read> tips: array<vec4f>;

const PI = 3.14159265;
const TAU = 6.28318531;
const SUN_DIR = vec3f(0.1001, 0.4204, -0.9018);
const KEY_DIR = vec3f(0.35, 0.60, 0.7194);
const SUN_RGB = vec3f(1.0, 0.80, 0.60) * 5.6;
const KEY_RGB = vec3f(1.0, 0.965, 0.93) * 3.7;
const SKY_RGB = vec3f(0.77, 0.785, 0.82) * 1.12;
const BOUNCE_RGB = vec3f(0.30, 0.27, 0.25) * 0.62;
const BODY_HUB = 0.50;
const HEAD_HUB = 0.715;
const SILVER = vec3f(0.27, 0.275, 0.285);

fn hash1(n: f32) -> f32 { return fract(sin(n * 12.9898) * 43758.5453); }
fn hashU(n: u32) -> f32 {
  var x = n * 747796405u + 2891336453u;
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
  return f32(((x >> 22u) ^ x) & 0xffffffu) / 16777215.0;
}
fn hash3(p: vec3f) -> f32 {
  var q = fract(p * 0.3183099 + vec3f(0.11, 0.17, 0.13));
  q *= 17.0;
  return fract(q.x * q.y * q.z * (q.x + q.y + q.z));
}
fn noise3(p: vec3f) -> f32 {
  let i = floor(p);
  var f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  let a = mix(mix(hash3(i), hash3(i + vec3f(1, 0, 0)), f.x), mix(hash3(i + vec3f(0, 1, 0)), hash3(i + vec3f(1, 1, 0)), f.x), f.y);
  let b = mix(mix(hash3(i + vec3f(0, 0, 1)), hash3(i + vec3f(1, 0, 1)), f.x), mix(hash3(i + vec3f(0, 1, 1)), hash3(i + vec3f(1, 1, 1)), f.x), f.y);
  return mix(a, b, f.z);
}

// ---------------------------------------------------------------- rig

fn turn(p: vec2f, c: vec2f, a: f32) -> vec2f {
  let s = sin(a);
  let k = cos(a);
  let q = p - c;
  return c + vec2f(k * q.x - s * q.y, s * q.x + k * q.y);
}

fn earsAt(cycle: f32) -> vec4f {
  let x = (cycle - F.shakeStart) / EAR_SPAN * f32(EAR_SAMPLES - 1u);
  if (x <= 0.0 || x >= f32(EAR_SAMPLES - 1u)) { return vec4f(0.0); }
  let i = u32(x);
  return mix(earSwing[i], earSwing[i + 1u], fract(x));
}

fn now() -> Beat {
  return Beat(F.shake, F.env, F.time, F.calm, F.yaw, F.pitch, F.wet, F.front, earsAt(F.cycle));
}

/** The beat `back` seconds ago. Gaze, calm and wetness move slowly enough to interpolate across one frame. */
fn past(back: f32) -> Beat {
  let c = F.cycle - back;
  let phase = clamp((c - F.shakeStart) / F.shakeSpan, 0.0, 1.0);
  let k = clamp(1.0 - back / max(F.simSpan, 1e-5), 0.0, 1.0);
  return Beat(phase, shakeEnv(phase), F.time - back, mix(F.calm0, F.calm, k), mix(F.yaw0, F.yaw, k), mix(F.pitch0, F.pitch, k), F.wet, F.front, earsAt(c));
}

fn shakeEnv(phase: f32) -> f32 {
  return smoothstep(0.0, 0.12, phase) * (1.0 - smoothstep(0.62, 1.0, phase));
}

fn spine(B: Beat, u: f32, lag: f32) -> f32 {
  return B.env * sin(TAU * (SHAKES * B.shake - SPINE_WAVE * u) - lag);
}

fn wetAt(u: f32) -> f32 {
  return F.wet * smoothstep(-0.16, 0.16, u - F.front);
}

fn pose(rest: vec3f, r: Rig, B: Beat) -> vec3f {
  var p = rest;
  if (r.ear != 0.0) {
    let side = sign(r.ear);
    let e = abs(r.ear);
    let swing = select(B.ears.zw, B.ears.xy, side > 0.0);
    let bend = swing.x * smoothstep(0.0, 0.75, e) + swing.y * e * e + 0.018 * sin(B.time * 1.7 + side) * B.calm * e;
    let q = turn(p.xy, vec2f(side * EAR_HINGE.x, EAR_HINGE.y), bend);
    p = vec3f(q, p.z + 0.03 * e * swing.y * side);
  }

  let roll = HEAD_ROLL * spine(B, 0.10, 0.0) + B.calm * 0.13 * sin(B.time * 0.62 + 0.9);
  var h = p;
  h = vec3f(turn(h.xy, vec2f(0.0, HEAD_HUB), roll), h.z);
  let yz = turn(h.yz, vec2f(0.662, 0.235), -B.pitch);
  h = vec3f(h.x, yz);
  let zx = turn(h.zx, vec2f(0.235, 0.0), B.yaw);
  h = vec3f(zx.y, h.y, zx.x);
  let carry = 0.30 * spine(B, 0.38, 0.0);
  h += vec3f(-0.20 * sin(carry), -0.014 * B.env, 0.0);

  // Loose skin slides further than the spine it hangs on; the paws stay planted.
  let theta = BODY_TWIST * spine(B, r.u, 0.0) * mix(r.twist * r.twist, r.twist, r.head);
  let breath = 1.0 + 0.011 * sin(B.time * 2.3) * smoothstep(0.35, 0.47, p.y) * (1.0 - smoothstep(0.24, 0.38, abs(p.z + 0.05)));
  var b = vec3f(p.x * breath, p.y, p.z);
  b = vec3f(turn(b.xy, vec2f(0.0, BODY_HUB), theta), b.z);
  b.y -= 0.016 * B.env * r.twist;
  if (r.tail > 0.0) {
    let k = smoothstep(0.0, 1.0, r.tail) * 0.75 + 0.25 * r.tail;
    let wag = 0.30 * B.calm * sin(B.time * 9.0 - 1.3 * r.tail) + 1.05 * spine(B, 1.0, 1.1 * r.tail);
    let q = turn(b.xy, vec2f(0.0, TAIL_BASE.y), wag * k);
    b = vec3f(q, b.z - 0.10 * k * abs(wag) - 0.05 * B.wet * smoothstep(0.7, 1.0, B.wet) * k * k);
  }
  return mix(b, h, r.head);
}

fn poseDir(rest: vec3f, n: vec3f, r: Rig, B: Beat) -> vec3f {
  return normalize(pose(rest + n * 0.004, r, B) - pose(rest, r, B));
}

// ---------------------------------------------------------------- neural field

@compute @workgroup_size(64)
fn evalField(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= FIELD_U * FIELD_A) { return; }
  let u = (f32(i % FIELD_U) + 0.5) / f32(FIELD_U);
  let a = (f32(i / FIELD_U) + 0.5) / f32(FIELD_A);
  fieldOut[i] = relicDogFur(vec4f(u, a, F.shake, wetAt(u)));
}

fn furField(u: f32, ang: f32) -> vec4f {
  let x = clamp(u * f32(FIELD_U) - 0.5, 0.0, f32(FIELD_U) - 1.001);
  let y = fract(ang) * f32(FIELD_A) - 0.5 + f32(FIELD_A);
  let i = u32(x);
  let j = u32(y);
  let f = vec2f(fract(x), fract(y));
  let j0 = (j % FIELD_A) * FIELD_U;
  let j1 = ((j + 1u) % FIELD_A) * FIELD_U;
  return mix(mix(field[j0 + i], field[j0 + i + 1u], f.x), mix(field[j1 + i], field[j1 + i + 1u], f.x), f.y);
}

// ---------------------------------------------------------------- coat

fn restChain(L: Lock, B: Beat) -> Chain {
  let r = Rig(L.u, L.twist, L.head, L.ear, L.tail);
  var c: Chain;
  c.p[0] = vec4f(pose(L.root, r, B), 0.0);
  for (var k = 0u; k < 7u; k++) { c.p[k + 1u] = vec4f(pose(L.root + L.off[k].xyz, r, B), 0.0); }
  return c;
}

/**
 * One fixed step of a hanging lock. Every node is an inertial mass in world space: gravity, air drag and a bending
 * spring toward the groomed shape act on it, and inextensible segments carry the follicle's motion outward. Lag,
 * centrifugal throw and overshoot all come out of the integration. Water adds mass, so a soaked lock is slower,
 * saggier and less damped than a dry one.
 */
fn stepChain(c: ptr<function, Chain>, L: Lock, B: Beat, h: f32, wet: f32, field: vec4f) {
  let r = Rig(L.u, L.twist, L.head, L.ear, L.tail);
  let n = poseDir(L.root, L.normal, r, B);
  let root = pose(L.root, r, B);
  let hub = vec2f(0.0, mix(BODY_HUB, HEAD_HUB, L.head));
  let arm = root.xy - hub;
  let tangent = vec3f(-arm.y, arm.x, 0.0) / max(length(arm), 0.03);
  let long = smoothstep(0.035, 0.085, L.span);
  let soft = sqrt(68.6 / (mix(1.5, 2.4, long) * max(L.span, 0.012)));
  let omega = soft * mix(3.0, 1.0, wet);
  let drag = mix(13.0, 2.6, wet);
  let damp = 2.0 * mix(0.55, 0.13, wet);
  let cling = mix(1.0, 0.45, smoothstep(0.0, 0.1, abs(L.ear)));
  let loft = max(field.z - 0.34 * (1.0 - wet), 0.0) * B.env;
  let couple = (field.y - 0.5) * 2.0;
  let breeze = vec3f(sin(B.time * 1.3 + L.root.y * 9.0 + L.root.z * 6.0), 0.0, cos(B.time * 1.1 + L.root.x * 11.0)) * 0.05 * B.calm * long;

  let rootVel = (root - (*c).p[0].xyz) / h;
  (*c).p[0] = vec4f(root, 0.0);
  (*c).v[0] = vec4f(rootVel, 0.0);
  var prevRest = L.root;
  var prevPose = root;
  for (var k = 1u; k < 8u; k++) {
    let s = f32(k) / 7.0;
    let rest = L.root + L.off[k - 1u].xyz;
    let posed = pose(rest, r, B);
    let seg = length(rest - prevRest) * (1.0 - 0.06 * wet);
    var d = (posed - prevPose) / max(length(posed - prevPose), 1e-5);
    prevRest = rest;
    prevPose = posed;
    d -= n * dot(d, n) * wet * (0.45 + 0.20 * s) * cling;
    d += n * ((1.0 - wet) * 0.16 + loft * 0.40 * s) - tangent * couple * 0.22 * s + breeze * s;
    let parent = (*c).p[k - 1u].xyz;
    let goal = parent + normalize(d) * seg;

    let old = (*c).p[k].xyz;
    let w = omega * mix(1.25, 0.72, s);
    let parentVel = (*c).v[k - 1u].xyz;
    let push = (goal - old) * w * w + parentVel * damp * w + rootVel * drag * 0.25 + vec3f(0.0, -9.81 * wet, 0.0);
    var v = ((*c).v[k].xyz + push * h) / (1.0 + h * (damp * w + drag) + h * h * w * w);
    v *= min(1.0, 14.0 / max(length(v), 1e-4));
    var q = old + v * h;
    // A soaked lock may lie nearly flat on the skin, never under it.
    let high = dot(posed - root, n);
    let floor_ = high * select(1.25, mix(0.80, 1.0 - 0.70 * cling, wet), high > 0.0);
    q += n * max(floor_ - dot(q - root, n), 0.0);
    q.y = max(q.y, 0.003);
    let link = q - parent;
    q = parent + link * (seg / max(length(link), 1e-6));
    (*c).p[k] = vec4f(q, 0.0);
    (*c).v[k] = vec4f((q - old) / h, 0.0);
  }
}

@compute @workgroup_size(64)
fn swingLocks(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= LOCKS) { return; }
  let L = locks[id.x];
  let wet = wetAt(L.u);
  let force = furField(L.u, L.ang);
  let steps = u32(F.simSteps);
  let h = F.simSpan / F.simSteps;
  var c: Chain;
  if (F.simReset > 0.5) {
    c = restChain(L, past(F.simSpan));
  } else {
    c = chains[id.x];
    let r = Rig(L.u, L.twist, L.head, L.ear, L.tail);
    let jump = pose(L.root, r, past(F.simSpan)) - c.p[0].xyz;
    for (var k = 0u; k < 8u; k++) { c.p[k] += vec4f(jump, 0.0); }
  }
  for (var i = 1u; i <= steps; i++) { stepChain(&c, L, past(f32(steps - i) * h), h, wet, force); }
  chains[id.x] = c;
}

/** Runs the whole shake once at load and keeps the path of each emitter lock's tip, so water leaves real fur. */
@compute @workgroup_size(64)
fn recordTips(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= EMITTERS) { return; }
  let L = locks[id.x];
  let r = Rig(L.u, L.twist, L.head, L.ear, L.tail);
  let h = F.shakeSpan / f32((TIP_SAMPLES - 1u) * TIP_STEPS);
  var B = Beat(0.0, 0.0, 0.0, 0.0, 0.0, -0.10, 1.0, -0.35, vec4f(0.0));
  var mate = id.x;
  var near = 0.0016;
  for (var i = 0u; i < EMITTERS; i++) {
    let M = locks[i];
    let gap = M.root - L.root;
    let apart = dot(gap, gap);
    if (i != id.x && apart > 0.00003 && apart < near && sign(M.ear) == sign(L.ear)) { near = apart; mate = i; }
  }
  var c = restChain(L, B);
  for (var i = 0u; i < 360u; i++) { stepChain(&c, L, B, h, 1.0, vec4f(0.9, 0.5, 0.0, 0.0)); }
  for (var k = 0u; k < TIP_SAMPLES; k++) {
    let phase = f32(k) / f32(TIP_SAMPLES - 1u);
    let wet = smoothstep(-0.16, 0.16, L.u - mix(-0.35, 1.35, smoothstep(0.10, 1.12, phase)));
    let force = relicDogFur(vec4f(L.u, L.ang, phase, wet));
    let at = id.x * TIP_SAMPLES + k;
    tipsOut[at * 2u] = vec4f(c.p[7].xyz, L.head);
    tipsOut[at * 2u + 1u] = vec4f(force.w, f32(mate), 0.0, 0.0);
    for (var i = 1u; i <= TIP_STEPS; i++) {
      let t = f32(k * TIP_STEPS + i) * h;
      let ph = min(t / F.shakeSpan, 1.0);
      B.shake = ph;
      B.env = shakeEnv(ph);
      B.ears = earsAt(F.shakeStart + t);
      stepChain(&c, L, B, h, wet, force);
    }
  }
}

/** Surface tension: a wet lock slides onto its clump leader, so a handful of curls hang as one tendril. */
@compute @workgroup_size(64)
fn clumpLocks(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= LOCKS) { return; }
  let L = locks[id.x];
  let lead = u32(L.leader);
  let wet = wetAt(L.u);
  let clump = smoothstep(0.12, 0.66, furField(L.u, L.ang).x) * smoothstep(0.0, 0.5, wet);
  var g: Guide;
  let root = chains[id.x].p[0].xyz;
  let away = root - chains[lead].p[0].xyz;
  for (var k = 0u; k < 8u; k++) {
    let s = f32(k) / 7.0;
    let own = chains[id.x].p[k].xyz;
    let shared_ = chains[lead].p[k].xyz + away * mix(1.0, 0.10, smoothstep(0.0, 0.62, s));
    g.p[k] = vec4f(mix(own, shared_, clump * smoothstep(0.0, 0.25, s) * mix(0.96, 0.72, smoothstep(0.0, 0.1, abs(L.ear)))), 0.0);
  }
  let r = Rig(L.u, L.twist, L.head, L.ear, L.tail);
  g.normal = vec4f(poseDir(L.root, L.normal, r, now()), wet);
  let long = smoothstep(0.035, 0.085, L.span);
  let face = smoothstep(0.85, 1.0, L.head) * (1.0 - smoothstep(0.0, 0.02, abs(L.ear))) * smoothstep(0.0045, 0.0020, L.curl);
  g.tune = vec4f(L.curl, mix(mix(0.92, 0.74, long) + 0.45 * face, 0.16, max(clump, 0.9 * smoothstep(0.15, 0.85, wet))), mix(1.12, 0.80, wet), clump);
  guidesOut[id.x] = g;
}

@compute @workgroup_size(64)
fn growStrands(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let strand = id.x + id.y * groups.x * 64u;
  if (strand >= LOCKS * u32(F.children)) { return; }
  let lock = strand % LOCKS;
  let g = guides[lock];
  let L = locks[lock];
  let lead = u32(L.leader);
  let M = locks[lead];
  let n = g.normal.xyz;
  let wet = g.normal.w;
  let clump = g.tune.w;
  let puff = 1.0 - wet;
  let chord = g.p[7].xyz - g.p[0].xyz;
  var side = cross(n, chord + n * 1e-4);
  side /= max(length(side), 1e-7);

  let h0 = hashU(strand * 5u);
  let h1 = hashU(strand * 5u + 1u);
  let h2 = hashU(strand * 5u + 2u);
  let h3 = hashU(strand * 5u + 3u);
  let h4 = hashU(strand * 5u + 4u);
  let rr = sqrt(h0) * L.radius * g.tune.z;
  let disc = vec2f(cos(h1 * TAU), sin(h1 * TAU)) * rr;
  let fly = pow(h2, 9.0) * (1.0 - 0.9 * wet);
  let reach = mix(mix(0.76, 0.62, wet), 1.05, h3);
  let phase = L.phase + (h4 + h0 - 1.0) * mix(0.75, 0.3, wet);
  let turns = TAU * L.span / max(L.wave, 0.008);
  let sharedTurns = TAU * M.span / max(M.wave, 0.008) * 0.8;

  for (var j = 0u; j < POINTS; j++) {
    let s = f32(j) / f32(POINTS - 1u);
    let x = s * reach * 7.0;
    let i = min(u32(x), 6u);
    let f = x - f32(i);
    let b = g.p[i].xyz;
    let c = g.p[i + 1u].xyz;
    let a = select(g.p[max(i, 1u) - 1u].xyz, 2.0 * b - c, i == 0u);
    let d = select(g.p[min(i + 2u, 7u)].xyz, 2.0 * c - b, i == 6u);
    let p = 0.5 * (2.0 * b + (c - a) * f + (2.0 * a - 5.0 * b + 4.0 * c - d) * f * f + (3.0 * b - a - 3.0 * c + d) * f * f * f);
    var t = (c - a) + 2.0 * (2.0 * a - 5.0 * b + 4.0 * c - d) * f + 3.0 * (3.0 * b - a - 3.0 * c + d) * f * f;
    t /= max(length(t), 1e-7);
    var bi = side - t * dot(t, side);
    bi /= max(length(bi), 1e-7);
    let no = cross(t, bi);
    let spread = 1.0 + (g.tune.y - 1.0) * smoothstep(0.0, mix(0.75, 0.95, wet), s) + 1.2 * fly * s * s;
    let own = g.tune.x * smoothstep(0.0, 0.45, s) * (1.0 - 0.5 * fly) * (1.0 - clump) * (1.0 - 0.8 * wet);
    let joint = M.curl * 0.42 * smoothstep(0.1, 0.6, s) * clump;
    let ph = phase + turns * pow(s, 1.2) * reach;
    let qh = M.phase + sharedTurns * s * reach;
    let o = disc * spread + own * vec2f(cos(ph), sin(ph)) + joint * vec2f(cos(qh), sin(qh));
    var q = p + bi * o.x + no * o.y + n * own * 0.75 * puff;
    q.y = max(q.y, 0.0015);
    let axis = mix(guides[lead].p[i].xyz, guides[lead].p[i + 1u].xyz, f);
    let tendril = (q - axis) / (M.radius * 1.3);
    let bulge = normalize(n + mix((bi * o.x + no * o.y) / (L.radius + L.curl) * 0.75, tendril * 1.4, clump));
    ptsOut[strand * POINTS + j] = vec4f(q, bitcast<f32>(pack4x8snorm(vec4f(bulge, 0.0))));
  }
}

fn litDepth(map: texture_depth_2d, m: mat4x4f, p: vec3f, density: f32) -> f32 {
  let c = m * vec4f(p, 1.0);
  let uv = vec2f(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5) * SHADOW_SIZE - 0.5;
  let i = vec2i(floor(uv));
  let f = fract(uv);
  let hi = vec2i(i32(SHADOW_SIZE) - 1);
  var t: array<f32, 4>;
  for (var k = 0; k < 4; k++) {
    let z = textureLoad(map, clamp(i + vec2i(k & 1, k >> 1), vec2i(0), hi), 0);
    t[k] = exp(-max((c.z - z) * SHADOW_RANGE - 0.0022, 0.0) * density);
  }
  return mix(mix(t[0], t[1], f.x), mix(t[2], t[3], f.x), f.y);
}

fn softLit(map: texture_depth_2d, m: mat4x4f, p: vec3f, density: f32, spread: f32) -> f32 {
  let s = spread / SHADOW_SPAN * 2.0;
  var sum = 0.0;
  for (var k = 0; k < 6; k++) {
    let a = f32(k) * 2.399963 + p.x * 900.0;
    let r = sqrt((f32(k) + 0.5) / 6.0) * s;
    var q = m;
    q[3] += vec4f(cos(a) * r, sin(a) * r, 0.0, 0.0);
    sum += litDepth(map, q, p, density);
  }
  return sum / 6.0;
}

@compute @workgroup_size(64)
fn shadeStrands(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let strand = id.x + id.y * groups.x * 64u;
  if (strand >= LOCKS * u32(F.children)) { return; }
  let lock = strand % LOCKS;
  let L = locks[lock];
  let wet = guides[lock].normal.w;
  let base = strand * POINTS;
  let vary = mix(0.84, 1.16, hashU(strand + 77u));
  let M = locks[u32(L.leader)];
  var albedo = mix(L.color, M.color, 0.5 * wet) * vary;
  // Merle is salt-and-pepper: whole silver curls among charcoal ones, most on the ears and crown.
  let peak = max(albedo.r, albedo.b);
  let chroma = (peak - min(albedo.r, albedo.b)) / max(peak, 1e-4);
  let dark = smoothstep(0.004, 0.022, peak) * (1.0 - smoothstep(0.08, 0.26, peak)) * (1.0 - smoothstep(0.2, 0.5, chroma)) * (1.0 - 0.6 * wet);
  let grizzle = max(max(smoothstep(0.0, 0.2, abs(L.ear)) * 0.34, L.head * 0.22), 0.09 + 0.09 * smoothstep(0.1, 0.5, L.tail));
  let silver = smoothstep(0.16, -0.10, L.rank - grizzle) * 0.55 + 0.45 * step(hashU(strand + 613u), grizzle);
  albedo = mix(albedo, SILVER * vary, dark * 0.80 * silver);
  let luma = dot(albedo, vec3f(0.3, 0.6, 0.1));
  let soaked = pow(max(albedo, vec3f(0.0)), vec3f(1.30)) * 0.30;
  albedo = mix(albedo, soaked, wet);

  // One key-shadow lookup per point, jittered per strand, reads as a soft penumbra across the coat.
  let jitterA = hashU(strand + 191u) * TAU;
  let jitterR = sqrt(hashU(strand + 389u)) * 0.020 / SHADOW_SPAN * 2.0;
  var keyProj = F.keyProj;
  keyProj[3] += vec4f(cos(jitterA) * jitterR, sin(jitterA) * jitterR, 0.0, 0.0);
  for (var j = 0u; j < POINTS; j++) {
    let s = f32(j) / f32(POINTS - 1u);
    let here = ptsOut[base + j];
    let p = here.xyz;
    let a = ptsOut[base + max(j, 1u) - 1u].xyz;
    let b = ptsOut[base + min(j + 1u, POINTS - 1u)].xyz;
    let T = normalize(b - a + vec3f(0.0, 1e-7, 0.0));
    let N = normalize(unpack4x8snorm(bitcast<u32>(here.w)).xyz);
    let V = normalize(F.eye - p);
    let depthInCoat = mix(0.22, 1.0, pow(s, 0.75));
    let ao = L.ao * depthInCoat;

    let sun = litDepth(sunMap, F.sunProj, p, 85.0);
    let key = litDepth(keyMap, keyProj, p, 62.0);

    var c = vec3f(0.0);
    for (var l = 0; l < 2; l++) {
      let isSun = l == 0;
      let D = select(KEY_DIR, SUN_DIR, isSun);
      let E = select(KEY_RGB * key, SUN_RGB * sun, isSun);
      let tl = dot(T, D);
      let sinTL = sqrt(max(1.0 - tl * tl, 0.0));
      let wrap = clamp((dot(N, D) + 0.42) / 1.42, 0.0, 1.0);
      let diffuse = albedo * (sinTL * 0.35 + 0.65) * wrap * 0.62;
      let H = normalize(D + V);
      let shift = mix(0.075, 0.045, wet);
      let t1 = normalize(T - N * shift);
      let t2 = normalize(T + N * shift * 1.6);
      let h1 = dot(t1, H);
      let h2 = dot(t2, H);
      let s1 = pow(sqrt(max(1.0 - h1 * h1, 0.0)), mix(36.0, 150.0, wet));
      let s2 = pow(sqrt(max(1.0 - h2 * h2, 0.0)), mix(10.0, 34.0, wet));
      let face = smoothstep(-0.25, 0.45, dot(N, D));
      let R = (mix(0.014, 0.105, wet) * s1 + albedo * mix(0.24, 0.55, wet) * s2) * face;
      let through = pow(max(dot(-V, D), 0.0), 5.0);
      let rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.0);
      let TT = (sqrt(albedo) * 0.55 * smoothstep(vec3f(0.0), vec3f(0.12), albedo) + 0.012) * (0.14 + 1.15 * through) * (0.25 + rim) * mix(1.0, 0.55, wet);
      c += E * (diffuse + R + TT * select(0.10, 1.0, isSun)) * depthInCoat;
    }
    let skyW = 0.5 + 0.5 * N.y;
    c += albedo * mix(BOUNCE_RGB, SKY_RGB, skyW) * ao * 0.92;
    let mirrorUp = reflect(-V, N).y;
    c += vec3f(0.62, 0.70, 0.80) * wet * ao * (0.018 + 0.09 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0)) * smoothstep(-0.1, 0.9, mirrorUp);
    c *= mix(0.9, 1.12, smoothstep(0.3, 1.0, s) * (1.0 - wet)) * mix(1.0, 0.94, luma);
    ptsOut[base + j] = vec4f(p, bitcast<f32>(pack4x8unorm(vec4f(sqrt(clamp(c / TONE_RANGE, vec3f(0.0), vec3f(1.0))), 1.0))));
  }
}

struct HairOut {
  @builtin(position) clip: vec4f,
  @location(0) color: vec3f,
  @location(1) alpha: f32,
}

fn ribbon(vi: u32, stride: u32, strand: u32, m: mat4x4f, eye: vec3f, widen: f32, pixel: f32) -> HairOut {
  let j = vi / 2u * stride;
  let base = strand * POINTS;
  let here = pts[base + j];
  let a = pts[base + max(j, 1u) - 1u].xyz;
  let b = pts[base + min(j + 1u, POINTS - 1u)].xyz;
  let s = f32(j) / f32(POINTS - 1u);
  let view = here.xyz - eye;
  let dist = length(view);
  let across = normalize(cross(b - a + vec3f(0.0, 0.0, 1e-7), view));
  let wet = guides[strand % LOCKS].normal.w;
  let want = 0.00021 * STRAND_WIDTH * widen * mix(1.0, 1.35, wet) * (1.0 - 0.72 * s * s);
  let least = pixel * dist * STRAND_FLOOR;
  let w = max(want, least);
  var o: HairOut;
  o.clip = m * vec4f(here.xyz + across * (f32(vi & 1u) * 2.0 - 1.0) * w, 1.0);
  let q = unpack4x8unorm(bitcast<u32>(here.w)).rgb;
  o.color = q * q * TONE_RANGE;
  o.alpha = 1.0;
  return o;
}

@vertex fn hairVert(@builtin(vertex_index) vi: u32, @builtin(instance_index) k: u32) -> HairOut {
  return ribbon(vi, 1u, k, F.viewProj, F.eye, sqrt(CHILDREN / F.children), F.pixel);
}
@fragment fn hairFrag(v: HairOut) -> @location(0) vec4f { return vec4f(v.color, v.alpha); }

@vertex fn hairMirrorVert(@builtin(vertex_index) vi: u32, @builtin(instance_index) k: u32) -> HairOut {
  return ribbon(vi, 2u, k, F.mirrorProj, vec3f(F.eye.x, -F.eye.y, F.eye.z), 3.4, F.pixel * 2.0);
}
@fragment fn hairMirrorFrag(v: HairOut) -> @location(0) vec4f { return vec4f(v.color, 1.0); }

fn hairShadow(vi: u32, strand: u32, m: mat4x4f, dir: vec3f) -> vec4f {
  let j = vi / 2u * 2u;
  let base = strand * POINTS;
  let here = pts[base + j].xyz;
  let a = pts[base + max(j, 1u) - 1u].xyz;
  let b = pts[base + min(j + 1u, POINTS - 1u)].xyz;
  let s = f32(j) / f32(POINTS - 1u);
  let across = normalize(cross(b - a + vec3f(0.0, 0.0, 1e-7), dir));
  return m * vec4f(here + across * (f32(vi & 1u) * 2.0 - 1.0) * 0.00115 * (1.0 - 0.6 * s), 1.0);
}
@vertex fn hairSunVert(@builtin(vertex_index) vi: u32, @builtin(instance_index) k: u32) -> @builtin(position) vec4f {
  return hairShadow(vi, k, F.sunProj, SUN_DIR);
}
@vertex fn hairKeyVert(@builtin(vertex_index) vi: u32, @builtin(instance_index) k: u32) -> @builtin(position) vec4f {
  return hairShadow(vi, k, F.keyProj, KEY_DIR);
}

// ---------------------------------------------------------------- meshes

struct MeshIn {
  @location(0) q: vec4f,
  @location(1) n: vec4f,
  @location(2) uv: vec2f,
  @location(3) w: vec4f,
  @location(4) s: vec4f,
}
struct MeshOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) rest: vec3f,
  @location(4) restNormal: vec3f,
  @location(5) u: f32,
  @location(6) shell: f32,
}

fn meshRig(v: MeshIn) -> Rig {
  let e = v.w.z * 2.0 - 1.0;
  return Rig(v.s.x, v.w.x, v.w.y, select(e, 0.0, abs(e) < 0.006), v.w.w);
}

fn meshAt(v: MeshIn, lift: f32) -> MeshOut {
  let rest = MESH_LO + v.q.xyz * (MESH_HI - MESH_LO) + v.n.xyz * lift;
  let r = meshRig(v);
  var o: MeshOut;
  let B = now();
  o.world = pose(rest, r, B);
  o.normal = poseDir(rest, v.n.xyz, r, B);
  o.uv = v.uv;
  o.rest = rest;
  o.restNormal = v.n.xyz;
  o.u = v.s.x;
  return o;
}

@vertex fn meshVert(v: MeshIn) -> MeshOut {
  var o = meshAt(v, 0.0);
  o.clip = F.viewProj * vec4f(o.world, 1.0);
  return o;
}
@vertex fn meshMirrorVert(v: MeshIn) -> MeshOut {
  var o = meshAt(v, 0.0);
  o.clip = F.mirrorProj * vec4f(o.world, 1.0);
  return o;
}
@vertex fn meshSunVert(v: MeshIn) -> @builtin(position) vec4f { return F.sunProj * vec4f(meshAt(v, 0.0).world, 1.0); }
@vertex fn meshKeyVert(v: MeshIn) -> @builtin(position) vec4f { return F.keyProj * vec4f(meshAt(v, 0.0).world, 1.0); }

@vertex fn shellVert(v: MeshIn, @builtin(instance_index) k: u32) -> MeshOut {
  let s = (f32(k) + 1.0) / F.shells;
  let wet = wetAt(v.s.x);
  let rest = MESH_LO + v.q.xyz * (MESH_HI - MESH_LO);
  let eyeGap = min(length(vec3f(abs(rest.x), rest.yz) - EYE_POS) - 0.015, length(rest - NOSE_POS) - 0.031);
  let depth = mix(0.0085, 0.0034, wet) * mix(1.0, 0.45, v.w.y) * smoothstep(0.0, 0.030, eyeGap) * smoothstep(0.0, 0.05, rest.y);
  var o = meshAt(v, s * depth);
  o.shell = select(s, 2.0, depth < 0.0008);
  o.clip = F.viewProj * vec4f(o.world, 1.0);
  return o;
}

fn envAt(d: vec3f, lod: f32) -> vec3f {
  let uv = vec2f(atan2(d.x, d.z) / TAU + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) / PI);
  let c = textureSampleLevel(garden, tile, uv, lod).rgb;
  return c * c * c * GARDEN_RANGE;
}

// Cubic B-spline lookup: the defocused panorama is stored small and lossless.
fn gardenSmooth(d: vec3f) -> vec3f {
  let size = vec2f(textureDimensions(garden));
  let uv = vec2f(atan2(d.x, d.z) / TAU + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) / PI) * size - 0.5;
  let i = floor(uv);
  let f = uv - i;
  let w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  let w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  let w3 = f * f * f / 6.0;
  let w2 = 1.0 - w0 - w1 - w3;
  let g0 = w0 + w1;
  let g1 = w2 + w3;
  let a = (i - 0.5 + w1 / g0) / size;
  let b = (i + 1.5 + w3 / g1) / size;
  let c = (textureSampleLevel(garden, tile, a, 0.0).rgb * g0.x + textureSampleLevel(garden, tile, vec2f(b.x, a.y), 0.0).rgb * g1.x) * g0.y
        + (textureSampleLevel(garden, tile, vec2f(a.x, b.y), 0.0).rgb * g0.x + textureSampleLevel(garden, tile, b, 0.0).rgb * g1.x) * g1.y;
  return c * c * c * GARDEN_RANGE;
}

fn gardenView(eye: vec3f, d: vec3f) -> vec3f {
  let o = eye - vec3f(0.0, 0.62, 0.0);
  let b = dot(o, d);
  let t = -b + sqrt(max(b * b - dot(o, o) + 49.0, 0.0));
  return gardenSmooth(normalize(o + d * t)) * 1.55;
}

fn undercoat(v: MeshOut, depthShade: f32) -> vec3f {
  let wet = wetAt(v.u);
  var a = pow(textureSampleLevel(coat, smooth_, v.uv, 0.0).rgb, vec3f(2.2));
  a = mix(a, pow(a, vec3f(1.25)) * 0.22, wet);
  let ao = textureSampleLevel(flowAo, smooth_, v.uv, 0.0).b;
  let innerEar = (1.0 - smoothstep(0.003, 0.006, abs(v.u - 0.1804))) * smoothstep(0.1, 0.5, -v.restNormal.x * sign(v.rest.x));
  let onEar = 1.0 - smoothstep(0.003, 0.006, abs(v.u - 0.1804));
  let strandy = noise3(v.rest * vec3f(1500.0, 90.0, 1500.0));
  a *= mix(vec3f(1.0), vec3f(0.60, 0.56, 0.55), innerEar) * mix(1.0, 0.25 + 1.5 * strandy, onEar);
  let n = normalize(v.normal);
  let sun = litDepth(sunMap, F.sunProj, v.world + n * 0.003, 85.0);
  let key = litDepth(keyMap, F.keyProj, v.world + n * 0.003, 62.0);
  let w1 = clamp((dot(n, SUN_DIR) + 0.35) / 1.35, 0.0, 1.0);
  let w2 = clamp((dot(n, KEY_DIR) + 0.35) / 1.35, 0.0, 1.0);
  return a * (SUN_RGB * sun * w1 * 0.5 + KEY_RGB * key * w2 * 0.6 + mix(BOUNCE_RGB, SKY_RGB, 0.5 + 0.5 * n.y) * ao) * depthShade;
}

@fragment fn skinFrag(v: MeshOut) -> @location(0) vec4f {
  return vec4f(undercoat(v, mix(0.74, 0.46, wetAt(v.u))), 1.0);
}
@fragment fn skinMirrorFrag(v: MeshOut) -> @location(0) vec4f {
  return vec4f(undercoat(v, 0.5), 1.0);
}

@fragment fn shellFrag(v: MeshOut) -> @location(0) vec4f {
  let comb = textureSampleLevel(flowAo, smooth_, v.uv, 0.0).rg * 2.0 - 1.0;
  var dir = vec3f(comb.x, 1.0 - abs(comb.x) - abs(comb.y), comb.y);
  if (dir.y < 0.0) { dir = vec3f((1.0 - abs(comb.y)) * sign(comb.x), dir.y, (1.0 - abs(comb.x)) * sign(comb.y)); }
  let q = v.rest - normalize(dir) * v.shell * 0.006;
  let n = noise3(q * 950.0) * 0.6 + noise3(q * 420.0) * 0.4;
  let facing = abs(dot(normalize(v.normal), normalize(F.eye - v.world)));
  let keep = smoothstep(0.0, 0.10, n - v.shell * 0.60 - 0.10 * (1.0 - smoothstep(0.1, 0.5, facing)));
  if (keep < 0.35 || v.shell > 1.5) { discard; }
  return vec4f(undercoat(v, mix(0.74, 1.0, v.shell)), 1.0);
}

fn ggx(nh: f32, rough: f32) -> f32 {
  let a = rough * rough;
  let d = nh * nh * (a * a - 1.0) + 1.0;
  return a * a / (PI * d * d);
}

fn gloss(n: vec3f, v: vec3f, rough: f32, f0: f32, sun: f32, key: f32, ao: f32) -> vec3f {
  let nv = max(dot(n, v), 0.02);
  let fres = f0 + (1.0 - f0) * pow(1.0 - nv, 5.0);
  var c = envAt(reflect(-v, n), rough * 6.0) * fres * ao * 1.5;
  let h1 = normalize(v + SUN_DIR);
  let h2 = normalize(v + KEY_DIR);
  c += SUN_RGB * sun * max(dot(n, SUN_DIR), 0.0) * ggx(max(dot(n, h1), 0.0), rough) * f0 * 0.8;
  c += KEY_RGB * key * max(dot(n, KEY_DIR), 0.0) * ggx(max(dot(n, h2), 0.0), max(rough, 0.20)) * f0;
  return c;
}

@fragment fn noseFrag(v: MeshOut) -> @location(0) vec4f {
  let q = (v.rest - NOSE_POS) * 820.0;
  let grain = clamp(1.6 - length(fwidth(q)) * 0.8, 0.0, 1.0);
  let i = floor(q);
  var d1 = 9.0;
  var toward = vec3f(0.0);
  for (var a = -1; a <= 1; a++) { for (var b = -1; b <= 1; b++) { for (var c = -1; c <= 1; c++) {
    let cell = i + vec3f(f32(a), f32(b), f32(c));
    let o = cell + vec3f(hash3(cell), hash3(cell + 7.3), hash3(cell + 19.1)) - q;
    let d = dot(o, o);
    if (d < d1) { d1 = d; toward = o; }
  } } }
  let bump = toward * 0.22 * grain;
  let n = normalize(normalize(v.normal) + bump);
  let view = normalize(F.eye - v.world);
  let sun = litDepth(sunMap, F.sunProj, v.world + n * 0.004, 60.0);
  let key = litDepth(keyMap, F.keyProj, v.world + n * 0.004, 60.0);
  let local = (v.rest - NOSE_POS) / NOSE_SIZE;
  let hole = length((vec2f(abs(local.x), local.y) - vec2f(0.0094, -0.0018)) / vec2f(0.0050, 0.0054));
  let slit = length((vec2f(abs(local.x), local.y) - vec2f(0.0160, -0.0052)) / vec2f(0.0052, 0.0022));
  let inside = (1.0 - smoothstep(0.75, 1.25, min(hole, slit))) * smoothstep(0.016, 0.010, local.z);
  let groove = exp(-pow(local.x / 0.0011, 2.0)) * smoothstep(0.001, -0.002, local.y);
  let ao = (1.0 - 0.94 * inside) * (1.0 - 0.6 * groove) * mix(1.0, mix(0.55, 1.0, smoothstep(0.0, 0.5, d1)), grain);
  let tint = mix(vec3f(0.014, 0.0115, 0.012), vec3f(0.030, 0.022, 0.021), noise3(q * 0.11));
  let w2 = clamp((dot(n, KEY_DIR) + 0.2) / 1.2, 0.0, 1.0);
  var c = tint * (KEY_RGB * key * w2 + SKY_RGB * (0.5 + 0.5 * n.y) + SUN_RGB * sun * max(dot(n, SUN_DIR), 0.0)) * ao;
  c += gloss(n, view, mix(0.38, 0.29, F.wet), 0.034, sun, key, ao) * ao;
  return vec4f(c, 1.0);
}

@fragment fn clothFrag(v: MeshOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let wet = wetAt(0.36) * 0.85;
  let a = (v.uv.x + v.uv.y) * 0.70711;
  let b = (v.uv.x - v.uv.y) * 0.70711;
  let twill = 0.5 + 0.5 * sin((a * 1.0 + b * 1.0) * 5200.0);
  let fade = clamp(1.0 - fwidth(v.uv.y) * 900.0, 0.0, 1.0);
  let weave = mix(0.5, twill, fade);
  let c1 = plaidBand(a);
  let c2 = plaidBand(b);
  var base = mix(mix(c1, c2, 0.5 + 0.22 * (weave - 0.5)), sqrt(c1 * c2), 0.55) * mix(0.90, 1.06, weave);
  let hem = smoothstep(0.0030, 0.0022, abs(v.uv.y - 0.012)) * step(v.uv.y, 0.02);
  base *= 1.0 - 0.18 * hem;
  base = mix(base, pow(base, vec3f(1.2)) * 0.5, wet);
  let fuzz = noise3(v.rest * 1800.0);
  var n = normalize(v.normal) * select(-1.0, 1.0, front);
  n = normalize(n + 0.10 * (vec3f(fuzz, noise3(v.rest * 1700.0 + 9.0), noise3(v.rest * 1900.0 + 5.0)) - 0.5));
  let view = normalize(F.eye - v.world);
  if (dot(n, view) < 0.0) { n = -n; }
  let sun = litDepth(sunMap, F.sunProj, v.world + n * 0.003, 90.0);
  let key = softLit(keyMap, F.keyProj, v.world + n * 0.003, 80.0, 0.016);
  let w1 = clamp((dot(n, SUN_DIR) + 0.15) / 1.15, 0.0, 1.0);
  let w2 = clamp((dot(n, KEY_DIR) + 0.15) / 1.15, 0.0, 1.0);
  let ao = smoothstep(0.58, 0.70, v.rest.y) * -0.45 + 1.0;
  let sheen = pow(1.0 - max(dot(n, view), 0.0), 3.0) * 0.16;
  var c = (base + sheen * (1.0 - wet)) * (SUN_RGB * sun * w1 * 0.5 + KEY_RGB * key * w2 * 0.62 + mix(BOUNCE_RGB, SKY_RGB, 0.5 + 0.5 * n.y) * ao * 0.8);
  c += gloss(n, view, 0.45, 0.018 * wet, sun, key, ao) * wet;
  return vec4f(c, 1.0);
}

fn plaidBand(x: f32) -> vec3f {
  let t = fract(x / 0.052);
  let w = max(fwidth(x / 0.052), 0.006);
  var c = vec3f(0.160, 0.023, 0.021);
  c = mix(c, vec3f(0.46, 0.120, 0.030), bandMask(t, 0.24, 0.50, w));
  c = mix(c, vec3f(0.80, 0.47, 0.13), bandMask(t, 0.50, 0.545, w));
  c = mix(c, vec3f(0.020, 0.046, 0.155), bandMask(t, 0.545, 0.80, w));
  c = mix(c, vec3f(0.80, 0.47, 0.13), bandMask(t, 0.655, 0.69, w));
  c = mix(c, vec3f(0.80, 0.47, 0.13), bandMask(t, 0.90, 0.93, w));
  c = mix(c, vec3f(0.020, 0.046, 0.155), bandMask(t, 0.08, 0.11, w));
  return c;
}
fn bandMask(t: f32, a: f32, b: f32, w: f32) -> f32 {
  return smoothstep(a - w, a + w, t) * (1.0 - smoothstep(b - w, b + w, t));
}

const EYE_RIG = Rig(0.10, 1.0, 1.0, 0.0, 0.0);

struct Socket { center: vec3f, out: vec3f, up: vec3f, fwd: vec3f }

/** Rest-space frame of one eye opening: toward the temple, up, and out of the skull. */
fn socket(side: f32) -> Socket {
  let fwd = normalize(vec3f(EYE_FWD.x * side, EYE_FWD.yz));
  let out = normalize(cross(vec3f(0.0, 1.0, 0.0), fwd)) * side;
  return Socket(vec3f(EYE_POS.x * side, EYE_POS.yz), out, cross(fwd, out) * side, fwd);
}

/** Heights of the upper and lower lid margins at x, in eye radii. The outer corner droops and the upper lid is heavy. */
fn lidMargins(x: f32, shut: f32) -> vec2f {
  let t = clamp(x / LID_HALF, -1.0, 1.0);
  let arc = pow(max(1.0 - t * t, 0.0), 0.72);
  let tilt = -0.13 * x;
  let low = -0.40 * arc + tilt;
  let high = 0.47 * arc * (1.0 - 0.14 * t) + tilt;
  return vec2f(mix(high, low * 0.8, shut), mix(low, low * 0.8, shut));
}

fn lidPoint(ring: f32, az: f32, shut: f32) -> vec3f {
  let c = vec2f(cos(az), sin(az));
  let m = lidMargins(c.x * LID_HALF, shut);
  let p = mix(vec2f(c.x * LID_HALF, select(m.y, m.x, c.y > 0.0)), c * vec2f(1.42, 1.16), ring);
  let ball = sqrt(max(1.05 * 1.05 - dot(p, p), 0.05));
  let z = mix(ball, 0.52, smoothstep(0.1, 1.0, ring)) + 0.10 * sin(PI * min(ring * 2.4, 1.0));
  return vec3f(p, max(z, ball + 0.03 * smoothstep(0.0, 0.2, ring))) * EYE_SIZE;
}

@fragment fn eyeFrag(v: MeshOut) -> @location(0) vec4f {
  let side = sign(v.rest.x);
  let S = socket(side);
  let B = now();
  let n = normalize(v.normal);
  let world = pose(S.center, EYE_RIG, B);
  let view = normalize(F.eye - v.world);
  // The eyes hold the viewer's gaze within a soft range; the lids stay with the skull.
  let ahead = poseDir(S.center, normalize(vec3f(0.07 * side, -0.01, 1.0)), EYE_RIG, B);
  let pull = normalize(F.eye - world) - ahead;
  let axis = normalize(ahead + pull * min(1.0, 0.34 / max(length(pull), 1e-4)) * 0.85 * (1.0 - F.env));
  let upAxis = poseDir(S.center, S.up, EYE_RIG, B);

  let bent = refract(-view, n, 1.0 / 1.336);
  let rel = n * EYE_SIZE;
  let plane = EYE_SIZE * 0.78;
  let t = (plane - dot(rel, axis)) / min(dot(bent, axis), -0.15);
  let hit = rel + bent * clamp(t, 0.0, EYE_SIZE);
  let flat_ = hit - axis * dot(hit, axis);
  let rad = length(flat_) / EYE_SIZE;
  let az = atan2(dot(flat_, upAxis), dot(flat_, cross(upAxis, axis)));
  let spoke = vec2f(cos(az), sin(az));
  let fiber = noise3(vec3f(spoke * 9.0, rad * 4.0)) * 0.55 + noise3(vec3f(spoke * 24.0, rad * 6.0)) * 0.45;
  let amber = mix(vec3f(0.050, 0.019, 0.007), vec3f(0.150, 0.073, 0.032), fiber);
  let ice = mix(vec3f(0.085, 0.115, 0.145), vec3f(0.225, 0.285, 0.330), fiber);
  let pale = side > 0.0;
  var iris = select(amber, ice, pale);
  let pupil = 0.32;
  let edge = 0.70;
  let ruff = smoothstep(pupil + 0.14, pupil, rad + 0.05 * (fiber - 0.5));
  iris = mix(iris, select(vec3f(0.085, 0.036, 0.015), vec3f(0.150, 0.140, 0.115), pale), 0.65 * ruff);
  iris *= 1.0 - 0.90 * smoothstep(edge - 0.19, edge - 0.01, rad);
  iris *= smoothstep(pupil - 0.025, pupil + 0.025, rad);
  let sclera = mix(vec3f(0.150, 0.118, 0.105), vec3f(0.130, 0.055, 0.046), smoothstep(0.35, 0.70, -dot(rel, poseDir(S.center, S.out, EYE_RIG, B)) / EYE_SIZE));
  let base = mix(iris, sclera, smoothstep(edge - 0.01, edge + 0.05, rad));

  let local = v.rest - S.center;
  let at = vec2f(dot(local, S.out), dot(local, S.up)) / EYE_SIZE;
  let m = lidMargins(at.x, 0.0);
  let hood = smoothstep(-0.02, 0.42, m.x - at.y);
  let shade = mix(0.16, 1.0, hood) * mix(0.55, 1.0, smoothstep(0.0, 0.12, at.y - m.y));
  let key = litDepth(keyMap, F.keyProj, v.world + axis * 0.016, 30.0);
  // Light entering the cornea pools on the far side of the iris.
  let pool = 0.75 + 0.9 * smoothstep(-0.2, 0.6, -dot(flat_, KEY_DIR) / EYE_SIZE);
  var c = base * (KEY_RGB * (0.35 + 0.65 * key) * max(dot(axis, KEY_DIR) * 0.6 + 0.4, 0.0) * pool + SKY_RGB * 0.8) * shade;
  let refl = reflect(-view, n);
  let fres = 0.025 + 0.975 * pow(1.0 - max(dot(n, view), 0.0), 5.0);
  c += envAt(refl, 2.5) * min(fres, 0.35) * 0.9 * shade;
  let catchLight = smoothstep(0.972, 0.990, dot(refl, KEY_DIR));
  c += vec3f(1.0, 0.985, 0.96) * catchLight * 1.9 * max(key, 0.5) * smoothstep(0.0, 0.25, hood);
  c += KEY_RGB * 0.10 * exp(-pow((at.y - m.y - 0.035) / 0.030, 2.0)) * max(key, 0.3);
  return vec4f(c, 1.0);
}

@vertex fn lidVert(v: MeshIn) -> MeshOut {
  let S = socket(sign(v.q.x - 0.5));
  let B = now();
  let az = v.uv.y * TAU;
  let p = lidPoint(v.uv.x, az, F.blink);
  let du = lidPoint(min(v.uv.x + 0.04, 1.0), az, F.blink) - lidPoint(max(v.uv.x - 0.04, 0.0), az, F.blink);
  let dv = lidPoint(v.uv.x, az + 0.05, F.blink) - lidPoint(v.uv.x, az - 0.05, F.blink);
  let n = normalize(cross(du, dv));
  let rest = S.center + S.out * p.x + S.up * p.y + S.fwd * p.z;
  var o: MeshOut;
  o.world = pose(rest, EYE_RIG, B);
  o.normal = poseDir(rest, normalize(S.out * n.x + S.up * n.y + S.fwd * n.z), EYE_RIG, B);
  o.rest = rest;
  o.uv = v.uv;
  o.clip = F.viewProj * vec4f(o.world, 1.0);
  return o;
}
@fragment fn lidFrag(v: MeshOut) -> @location(0) vec4f {
  let n = normalize(v.normal);
  let view = normalize(F.eye - v.world);
  let wrinkle = 0.75 + 0.5 * noise3(v.rest * vec3f(500.0, 2200.0, 500.0));
  let w2 = clamp((dot(n, KEY_DIR) + 0.3) / 1.3, 0.0, 1.0);
  let inner = smoothstep(0.55, 1.0, -cos(v.uv.y * TAU)) * smoothstep(0.35, 0.0, v.uv.x);
  let tint = mix(vec3f(0.0060, 0.0052, 0.0054), vec3f(0.060, 0.026, 0.024), inner * 0.6 * (1.0 - F.blink));
  let key = litDepth(keyMap, F.keyProj, v.world + n * 0.006, 40.0);
  var c = tint * wrinkle * (KEY_RGB * w2 * 0.8 * key + SKY_RGB);
  c += KEY_RGB * key * ggx(max(dot(n, normalize(view + KEY_DIR)), 0.0), 0.34) * 0.0045 * smoothstep(0.5, 0.0, v.uv.x);
  return vec4f(c, 1.0);
}

// ---------------------------------------------------------------- terrace

struct ScreenOut { @builtin(position) clip: vec4f, @location(0) ndc: vec2f }
@vertex fn screenVert(@builtin(vertex_index) i: u32) -> ScreenOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  return ScreenOut(vec4f(p, 1.0, 1.0), p);
}

fn slateAt(p: vec2f, lod: f32) -> vec3f {
  return textureSampleLevel(slate, tile, p / 1.8, lod).rgb;
}

fn ripples(p: vec2f) -> vec2f {
  var g = vec2f(0.0);
  for (var o = 0; o < 3; o++) {
    let size = 0.16 + 0.05 * f32(o);
    let q = p / size + f32(o) * 7.7;
    let id = floor(q);
    let seed = hash3(vec3f(id, f32(o)));
    let age = fract(F.time * 1.15 + seed * 13.0);
    let c = vec2f(hash3(vec3f(id, 3.0)), hash3(vec3f(id, 9.0))) * 0.5 + 0.25;
    let d = fract(q) - c;
    let r = length(d);
    let ring = (r - age * 0.30) * 34.0;
    g += d / max(r, 0.01) * sin(ring) * exp(-ring * ring * 0.16) * (1.0 - age) * step(hash3(vec3f(id, 21.0)), 0.75);
  }
  return g;
}

fn paw(p: vec2f, c: vec2f, r: f32) -> f32 {
  let d = (p - c) / vec2f(0.8, 1.15);
  return exp(-dot(d, d) / (r * r));
}

fn terrace(p: vec3f, view: vec3f, dist: f32, screen: vec2f) -> vec3f {
  let xz = turn(p.xz, vec2f(0.0), 0.34);
  let lod = clamp(log2(dist * F.pixel * 1024.0 / 1.8 / max(view.y, 0.06)), 0.0, 6.0);
  let t = slateAt(xz, lod);
  let e = 0.0022 * exp2(lod * 0.7);
  let hx = slateAt(xz + vec2f(e, 0.0), lod).g - slateAt(xz - vec2f(e, 0.0), lod).g;
  let hz = slateAt(xz + vec2f(0.0, e), lod).g - slateAt(xz - vec2f(0.0, e), lod).g;
  let broad = noise3(vec3f(xz * 2.1, 4.0)) * 0.6 + noise3(vec3f(xz * 5.3, 1.0)) * 0.4;
  let pool = smoothstep(0.02, -0.16, t.g - 0.62 + (broad - 0.50) * -0.85);
  let film = mix(0.55, 1.0, pool);
  let slope = turn(vec2f(hx, hz), vec2f(0.0), -0.34) * 0.0060 / e * (1.0 - 0.93 * pool);
  let rip = ripples(p.xz) * F.rain * 0.085 * (0.25 + pool) * smoothstep(6.0, 2.0, dist);
  let n = normalize(vec3f(-slope.x + rip.x, 1.0, -slope.y + rip.y));

  let tone = mix(vec3f(0.026, 0.029, 0.034), vec3f(0.118, 0.120, 0.124), t.r);
  let warm = mix(vec3f(1.0), vec3f(1.13, 1.0, 0.86), noise3(vec3f(floor(xz * 2.2), 2.0)));
  let albedo = tone * warm * mix(0.80, 0.42, film);

  var ao = 1.0;
  for (var s = -1.0; s < 2.0; s += 2.0) {
    ao *= 1.0 - 0.80 * paw(p.xz, vec2f(s * FRONT_PAW.x, FRONT_PAW.y - s * FRONT_PAW.z), 0.062);
    ao *= 1.0 - 0.80 * paw(p.xz, vec2f(s * HIND_PAW.x, HIND_PAW.y - s * HIND_PAW.z), 0.062);
  }
  let body = (p.xz + vec2f(0.0, 0.05)) / vec2f(0.24, 0.56);
  ao *= 1.0 - 0.50 * exp(-dot(body, body) * 1.1);

  let sun = softLit(sunMap, F.sunProj, p + vec3f(0.0, 0.004, 0.0), 42.0, 0.022);
  let key = softLit(keyMap, F.keyProj, p + vec3f(0.0, 0.004, 0.0), 16.0, 0.090);
  var c = albedo * (SUN_RGB * sun * max(dot(n, SUN_DIR), 0.0) * 0.55 + KEY_RGB * key * max(dot(n, KEY_DIR), 0.0) * 0.55 + SKY_RGB * ao * 0.8);

  let nv = max(dot(n, view), 0.03);
  let fres = (0.028 + 0.972 * pow(1.0 - nv, 5.0)) * mix(0.62, 1.0, pool);
  let rough = mix(0.34, 0.07, pool);
  let refl = reflect(-view, n);
  let env = envAt(normalize(vec3f(refl.x, abs(refl.y) + 0.01, refl.z)), 0.5 + rough * 8.0);
  let wobble = n.xz * vec2f(0.20, 0.34);
  var m = vec4f(0.0);
  let blur = mix(0.016, 0.0035, pool);
  for (var k = 0; k < 5; k++) {
    let a = f32(k) * 2.399963 + hash3(vec3f(screen * 971.0, 1.0)) * TAU;
    let o = vec2f(cos(a), sin(a) * 1.8) * sqrt((f32(k) + 0.5) / 5.0) * blur;
    m += textureSampleLevel(mirror, smooth_, clamp(screen + wobble * vec2f(1.0, -1.0) * 0.35 + o, vec2f(0.0), vec2f(1.0)), 0.0);
  }
  m /= 5.0;
  c += mix(env * ao, m.rgb, clamp(m.a, 0.0, 1.0)) * fres * 1.25;
  let h = normalize(view + SUN_DIR);
  c += SUN_RGB * sun * min(ggx(max(dot(n, h), 0.0), max(rough, 0.13)), 22.0) * fres * 0.20;
  return c;
}

@fragment fn terraceFrag(v: ScreenOut) -> @location(0) vec4f {
  let d = normalize(F.forward + F.right * v.ndc.x * F.tanHalf * F.aspect + F.up * v.ndc.y * F.tanHalf);
  let far = gardenView(F.eye, d);
  if (d.y > -0.004) { return vec4f(far, 1.0); }
  let dist = -F.eye.y / d.y;
  let p = F.eye + d * dist;
  let r = length(p.xz);
  let fade = smoothstep(1.7, 5.2, r);
  if (fade >= 1.0) { return vec4f(far, 1.0); }
  let screen = vec2f(v.ndc.x * 0.5 + 0.5, 0.5 - v.ndc.y * 0.5);
  return vec4f(mix(terrace(p, -d, dist, screen), far, fade), 1.0);
}

// ---------------------------------------------------------------- water

struct Tip { p: vec3f, v: vec3f, shed: f32 }

/** Recorded tip of an emitter lock, turned with the gaze the head has now. */
fn tipAt(e: u32, cycle: f32) -> Tip {
  let x = clamp((cycle - F.shakeStart) / F.shakeSpan, 0.0, 0.9999) * f32(TIP_SAMPLES - 1u);
  let i = (e * TIP_SAMPLES + u32(x)) * 2u;
  let f = fract(x);
  let dt = F.shakeSpan / f32(TIP_SAMPLES - 1u);
  let a = tips[i];
  let b = tips[i + 2u];
  let first = e * TIP_SAMPLES * 2u;
  let last = first + (TIP_SAMPLES - 1u) * 2u;
  let va = (b.xyz - tips[max(i, first + 2u) - 2u].xyz) / (2.0 * dt);
  let vb = (tips[min(i + 4u, last)].xyz - a.xyz) / (2.0 * dt);
  let f2 = f * f;
  let f3 = f2 * f;
  var p = a.xyz * (2.0 * f3 - 3.0 * f2 + 1.0) + b.xyz * (3.0 * f2 - 2.0 * f3) + va * dt * (f3 - 2.0 * f2 + f) + vb * dt * (f3 - f2);
  var v = mix(va, vb, f);
  v *= 5.5 / (5.5 + length(v));
  let zx = turn(p.zx, vec2f(0.235, 0.0), F.yaw * a.w);
  let vzx = turn(v.zx, vec2f(0.0), F.yaw * a.w);
  p = vec3f(zx.y, p.y, zx.x);
  v = vec3f(vzx.y, v.y, vzx.x);
  return Tip(p, v, mix(tips[i + 1u].x, tips[i + 3u].x, f));
}

fn flight(from_: vec3f, v: vec3f, drag: f32, age: f32, fall: f32) -> vec3f {
  return from_ + v * (1.0 - exp(-drag * age)) / drag - vec3f(0.0, fall * age * age, 0.0);
}

/** Water lets go once the tip whips hard enough to beat surface tension, and only while the coat still holds some. */
fn letsGo(T: Tip) -> f32 {
  return smoothstep(0.7, 2.2, length(T.v)) * smoothstep(0.05, 0.40, T.shed);
}

// drops[2k] = world position, radius;  drops[2k + 1] = velocity, opacity (negative = mist)
@compute @workgroup_size(64)
fn flingWater(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= DROPS) { return; }
  let h0 = hashU(i * 9u + 3u);
  let h1 = hashU(i * 9u + 4u);
  let h2 = hashU(i * 9u + 5u);
  let h3 = hashU(i * 9u + 6u);
  let h4 = hashU(i * 9u + 7u);
  let h5 = hashU(i * 9u + 8u);
  var at = vec4f(0.0, -9.0, 0.0, 0.0);
  var go = vec4f(0.0);
  let emitter = u32(h0 * f32(EMITTERS - 1u));
  if (i < RAIN_DROPS) {
    let fall = 6.4 + h3 * 1.6;
    let top = 2.1;
    let y = top - fract(h1 + F.time * fall / top) * top;
    let p = vec3f((h0 - 0.5) * 3.4, y, (h2 - 0.5) * 3.4);
    at = vec4f(p, 0.00036 + 0.0005 * h4 * h4);
    go = vec4f(vec3f(0.07, -1.0, 0.03) * fall, F.rain * (0.25 + 0.5 * h4) * smoothstep(0.24, 0.40, length(p.xz)) * step(h5, F.rain));
  } else if (i < RAIN_DROPS + DRIPS) {
    // Soaked tendrils drip: a bead swells on the tip, then falls.
    let T = tipAt(emitter, F.shakeStart);
    let beat = fract(h1 + F.time * (0.7 + 0.5 * h2));
    let age = max(beat - 0.45, 0.0) / (0.7 + 0.5 * h2);
    let p = T.p - vec3f(0.0, 4.9 * age * age, 0.0);
    let calmWet = F.wet * step(F.cycle, F.shakeStart + 0.04) * smoothstep(0.1, 0.3, F.rain) + F.wet * step(F.shakeStart + F.shakeSpan, F.cycle) * F.rain;
    at = vec4f(p, (0.0010 + 0.0010 * h3) * smoothstep(0.0, 0.42, beat));
    go = vec4f(0.0, -9.8 * age, 0.0, calmWet * step(0.006, p.y) * 0.9);
  } else {
    let mist = i >= DROPS - MIST_DROPS;
    // A tip sheds a train of beads, so each train hangs in the air along the curve that tip swept.
    let train = (i - RAIN_DROPS - DRIPS) / 20u;
    let order = f32(i % 20u) + h3;
    let source = select(u32(hashU(train * 7u + 90001u) * f32(EMITTERS - 1u)), emitter, mist);
    let start = select(hashU(train * 7u + 90002u), h1, mist);
    let born = F.shakeStart + F.shakeSpan * (0.05 + 0.80 * start) + select(order * 0.0016, 0.0, mist);
    let age = F.cycle - born;
    let life = select(0.18 + 0.50 * h2, 0.9 + 1.0 * h2, mist);
    if (age > 0.0 && age < life) {
      let T = tipAt(source, born);
      let strength = letsGo(T);
      let speed = length(T.v);
      let scatter = vec3f(h3 - 0.5, h4 - 0.45, h5 - 0.5) * select(0.16 + 0.10 * speed, 0.4 + 0.3 * speed, mist);
      let v = T.v * select(0.96 + 0.16 * h2, mix(0.6, 1.2, h3), mist) * (0.75 + 0.5 * hashU(train + 70001u)) + scatter;
      let fade = smoothstep(0.0, 0.02, age) * (1.0 - smoothstep(0.55, 1.0, age / life));
      if (mist) {
        at = vec4f(flight(T.p, v * 0.8, 5.5, age, 0.05), 0.045 + 0.06 * h4 + 0.16 * sqrt(age));
        go = vec4f(v * exp(-5.5 * age), -strength * smoothstep(0.0, 0.10, age) * (1.0 - smoothstep(0.25, 1.0, age / life)) * 0.050);
      } else if (strength > 0.04 + 0.62 * hashU(train * 7u + 90003u)) {
        // Breakup leaves many fine beads and a few heavy ones; light beads feel the air more.
        let size = 0.00024 * exp(2.5 * pow(h4, 6.0) + 0.7 * h2);
        let drag = clamp(0.0012 / size, 0.5, 4.5);
        let p = flight(T.p, v, drag, age, 4.6);
        if (p.y > 0.004) {
          at = vec4f(p, size);
          go = vec4f(v * exp(-drag * age) - vec3f(0.0, 9.2 * age, 0.0), fade);
        }
      }
    }
  }
  dropsOut[i * 2u] = at;
  dropsOut[i * 2u + 1u] = go;
}

/** Clear water against the garden: inverted refraction, a Fresnel edge and glints of both lights. Premultiplied. */
fn waterShade(n: vec3f, view: vec3f, body: f32) -> vec4f {
  let nv = clamp(dot(n, view), 0.0, 1.0);
  let fres = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
  let bent = refract(-view, n, 0.75);
  let refl = reflect(-view, n);
  let through = envAt(bent, 2.0) * 1.35 + SUN_RGB * 0.55 * pow(max(dot(bent, SUN_DIR), 0.0), 26.0);
  let bounce = envAt(refl, 1.5) * 1.5;
  let glint = SUN_RGB * 2.2 * pow(max(dot(refl, SUN_DIR), 0.0), 220.0) + KEY_RGB * 1.5 * pow(max(dot(refl, KEY_DIR), 0.0), 160.0);
  let a = mix(body, 1.0, pow(1.0 - nv, 2.0));
  return vec4f(mix(through * 0.94, bounce, fres) * a + min(glint, vec3f(1.6)), a);
}

/** Water too fast or fine to resolve: clear, a faint dark limb, one caustic line where the sun focuses, a dimmer glint. */
fn streakShade(y: f32, lit: f32, edge: f32) -> vec4f {
  let soft = max(edge * edge * 0.20, 0.0);
  let core = exp(-pow(y + 0.30, 2.0) / (0.050 + soft)) * sqrt(0.050 / (0.050 + soft));
  let glint = exp(-pow(y - 0.42, 2.0) / (0.022 + soft)) * sqrt(0.022 / (0.022 + soft));
  let c = SUN_RGB * (0.10 + 0.75 * lit) * core + KEY_RGB * 0.14 * glint + SKY_RGB * 0.12;
  return vec4f(c, 0.10 + 0.16 * smoothstep(0.4, 1.0, abs(y)) + 0.20 * core);
}

struct DropOut {
  @builtin(position) clip: vec4f,
  @location(0) q: vec2f,
  @location(1) half_: f32,
  @location(2) tint: vec4f,
  @location(3) kind: f32,
  @location(4) world: vec3f,
  @location(5) @interpolate(flat) ax: vec3f,
  @location(6) @interpolate(flat) ay: vec3f,
  @location(7) @interpolate(flat) grain: f32,
}

@vertex fn dropVert(@builtin(vertex_index) vi: u32, @builtin(instance_index) k: u32) -> DropOut {
  let a = drops[k * 2u];
  let b = drops[k * 2u + 1u];
  let corner = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - 1.0;
  var o: DropOut;
  if (abs(b.w) < 0.002) { o.clip = vec4f(2.0, 2.0, 2.0, 1.0); return o; }
  let view = a.xyz - F.eye;
  let dist = dot(view, F.forward);
  let mist = b.w < 0.0;
  let pixel = F.pixel * dist;
  let blur = pixel * abs(dist - length(F.eye - vec3f(0.0, 0.43, 0.15))) * 0.6;
  let r = select(max(a.w + blur, pixel * 0.62), a.w, mist);
  let smear = select(vec2f(dot(b.xyz, F.right), dot(b.xyz, F.up)) * SHUTTER, vec2f(0.0), mist);
  let len = length(smear);
  let ax = select(vec2f(0.0, 1.0), smear / max(len, 1e-6), len > 1e-6);
  let ay = vec2f(-ax.y, ax.x);
  let pad = select(r + pixel * 0.7, r * 2.0, mist);
  let local = vec2f(corner.x * (len * 0.5 + pad), corner.y * pad);
  let s = ax * local.x + ay * local.y;
  let world = a.xyz + F.right * s.x + F.up * s.y;
  o.clip = F.viewProj * vec4f(world, 1.0);
  o.q = local / r;
  o.half_ = len * 0.5 / r;
  o.grain = pixel / r;
  o.ax = F.right * ax.x + F.up * ax.y;
  o.ay = F.right * ay.x + F.up * ay.y;
  o.world = world;
  let through = pow(max(dot(normalize(view), SUN_DIR), 0.0), 4.0);
  if (mist) {
    o.tint = vec4f(SUN_RGB * (0.10 + 0.80 * through) + SKY_RGB * 0.42, -b.w);
    o.kind = 1.0 + hash1(f32(k));
  } else {
    // A streak spreads one bead's light over its path, so coverage falls as it stretches or shrinks below a pixel.
    let thin = min(a.w / r, 1.0);
    let along_ = clamp(2.6 * a.w / (len * 0.5 + a.w), 0.0, 1.0);
    o.tint = vec4f(through, 0.0, 0.0, b.w * thin * sqrt(along_) * smoothstep(0.55, 1.35, dist));
    o.kind = 0.0;
  }
  return o;
}

@fragment fn dropFrag(v: DropOut) -> @location(0) vec4f {
  let end = sign(v.q.x) * max(abs(v.q.x) - v.half_, 0.0);
  let d = length(vec2f(end, v.q.y));
  let edge = v.grain;
  if (v.kind > 0.5) {
    let d = length(v.q) * 0.5;
    if (d > 1.0) { discard; }
    let n = noise3(vec3f(v.q * 1.9 + v.kind * 31.0, F.cycle * 0.9));
    let a = exp(-d * d * 5.5) * smoothstep(1.0, 0.55, d) * smoothstep(0.10, 0.90, n) * v.tint.a;
    return vec4f(v.tint.rgb * a, a * 0.55);
  }
  let cover = clamp((1.0 - d) / edge + 0.5, 0.0, 1.0);
  let view = normalize(F.eye - v.world);
  let flat_ = vec2f(end, v.q.y) * min(1.0, 0.985 / max(d, 1e-3));
  let n = normalize(v.ax * flat_.x + v.ay * flat_.y + view * sqrt(max(1.0 - dot(flat_, flat_), 0.0)));
  let lens = waterShade(n, view, 0.30);
  // Under about two pixels the lens cannot resolve; what is left is the backlit average.
  let fine = max(smoothstep(0.14, 0.45, edge), smoothstep(0.5, 2.0, v.half_));
  let run = v.q.x / (v.half_ + 1.0);
  let taper = mix(1.0, pow(max(1.0 - run * run, 0.0), 1.3), smoothstep(0.3, 2.0, v.half_));
  let c = mix(lens, streakShade(v.q.y, v.tint.x, edge), fine) * cover * taper * v.tint.a;
  return c;
}

struct LigamentOut {
  @builtin(position) clip: vec4f,
  @location(0) across_: f32,
  @location(1) along_: f32,
  @location(2) world: vec3f,
  @location(3) side: vec3f,
  @location(4) @interpolate(flat) kind: vec4f,
  @location(5) @interpolate(flat) alpha: f32,
  @location(6) thin: f32,
  @location(7) texel: f32,
}

fn ligamentAt(e: u32, born: f32, middle: vec3f, h: vec4f) -> vec3f {
  let leave = min(born, F.cycle);
  let age = F.cycle - leave;
  let T = tipAt(e, leave);
  let v = mix(middle, T.v, 0.30) * mix(0.80, 1.15, h.x) + (h.yzw - 0.5) * 0.8;
  let ripple = vec3f(sin(leave * 420.0 + h.x * 40.0), sin(leave * 350.0 + h.y * 40.0), sin(leave * 390.0 + h.z * 40.0)) * 0.05;
  var p = flight(T.p, v, 1.6, age, 4.7) + ripple * age;
  p.y = max(p.y, 0.004);
  return p;
}

/**
 * A ligament is the water one tip released over a few hundredths of a second. Each cross-section flies on its own from
 * where the tip was when it left, so the thread curves with the whip, stretches, thins and beads up. Wide ones are sheets.
 */
@vertex fn ligamentVert(@builtin(vertex_index) vi: u32, @builtin(instance_index) k: u32) -> LigamentOut {
  let h0 = hashU(k * 11u + 50021u);
  let h1 = hashU(k * 11u + 50022u);
  let h2 = hashU(k * 11u + 50023u);
  let h3 = hashU(k * 11u + 50024u);
  let h4 = hashU(k * 11u + 50025u);
  let h5 = hashU(k * 11u + 50026u);
  let sheet = k < SHEETS;
  var o: LigamentOut;
  o.clip = vec4f(2.0, 2.0, 2.0, 1.0);
  let born = F.shakeStart + F.shakeSpan * (0.05 + 0.78 * h1);
  let hold = select(0.003 + 0.012 * h2 * h2, 0.012 + 0.020 * h2, sheet);
  let life = select(0.05 + 0.13 * h3, 0.07 + 0.10 * h3, sheet);
  let age = F.cycle - born;
  if (age <= 0.0 || age > life + hold) { return o; }
  let e = u32(h0 * f32(EMITTERS - 1u));
  let source = tipAt(e, born + hold * 0.5);
  if (letsGo(source) < 0.25 + 0.75 * h5) { return o; }
  let s = f32(vi / 2u) / f32(LIGAMENT_POINTS - 1u);
  let jitter = vec4f(h2, h3, h4, h5);
  let here = ligamentAt(e, born + hold * s, source.v, jitter);
  let ahead = ligamentAt(e, born + hold * (s + 0.05), source.v, jitter) - ligamentAt(e, born + hold * (s - 0.05), source.v, jitter);
  let first = ligamentAt(e, born, source.v, jitter);
  let center = ligamentAt(e, born + hold * 0.5, source.v, jitter);
  let last = ligamentAt(e, born + hold, source.v, jitter);
  let stretch = distance(first, center) + distance(center, last);
  if (distance(first, last) < 0.90 * stretch) { return o; }
  let view = here - F.eye;
  let dist = length(view);
  let t = clamp(age / (life + hold), 0.0, 1.0);
  let pixel = F.pixel * dist;
  o.kind = vec4f(select(0.0, 1.0, sheet), t, h4 * 60.0 + f32(k), 4.0 + 7.0 * h5);
  o.along_ = s;
  o.alpha = (1.0 - smoothstep(0.62, 1.0, t)) * smoothstep(0.55, 1.35, dist);
  if (sheet) {
    // Film between two neighbouring tips, swept out as both whip past.
    let mate = u32(tips[e * TIP_SAMPLES * 2u + 1u].y);
    if (mate == e) { return o; }
    let partner = tipAt(mate, born + hold * 0.5).v;
    let other = ligamentAt(mate, born, partner, jitter);
    if (dot(last - first, ligamentAt(mate, born + hold, partner, jitter) - other) < 0.7 * stretch * distance(first, last)) { return o; }
    if (stretch > 0.11 || distance(center, ligamentAt(mate, born + hold * 0.5, partner, jitter)) > 0.045) { return o; }
    let span = ligamentAt(mate, born + hold * s, partner, jitter) - here;
    o.across_ = f32(vi & 1u) * 2.0 - 1.0;
    o.world = here + span * f32(vi & 1u);
    o.side = normalize(cross(ahead + vec3f(0.0, 1e-7, 0.0), span + vec3f(1e-7, 0.0, 0.0)));
    o.thin = 1.0;
    o.texel = pixel / max(length(span), 1e-5);
    o.clip = F.viewProj * vec4f(o.world, 1.0);
    return o;
  }
  let side = cross(ahead + vec3f(1e-7, 0.0, 0.0), view);
  let across_ = side / max(length(side), 1e-7);
  let ends = smoothstep(0.0, 0.18, s) * (1.0 - 0.55 * smoothstep(0.55, 1.0, s)) + 0.10;
  let body = 0.0006 + 0.0013 * h4 * h4;
  o.kind.w = clamp(hold * length(source.v) / (body * 10.0), 0.6, 9.0);
  let width = body * mix(1.15, 0.60, t) * ends;
  let w = max(width, pixel * 0.60);
  o.texel = pixel / w;
  o.across_ = (f32(vi & 1u) * 2.0 - 1.0) * (1.0 + 0.7 * o.texel);
  o.world = here + across_ * o.across_ * w;
  o.side = across_;
  o.thin = width / w;
  o.clip = F.viewProj * vec4f(o.world, 1.0);
  return o;
}

@fragment fn ligamentFrag(v: LigamentOut) -> @location(0) vec4f {
  let view = normalize(F.eye - v.world);
  let t = v.kind.y;
  if (v.kind.x > 0.5) {
    // Film: nearly invisible face-on, bright where it folds, torn open from the middle as it thins.
    let q = vec3f(v.along_ * 4.5, v.across_ * 1.3, v.kind.z);
    let film = noise3(q) * 0.62 + noise3(q * 2.7) * 0.38;
    let border = max(abs(v.across_), abs(v.along_ * 2.0 - 1.0));
    let hole = mix(0.16, 0.70, t) + 0.30 * smoothstep(0.55, 1.0, border);
    let solid = smoothstep(hole - 0.06, hole + 0.12, film);
    let rim = exp(-pow((film - hole - 0.05) / 0.11, 2.0));
    let slope = vec2f(noise3(q + vec3f(0.35, 0.0, 0.0)) - noise3(q - vec3f(0.35, 0.0, 0.0)), noise3(q + vec3f(0.0, 0.35, 0.0)) - noise3(q - vec3f(0.0, 0.35, 0.0)));
    let skin = normalize(v.side) * sign(dot(v.side, view));
    let bend = normalize(cross(skin, vec3f(0.31, 0.90, 0.29)));
    let n = normalize(skin + bend * slope.x * 2.0 + cross(skin, bend) * slope.y * 2.0);
    let c = waterShade(n, view, 0.16);
    let lit = pow(max(dot(-view, SUN_DIR), 0.0), 4.0);
    let crest = vec4f(SUN_RGB * (0.08 + 0.55 * lit) + SKY_RGB * 0.22, 0.35) * min(rim, 1.0);
    let edge = smoothstep(0.0, 0.10, v.along_) * smoothstep(1.0, 0.90, v.along_);
    return (c * 0.9 + crest * 0.26) * solid * edge * v.alpha;
  }
  let bead = 1.0 + 1.25 * smoothstep(0.22, 0.80, t) * cos(TAU * (v.along_ * v.kind.w + v.kind.z));
  let half_ = clamp(bead * 0.60, 0.0, 1.0);
  let x = v.across_ / max(half_, 0.02);
  let edge = v.texel / max(half_, 0.05);
  let cover = clamp((1.0 - abs(x)) / edge + 0.5, 0.0, 1.0) * smoothstep(0.02, 0.20, half_);
  let c0 = clamp(x, -0.98, 0.98);
  let through = pow(max(dot(-view, SUN_DIR), 0.0), 4.0);
  return streakShade(c0, through, edge) * cover * v.alpha * sqrt(v.thin);
}
