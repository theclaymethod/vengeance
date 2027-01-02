// Startup bakes: cloud volume, fractured rock and sea-foam sheets. All of them tile.
@group(0) @binding(0) var volumeOut: texture_storage_3d<rgba8unorm, write>;
@group(0) @binding(1) var sheetOut: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(2) var mipIn: texture_2d<f32>;
@group(0) @binding(3) var mipOut: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(4) var<storage, read> seeded: array<u32>;

fn h33(p: vec3i, seed: u32) -> vec3f {
  var v = bitcast<vec3u>(p) * vec3u(1597334673u, 3812015801u, 2798796415u) + seed * 2654435769u;
  let n = (v.x ^ v.y ^ v.z) * vec3u(1597334673u, 3812015801u, 2798796415u);
  let m = n ^ (n >> vec3u(15u));
  return vec3f(m * 2246822519u) / 4294967295.;
}
fn modi(p: vec3i, n: i32) -> vec3i { return ((p % n) + n) % n; }

fn worley3(p: vec3f, n: i32, seed: u32) -> f32 {
  let q = p * f32(n); let i = vec3i(floor(q)); let f = fract(q);
  var d = 1.;
  for (var k = 0; k < 27; k++) {
    let o = vec3i(k % 3, (k / 3) % 3, k / 9) - 1;
    let r = vec3f(o) + h33(modi(i + o, n), seed) - f;
    d = min(d, dot(r, r));
  }
  return 1. - sqrt(d);
}
fn perlin3(p: vec3f, n: i32, seed: u32) -> f32 {
  let q = p * f32(n); let i = vec3i(floor(q)); let f = fract(q);
  let u = f * f * f * (f * (f * 6. - 15.) + 10.);
  var v: array<f32, 8>;
  for (var k = 0; k < 8; k++) {
    let o = vec3i(k & 1, (k >> 1) & 1, k >> 2);
    v[k] = dot(normalize(h33(modi(i + o, n), seed) * 2. - 1.), f - vec3f(o));
  }
  return mix(mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y), mix(mix(v[4], v[5], u.x), mix(v[6], v[7], u.x), u.y), u.z);
}
@compute @workgroup_size(4, 4, 4) fn vapourBake(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec3f(id) + .5) / 128.;
  var pf = 0.; var a = .6;
  for (var k = 0u; k < 4u; k++) { pf += perlin3(p, i32(4u << k), 3u + k) * a; a *= .5; }
  let w0 = worley3(p, 4, 20u) * .62 + worley3(p, 9, 21u) * .26 + worley3(p, 19, 22u) * .12;
  let billow = saturate((saturate(pf * .9 + .5) - (1. - w0) * .55) / (1. - .55 * (1. - w0)) + w0 * .22);
  let mid = worley3(p, 8, 23u) * .62 + worley3(p, 17, 24u) * .26 + worley3(p, 34, 25u) * .12;
  let fine = worley3(p, 14, 26u) * .6 + worley3(p, 28, 27u) * .4;
  let n = id.x + id.y * 128u + id.z * 16384u;
  let white = f32((seeded[n >> 2u] >> ((n & 3u) * 8u)) & 255u) / 255.;
  textureStore(volumeOut, id, vec4f(billow, mid, fine, white));
}

fn grad2(p: vec2f, n: i32, seed: u32) -> f32 {
  let q = p * f32(n); let i = vec2i(floor(q)); let f = fract(q);
  let u = f * f * f * (f * (f * 6. - 15.) + 10.);
  var v: array<f32, 4>;
  for (var k = 0; k < 4; k++) {
    let o = vec2i(k & 1, k >> 1);
    v[k] = dot(h33(modi(vec3i(i + o, 0), n), seed).xy * 2. - 1., f - vec2f(o));
  }
  return mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y);
}
// x: distance to the nearest border, y: distance to the cell point, z: a tilted facet plane.
fn cells(p: vec2f, n: i32, seed: u32) -> vec3f {
  let q = p * f32(n); let i = vec2i(floor(q)); let f = fract(q);
  var d1 = 9.; var d2 = 9.; var facet = 0.;
  for (var k = 0; k < 25; k++) {
    let o = vec2i(k % 5, k / 5) - 2;
    let h = h33(modi(vec3i(i + o, 0), n), seed);
    let r = vec2f(o) + h.xy * .9 - f; let d = length(r);
    let tilt = h33(modi(vec3i(i + o, 0), n), seed + 7u) * 2. - 1.;
    if (d < d1) { d2 = d1; d1 = d; facet = dot(r, tilt.xy) + h.z * .7; } else { d2 = min(d2, d); }
  }
  return vec3f(d2 - d1, d1, facet);
}
fn rock(p0: vec2f) -> f32 {
  let p = p0 + vec2f(grad2(p0, 6, 50u), grad2(p0, 6, 51u)) * .018;
  let a = cells(p * vec2f(1., 1.), 5, 60u); let b = cells(p + .31, 13, 61u); let c = cells(p + .17, 37, 62u);
  var h = .46 + a.z * .24 + b.z * .17 + c.z * .085;
  h -= .24 * (1. - smoothstep(0., .07, a.x)) + .10 * (1. - smoothstep(0., .09, b.x));
  var w = .15; var n = 9;
  for (var k = 0u; k < 6u; k++) { h += grad2(p, n, 70u + k) * w; w *= .6; n *= 2; }
  return h;
}
@compute @workgroup_size(8, 8) fn rockBake(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec2f(id.xy) + .5) / 1024.; let e = 1. / 1024.;
  let h = rock(p);
  let g = vec2f(rock(p + vec2f(e, 0.)) - h, rock(p + vec2f(0., e)) - h) * 1024.;
  let tone = .5 + grad2(p, 4, 90u) * .5 + grad2(p, 16, 91u) * .3 + grad2(p, 90, 92u) * .25;
  textureStore(sheetOut, id.xy, vec4f(saturate(h), saturate(g * .03 + .5), saturate(tone)));
}
// Froth drains into round gaps of mixed size. 0 at the middle of a gap, 1 on the films left between them.
fn gaps(p: vec2f, n: i32, seed: u32) -> f32 {
  let q = p * f32(n); let i = vec2i(floor(q)); let f = fract(q); var d = 1.;
  for (var k = 0; k < 25; k++) {
    let o = vec2i(k % 5, k / 5) - 2; let h = h33(modi(vec3i(i + o, 0), n), seed);
    let r = vec2f(o) + h.xy - f; d = min(d, dot(r, r) / pow(.28 + 1.05 * h.z * h.z, 2.));
  }
  return sqrt(d);
}
fn octaves(p: vec2f, n0: i32, count: u32, seed: u32, fall: f32) -> f32 {
  var v = 0.; var w = 1.; var n = n0;
  for (var k = 0u; k < count; k++) { v += grad2(p, n, seed + k) * w; w *= fall; n *= 2; }
  return v;
}
@compute @workgroup_size(8, 8) fn foamBake(@builtin(global_invocation_id) id: vec3u) {
  let p0 = (vec2f(id.xy) + .5) / 1024.;
  let p = p0 + vec2f(grad2(p0, 5, 30u), grad2(p0, 5, 31u)) * .09 + vec2f(grad2(p0, 19, 32u), grad2(p0, 19, 33u)) * .018;
  let b = cells(p + .4, 21, 41u); let c = cells(p + .2, 52, 42u);
  let torn = p0 + vec2f(octaves(p0, 7, 6u, 100u, .58), octaves(p0, 7, 6u, 110u, .58)) * .042;
  let film = min(min(gaps(torn, 9, 120u), .16 + .84 * gaps(torn + .37, 23, 121u)), .34 + .66 * gaps(torn + .11, 61, 122u));
  let web = .5 + octaves(p0, 5, 7u, 130u, .66) * .62 + (film - .62) * .62;
  let froth = .42 + .30 * (1. - c.y) + .25 * grad2(p0, 120, 43u) + .22 * (1. - b.y);
  let patchy = .5 + grad2(p0, 4, 44u) * .55 + grad2(p0, 11, 45u) * .35 + grad2(p0, 27, 46u) * .22 + grad2(p0, 70, 47u) * .14;
  var streak = .5; var w = .5; var n = 8;
  for (var k = 0u; k < 5u; k++) { streak += grad2(vec2f(p0.x, p0.y) + vec2f(grad2(p0, 6, 48u) * .02, 0.), n, 80u + k) * w; w *= .62; n *= 2; }
  textureStore(sheetOut, id.xy, vec4f(saturate(web), saturate(froth), saturate(patchy), saturate(streak)));
}
@compute @workgroup_size(8, 8) fn halve(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy) * 2;
  let c = textureLoad(mipIn, p, 0) + textureLoad(mipIn, p + vec2i(1, 0), 0) + textureLoad(mipIn, p + vec2i(0, 1), 0) + textureLoad(mipIn, p + 1, 0);
  textureStore(mipOut, id.xy, c * .25);
}
