// Every frame: cubic B-spline subdivision of the drape where the wind has carried it.
// `home` and `rest` keep the undisturbed position and normal.
struct Vertex { p: vec3f, front: u32, n: vec3f, back: u32, t: vec3f, rest: u32, home: vec3f, pad: u32 }
struct Sheet { cols: u32, rows: u32, wrap: u32, probes: u32, silk: f32, pad: f32, span: vec2f }
@group(0) @binding(0) var<uniform> sheet: Sheet;
@group(0) @binding(1) var<storage, read> points: array<vec4f>;
@group(0) @binding(2) var<storage, read> probeData: array<u32>;
@group(0) @binding(3) var<storage, read_write> mesh: array<Vertex>;
struct Pose { at: vec2f, turn: vec2f, silk: vec4f, velvet: vec4f }
@group(0) @binding(4) var<uniform> pose: Pose;

// The solver and the baked light work where the figure was draped. Only the finished surface moves to where it stands.
fn spun(v: vec3f) -> vec3f { return vec3f(v.x * pose.turn.x - v.y * pose.turn.y, v.x * pose.turn.y + v.y * pose.turn.x, v.z); }

fn control(c: i32, r: i32) -> vec3f {
  let cols = i32(select((sheet.cols + 1u) / 2u, (sheet.cols - 1u) / 2u, sheet.wrap == 1u));
  let rows = i32((sheet.rows + 1u) / 2u);
  let y = clamp(r, 0, rows - 1);
  var x = c;
  if (sheet.wrap == 1u) { x = (c + cols) % cols; } else { x = clamp(c, 0, cols - 1); }
  let p = points[y * cols + x].xyz;
  if (r != y) { return 2.0 * p - points[(2 * y - r) * cols + x].xyz; }
  if (sheet.wrap == 0u && c != x) { return 2.0 * p - points[y * cols + 2 * x - c].xyz; }
  return p;
}
fn blend(f: f32) -> vec4f {
  let g = 1.0 - f;
  return vec4f(g * g * g, 3.0 * f * f * f - 6.0 * f * f + 4.0, 3.0 * g * g * g - 6.0 * g * g + 4.0, f * f * f) / 6.0;
}
fn slope(f: f32) -> vec4f {
  let g = 1.0 - f;
  return vec4f(-g * g, 3.0 * f * f - 4.0 * f, 4.0 * g - 3.0 * g * g, f * f) * 0.5;
}
fn probe(c: vec2f, side: u32) -> vec4f {
  let cols = select((sheet.cols + 3u) / 4u, (sheet.cols - 1u) / 4u, sheet.wrap == 1u);
  let rows = (sheet.rows + 3u) / 4u;
  let b = vec2u(c); let f = fract(c);
  var sum = vec4f(0.0);
  for (var k = 0u; k < 4u; k++) {
    let o = vec2u(k & 1u, k >> 1u);
    let x = select(min(b.x + o.x, cols - 1u), (b.x + o.x) % cols, sheet.wrap == 1u);
    let y = min(b.y + o.y, rows - 1u);
    let w = select(1.0 - f.x, f.x, o.x == 1u) * select(1.0 - f.y, f.y, o.y == 1u);
    sum += unpack4x8unorm(probeData[sheet.probes + side * cols * rows + y * cols + x]) * w;
  }
  return sum;
}
// Minimal-twist Bishop parallel transport rotating unit vector `srcN` onto `dstN` in SO(3).
fn bishopTransport(v: vec3f, srcN: vec3f, dstN: vec3f) -> vec3f {
  let c = dot(srcN, dstN);
  if (c > 0.9999) { return v; }
  if (c < -0.9999) { return -v; }
  let axis = cross(srcN, dstN);
  let k = 1.0 / (1.0 + c);
  return v * c + cross(axis, v) + axis * (dot(axis, v) * k);
}
// The baked open-sky direction rotates equivariantly via Bishop parallel transport in SE(3).
fn turned(c: vec2f, side: u32, restN: vec3f, curN: vec3f, clear: f32) -> u32 {
  let s = probe(c, side);
  let raw = (s.xyz * 255.0 - 128.0) / 127.0;
  let len = length(raw);
  let d = select(curN, bishopTransport(raw / max(len, 1e-4), restN, curN) * min(len, 1.0), len > 1e-3);
  return pack4x8unorm(vec4f((spun(d / max(1.0, length(d))) * 127.0 + 128.0) / 255.0, mix(s.w, max(s.w, 0.8), clear)));
}
fn place(at: vec2u) {
  if (at.x >= sheet.cols || at.y >= sheet.rows) { return; }
  let i = at.y * sheet.cols + at.x;
  let f = vec2f(at % 2u) * 0.5; let b = vec2i(at / 2u);
  let bu = blend(f.x); let bv = blend(f.y); let su = slope(f.x); let sv = slope(f.y);
  var p = vec3f(0.0); var du = vec3f(0.0); var dv = vec3f(0.0);
  for (var r = 0; r < 4; r++) { for (var c = 0; c < 4; c++) {
    let q = control(b.x + c - 1, b.y + r - 1);
    p += q * bu[c] * bv[r]; du += q * su[c] * bv[r]; dv += q * bu[c] * sv[r];
  } }
  let n = normalize(cross(dv, du));
  // Inset the velvet skirt and shoulder slightly above the plinth hem so the silk sash clears cleanly.
  let inset = select(0.0032 * smoothstep(0.08, 0.35, p.z), 0.0, sheet.silk > 0.5);
  p -= n * inset;
  // Darboux normal curvatures (kappaWarp along dv, kappaWeft along du) in the local SE(3) frame.
  let pU0 = control(b.x - 1, b.y); let pU1 = control(b.x, b.y); let pU2 = control(b.x + 1, b.y);
  let pV0 = control(b.x, b.y - 1); let pV2 = control(b.x, b.y + 1);
  let d2u = pU2 - 2.0 * pU1 + pU0;
  let d2v = pV2 - 2.0 * pV1_safe(pU1) + pV0;
  let eU = max(dot(du, du), 1e-5);
  let eV = max(dot(dv, dv), 1e-5);
  let kappaWeft = clamp(dot(d2u, n) / eU, -24.0, 24.0);
  let kappaWarp = clamp(dot(d2v, n) / eV, -24.0, 24.0);
  let clear = points[min(u32(b.y), (sheet.rows - 1u) / 2u) * select((sheet.cols + 1u) / 2u, (sheet.cols - 1u) / 2u, sheet.wrap == 1u) + u32(b.x) % select((sheet.cols + 1u) / 2u, (sheet.cols - 1u) / 2u, sheet.wrap == 1u)].w * sheet.silk;
  let restN = normalize(unpack4x8snorm(mesh[i].rest).xyz + vec3f(0.0, 0.0, 1e-5));
  let tLocal = normalize(dv - n * dot(dv, n));
  mesh[i].p = spun(p) + vec3f(pose.at, 0.0); mesh[i].n = spun(n); mesh[i].t = spun(tLocal);
  mesh[i].pad = pack2x16float(vec2f(kappaWarp, kappaWeft));
  mesh[i].front = turned(vec2f(at) * 0.25, 0u, restN, n, clear);
  mesh[i].back = turned(vec2f(at) * 0.25, u32(sheet.silk), restN, select(n, -n, sheet.silk > 0.5), clear);
}
fn pV1_safe(v: vec3f) -> vec3f { return v; }
@compute @workgroup_size(8, 8) fn every(@builtin(global_invocation_id) g: vec3u) { place(g.xy); }
// Distant views draw only every other row and column.
@compute @workgroup_size(8, 8) fn sparse(@builtin(global_invocation_id) g: vec3u) { place(g.xy * 2u); }
// Runs once, on the undisturbed drape.
@compute @workgroup_size(8, 8) fn settle(@builtin(global_invocation_id) g: vec3u) {
  if (g.x >= sheet.cols || g.y >= sheet.rows) { return; }
  let i = g.y * sheet.cols + g.x;
  mesh[i].home = mesh[i].p;
  mesh[i].rest = pack4x8snorm(vec4f(mesh[i].n, 0.0));
}
