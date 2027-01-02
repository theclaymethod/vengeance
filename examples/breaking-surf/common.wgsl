diagnostic(off,derivative_uniformity);

struct Frame {
  view: vec4f,      // width, height, time, curl phase
  eye: vec4f,       // xyz, w = tan(fov / 2)
  right: vec4f,     // w = aspect
  up: vec4f,        // w = camera submerged
  fwd: vec4f,       // w = breach
  sun: vec4f,       // xyz, w = fist charge
  shock: vec4f,     // front distance (m), 0 punch / 1 roar, openness, seconds since impact
  hero: vec4f,      // feet, w = yaw
  grid: vec4f,      // polar grid azimuth, half angle, capsule count, act
  flags: vec4f,     // barrel present, z where the lip starts to open, gust, cloud buffer divisor
  lastEye: vec4f,
  lastRight: vec4f,  // w = exposure
  lastUp: vec4f,
  lastFwd: vec4f,
  basin: vec4f,     // presence of the live basin, weight of drift phase B, basin clock in seconds
  impulse: vec4f,   // dir_x, dir_z, cone_half_angle, cloud_power
  hand: vec4f,      // active striking/charging fist world xyz, strength_norm
}
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var<uniform> caps: array<vec4f, 132>;
@group(0) @binding(2) var wrap: sampler;
@group(0) @binding(3) var edge: sampler;
@group(0) @binding(4) var vapour: texture_3d<f32>;
@group(0) @binding(5) var scatterLut: texture_3d<f32>;
@group(0) @binding(6) var surfLut: texture_3d<f32>;
@group(0) @binding(7) var rockTex: texture_2d<f32>;
@group(0) @binding(8) var foamTex: texture_2d<f32>;
@group(0) @binding(9) var shadowCmp: sampler_comparison;
@group(0) @binding(10) var panoWrap: sampler;
@group(0) @binding(11) var tile: sampler; // repeat without anisotropy, for marches
@group(1) @binding(0) var seaDisp: texture_2d_array<f32>;
@group(1) @binding(1) var seaSlope: texture_2d_array<f32>;
@group(1) @binding(2) var cloudShade: texture_2d<f32>;
@group(1) @binding(3) var pano: texture_2d<f32>;
@group(1) @binding(4) var cliffShadow: texture_depth_2d;
@group(1) @binding(5) var causticTex: texture_2d<f32>;
@group(2) @binding(0) var basinShape: texture_2d<f32>; // displacement of the live surface, water depth
@group(2) @binding(1) var basinSkin: texture_2d<f32>;  // its normal, foam
@group(2) @binding(2) var basinAir: texture_2d<f32>;   // turbulence, spray, spray lift, breaking
@group(2) @binding(3) var basinDrift: texture_2d<f32>; // how far the flow has carried the surface, two phases

const PI = 3.14159265;
const NEAR = 0.1;
const SUN_LIGHT = vec3f(9.2, 6.9, 4.7);
const PATCHES = vec3f(640., 78., 13.);
const SHADE_SPAN = 14000.;

fn hash1(n: f32) -> f32 { return fract(sin(n * 127.1) * 43758.5453); }
fn hash2(p: vec2f) -> vec2f {
  var q = fract(vec3f(p.xyx) * vec3f(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
fn noise3(p: vec3f) -> f32 { return textureSampleLevel(vapour, tile, p / 128., 0.).a; }
fn smoothNoise(p: vec3f) -> f32 {
  let q = p - .5; let i = floor(q); let f = q - i;
  return noise3(i + f * f * (3. - 2. * f) + .5);
}
fn fbm(p: vec3f) -> f32 {
  return smoothNoise(p) * .5 + smoothNoise(p * 2.03 + 11.) * .27 + smoothNoise(p * 4.1 + 5.) * .15 + smoothNoise(p * 8.3) * .08;
}
fn ign(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(.06711056, .00583715)))); }

fn project(p: vec3f) -> vec4f {
  let v = p - F.eye.xyz;
  return vec4f(dot(v, F.right.xyz) / (F.eye.w * F.right.w), dot(v, F.up.xyz) / F.eye.w, NEAR, dot(v, F.fwd.xyz));
}
fn viewRay(uv: vec2f) -> vec3f {
  let n = vec2f(uv.x * 2. - 1., 1. - uv.y * 2.) * F.eye.w;
  return normalize(F.fwd.xyz + F.right.xyz * n.x * F.right.w + F.up.xyz * n.y);
}
struct Screen { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn screen(@builtin(vertex_index) i: u32) -> Screen {
  let a = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Screen(vec4f(a * 2. - 1., 0., 1.), vec2f(a.x, 1. - a.y));
}

fn punchDir() -> vec2f { return vec2f(sin(F.hero.w), cos(F.hero.w)); }
fn punchSide() -> vec2f { let d = punchDir(); return vec2f(d.y, -d.x); }

fn clearSky(d: vec3f) -> vec3f {
  let y = max(d.y, 0.); let s = max(dot(d, F.sun.xyz), 0.);
  var c = mix(vec3f(.36, .46, .58), vec3f(.038, .125, .25), pow(y, .42));
  c = mix(c, vec3f(1.55, .86, .38), pow(1. - y, 9.) * (.12 + .88 * pow(s, 5.)));
  c += vec3f(1., .58, .25) * (.34 * pow(s, 12.) + 1.7 * pow(s, 150.));
  return c;
}
fn hazeColor(d: vec3f) -> vec3f {
  let s = max(dot(normalize(vec3f(d.x, max(d.y, .02), d.z)), F.sun.xyz), 0.);
  return vec3f(.135, .180, .225) + vec3f(.95, .58, .30) * (.07 * pow(s, 4.) + .50 * pow(s, 26.));
}
fn sunDisc(d: vec3f) -> vec3f {
  return vec3f(150., 108., 66.) * smoothstep(.99988, .99995, dot(d, F.sun.xyz));
}

fn panoUV(d: vec3f) -> vec2f {
  return vec2f(atan2(d.x, d.z) / (2. * PI) + .5, clamp(sqrt(max(d.y, 0.)), .004, .996));
}
fn panoDir(uv: vec2f) -> vec3f {
  let a = (uv.x - .5) * 2. * PI; let y = uv.y * uv.y; let r = sqrt(max(0., 1. - y * y));
  return vec3f(sin(a) * r, y, cos(a) * r);
}
fn envSky(d: vec3f, lod: f32) -> vec3f { return textureSampleLevel(pano, panoWrap, panoUV(d), lod).rgb; }
fn ambient(n: vec3f) -> vec3f {
  let up = envSky(normalize(vec3f(n.x, max(n.y, 0.) + .55, n.z)), 5.);
  let water = vec3f(.018, .026, .030);
  return mix(water, up, .5 + .5 * n.y);
}
fn sunThrough(p: vec3f) -> f32 {
  let g = p.xz - F.sun.xz / F.sun.y * p.y;
  let c = F.hero.xz + punchDir() * 5200.;
  return textureSampleLevel(cloudShade, edge, (g - c) / SHADE_SPAN + .5, 0.).r;
}

fn ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32, f0: vec3f) -> vec3f {
  let h = normalize(v + l);
  let nl = saturate(dot(n, l)); let nv = max(dot(n, v), .02); let nh = saturate(dot(n, h));
  let a2 = pow(rough, 4.); let d = nh * nh * (a2 - 1.) + 1.;
  let k = a2 * .5;
  let vis = .25 / ((nl * (1. - k) + k) * (nv * (1. - k) + k));
  return (f0 + (1. - f0) * pow(1. - saturate(dot(h, v)), 5.)) * (a2 / (PI * d * d) * vis * nl);
}

// Distance outside the headland footprint. cliff.js lays the basalt columns from the same outline.
fn headland(p: vec2f) -> f32 {
  let d = punchDir(); let v = p - F.hero.xz;
  let back = -dot(v, d); let across = dot(v, punchSide());
  let t = clamp(back, 4., 110.);
  return length(vec2f(back - t, across)) - mix(6.2, 34., smoothstep(4., 110., t));
}

const BASIN = 640.;
const BASIN_TEXEL = BASIN / 768.;
fn basinUV(p: vec2f) -> vec2f {
  let v = p - F.hero.xz;
  return vec2f(dot(v, punchSide()) + BASIN * .5, dot(v, punchDir()) + 110.) / BASIN;
}
fn basinMask(uv: vec2f) -> f32 {
  let e = min(uv, 1. - uv) * BASIN;
  return F.basin.x * smoothstep(6., 62., min(e.x, e.y));
}
fn basinToWorld(v: vec2f) -> vec2f { return punchSide() * v.x + punchDir() * v.y; }
fn seabed(p: vec2f) -> f32 {
  let s = dot(p - F.hero.xz, punchDir());
  let base = -7.4 - 14.5 * smoothstep(-18., 70., s);
  let big = fbm(vec3f(p * .055, 2.5)) - .5;
  let rock = textureSampleLevel(rockTex, wrap, p / 21., 3.).r;
  let slab = textureSampleLevel(rockTex, wrap, p / 67. + .2, 2.).r;
  return base + big * 5.6 + (rock - .5) * 1.1 + (slab - .5) * 4.2 * smoothstep(-18., 30., s);
}

// The barrel zone is sheltered so the camera never clips through its own swell.
fn swell(p: vec2f) -> f32 {
  let d = length((p - vec2f(0., 22.)) * vec2f(1., .72));
  return mix(1., mix(.13, 1., smoothstep(16., 110., d)), F.flags.x);
}
fn seaOffset(p: vec2f, span: f32) -> vec3f {
  let lod = log2(max(span, .001) * 256. / PATCHES);
  var d = textureSampleLevel(seaDisp, wrap, p / PATCHES.x, 0, max(lod.x, 0.)).xyz;
  d += textureSampleLevel(seaDisp, wrap, p / PATCHES.y, 1, max(lod.y, 0.)).xyz;
  if (span < 1.) { d += textureSampleLevel(seaDisp, wrap, p / PATCHES.z, 2, max(lod.z, 0.)).xyz; }
  return d * swell(p);
}
struct Sea { p: vec3f, inside: f32, depth: f32 }
fn seaPoint(p: vec2f, span: f32) -> Sea {
  let uv = basinUV(p); let inside = basinMask(uv) * swell(p);
  let wave = seaOffset(p, span);
  if (inside <= 0.) { return Sea(vec3f(p.x, 0., p.y) + wave, 0., 99.); }
  let lod = max(log2(span / BASIN_TEXEL), 0.);
  let live = textureSampleLevel(basinShape, edge, uv, lod);
  let chop = mix(1., smoothstep(0., 11., live.w), inside);
  return Sea(vec3f(p.x, 0., p.y) + wave * chop + live.xyz * inside, inside, live.w);
}
fn basinHeight(p: vec2f, lod: f32) -> f32 {
  let uv = basinUV(p);
  return textureSampleLevel(basinShape, edge, uv, lod).y * basinMask(uv);
}
