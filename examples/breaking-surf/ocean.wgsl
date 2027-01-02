// Tessendorf ocean: three cascades of a 256-point inverse FFT, recomputed from absolute time each frame.
struct Tide { time: f32, chop: f32 }
@group(0) @binding(0) var<uniform> tide: Tide;
@group(0) @binding(1) var<storage, read> seed: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> field: array<array<vec4f, 2>>;
@group(0) @binding(3) var dispOut: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(4) var slopeOut: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(5) var mipIn: texture_2d_array<f32>;
@group(0) @binding(6) var mipOut: texture_storage_2d_array<rgba16float, write>;

const N = 256u;
const PATCHES = array<f32, 3>(640., 78., 13.);
fn cmul(a: vec2f, b: vec2f) -> vec2f { return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
fn pair(a: vec2f, b: vec2f) -> vec2f { return vec2f(a.x - b.y, a.y + b.x); }
fn times_i(a: vec2f) -> vec2f { return vec2f(-a.y, a.x); }

@compute @workgroup_size(8, 8) fn evolve(@builtin(global_invocation_id) id: vec3u) {
  let n = vec2i(id.xy); let L = PATCHES[id.z];
  let k = vec2f(select(n, n - 256, n >= vec2i(128))) * 6.2831853 / L;
  let m = max(length(k), 1e-5);
  let at = id.z * N * N + id.y * N + id.x;
  let h0 = seed[at];
  let w = sqrt(9.81 * m * (1. + m * m * 7.4e-5)) * tide.time;
  let e = vec2f(cos(w), sin(w));
  let h = cmul(h0.xy, e) + cmul(h0.zw, vec2f(e.x, -e.y));
  let ih = times_i(h);
  field[at][0] = vec4f(pair(ih * k.x / m, ih * k.y / m), pair(h, -h * k.x * k.y / m));
  field[at][1] = vec4f(pair(ih * k.x, ih * k.y), pair(-h * k.x * k.x / m, -h * k.y * k.y / m));
}

var<workgroup> line: array<array<vec4f, 2>, 256>;
fn flip(i: u32) -> u32 { return reverseBits(i) >> 24u; }
fn butterfly(lane: u32) {
  for (var span = 1u; span < N; span <<= 1u) {
    workgroupBarrier();
    let j = lane & (span - 1u);
    let a = ((lane & ~(span - 1u)) << 1u) + j; let b = a + span;
    let t = PI_ * f32(j) / f32(span);
    let w = vec2f(cos(t), sin(t));
    for (var c = 0u; c < 2u; c++) {
      let u = line[a][c]; let r = line[b][c];
      let v = vec4f(cmul(r.xy, w), cmul(r.zw, w));
      line[a][c] = u + v; line[b][c] = u - v;
    }
  }
  workgroupBarrier();
}
const PI_ = 3.14159265;
@compute @workgroup_size(128) fn rows(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) g: vec3u) {
  let base = g.z * N * N + g.y * N;
  for (var k = 0u; k < 2u; k++) { let i = lane * 2u + k; line[flip(i)] = field[base + i]; }
  butterfly(lane);
  for (var k = 0u; k < 2u; k++) { let i = lane * 2u + k; field[base + i] = line[i]; }
}
@compute @workgroup_size(128) fn columns(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) g: vec3u) {
  let base = g.z * N * N + g.y;
  for (var k = 0u; k < 2u; k++) { let i = lane * 2u + k; line[flip(i)] = field[base + i * N]; }
  butterfly(lane);
  for (var k = 0u; k < 2u; k++) { let i = lane * 2u + k; field[base + i * N] = line[i]; }
}
@compute @workgroup_size(8, 8) fn assemble(@builtin(global_invocation_id) id: vec3u) {
  let v = field[id.z * N * N + id.y * N + id.x]; let c = tide.chop;
  textureStore(dispOut, id.xy, id.z, vec4f(v[0].x * c, v[0].z, v[0].y * c, 0.));
  let s = v[1].xy / max(vec2f(.35), 1. + c * v[1].zw);
  textureStore(slopeOut, id.xy, id.z, vec4f(s, dot(s, s), c * (v[1].z + v[1].w)));
}
@compute @workgroup_size(8, 8) fn halve(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy) * 2; let l = id.z;
  let c = textureLoad(mipIn, p, l, 0) + textureLoad(mipIn, p + vec2i(1, 0), l, 0) + textureLoad(mipIn, p + vec2i(0, 1), l, 0) + textureLoad(mipIn, p + 1, l, 0);
  textureStore(mipOut, id.xy, l, c * .25);
}
