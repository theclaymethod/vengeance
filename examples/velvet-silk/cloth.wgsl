struct Scene {
  view: mat4x4f, keyView: mat4x4f, rimView: mat4x4f, unproject: mat4x4f,
  eye: vec4f, key: vec4f, keyColor: vec4f, rim: vec4f, rimColor: vec4f, fill: vec4f, fillColor: vec4f,
  // `sheen` lifts the rim lamp on velvet alone. One outside the bullet-time shot.
  size: vec2f, pile: f32, network: f32, layers: f32, sheen: f32,
}
// `home` and `rest` keep the undisturbed position and normal.
struct Vertex { p: vec3f, front: u32, n: vec3f, back: u32, t: vec3f, rest: u32, home: vec3f, pad: u32 }
struct Sheet { cols: u32, rows: u32, wrap: u32, probes: u32, silk: f32, pad: f32, span: vec2f }
struct Glow { key: vec4f, rest: vec4f }

@group(0) @binding(0) var<uniform> scene: Scene;
// @group(0) @binding(1) `weights` & `W(i)` injected by app.js (f16 uniform pairs or f32 fallback).
@group(0) @binding(2) var keyMap: texture_depth_2d;
@group(0) @binding(3) var rimMap: texture_depth_2d;
@group(0) @binding(4) var compare: sampler_comparison;
@group(0) @binding(5) var grain: texture_3d<f32>;
@group(0) @binding(6) var tile: sampler;
@group(0) @binding(7) var<storage, read> bounceLight: array<f32>;
@group(0) @binding(8) var ground: texture_2d<f32>;
@group(0) @binding(9) var linear: sampler;
@group(0) @binding(10) var mirrorMap: texture_2d<f32>;
// Where a figure stands and what it is dyed. The first figure stands at the origin, undyed.
struct Pose { at: vec2f, turn: vec2f, silk: vec4f, velvet: vec4f }
@group(0) @binding(11) var<uniform> pose: Pose;
@group(1) @binding(0) var<uniform> sheet: Sheet;
@group(1) @binding(1) var<storage, read> mesh: array<Vertex>;
@group(1) @binding(2) var<storage, read> glow: array<Glow>;

const PI = 3.14159265;
const PLINTH = vec2f(0.86, 0.16);

// ---- Fibre scattering in SE(3) local frame (native f16 when shader-f16 is enabled, f32 fallback). ----

fn bend(x: WVec4) -> WVec4 { return WScalar(0.5) * (x + sqrt(x * x + WScalar(1.0))); }

// Keep in step with features() in train.py. Swapping l and v changes nothing.
fn scattered(l: vec3f, v: vec3f, silk: bool) -> vec3f {
  let s = l + v;
  let h = s / max(length(s), 1e-4);
  let x0 = WVec4(vec4f(s.z - 1.0, l.z * v.z, h.x, h.y * h.y));
  let x1 = WVec4(vec4f(h.z, dot(l, v), l.x * v.x, l.y * v.y));
  let x2 = WVec4(vec4f(s.x, abs(l.x - v.x), 0.3 / (s.z + 0.15), 0.1 / (l.z * v.z + 0.08)));
  var at = select(0u, 253u, silk);
  var a: array<WVec4, 6>;
  for (var g = 0u; g < 6u; g++) {
    let k = at + 6u + g * 12u;
    var z = W(at + g);
    z += W(k) * x0.x + W(k + 1u) * x0.y + W(k + 2u) * x0.z + W(k + 3u) * x0.w;
    z += W(k + 4u) * x1.x + W(k + 5u) * x1.y + W(k + 6u) * x1.z + W(k + 7u) * x1.w;
    z += W(k + 8u) * x2.x + W(k + 9u) * x2.y + W(k + 10u) * x2.z + W(k + 11u) * x2.w;
    a[g] = bend(z);
  }
  at += 78u;
  var b: array<WVec4, 6>;
  for (var g = 0u; g < 6u; g++) {
    var z = W(at + g);
    for (var i = 0u; i < 6u; i++) {
      let k = at + 6u + g * 24u + i * 4u;
      let v0 = a[i];
      z += W(k) * v0.x + W(k + 1u) * v0.y + W(k + 2u) * v0.z + W(k + 3u) * v0.w;
    }
    b[g] = bend(z);
  }
  at += 150u;
  var z = W(at);
  for (var i = 0u; i < 6u; i++) {
    let k = at + 1u + i * 4u;
    let v0 = b[i];
    z += W(k) * v0.x + W(k + 1u) * v0.y + W(k + 2u) * v0.z + W(k + 3u) * v0.w;
  }
  return exp(vec3f(z.xyz) - 3.0) * l.z;
}

struct Flakes { d: vec3f, xz: f32 }
fn area(w: vec3f, s: Flakes) -> f32 { return sqrt(max(dot(w * w, s.d) + 2.0 * w.x * w.z * s.xz, 1e-6)); }
fn density(h: vec3f, s: Flakes) -> f32 {
  let minor = s.d.x * s.d.z - s.xz * s.xz;
  let q = (h.x * h.x * s.d.z - 2.0 * h.x * h.z * s.xz + h.z * h.z * s.d.x) / minor + h.y * h.y / s.d.y;
  return 1.0 / (PI * sqrt(minor * s.d.y) * q * q);
}
fn finish(tint: vec3f, c: f32, amount: f32) -> vec3f {
  let phase = 4.0 * PI * 1.42 * 310.0 * sqrt(1.0 - (1.0 - c * c) / 2.0164) / vec3f(640.0, 545.0, 455.0);
  return tint * (1.0 + amount * 0.38 * cos(phase));
}
fn fibre(axis: vec2f, along: f32) -> Flakes {
  let a = normalize(axis);
  let k = along * along - 1.0;
  return Flakes(vec3f(1.0 + k * a.x * a.x, 1.0, 1.0 + k * a.y * a.y), k * a.x * a.y);
}
// The sharp first bounce in closed form. `blur` widens flakes for light size and unresolved folds.
fn glint(l: vec3f, v: vec3f, silk: bool, blur: f32) -> vec3f {
  var a: Flakes; var b: Flakes;
  var share = 0.94; var depth = 2.6;
  var specA = vec3f(0.490, 0.480, 0.520); var specB = vec3f(0.150, 0.148, 0.170);
  if (silk) {
    a = Flakes(vec3f(0.0289, 0.1936, 1.0), 0.0); b = Flakes(vec3f(0.25, 0.0484, 1.0), 0.0);
    share = 0.76; depth = 7.0;
    specA = vec3f(0.42, 0.098, 0.070); specB = vec3f(0.28, 0.070, 0.135);
  } else {
    a = fibre(vec2f(0.27, 1.0), 0.15); b = fibre(vec2f(0.75, 1.0), 0.45);
  }
  a.d += blur; b.d += blur;
  let h = normalize(l + v);
  let c = dot(h, v);
  let film = select(0.0, 1.0, silk);
  let si = area(l, a) * share + area(l, b) * (1.0 - share);
  let so = area(v, a) * share + area(v, b) * (1.0 - share);
  let flake = share * density(h, a) * finish(specA, c, film) + (1.0 - share) * density(h, b) * finish(specB, c, film);
  return flake * 0.25 * l.z * (1.0 - exp(-depth * (si / l.z + so / v.z))) / (si * v.z + so * l.z);
}
// Charlie-style grazing microfiber sheen + deep matte light-absorbing core for velvet.
fn velvetSheen(l: vec3f, v: vec3f, blur: f32) -> vec3f {
  let h = normalize(l + v);
  let nh = saturate(h.z);
  let sin2h = max(1.0 - nh * nh, 0.0078125);
  let alpha = clamp(0.46 + blur * 1.5, 0.36, 0.88);
  let invR = 1.0 / alpha;
  let dCharlie = (2.0 + invR) * pow(sin2h, 0.5 * invR) / (2.0 * PI);
  let grazeV = pow(1.0 - saturate(v.z), 2.15);
  let grazeL = pow(1.0 - saturate(l.z), 1.35);
  let vis = 1.0 / max(4.0 * (l.z + v.z - l.z * v.z), 0.35);
  let sheen = dCharlie * vis * l.z * (0.10 + 0.90 * grazeV) * (0.32 + 0.68 * grazeL);
  let matte = vec3f(0.011, 0.011, 0.013) * l.z / PI;
  let sheenTint = vec3f(0.18, 0.185, 0.215);
  return matte + sheenTint * sheen;
}
fn cloth(l: vec3f, v: vec3f, silk: bool, blur: f32) -> vec3f {
  if (!silk) {
    var c = velvetSheen(l, v, blur);
    if (scene.network > 0.0) {
      let graze = 0.20 + 0.80 * pow(1.0 - saturate(v.z), 1.75);
      c += scattered(l, v, false) * scene.network * 0.24 * graze;
    }
    return c;
  }
  var c = glint(l, v, true, blur);
  if (scene.network > 0.0) { c += scattered(l, v, true) * scene.network; }
  return c;
}

// ---- Light ----

fn lamp(at: vec4f, colour: vec3f, p: vec3f) -> vec3f {
  let d = at.xyz - p;
  return colour * at.w * at.w / dot(d, d);
}
override NEAR_TAPS: u32 = 16u;
override LIT_TAPS: u32 = 20u;
// Turns the blocker search per pixel, so its edge dissolves instead of stepping.
var<private> spin: f32;
fn dither(pixel: vec2f) -> f32 { return 2.0 * PI * fract(52.9829189 * fract(dot(floor(pixel), vec2f(0.06711056, 0.00583715)))); }
fn spiral(i: u32, n: f32, turn: f32) -> vec2f {
  let a = f32(i) * 2.39996323 + turn;
  return vec2f(cos(a), sin(a)) * sqrt((f32(i) + 0.5) / n);
}
fn shade(map: texture_depth_2d, view: mat4x4f, p: vec3f, n: vec3f, l: vec3f, soft: f32) -> f32 {
  let q = view * vec4f(p + n * (0.004 + 0.008 * (1.0 - saturate(dot(n, l)))), 1.0);
  let c = q.xyz / q.w;
  let uv = c.xy * vec2f(0.5, -0.5) + 0.5;
  // Nothing past the reach of the map is in its shade.
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || c.z >= 1.0) { return 1.0; }
  let wide = f32(textureDimensions(map).x);
  var near = 0.0; var hits = 0.0;
  for (var i = 0u; i < NEAR_TAPS; i++) {
    let at = uv + spiral(i, f32(NEAR_TAPS), spin) * soft * 0.020;
    let blocked = 1.0 - textureSampleCompareLevel(map, compare, at, c.z - 0.0002);
    near += min(textureLoad(map, vec2i(at * wide), 0), c.z) * blocked;
    hits += blocked;
  }
  if (hits < 0.001) { return 1.0; }
  let gap = clamp((c.z - near / hits) * 60.0, 0.06, 1.9);
  var lit = 0.0;
  for (var i = 0u; i < LIT_TAPS; i++) {
    lit += textureSampleCompareLevel(map, compare, uv + spiral(i, f32(LIT_TAPS), spin) * gap * soft * 0.013, c.z - 0.0001);
  }
  // Let long shadows dissolve before the edge of the map.
  let rim = max(abs(c.x), abs(c.y));
  // Ease in from the first blocker, so a moving fold never pops into shade.
  return mix(1.0, lit / f32(LIT_TAPS), saturate(hits) * (1.0 - smoothstep(0.72, 0.98, rim)));
}
fn rimShade(p: vec3f, n: vec3f) -> f32 {
  let d = normalize(scene.rim.xyz - p);
  if (dot(n, d) <= -0.22) { return 0.0; }
  return shade(rimMap, scene.rimView, p, n, d, 1.0);
}
// Multisample edges average in a display-like range. film.wgsl undoes this.
fn squash(c: vec3f) -> vec4f { return vec4f(3.0 * c / (1.0 + 3.0 * max(c.r, max(c.g, c.b))), 1.0); }

// ---- Cloth ----

fn spun(v: vec2f, turn: vec2f) -> vec2f { return vec2f(v.x * turn.x - v.y * turn.y, v.x * turn.y + v.y * turn.x); }
// Silk is redyed from the strength of its crimson, so folds and highlights keep their shape.
fn dyed(c: vec3f, silk: bool) -> vec3f {
  if (silk) { return mix(c, c.r * pose.silk.rgb, pose.silk.w); }
  return c * pose.velvet.rgb;
}

struct Drape {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(perspective, centroid) p: vec3f, @location(1) @interpolate(perspective, centroid) n: vec3f,
  @location(2) @interpolate(perspective, centroid) t: vec3f, @location(3) uv: vec2f,
  @location(4) @interpolate(perspective, centroid) front: vec4f, @location(5) @interpolate(perspective, centroid) back: vec4f, @location(6) @interpolate(perspective, centroid) bounce: vec2f,
  @location(7) @interpolate(perspective, centroid) home: vec3f,
  // How fast the normal turns, per metre of cloth, plus SE(3) Darboux curvatures (warp, weft).
  @location(8) curl: f32,
  @location(9) darboux: vec2f,
}
fn sky(bits: u32) -> vec4f { let c = unpack4x8unorm(bits); return vec4f((c.xyz * 255.0 - 128.0) / 127.0, c.w); }
fn bounced(i: u32, side: u32) -> f32 {
  let cols = select((sheet.cols + 3u) / 4u, (sheet.cols - 1u) / 4u, sheet.wrap == 1u);
  let rows = (sheet.rows + 3u) / 4u;
  let c = vec2f(vec2u(i % sheet.cols, i / sheet.cols)) * 0.25;
  let b = vec2u(c); let f = fract(c);
  let x = vec2u(b.x, b.x + 1u);
  let u = select(min(x, vec2u(cols - 1u)), x % cols, sheet.wrap == 1u);
  let v = min(vec2u(b.y, b.y + 1u), vec2u(rows - 1u)) * cols;
  let at = sheet.probes + side * cols * rows;
  return mix(mix(bounceLight[at + v.x + u.x], bounceLight[at + v.x + u.y], f.x), mix(bounceLight[at + v.y + u.x], bounceLight[at + v.y + u.y], f.x), f.y);
}
fn turning(a: Vertex, b: Vertex) -> f32 { return length(b.n - a.n) / max(length(b.p - a.p), 0.002); }
@vertex fn drape(@builtin(vertex_index) i: u32) -> Drape {
  let m = mesh[i];
  var o: Drape;
  o.clip = scene.view * vec4f(m.p, 1.0);
  o.p = m.p; o.n = m.n; o.t = m.t; o.home = m.home;
  o.uv = vec2f(vec2u(i % sheet.cols, i / sheet.cols)) * sheet.span;
  o.front = sky(m.front); o.back = sky(m.back);
  o.bounce = vec2f(bounced(i, 0u), bounced(i, u32(sheet.silk)));
  // Two knots away, because distant views only move every other one.
  let along = select(i - 2u, i + 2u, i % sheet.cols + 2u < sheet.cols);
  let down = select(i - 2u * sheet.cols, i + 2u * sheet.cols, i / sheet.cols + 2u < sheet.rows);
  o.curl = max(turning(m, mesh[along]), turning(m, mesh[down]));
  o.darboux = unpack2x16float(m.pad);
  return o;
}
struct Lit { key: vec3f, rest: vec3f }
fn light(p: vec3f, f: mat3x3f, v: vec3f, silk: bool, blur: f32, open: vec4f, red: f32, rimmed: f32) -> Lit {
  let view = vec3f(dot(v, f[0]), dot(v, f[1]), max(dot(v, f[2]), 0.03));
  let exposure = select(0.95, 0.72, silk);
  var out: Lit;
  for (var k = 0; k < 3; k++) {
    var at = scene.key; var colour = scene.keyColor.rgb; var spread = 0.006;
    if (k == 1) { at = scene.rim; colour = scene.rimColor.rgb; spread = 0.01; }
    if (k == 2) { at = scene.fill; colour = scene.fillColor.rgb; spread = select(0.02, 0.14, silk); }
    let d = normalize(at.xyz - p);
    let wrap = select(0.0, select(0.06, 0.26, k == 1), !silk && (k == 0 || k == 1));
    let z = (dot(d, f[2]) + wrap) / (1.0 + wrap);
    if (z <= 0.0) { continue; }
    let l = normalize(vec3f(dot(d, f[0]), dot(d, f[1]), max(z, 0.02)));
    var c = cloth(l, normalize(view), silk, select(min(blur, 0.03), blur, silk) + spread) * lamp(at, colour, p) * smoothstep(0.0, select(0.06, select(0.22, 0.12, !silk), k == 1), z);
    if (k == 0) { out.key = c; continue; }
    if (k == 1) { c *= rimmed * select(scene.sheen, 1.0, silk); }
    if (k == 2) { c *= open.w * open.w * (0.35 + 0.65 * saturate(dot(open.xyz, d))); }
    out.rest += c;
  }
  if (!silk) {
    let rimDir = normalize(scene.rim.xyz - p);
    let rimGraze = pow(1.0 - view.z, 2.5);
    let rimWrap = smoothstep(-0.22, 0.55, dot(f[2], rimDir));
    out.rest += lamp(scene.rim, scene.rimColor.rgb, p) * rimmed * scene.sheen * rimGraze * rimWrap * 0.085;
  }
  let silkTint = vec3f(0.34, 0.0070, 0.010);
  let e = lamp(scene.key, scene.keyColor.rgb, p) * red;
  let facing = 1.0 - view.z;
  let soak = select(vec3f(0.030) + 0.10 * facing * facing * facing, silkTint * 1.5, silk);
  out.rest += e * silkTint * soak / PI * scene.network;
  out.key = min(out.key * exposure, vec3f(select(1.6, 6.0, silk)));
  out.rest = min(out.rest * exposure, vec3f(select(1.6, 6.0, silk)));
  return out;
}
// SE(3) Bishop/Darboux local tangent-binormal-normal frame.
// Orthonormal (T, B, N) triad that rotates equivariantly with cloth folds and applies
// principal-curvature Darboux alignment for anisotropic silk sheen and bending residuals.
fn frame(n: vec3f, t: vec3f) -> mat3x3f {
  let proj = t - n * dot(n, t);
  let len2 = dot(proj, proj);
  let fallback = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.x) > 0.9);
  let x = select(normalize(cross(n, fallback)), proj * inverseSqrt(len2), len2 > 1e-8);
  return mat3x3f(x, cross(n, x), n);
}
fn darbouxFrame(n: vec3f, t: vec3f, kappa: vec2f) -> mat3x3f {
  let f = frame(n, t);
  // Geodesic torsion twist proportional to anisotropic bend difference (kappaWarp - kappaWeft).
  let twist = clamp((kappa.x - kappa.y) * 0.018, -0.22, 0.22);
  let ct = cos(twist); let st = sin(twist);
  let T = f[0] * ct + f[1] * st;
  let B = -f[0] * st + f[1] * ct;
  // Subtle micro-ridge tilt along principal bend for rotation-equivariant fold sheen.
  let bendTilt = clamp(kappa * 0.008, vec2f(-0.14), vec2f(0.14));
  let N = normalize(f[2] + T * bendTilt.x + B * bendTilt.y);
  let To = normalize(T - N * dot(N, T));
  return mat3x3f(To, cross(N, To), N);
}
fn blurOf(n: vec3f) -> f32 {
  let a = dpdx(n); let b = dpdy(n);
  return min(0.6 * (dot(a, a) + dot(b, b)), 0.35);
}

// One point of a five-end satin: each warp yarn floats over four picks, then dips under one.
// `tilt` is (along the warp, across it).
struct Weave { tilt: vec2f, gap: f32, weft: f32 }
fn satin(yarn: vec2f) -> Weave {
  let cell = floor(yarn); let at = fract(yarn) - 0.5;
  let pick = (cell.y + cell.x * 2.0) - 5.0 * floor((cell.y + cell.x * 2.0) / 5.0);
  let weft = pick < 0.5;
  let run = select((pick - 1.0 + at.y + 0.5) / 4.0 - 0.5, at.x, weft);
  let round = select(at.x, at.y, weft);
  // The floats lie nearly flat and hide most of each binding point, so the face reads as satin rather than beads.
  let tilt = select(vec2f(run * run * run * 2.0, round * 0.75), vec2f(round * 0.45, run * 0.35), weft);
  return Weave(tilt, (1.0 - 1.5 * round * round) * (1.0 - 0.3 * pow(abs(run) * 2.0, 6.0)) * select(1.0, 0.9, weft), select(0.0, 1.0, weft));
}
// Linear noise with one texel per `cell`, faded out before a pixel can step over a texel.
fn thread(at: vec2f, cell: vec2f, layer: f32, wide: vec2f) -> f32 {
  let w = wide / cell;
  return (textureSampleLevel(grain, tile, vec3f(at / (cell * 64.0), layer), 0.0).r - 0.5) * (1.0 - smoothstep(0.15, 0.55, max(w.x, w.y)));
}

@fragment fn silk(o: Drape, @builtin(front_facing) outside: bool) -> @location(0) vec4f {
  let v = normalize(scene.eye.xyz - o.p);
  var n = normalize(o.n);
  // Folds finer than a pixel widen the highlight instead of sparkling across it.
  let foot = o.curl * max(length(dpdx(o.p)), length(dpdy(o.p)));
  var blur = blurOf(n) + min(0.3 * foot * foot, 0.25);
  let outer = outside;
  n = select(-n, n, outer);
  let open = select(o.back, o.front, outer);
  let red = select(o.bounce.y, o.bounce.x, outer);
  let yarn = o.uv * vec2f(760.0, 3660.0);
  let across = dpdx(yarn); let down = dpdy(yarn);
  let wide = abs(across) + abs(down);
  let close = 1.0 - smoothstep(0.12, 0.38, max(wide.x, wide.y));
  // Dither only resolved yarns. A different shadow kernel on every distant
  // pixel makes a thin fold look stippled as the camera moves.
  spin = dither(o.clip.xy) * (0.2 * close);
  // Warp ends differ in thickness, picks in tension, and the reed gathers warp into faint bands that still read from a few metres.
  let slub = thread(yarn, vec2f(1.0, 128.0), 0.37, wide);
  let barre = thread(yarn, vec2f(96.0, 1.0), 0.19, wide);
  let reed = thread(yarn, vec2f(7.0, 350.0), 0.53, wide);
  let streak = thread(yarn, vec2f(14.0, 1500.0), 0.71, wide);
  let darbouxSign = select(-1.0, 1.0, outer);
  let kappa = o.darboux * darbouxSign;
  var f = darbouxFrame(n, o.t, kappa);
  // Irregular yarns calm down where the key only skims, or a fold's terminator breaks into blotches.
  let lean = mix(0.2, 1.0, smoothstep(0.1, 0.6, abs(dot(n, normalize(scene.key.xyz - o.p)))));
  f = frame(normalize(f[2] + (f[1] * (slub * 0.16 + reed * 0.09 + streak * 0.05) + f[0] * (barre * 0.05 + streak * 0.02)) * lean), f[0]);
  // SE(3) curvature-coupled silk anisotropy: convex fold crests sharpen satin sheen; concave troughs deepen crimson absorption.
  let foldBend = clamp(kappa.x + kappa.y, -12.0, 12.0) / 12.0;
  let foldSheen = 1.0 + 0.14 * foldBend;
  var gap = (1.0 + 0.14 * slub + 0.03 * barre + 0.07 * reed) * foldSheen;
  // Thicker, looser yarns scatter wider, and so does a weave too fine to draw.
  blur = max(blur + 0.018 * slub + 0.012 * reed + 0.003 * (1.0 - close) - 0.004 * max(foldBend, 0.0), 0.0);
  if (close > 0.0) {
    // Four taps across the pixel, so a yarn's edge never falls between samples.
    var tilt = vec2f(0.0); var body = 0.0; var weft = 0.0;
    const TAPS = array<vec2f, 4>(vec2f(-0.375, -0.125), vec2f(0.125, -0.375), vec2f(0.375, 0.125), vec2f(-0.125, 0.375));
    for (var k = 0; k < 4; k++) {
      let w = satin(yarn + across * TAPS[k].x + down * TAPS[k].y);
      tilt += 0.25 * w.tilt; body += 0.25 * w.gap; weft += 0.25 * w.weft;
    }
    f = frame(normalize(f[2] + (f[0] * tilt.x + f[1] * tilt.y) * close * lean), normalize(mix(f[0], f[1], 0.15 * weft * close)));
    let twist = textureSampleLevel(grain, tile, vec3f(yarn.x * 0.35 + yarn.y * 0.05, yarn.y * 0.02, floor(yarn.x) * 0.13), 0.0).b;
    gap *= mix(1.0, body * (0.78 + 0.44 * twist) * 1.03, close);
  }
  let d = normalize(scene.key.xyz - o.p);
  var s = 0.0;
  if (dot(f[2], d) > 0.0) { s = shade(keyMap, scene.keyView, o.p, n, d, 1.0); }
  let lit = light(o.p, f, v, true, blur, open, red, rimShade(o.p, n));
  return squash(dyed((lit.key * s + lit.rest * mix(1.0, open.w, 0.35)) * gap, true));
}

fn nap(p: vec3f) -> vec3f {
  return textureSampleLevel(grain, tile, p * 0.085, 0.0).rgb + 0.5 * textureSampleLevel(grain, tile, p * 0.23, 0.0).rgb - 0.75;
}
fn leaned(n: vec3f, t: vec3f, lean: vec2f) -> mat3x3f {
  let f = frame(n, t);
  return frame(normalize(n + f[0] * lean.x + f[1] * lean.y), t);
}
fn velvetFrame(n: vec3f, t: vec3f, p: vec3f) -> mat3x3f {
  // Crushed patches a few centimetres across, drawn out down the fall of the gown.
  let crush = textureSampleLevel(grain, tile, p * vec3f(1.1, 1.1, 0.42), 0.0).rg - 0.5;
  return leaned(n, t, nap(p).xy * 0.20 + crush * vec2f(0.42, 0.30));
}
// Tufts about 3 mm across: a random lean at each point of the drape, gone before it is finer than the pixels.
fn tufts(home: vec3f, texels: f32) -> vec3f {
  return (textureSampleLevel(grain, tile, home * 5.2, 0.0).rgb - 0.5) * (1.0 - smoothstep(0.45, 1.1, texels));
}
@fragment fn velvet(o: Drape, @builtin(front_facing) outside: bool) -> @location(0) vec4f {
  spin = dither(o.clip.xy);
  let v = normalize(scene.eye.xyz - o.p);
  var n = normalize(o.n);
  let blur = blurOf(n);
  let inside = !outside;
  if (inside) { n = -n; }
  var f = velvetFrame(n, o.t, o.home);
  let tuft = tufts(o.home, max(length(dpdx(o.home)), length(dpdy(o.home))) * 333.0);
  // Evaluate velvet nap & fold-bend residual in the SE(3) Darboux local frame.
  let velvetBend = clamp(o.darboux * 0.005, vec2f(-0.08), vec2f(0.08));
  f = frame(normalize(f[2] + f[0] * (tuft.x * 0.22 + velvetBend.x) + f[1] * (tuft.y * 0.22 + velvetBend.y)), f[0]);
  let d = normalize(scene.key.xyz - o.p);
  let s = shade(keyMap, scene.keyView, o.p, n, d, 1.0);
  let open = select(o.front, vec4f(n, 0.12), inside);
  let lit = light(o.p, f, v, false, blur, open, select(o.bounce.x, 0.0, inside), rimShade(o.p, n));
  return squash(dyed((lit.key * s + lit.rest) * mix(1.0, 0.45, scene.pile) * select(1.0, 0.25, inside), false));
}

struct Pile {
  @builtin(position) clip: vec4f,
  @location(0) root: vec3f, @location(1) height: f32, @location(2) @interpolate(perspective, centroid) key: vec3f, @location(3) @interpolate(perspective, centroid) rest: vec3f,
  @location(4) @interpolate(perspective, centroid) p: vec3f, @location(5) @interpolate(perspective, centroid) n: vec3f, @location(6) @interpolate(perspective, centroid) edge: f32,
}
const PILE = 0.0014;
@vertex fn pile(@builtin(vertex_index) i: u32, @builtin(instance_index) layer: u32) -> Pile {
  let m = mesh[i]; let g = glow[i];
  let h = (f32(layer) + 1.0) / scene.layers;
  let f = leaned(m.n, m.t, nap(m.home).xy * 0.20);
  let p = m.p + (f[2] * h + f[0] * 0.42 * h * h) * PILE + m.n * 0.0004;
  var o: Pile;
  o.clip = scene.view * vec4f(p, 1.0);
  o.root = m.home; o.height = h; o.key = g.key.rgb; o.rest = g.rest.rgb; o.p = p; o.n = m.n;
  o.edge = dot(normalize(scene.eye.xyz - p), m.n);
  return o;
}
@fragment fn strand(o: Pile) -> @location(0) vec4f {
  let q = o.root * 40.0;
  let wide = sqrt(length(dpdx(q)) * length(dpdy(q))) * 90.0;
  let a = textureSample(grain, tile, q);
  let b = textureSample(grain, tile, q * 1.83 + 0.31);
  let far = mix(0.35, 1.0, smoothstep(0.7, 2.6, wide));
  let seed = a.r * 0.62 + b.g * 0.38;
  let bar = 0.44 + 0.26 * o.height;
  let crisp = smoothstep(bar - 0.07, bar + 0.09 + 0.03 * wide, seed);
  let thin = 0.34 * (1.0 - o.height) * (1.0 - o.height) + 0.035;
  let mean = 1.0 - pow(1.0 - thin, 12.0 / scene.layers);
  let cover = mix(crisp * 0.92, mean, max(far, 0.65)) * smoothstep(-0.35, 0.05, o.edge);
  if (cover < 0.004) { discard; }
  let d = normalize(scene.key.xyz - o.p);
  var s = 0.0;
  if (o.key.r + o.key.b > 0.0005) {
    let c = scene.keyView * vec4f(o.p + o.n * 0.006, 1.0);
    let w = c.xyz / c.w; let uv = w.xy * vec2f(0.5, -0.5) + 0.5;
    for (var k = 0u; k < 4u; k++) { s += 0.25 * textureSampleCompareLevel(keyMap, compare, uv + spiral(k, 4.0, 0.0) * 0.0016, w.z - 0.0002); }
  }
  let depth = mix(0.55 + 0.75 * o.height * o.height, 0.65 + 0.6 * o.height, far);
  let tone = mix(0.85 + 0.3 * b.b, 1.0, far);
  // Tufts leaning into the lamp catch it, most where the pile is seen side on.
  let tuft = tufts(o.root, wide * 0.15);
  let graze = 1.0 - saturate(o.edge);
  let catching = 1.0 + dot(tuft, d) * (0.3 + 0.6 * graze * graze);
  let c = squash(max(o.key * s + o.rest, vec3f(0.0)) * depth * tone * max(catching, 0.15));
  return vec4f(c.rgb * cover, cover);
}

// ---- Neckline ----

// The gown ends in a ring at the neck. A rolled velvet binding covers the cut, and a domed cap closes the form.
const NECK = 224u;
struct Rim { at: u32, centre: vec3f, out: vec3f, reach: f32 }
fn rimAt(k: u32) -> Rim {
  let at = (k % NECK) * ((sheet.cols - 1u) / NECK);
  let centre = 0.5 * (mesh[0].p + mesh[(sheet.cols - 1u) / 2u].p);
  let arm = mesh[at].p - centre;
  return Rim(at, centre, normalize(vec3f(arm.xy, 0.0)), length(arm.xy));
}
// Corner `i` of a grid `NECK` round, as (step round, step across).
fn corner(i: u32, across: u32) -> vec2u {
  const quad = array<vec2u, 6>(vec2u(0, 0), vec2u(1, 0), vec2u(1, 1), vec2u(0, 0), vec2u(1, 1), vec2u(0, 1));
  let cell = i / 6u;
  return vec2u(cell / across, cell % across) + quad[i % 6u];
}
@vertex fn binding(@builtin(vertex_index) i: u32) -> Drape {
  let c = corner(i, 12u); let rim = rimAt(c.x); let m = mesh[rim.at];
  let a = f32(c.y) / 12.0 * 2.0 * PI;
  let n = rim.out * cos(a) + vec3f(0.0, 0.0, sin(a));
  var o: Drape;
  // Lit as though flatter on top, so the back lamp does not draw a white hairline along it.
  o.p = m.p + n * 0.0048; o.n = normalize(rim.out * max(cos(a), 0.35) + vec3f(0.0, 0.0, 0.3 * sin(a))); o.t = vec3f(-rim.out.y, rim.out.x, 0.0); o.home = m.home + n * 0.0048;
  o.clip = scene.view * vec4f(o.p, 1.0);
  o.uv = vec2f(0.0); o.front = vec4f(n, 0.8); o.back = o.front;
  o.bounce = vec2f(bounced(rim.at, 0u));
  return o;
}
@vertex fn cap(@builtin(vertex_index) i: u32) -> Stone {
  let c = corner(i, 6u); let rim = rimAt(c.x);
  let b = f32(c.y) / 6.0 * 0.5 * PI;
  const DOME = 0.018;
  var o: Stone;
  o.p = rim.centre + rim.out * rim.reach * cos(b) + vec3f(0.0, 0.0, DOME * sin(b));
  o.n = normalize(rim.out * cos(b) / max(rim.reach, 0.01) + vec3f(0.0, 0.0, sin(b) / DOME));
  o.clip = scene.view * vec4f(o.p, 1.0);
  return o;
}
@fragment fn lacquer(o: Stone) -> @location(0) vec4f {
  spin = dither(o.clip.xy);
  return squash(stone(o.p, normalize(o.n), normalize(scene.eye.xyz - o.p), vec3f(0.018, 0.011, 0.008), 0.34, false, true));
}

// ---- Stone ----

struct Stone { @builtin(position) clip: vec4f, @location(0) p: vec3f, @location(1) n: vec3f }
fn turned(i: u32) -> Stone {
  const corner = array<vec2u, 6>(vec2u(0, 0), vec2u(0, 1), vec2u(1, 1), vec2u(0, 0), vec2u(1, 1), vec2u(1, 0));
  let c = corner[i % 6u] + vec2u(i / 6u % 8u, i / 48u);
  let a = f32(c.y) / 256.0 * 2.0 * PI;
  const edge = 0.010;
  let t = clamp((f32(c.x) - 1.0) / 6.0, 0.0, 1.0) * PI * 0.5;
  var r = PLINTH.x - edge + sin(t) * edge;
  var z = (cos(t) - 1.0) * edge;
  var n = vec2f(sin(t), cos(t));
  if (c.x == 0u) { r = 0.0; z = 0.0; n = vec2f(0.0, 1.0); }
  if (c.x == 8u) { z = -PLINTH.y; n = vec2f(1.0, 0.0); }
  var o: Stone;
  o.p = vec3f(spun(vec2f(cos(a), sin(a)) * r, pose.turn) + pose.at, z);
  o.n = vec3f(spun(vec2f(cos(a), sin(a)) * n.x, pose.turn), n.y);
  o.clip = scene.view * vec4f(o.p, 1.0);
  return o;
}
@vertex fn plinth(@builtin(vertex_index) i: u32) -> Stone { return turned(i); }
fn mineral(p: vec3f) -> f32 {
  let a = textureSampleLevel(grain, tile, p * 0.11, 0.0).r + 0.5 * textureSampleLevel(grain, tile, p * 0.37, 0.0).g + 0.35 * textureSampleLevel(grain, tile, p * 1.7, 0.0).b;
  return a / 1.85;
}
fn gloss(n: vec3f, v: vec3f, l: vec3f, r: f32) -> f32 {
  let h = normalize(l + v);
  let a = r * r; let d = dot(n, h) * dot(n, h) * (a * a - 1.0) + 1.0;
  let f = 0.04 + 0.96 * pow(1.0 - saturate(dot(h, v)), 5.0);
  return f * a * a / (PI * d * d) * 0.25 / max(0.08, mix(dot(n, l) * dot(n, v), 1.0, 0.1));
}
fn stone(p: vec3f, n: vec3f, v: vec3f, albedo: vec3f, rough: f32, top: bool, rimLit: bool) -> vec3f {
  var open = 0.75; var red = 0.0;
  let q = spun(p.xy - pose.at, vec2f(pose.turn.x, -pose.turn.y));
  let g = textureSampleLevel(ground, linear, (q - vec2f(-1.7, -2.0)) / 3.4, 0.0);
  let fade = smoothstep(1.7, 1.3, max(abs(q.x), abs(q.y + 0.3)));
  if (top) { open = mix(1.0, g.r, fade); red = g.g * fade; }
  let d = normalize(scene.key.xyz - p); let r = normalize(scene.rim.xyz - p);
  let e = lamp(scene.key, scene.keyColor.rgb, p);
  let s = shade(keyMap, scene.keyView, p, n, d, 1.6) * saturate(dot(n, d));
  var c = e * s * (albedo / PI + gloss(n, v, d, rough) * select(0.3, 1.0, rimLit));
  if (rimLit) { c += 0.2 * lamp(scene.rim, scene.rimColor.rgb, p) * shade(rimMap, scene.rimView, p, n, r, 1.6) * saturate(dot(n, r)) * (albedo / PI + gloss(n, v, r, rough)); }
  c += scene.fillColor.rgb * 1.3 * open * open * albedo * (0.55 + 0.45 * n.z);
  return c + e * red * vec3f(0.34, 0.0070, 0.010) * albedo / PI * 2.2;
}
@fragment fn plinthStone(o: Stone) -> @location(0) vec4f {
  spin = dither(o.clip.xy);
  let n = normalize(o.n);
  let m = mineral(o.p);
  return squash(stone(o.p, n, normalize(scene.eye.xyz - o.p), vec3f(0.050, 0.048, 0.047) * (0.72 + 0.56 * m), 0.42, n.z > 0.5, true));
}

struct Room { @builtin(position) clip: vec4f, @location(0) far: vec4f }
@vertex fn room(@builtin(vertex_index) i: u32) -> Room {
  let p = vec2f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0);
  return Room(vec4f(p, 1.0, 1.0), scene.unproject * vec4f(p, 1.0, 1.0));
}
// The backdrop turns with the camera, so its pool of light always sits behind the sculpture.
fn ahead() -> vec2f { return normalize(-scene.eye.xy); }
fn wall(d: vec3f) -> vec3f {
  let f = ahead();
  let t = (3.4 - dot(scene.eye.xy, f)) / max(dot(d.xy, f), 1e-3);
  let p = scene.eye.xyz + d * t;
  let across = dot(p.xy, vec2f(f.y, -f.x));
  let q = (vec2f(across, p.z) - vec2f(0.35, 1.05)) / vec2f(2.3, 1.55);
  let pool = exp(-dot(q, q) * 1.15);
  let m = mineral(vec3f(across, 3.4, p.z) * 0.6);
  return (vec3f(0.060, 0.056, 0.058) * pool + vec3f(0.0052, 0.0050, 0.0058)) * (0.86 + 0.28 * m);
}
@fragment fn backdrop(o: Room) -> @location(0) vec4f {
  spin = dither(o.clip.xy);
  let d = normalize(o.far.xyz / o.far.w - scene.eye.xyz);
  let uv = o.clip.xy / scene.size;
  let back = wall(d);
  if (d.z >= -0.001) { return squash(back); }
  let t = (-PLINTH.y - scene.eye.z) / d.z;
  let p = scene.eye.xyz + d * t;
  let m = mineral(p);
  let n = vec3f(0.0, 0.0, 1.0);
  var c = stone(p, n, -d, vec3f(0.026, 0.025, 0.026) * (0.76 + 0.48 * m), 0.50, true, false);
  let f = 0.05 + 0.75 * pow(1.0 - saturate(-d.z), 5.0);
  let near = length(p.xy) - PLINTH.x;
  let blur = clamp(1.2 + near * 1.3 + m, 0.5, 4.0);
  let image = textureSampleLevel(mirrorMap, linear, uv, blur);
  let away = reflect(d, n);
  c += mix(wall(away), image.rgb, image.a) * f * (0.9 + 0.2 * m);
  return squash(mix(back, c, smoothstep(3.3, 1.2, dot(p.xy, ahead()))));
}

// ---- Depth maps and the floor's mirror image ----

@vertex fn keyDepth(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return scene.keyView * vec4f(mesh[i].p, 1.0); }
@vertex fn rimDepth(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return scene.rimView * vec4f(mesh[i].p, 1.0); }
@vertex fn keyPlinth(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return scene.keyView * vec4f(turned(i).p, 1.0); }
@vertex fn rimPlinth(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return scene.rimView * vec4f(turned(i).p, 1.0); }

struct Image { @builtin(position) clip: vec4f, @location(0) colour: vec3f, @location(1) z: f32 }
@vertex fn mirrored(@builtin(vertex_index) i: u32) -> Image {
  let g = glow[i]; let m = mesh[i];
  // The floor looks up into the dark inside of the gown.
  let below = vec3f(scene.eye.xy, -2.0 * PLINTH.y - scene.eye.z) - m.p;
  let seen = select(smoothstep(-0.1, 0.2, dot(m.n, normalize(below))), 1.0, sheet.silk > 0.5);
  return Image(scene.view * vec4f(m.p.xy, -2.0 * PLINTH.y - m.p.z, 1.0), (g.key.rgb * g.key.w + g.rest.rgb) * seen, m.p.z);
}
@fragment fn mirrorColour(o: Image) -> @location(0) vec4f { return vec4f(o.colour, 1.0); }
@vertex fn mirroredPlinth(@builtin(vertex_index) i: u32) -> Stone {
  var o = turned(i);
  o.clip = scene.view * vec4f(o.p.xy, -2.0 * PLINTH.y - o.p.z, 1.0);
  return o;
}
@fragment fn mirrorStone(o: Stone) -> @location(0) vec4f {
  let n = normalize(o.n);
  return vec4f(stone(o.p, n, normalize(scene.eye.xyz - o.p), vec3f(0.058), 0.5, false, false), 1.0);
}
