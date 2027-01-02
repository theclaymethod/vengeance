// Load-time compute bakes. Prepended at runtime with the INT8 `neural(p)` field,
// `base(p)` and the W weight uniform at @group(0) @binding(0).

// ---------- Neural radiance field -> lookup volumes ----------
// The field is smooth, so each regime is evaluated once per texel here instead of per pixel.
struct NeuralParams { useNeural: f32, a: f32, b: f32, c: f32 };
@group(0) @binding(1) var<uniform> NP: NeuralParams;
@group(0) @binding(2) var outFoliage: texture_storage_3d<rgba16float, write>;
@group(0) @binding(3) var outMist: texture_storage_3d<rgba16float, write>;
@group(0) @binding(4) var outWater: texture_storage_3d<rgba16float, write>;

fn radiance(p: vec4f) -> vec4f {
  var enc = base(p);
  if (NP.useNeural > 0.5) { enc = neural(p); }
  return vec4f(enc / max(vec3f(0.16), vec3f(1.0) - 0.40 * enc), 1.0);
}

@compute @workgroup_size(4, 4, 4)
fn bakeNeural(@builtin(global_invocation_id) id: vec3u) {
  let p = vec3f(id) / 31.0;
  textureStore(outFoliage, id, radiance(vec4f(p, 0.14)));
  textureStore(outMist, id, radiance(vec4f(p, 0.50)));
  textureStore(outWater, id, radiance(vec4f(p, 0.88)));
}

// ---------- Tiling noise volume: fbm, cellular, fine fbm, ridged ----------
@group(0) @binding(0) var outNoise: texture_storage_3d<rgba8unorm, write>;

fn h3(pIn: vec3i, period: i32) -> vec3f {
  let p = vec3u((pIn % period + period) % period);
  var v = p * vec3u(1664525u, 1013904223u, 2654435761u) + vec3u(1013904223u, 374761393u, 668265263u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3f(v & vec3u(0xffffu)) / 65535.0;
}

fn perlin(x: vec3f, period: i32) -> f32 {
  let i = vec3i(floor(x));
  let f = fract(x);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  var c: array<f32, 8>;
  for (var k = 0; k < 8; k++) {
    let o = vec3i(k & 1, (k >> 1) & 1, k >> 2);
    c[k] = dot(h3(i + o, period) * 2.0 - 1.0, f - vec3f(o));
  }
  return mix(mix(mix(c[0], c[1], u.x), mix(c[2], c[3], u.x), u.y),
             mix(mix(c[4], c[5], u.x), mix(c[6], c[7], u.x), u.y), u.z);
}

fn cellular(x: vec3f, period: i32) -> f32 {
  let i = vec3i(floor(x));
  let f = fract(x);
  var d1 = 9.0;
  var d2 = 9.0;
  for (var a = -1; a <= 1; a++) { for (var b = -1; b <= 1; b++) { for (var c = -1; c <= 1; c++) {
    let o = vec3i(a, b, c);
    let d = length(vec3f(o) + h3(i + o, period) - f);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  } } }
  return d2 - d1;
}

@compute @workgroup_size(4, 4, 4)
fn bakeNoise(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec3f(id) + 0.5) / 64.0;
  var fbm = 0.0;
  var ridge = 0.0;
  var amp = 0.55;
  for (var o = 0; o < 4; o++) {
    let per = 4 << u32(o);
    let n = perlin(p * f32(per), per);
    fbm += n * amp;
    ridge += (1.0 - abs(n) * 2.2) * amp;
    amp *= 0.5;
  }
  let fine = perlin(p * 16.0 + 3.7, 16) * 0.7 + perlin(p * 32.0, 32) * 0.45;
  textureStore(outNoise, id, vec4f(fbm * 0.9 + 0.5, clamp(cellular(p * 6.0, 6) * 1.25, 0.0, 1.0), fine * 0.8 + 0.5, clamp(ridge, 0.0, 1.0)));
}

// ---------- Light volume: sky visibility (L1 SH) and one sun + sky bounce ----------
struct VolParams { origin: vec4f, size: vec4f, sun: vec4f, sunVP: mat4x4f };
@group(0) @binding(0) var<uniform> VP: VolParams;
@group(0) @binding(1) var density: texture_3d<f32>;
@group(0) @binding(2) var linClamp: sampler;
@group(0) @binding(3) var outVol: texture_storage_3d<rgba16float, write>;
@group(0) @binding(4) var skyVol: texture_3d<f32>;
@group(0) @binding(5) var sunShadow: texture_depth_2d;
@group(0) @binding(6) var sunCmp: sampler_comparison;

fn sigmaAt(p: vec3f) -> f32 {
  let u = (p - VP.origin.xyz) / VP.size.xyz;
  if (any(u < vec3f(0.0)) || any(u > vec3f(1.0))) { return 0.0; }
  return textureSampleLevel(density, linClamp, u, 0.0).r * 10.0;
}
fn fib(i: u32, n: u32) -> vec3f {
  let y = 1.0 - 2.0 * (f32(i) + 0.5) / f32(n);
  let a = f32(i) * 2.39996323;
  let s = sqrt(1.0 - y * y);
  return vec3f(cos(a) * s, y, sin(a) * s);
}
fn skyRadiance(d: vec3f) -> f32 {
  // Overcast-bright zenith, with the canyon mouth ahead (+Z) brighter than behind the camera.
  return smoothstep(-0.05, 0.35, d.y) * (0.55 + 0.75 * max(0.0, d.y) + 0.35 * max(0.0, d.z));
}

@compute @workgroup_size(4, 4, 4)
fn bakeSky(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(outVol);
  if (any(id >= dims)) { return; }
  let p = VP.origin.xyz + (vec3f(id) + 0.5) / vec3f(dims) * VP.size.xyz;
  var acc = vec4f(0.0);
  const N = 72u;
  for (var i = 0u; i < N; i++) {
    let d = fib(i, N);
    let L = skyRadiance(d);
    if (L <= 0.0) { continue; }
    var tau = 0.0;
    var t = 0.18;
    var dt = 0.24;
    for (var s = 0; s < 26; s++) {
      tau += sigmaAt(p + d * t) * dt;
      t += dt;
      dt *= 1.06;
      if (tau > 7.0) { break; }
    }
    acc += vec4f(d, 1.0) * (L * exp(-tau));
  }
  textureStore(outVol, id, acc / f32(N));
}

@compute @workgroup_size(4, 4, 4)
fn bakeBounce(@builtin(global_invocation_id) id: vec3u) {
  let dims = textureDimensions(outVol);
  if (any(id >= dims)) { return; }
  let p = VP.origin.xyz + (vec3f(id) + 0.5) / vec3f(dims) * VP.size.xyz;
  var acc = vec3f(0.0);
  const N = 40u;
  for (var i = 0u; i < N; i++) {
    let d = fib(i, N);
    var T = 1.0;
    var t = 0.2;
    var dt = 0.26;
    for (var s = 0; s < 16; s++) {
      let q = p + d * t;
      let sg = sigmaAt(q);
      if (sg > 0.02) {
        let a = 1.0 - exp(-sg * dt);
        let sky = textureSampleLevel(skyVol, linClamp, (q - VP.origin.xyz) / VP.size.xyz, 0.0).w;
        let c = VP.sunVP * vec4f(q, 1.0);
        let sunV = textureSampleCompareLevel(sunShadow, sunCmp, c.xy * vec2f(0.5, -0.5) + 0.5, c.z - 0.004);
        acc += T * a * (vec3f(1.0, 0.95, 0.78) * (sunV * VP.sun.w * 0.28) + vec3f(0.85, 1.0, 0.95) * sky);
        T *= 1.0 - a;
      }
      t += dt;
      dt *= 1.12;
      if (T < 0.03) { break; }
    }
  }
  textureStore(outVol, id, vec4f(acc / f32(N), 1.0));
}

// ---------- Tiling moss carpet: thousands of tiny sprigs -> normal.xy, height, hue ----------
struct MossV { @builtin(position) pos: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) r: vec4f };
@vertex fn mossVS(@builtin(vertex_index) k: u32, @builtin(instance_index) id: u32) -> MossV {
  let leaf = i32(id / 9u);
  let wrap = vec2f(f32(id % 3u), f32((id / 3u) % 3u)) - 1.0;
  let r = h3(vec3i(leaf, 3, 7), 1 << 20);
  let s = h3(vec3i(leaf, 11, 5), 1 << 20);
  let q = array<vec2f, 6>(vec2f(-1.0, 0.0), vec2f(1.0, 0.0), vec2f(-1.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0))[k];
  // Leaves radiate from clump centres so the carpet reads as cushions, not noise
  let cell = vec3i(i32(r.x * 14.0), i32(r.y * 14.0), 2);
  let centre = (vec2f(cell.xy) + h3(cell, 1 << 20).xy) / 14.0;
  let away = r.xy - centre;
  let a = atan2(away.y, away.x) + (s.x - 0.5) * 2.0;
  let len = mix(0.020, 0.038, s.y);
  let d = vec2f(cos(a), sin(a));
  let p = r.xy + d * (q.y * len) + vec2f(-d.y, d.x) * (q.x * len * 0.30) + wrap;
  let level = mix(0.15, 0.9, f32(leaf) / 5200.0);
  return MossV(vec4f(p * 2.0 - 1.0, 1.0 - level, 1.0), q, vec4f(d, level, sat01(s.z * 0.6 + h3(cell, 1 << 20).z * 0.5)));
}
fn sat01(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
@fragment fn mossFS(i: MossV) -> @location(0) vec4f {
  let w = pow(sin(3.1416 * pow(clamp(i.q.y, 0.001, 0.999), 0.7)), 0.8);
  let x = i.q.x / max(0.02, w);
  if (abs(x) > 1.0) { discard; }
  let tilt = i.r.xy * (i.q.y - 0.25) * 0.9 + vec2f(-i.r.y, i.r.x) * x * 0.55;
  let h = i.r.z * (0.55 + 0.45 * i.q.y) * (1.0 - 0.25 * (1.0 - smoothstep(0.0, 0.2, abs(x))));
  return vec4f(tilt * 0.5 * vec2f(1.0, -1.0) + 0.5, h, i.r.w);
}
@group(0) @binding(0) var mipSrc: texture_2d<f32>;
@vertex fn mipVS(@builtin(vertex_index) k: u32) -> @builtin(position) vec4f {
  return vec4f(array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[k], 0.0, 1.0);
}
@fragment fn mipFS(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let c = vec2i(p.xy) * 2;
  return 0.25 * (textureLoad(mipSrc, c, 0) + textureLoad(mipSrc, c + vec2i(1, 0), 0) + textureLoad(mipSrc, c + vec2i(0, 1), 0) + textureLoad(mipSrc, c + vec2i(1, 1), 0));
}
