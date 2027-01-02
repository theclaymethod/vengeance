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
  cycle: f32, calm: f32, shells: f32,
}

struct Lock {
  root: vec3f, radius: f32,
  normal: vec3f, span: f32,
  color: vec3f, ao: f32,
  curl: f32, wave: f32, phase: f32, u: f32,
  ang: f32, twist: f32, head: f32, ear: f32,
  tail: f32, seed: f32, pad0: f32, pad1: f32,
  off: array<vec4f, 7>,
}

struct Guide {
  p: array<vec4f, 8>,
  normal: vec4f,
  tune: vec4f,
}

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
const WATER = vec3f(0.92, 0.96, 1.0);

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

fn spine(u: f32, lag: f32) -> f32 {
  return F.env * sin(TAU * (4.60 * F.shake - 0.82 * u) - lag);
}

fn wetAt(u: f32) -> f32 {
  return F.wet * smoothstep(-0.16, 0.16, u - F.front);
}

fn pose(rest: vec3f, r: Rig) -> vec3f {
  var p = rest;
  if (r.ear != 0.0) {
    let side = sign(r.ear);
    let e = abs(r.ear);
    let whip = spine(0.12, 1.15);
    let fling = F.env * (0.62 + 0.38 * abs(cos(TAU * (4.60 * F.shake - 0.10) - 0.7)));
    var a = side * (1.18 * fling) + 0.85 * whip + 0.018 * sin(F.time * 1.7 + side) * F.calm;
    a = side * max(side * a, -0.06);
    let bend = a * smoothstep(0.0, 0.75, e);
    let q = turn(p.xy, vec2f(side * EAR_HINGE.x, EAR_HINGE.y), bend);
    p = vec3f(q, p.z + 0.05 * e * F.env * whip * side);
  }

  let roll = 0.74 * spine(0.10, 0.0) + F.calm * 0.13 * sin(F.time * 0.62 + 0.9);
  var h = p;
  h = vec3f(turn(h.xy, vec2f(0.0, HEAD_HUB), roll), h.z);
  let yz = turn(h.yz, vec2f(0.662, 0.235), -F.pitch);
  h = vec3f(h.x, yz);
  let zx = turn(h.zx, vec2f(0.235, 0.0), F.yaw);
  h = vec3f(zx.y, h.y, zx.x);
  let carry = 0.30 * spine(0.38, 0.0);
  h += vec3f(-0.20 * sin(carry), -0.014 * F.env, 0.0);

  let theta = 0.36 * spine(r.u, 0.0) * r.twist;
  let breath = 1.0 + 0.011 * sin(F.time * 2.3) * smoothstep(0.35, 0.47, p.y) * (1.0 - smoothstep(0.24, 0.38, abs(p.z + 0.05)));
  var b = vec3f(p.x * breath, p.y, p.z);
  b = vec3f(turn(b.xy, vec2f(0.0, BODY_HUB), theta), b.z);
  b.y -= 0.016 * F.env * r.twist;
  if (r.tail > 0.0) {
    let k = smoothstep(0.0, 1.0, r.tail) * 0.75 + 0.25 * r.tail;
    let wag = 0.30 * F.calm * sin(F.time * 9.0 - 1.3 * r.tail) + 0.92 * spine(1.0, 0.9 * r.tail);
    let q = turn(b.xy, vec2f(0.0, TAIL_BASE.y), wag * k);
    b = vec3f(q, b.z - 0.10 * k * abs(wag) - 0.05 * F.wet * smoothstep(0.7, 1.0, F.wet) * k * k);
  }
  return mix(b, h, r.head);
}

fn poseDir(rest: vec3f, n: vec3f, r: Rig) -> vec3f {
  return normalize(pose(rest + n * 0.004, r) - pose(rest, r));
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

@compute @workgroup_size(64)
fn bendLocks(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= LOCKS) { return; }
  let L = locks[id.x];
  let r = Rig(L.u, L.twist, L.head, L.ear, L.tail);
  let f = furField(L.u, L.ang);
  let wet = wetAt(L.u);
  let n = poseDir(L.root, L.normal, r);
  let root = pose(L.root, r);
  let hub = vec2f(0.0, mix(BODY_HUB, HEAD_HUB, L.head));
  let arm = root.xy - hub;
  let tangent = vec3f(-arm.y, arm.x, 0.0) / max(length(arm), 0.03);
  let lag = (f.y - 0.5) * 2.0;
  let loft = max(f.z - 0.34 * (1.0 - wet), 0.0) * F.env;
  let long = smoothstep(0.02, 0.07, L.span);

  var g: Guide;
  g.p[0] = vec4f(root, 0.0);
  var at = root;
  var prev = L.root;
  let sway = vec3f(sin(F.time * 1.3 + L.root.y * 9.0 + L.root.z * 6.0), 0.0, cos(F.time * 1.1 + L.root.x * 11.0)) * 0.030 * F.calm * long;
  let down = vec3f(0.0, -1.0, 0.0);
  let stream = mix(normalize(down - n * dot(down, n) + vec3f(0.0, -0.02, 0.0)), down, max(long * 0.6, smoothstep(0.05, 0.3, L.tail)));
  for (var k = 0u; k < 7u; k++) {
    let s = f32(k + 1u) / 7.0;
    let rest = L.root + L.off[k].xyz;
    let seg = length(rest - prev);
    var d = pose(rest, r) - pose(prev, r);
    d = d / max(length(d), 1e-5);
    prev = rest;
    d -= n * dot(d, n) * wet * (0.42 + 0.25 * s);
    d += stream * wet * (0.30 + 0.45 * s + 0.9 * s * smoothstep(0.02, 0.3, L.tail));
    d += n * loft * mix(0.30, 0.95, long) * s - tangent * lag * (0.45 + 1.15 * long) * (0.35 + s) + sway * s;
    at += normalize(d) * seg * (1.0 - 0.10 * wet);
    at.y = max(at.y, 0.003);
    g.p[k + 1u] = vec4f(at, 0.0);
  }
  let puff = 1.0 - wet;
  g.normal = vec4f(n, wet);
  g.tune = vec4f(
    L.curl * (0.55 + 0.52 * puff + 0.30 * loft) * (1.0 - 0.45 * wet * long),
    mix(mix(0.66, 0.42, long), 0.20 + 0.20 * smoothstep(0.0, 0.1, L.tail), f.x * step(0.001, wet)),
    mix(1.10, 0.86, wet),
    lag,
  );
  guidesOut[id.x] = g;
}

@compute @workgroup_size(64)
fn growStrands(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  let strand = id.x + id.y * groups.x * 64u;
  if (strand >= LOCKS * u32(F.children)) { return; }
  let lock = strand % LOCKS;
  let g = guides[lock];
  let L = locks[lock];
  let n = g.normal.xyz;
  let wet = g.normal.w;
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
  let fly = pow(h2, 7.0) * (1.0 - 0.85 * wet);
  let tuft = mix(1.0, 0.55 + 0.9 * h1, 0.5 * wet);
  let reach = mix(mix(0.70, 0.56, wet), 1.07, h3);
  let phase = L.phase + (h4 + h0 - 1.0) * 1.15 * (1.0 - 0.6 * wet);
  let turns = TAU * L.span / max(L.wave, 0.008) * mix(1.0, 0.82, wet);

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
    let spread = 1.0 + (g.tune.y - 1.0) * pow(s, 0.8) + 1.6 * fly * s * s;
    let amp = g.tune.x * smoothstep(0.0, 0.4, s) * (1.0 - 0.5 * fly) * tuft;
    let ph = phase + turns * s * reach;
    let o = disc * spread + amp * vec2f(cos(ph), sin(ph));
    var q = p + bi * o.x + no * o.y;
    q.y = max(q.y, 0.0015);
    let bulge = normalize(n + (bi * o.x + no * o.y) / (L.radius + L.curl) * 0.75);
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
  let vary = mix(0.74, 1.24, hashU(strand + 77u));
  var albedo = L.color * vary;
  // Merle is salt-and-pepper: silver hairs threaded through charcoal locks, most on the ears.
  let peak = max(albedo.r, albedo.b);
  let dark = smoothstep(0.004, 0.022, peak) * (1.0 - smoothstep(0.08, 0.26, peak));
  let grizzle = max(max(smoothstep(0.0, 0.2, abs(L.ear)) * 0.34, L.head * 0.22), 0.09 + 0.09 * smoothstep(0.1, 0.5, L.tail));
  albedo = mix(albedo, SILVER * vary, dark * 0.85 * step(hashU(strand + 613u), grizzle));
  let luma = dot(albedo, vec3f(0.3, 0.6, 0.1));
  let soaked = pow(max(albedo, vec3f(0.0)), vec3f(1.28)) * 0.37;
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
      let s1 = pow(sqrt(max(1.0 - h1 * h1, 0.0)), mix(58.0, 190.0, wet));
      let s2 = pow(sqrt(max(1.0 - h2 * h2, 0.0)), mix(16.0, 42.0, wet));
      let face = smoothstep(-0.25, 0.45, dot(N, D));
      let R = (mix(0.026, 0.085, wet) * s1 + albedo * mix(0.26, 0.46, wet) * s2) * face;
      let through = pow(max(dot(-V, D), 0.0), 5.0);
      let rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.0);
      let TT = (sqrt(albedo) * 0.55 * smoothstep(vec3f(0.0), vec3f(0.12), albedo) + 0.012) * (0.14 + 1.15 * through) * (0.25 + rim) * mix(1.0, 0.55, wet);
      c += E * (diffuse + R + TT * select(0.10, 1.0, isSun)) * depthInCoat;
    }
    let skyW = 0.5 + 0.5 * N.y;
    c += albedo * mix(BOUNCE_RGB, SKY_RGB, skyW) * ao * 0.92;
    c += vec3f(0.55, 0.66, 0.80) * wet * 0.060 * ao * pow(1.0 - abs(dot(T, V)), 2.0) * skyW;
    c *= mix(0.9, 1.12, smoothstep(0.3, 1.0, s) * (1.0 - wet)) * mix(1.0, 0.94, luma);
    ptsOut[base + j] = vec4f(p, bitcast<f32>(pack4x8unorm(vec4f(sqrt(clamp(c / TONE_RANGE, vec3f(0.0), vec3f(1.0))), 1.0))));
  }
}

struct HairOut {
  @builtin(position) clip: vec4f,
  @location(0) color: vec3f,
  @location(1) alpha: f32,
}

fn ribbon(vi: u32, strand: u32, m: mat4x4f, eye: vec3f, widen: f32, pixel: f32) -> HairOut {
  let j = vi / 2u;
  let base = strand * POINTS;
  let here = pts[base + j];
  let a = pts[base + max(j, 1u) - 1u].xyz;
  let b = pts[base + min(j + 1u, POINTS - 1u)].xyz;
  let s = f32(j) / f32(POINTS - 1u);
  let view = here.xyz - eye;
  let dist = length(view);
  let across = normalize(cross(b - a + vec3f(0.0, 0.0, 1e-7), view));
  let wet = guides[strand % LOCKS].normal.w;
  let want = 0.00034 * widen * mix(1.0, 1.25, wet) * (1.0 - 0.80 * s * s);
  let least = pixel * dist * 0.27;
  let w = max(want, least);
  var o: HairOut;
  o.clip = m * vec4f(here.xyz + across * (f32(vi & 1u) * 2.0 - 1.0) * w, 1.0);
  let q = unpack4x8unorm(bitcast<u32>(here.w)).rgb;
  o.color = q * q * TONE_RANGE;
  o.alpha = 1.0;
  return o;
}

@vertex fn hairVert(@builtin(vertex_index) vi: u32, @builtin(instance_index) k: u32) -> HairOut {
  return ribbon(vi, k, F.viewProj, F.eye, sqrt(CHILDREN / F.children), F.pixel);
}
@fragment fn hairFrag(v: HairOut) -> @location(0) vec4f { return vec4f(v.color, v.alpha); }

@vertex fn hairMirrorVert(@builtin(vertex_index) vi: u32, @builtin(instance_index) k: u32) -> HairOut {
  return ribbon(vi, k, F.mirrorProj, vec3f(F.eye.x, -F.eye.y, F.eye.z), 3.4, F.pixel * 2.0);
}
@fragment fn hairMirrorFrag(v: HairOut) -> @location(0) vec4f { return vec4f(v.color, 1.0); }

fn hairShadow(vi: u32, strand: u32, m: mat4x4f, dir: vec3f) -> vec4f {
  let j = vi / 2u;
  let base = strand * POINTS;
  let here = pts[base + j].xyz;
  let a = pts[base + max(j, 1u) - 1u].xyz;
  let b = pts[base + min(j + 1u, POINTS - 1u)].xyz;
  let s = f32(j) / f32(POINTS - 1u);
  let across = normalize(cross(b - a + vec3f(0.0, 0.0, 1e-7), dir));
  return m * vec4f(here + across * (f32(vi & 1u) * 2.0 - 1.0) * 0.00105 * (1.0 - 0.6 * s), 1.0);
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
  o.world = pose(rest, r);
  o.normal = poseDir(rest, v.n.xyz, r);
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
  let eyeGap = min(length(vec3f(abs(rest.x), rest.yz) - EYE_POS) - 0.020, length(rest - NOSE_POS) - 0.030);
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
  a = mix(a, pow(a, vec3f(1.25)) * 0.45, wet);
  let ao = textureSampleLevel(flowAo, smooth_, v.uv, 0.0).b;
  let innerEar = (1.0 - smoothstep(0.003, 0.006, abs(v.u - 0.1804))) * smoothstep(0.1, 0.5, -v.restNormal.x * sign(v.rest.x));
  a *= mix(vec3f(1.0), vec3f(0.20, 0.155, 0.15), innerEar);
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
  let i = floor(q);
  var d1 = 9.0;
  var toward = vec3f(0.0);
  for (var a = -1; a <= 1; a++) { for (var b = -1; b <= 1; b++) { for (var c = -1; c <= 1; c++) {
    let cell = i + vec3f(f32(a), f32(b), f32(c));
    let o = cell + vec3f(hash3(cell), hash3(cell + 7.3), hash3(cell + 19.1)) - q;
    let d = dot(o, o);
    if (d < d1) { d1 = d; toward = o; }
  } } }
  let bump = toward * 0.20;
  let n = normalize(normalize(v.normal) + bump);
  let view = normalize(F.eye - v.world);
  let sun = litDepth(sunMap, F.sunProj, v.world + n * 0.004, 60.0);
  let key = litDepth(keyMap, F.keyProj, v.world + n * 0.004, 60.0);
  let local = (v.rest - NOSE_POS) / NOSE_SIZE;
  let hole = length((vec2f(abs(local.x), local.y) - vec2f(0.0098, -0.0020)) / vec2f(0.0048, 0.0052));
  let slit = length((vec2f(abs(local.x), local.y) - vec2f(0.0160, -0.0052)) / vec2f(0.0052, 0.0022));
  let inside = (1.0 - smoothstep(0.75, 1.25, min(hole, slit))) * smoothstep(0.016, 0.010, local.z);
  let groove = exp(-pow(local.x / 0.0011, 2.0)) * smoothstep(0.001, -0.002, local.y);
  let ao = (1.0 - 0.94 * inside) * (1.0 - 0.6 * groove) * mix(0.55, 1.0, smoothstep(0.0, 0.5, d1)) ;
  let tint = mix(vec3f(0.014, 0.0115, 0.012), vec3f(0.030, 0.022, 0.021), noise3(q * 0.11));
  let w2 = clamp((dot(n, KEY_DIR) + 0.2) / 1.2, 0.0, 1.0);
  var c = tint * (KEY_RGB * key * w2 + SKY_RGB * (0.5 + 0.5 * n.y) + SUN_RGB * sun * max(dot(n, SUN_DIR), 0.0)) * ao;
  c += gloss(n, view, mix(0.40, 0.27, F.wet), 0.045, sun, key, ao) * ao;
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
  c += gloss(n, view, 0.45, 0.035 * wet, sun, key, ao) * wet;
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

@fragment fn eyeFrag(v: MeshOut) -> @location(0) vec4f {
  let side = sign(v.rest.x);
  let fwd = normalize(vec3f(EYE_FWD.x * side, EYE_FWD.yz));
  let n = normalize(v.normal);
  let view = normalize(F.eye - v.world);
  let r = Rig(0.10, 1.0, 1.0, 0.0, 0.0);
  let center = vec3f(EYE_POS.x * side, EYE_POS.yz);
  let axis = poseDir(center, fwd, r);
  let bent = refract(-view, n, 1.0 / 1.336);
  let rel = n * EYE_SIZE;
  let plane = EYE_SIZE * 0.80;
  let t = (plane - dot(rel, axis)) / min(dot(bent, axis), -0.15);
  let hit = rel + bent * clamp(t, 0.0, EYE_SIZE) ;
  let flat_ = hit - axis * dot(hit, axis);
  let rad = length(flat_) / EYE_SIZE;
  let upAxis = poseDir(center, vec3f(0.0, 1.0, 0.0), r);
  let az = atan2(dot(flat_, upAxis), dot(flat_, cross(upAxis, axis)));
  let fiber = noise3(vec3f(cos(az) * 11.0, sin(az) * 11.0, rad * 5.0)) * 0.6 + noise3(vec3f(cos(az) * 27.0, sin(az) * 27.0, rad * 7.0)) * 0.4;
  let amber = mix(vec3f(0.046, 0.017, 0.007), vec3f(0.180, 0.078, 0.030), fiber);
  let hazel = mix(vec3f(0.050, 0.041, 0.022), vec3f(0.190, 0.160, 0.088), fiber);
  var iris = select(amber, hazel, side > 0.0);
  let pupil = 0.42;
  let edge = 0.80;
  iris *= mix(1.35, 0.75, smoothstep(pupil, edge, rad));
  iris *= 1.0 - 0.86 * smoothstep(edge - 0.15, edge, rad);
  iris *= smoothstep(pupil - 0.02, pupil + 0.03, rad);
  let sclera = vec3f(0.24, 0.17, 0.145);
  let base = mix(iris, sclera, smoothstep(edge, edge + 0.05, rad));
  let lid = clamp(dot(n, upAxis), -1.0, 1.0);
  let shade = 1.0 - 0.72 * smoothstep(0.10, 0.52, lid) - 0.3 * smoothstep(0.35, 0.65, -lid);
  let key = litDepth(keyMap, F.keyProj, v.world + axis * 0.012, 40.0);
  var c = base * (KEY_RGB * (0.30 + 0.70 * key) * max(dot(axis, KEY_DIR) * 0.6 + 0.4, 0.0) + SKY_RGB * 0.9) * shade;
  let refl = reflect(-view, n);
  let fres = 0.03 + 0.97 * pow(1.0 - max(dot(n, view), 0.0), 5.0);
  c += envAt(refl, 2.0) * min(fres, 0.4) * 1.3 * shade;
  let pane = smoothstep(0.945, 0.965, dot(refl, KEY_DIR));
  c += vec3f(1.0, 0.99, 0.97) * pane * 2.6 * max(key, 0.45);
  return vec4f(c, 1.0);
}

@vertex fn lidVert(v: MeshIn, @builtin(instance_index) k: u32) -> MeshOut {
  let rest = MESH_LO + v.q.xyz * (MESH_HI - MESH_LO);
  let side = sign(rest.x);
  let c = vec3f(EYE_POS.x * side, EYE_POS.yz);
  let fwd = normalize(vec3f(EYE_FWD.x * side, EYE_FWD.yz));
  let hinge = normalize(cross(vec3f(0.0, 1.0, 0.0), fwd));
  let upper = k == 0u;
  let open = select(3.68, -0.58, upper);
  let shut = select(3.50, 0.20, upper);
  let a = mix(open, shut, F.blink);
  let q = rest - c;
  let s = sin(a);
  let w = cos(a);
  let m = q * w + cross(hinge, q) * s + hinge * dot(hinge, q) * (1.0 - w);
  let n = normalize(m);
  let r = Rig(0.10, 1.0, 1.0, 0.0, 0.0);
  var o: MeshOut;
  o.world = pose(c + m, r);
  o.normal = poseDir(c + m, n, r);
  o.rest = c + m;
  o.uv = v.uv;
  o.clip = F.viewProj * vec4f(o.world, 1.0);
  return o;
}
@fragment fn lidFrag(v: MeshOut) -> @location(0) vec4f {
  let n = normalize(v.normal);
  let view = normalize(F.eye - v.world);
  let wrinkle = 0.75 + 0.5 * noise3(v.rest * vec3f(500.0, 2600.0, 500.0));
  let w2 = clamp((dot(n, KEY_DIR) + 0.3) / 1.3, 0.0, 1.0);
  var c = vec3f(0.0085, 0.0070, 0.0070) * wrinkle * (KEY_RGB * w2 * 0.8 + SKY_RGB);
  c += KEY_RGB * ggx(max(dot(n, normalize(view + KEY_DIR)), 0.0), 0.45) * 0.006;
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

// drops[2k] = world position, radius;  drops[2k + 1] = screen-space smear in world units, opacity (negative = mist)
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
  if (i < RAIN_DROPS) {
    let fall = 5.4 + h3 * 1.2;
    let top = 2.1;
    let y = top - fract(h1 + F.time * fall / (top * 1.0)) * top;
    let p = vec3f((h0 - 0.5) * 3.4, y, (h2 - 0.5) * 3.4);
    let near = length(p.xz);
    at = vec4f(p, 0.00042 + 0.0004 * h4);
    go = vec4f(vec3f(0.07, -1.0, 0.03) * (0.030 + 0.016 * h3), F.rain * 0.30 * smoothstep(0.24, 0.40, near) * step(h5, F.rain));
  } else {
    let L = locks[u32(h0 * f32(LOCKS - 1u))];
    let mist = i >= DROPS - MIST_DROPS;
    let even = 0.06 + 0.76 * h1;
    let born = even + 0.030 * sin(TAU * 9.2 * even + 1.0);
    let age = F.cycle - (F.shakeStart + born * F.shakeSpan);
    let life = select(0.10 + 0.30 * h2 * h2 + 0.16 * h2, 1.0 + 0.9 * h2, mist);
    if (age > 0.0 && age < life) {
      let wave = TAU * (4.60 * born - 0.82 * L.u);
      let wetThen = smoothstep(-0.16, 0.16, L.u + 0.35 - 1.70 * born);
      let shed = relicDogFur(vec4f(L.u, L.ang, born, wetThen)).w;
      let fringe = max(abs(L.ear), L.tail);
      let envThen = smoothstep(0.0, 0.12, born) * (1.0 - smoothstep(0.62, 1.0, born));
      let amp = mix(0.36, 0.74, L.head) * envThen;
      let hub = vec2f(0.0, mix(BODY_HUB, HEAD_HUB, L.head));
      let start = vec3f(turn(L.root.xy, hub, amp * sin(wave)), L.root.z) + L.off[6].xyz * (0.5 + 0.5 * h5);
      let arm = start.xy - hub;
      let spin = amp * cos(wave) * TAU * 4.60 / F.shakeSpan;
      let out = normalize(vec3f(arm, (h3 - 0.5) * 0.16 + L.normal.z * 0.12));
      var v = vec3f(-arm.y, arm.x, 0.0) * spin * (1.7 + 1.5 * h4 + 1.1 * fringe);
      v += out * (0.9 + 2.6 * h3) * envThen + vec3f(h4 - 0.5, h5 * 0.7, h2 - 0.5) * 0.55;
      let drag = select(1.5, 3.2, mist);
      let travel = (1.0 - exp(-drag * age)) / drag;
      let p = start + v * travel + vec3f(0.0, select(-4.6, 0.10, mist) * age * age, 0.0);
      let vel = v * exp(-drag * age) + vec3f(0.0, -9.2 * age, 0.0);
      let fade = smoothstep(0.0, 0.05, age) * (1.0 - smoothstep(0.62, 1.0, age / life));
      let strength = smoothstep(0.06, 0.42, shed + 0.15 * fringe) * fade;
      if (mist) {
        at = vec4f(p, 0.040 + 0.11 * h4 + 0.22 * age);
        go = vec4f(0.0, 0.0, 0.0, -strength * 0.062);
      } else if (p.y > 0.004) {
        let big = pow(h4, 9.0);
        at = vec4f(p, 0.00060 + 0.0008 * h5 * h5 + 0.0028 * big);
        go = vec4f(vel * 0.0030, strength * (0.50 + 1.1 * h3 * h3));
      }
    }
  }
  dropsOut[i * 2u] = at;
  dropsOut[i * 2u + 1u] = go;
}

struct DropOut {
  @builtin(position) clip: vec4f,
  @location(0) q: vec2f,
  @location(1) half_: f32,
  @location(2) tint: vec4f,
  @location(3) kind: f32,
  @location(4) world: vec3f,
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
  let blurPx = abs(dist - length(F.eye - vec3f(0.0, 0.43, 0.15))) * 4.5;
  let least = F.pixel * dist * (0.85 + blurPx);
  let r = max(a.w, 0.0) + select(least * 0.5, 0.0, mist);
  let smear = vec2f(dot(b.xyz, F.right), dot(b.xyz, F.up));
  let len = length(smear);
  let ax = select(vec2f(0.0, 1.0), smear / max(len, 1e-6), len > 1e-6);
  let ay = vec2f(-ax.y, ax.x);
  let pad = r * 2.0;
  let local = vec2f(corner.x * (len * 0.5 + pad), corner.y * pad);
  let s = ax * local.x + ay * local.y;
  let world = a.xyz + F.right * s.x + F.up * s.y;
  o.clip = F.viewProj * vec4f(world, 1.0);
  o.q = local / r;
  o.half_ = len * 0.5 / r;
  let conserve = smoothstep(0.55, 1.35, dist) * clamp(pow(a.w / r, 1.3) * 1.5, 0.06, 1.0);
  let through = pow(max(dot(normalize(view), SUN_DIR), 0.0), 5.0);
  let sun = mix(vec3f(1.0), SUN_RGB, 0.25 + 0.75 * through);
  if (mist) {
    o.tint = vec4f(SUN_RGB * (0.10 + 0.85 * through) + SKY_RGB * 0.55, -b.w);
    o.kind = 1.0 + hash1(f32(k));
  } else {
    o.tint = vec4f(WATER * (sun * 0.42 + SKY_RGB * 0.62), b.w * conserve);
    o.kind = 0.0;
  }
  o.world = world;
  return o;
}

@fragment fn dropFrag(v: DropOut) -> @location(0) vec4f {
  if (v.kind > 0.5) {
    let d = length(v.q) * 0.5;
    let n = noise3(vec3f(v.q * 1.7 + v.kind * 31.0, F.cycle * 0.9)) * 0.65 + noise3(vec3f(v.q * 4.1 + v.kind * 17.0, F.cycle)) * 0.35;
    let a = exp(-d * d * 5.5) * smoothstep(1.0, 0.65, d) * smoothstep(0.15, 0.85, n) * v.tint.a;
    return vec4f(v.tint.rgb * a, a * 0.6);
  }
  let x = v.q.x / (1.0 + v.half_);
  let d2 = x * x + v.q.y * v.q.y;
  let soft = exp(-d2 * 2.0);
  let glint = exp(-(x * x + pow(v.q.y - 0.3, 2.0)) * 5.5);
  let a = soft * v.tint.a;
  return vec4f(v.tint.rgb * (a * 0.72 + glint * v.tint.a * 1.1), a * 0.55);
}
