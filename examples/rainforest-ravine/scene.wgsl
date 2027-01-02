// Rainforest ravine geometry passes: rock, wood, plants, falls and water.
// Lighting = sun shadow map + baked sky/bounce volume, tinted by the INT8 neural field.

struct Frame {
  vp: mat4x4f,
  sunVP: mat4x4f,
  cam: vec4f,     // xyz eye, w focal length
  res: vec4f,     // width, height, time, aspect
  sun: vec4f,     // direction, intensity
  fwd: vec4f,     // forward, w mist
  right: vec4f,   // right, w waterfall flow
  params: vec4f,  // neural on, exposure, sway, clarity
  flags: vec4f,   // x reflection pass, y camera under water, zw near/far
  volOrigin: vec4f,
  volSize: vec4f,
};
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var linRepeat: sampler;
@group(0) @binding(2) var linClamp: sampler;
@group(0) @binding(3) var shadowCmp: sampler_comparison;
@group(0) @binding(4) var shadowMap: texture_depth_2d;
@group(0) @binding(5) var noiseVol: texture_3d<f32>;
@group(0) @binding(6) var mossTex: texture_2d<f32>;
@group(0) @binding(7) var skyVol: texture_3d<f32>;
@group(0) @binding(8) var bounceVol: texture_3d<f32>;
@group(0) @binding(9) var lutFoliage: texture_3d<f32>;
@group(0) @binding(10) var lutWater: texture_3d<f32>;
@group(1) @binding(0) var reflTex: texture_2d<f32>;

const SUN = vec3f(1.0, 0.90, 0.66);
const SKY = vec3f(0.86, 0.94, 0.90);

fn sat(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
fn lutX(tau: f32) -> f32 { return sat((-0.72 + sqrt(0.5184 + 17.6 * max(0.0, tau))) / 8.8); }
fn lutUv(p: vec3f) -> vec3f { return clamp(p, vec3f(0.0), vec3f(1.0)) * (31.0 / 32.0) + 0.5 / 32.0; }
fn nz(p: vec3f) -> vec4f { return textureSampleLevel(noiseVol, linRepeat, p, 0.0); }

fn sunVisibility(p: vec3f, n: vec3f) -> f32 {
  let c = F.sunVP * vec4f(p + n * 0.035, 1.0);
  let uv = c.xy * vec2f(0.5, -0.5) + 0.5;
  let z = c.z - 0.0009;
  let e = 1.3 / 4096.0;
  var s = textureSampleCompareLevel(shadowMap, shadowCmp, uv + vec2f(-e, -0.4 * e), z);
  s += textureSampleCompareLevel(shadowMap, shadowCmp, uv + vec2f(0.4 * e, -e), z);
  s += textureSampleCompareLevel(shadowMap, shadowCmp, uv + vec2f(e, 0.4 * e), z);
  s += textureSampleCompareLevel(shadowMap, shadowCmp, uv + vec2f(-0.4 * e, e), z);
  s *= 0.25;
  // Near bank and cove: cliffs and canopy hide the true sun here, so dapples are projected directly
  let left = smoothstep(-0.2, -1.4, p.z) * smoothstep(0.5, 0.0, p.x) * smoothstep(3.3, 2.7, p.y);
  let cove = smoothstep(0.1, 0.6, p.x) * smoothstep(3.9, 3.2, p.z) * smoothstep(-3.6, -2.2, p.z) * smoothstep(2.7, 2.0, p.y) * step(-0.001, p.y) * (1.0 - smoothstep(4.3, 5.1, p.x + 0.35 * p.y));
  let bank = max(left, cove * 0.8);
  if (bank > 0.0) {
    let q = p.xz - F.sun.xz * (p.y / F.sun.y);
    let w = nz(vec3f(q * 0.17 + 0.13, 0.42)).x * 0.62 + nz(vec3f(q * 0.62, 0.17)).x * 0.38;
    s = max(s, bank * 0.85 * smoothstep(0.44, 0.58, w) * smoothstep(-0.1, 0.25, dot(n, F.sun.xyz) + 0.1));
  }
  return s;
}

struct Amb { e: vec3f, back: vec3f, vis: f32 };
fn ambient(p: vec3f, n: vec3f, v: vec3f) -> Amb {
  let u = (p + n * 0.16 - F.volOrigin.xyz) / F.volSize.xyz;
  let s = textureSampleLevel(skyVol, linClamp, u, 0.0);
  let b = textureSampleLevel(bounceVol, linClamp, u, 0.0).rgb;
  let vis = sat(s.w * 2.6);
  // Neural foliage GI: optical depth from baked occlusion, sun phase, sun-facing elevation
  let g = textureSampleLevel(lutFoliage, linClamp, lutUv(vec3f(lutX(-log(max(0.03, vis)) * 0.8),
    dot(v, F.sun.xyz) * 0.5 + 0.5, dot(n, F.sun.xyz) * 0.3 + 0.5 + 0.2 * vis)), 0.0).rgb;
  let leafBounce = b * (vec3f(0.11, 0.15, 0.055) + g * 0.30);
  var o: Amb;
  o.e = SKY * max(0.0, s.w + 1.9 * dot(s.xyz, n)) + leafBounce + g * s.w * 0.30;
  o.back = SKY * max(0.0, s.w - 1.9 * dot(s.xyz, n)) + leafBounce + g * s.w * 0.30;
  // Broad fill on the camera-facing stone and cove, standing in for light off the open pool
  let fill = smoothstep(0.6, -0.4, p.z - 1.2 * step(0.0, p.x) - 2.0) * smoothstep(3.4, 1.6, p.y) * smoothstep(5.6, 4.2, p.x) * (0.55 - 0.45 * n.z);
  o.e += vec3f(0.105, 0.100, 0.066) * fill + vec3f(0.024, 0.029, 0.021);
  o.back += vec3f(0.050, 0.050, 0.030) * fill;
  o.vis = vis;
  return o;
}

fn ggx(n: vec3f, v: vec3f, l: vec3f, rough: f32) -> f32 {
  let h = normalize(l - v);
  let a = rough * rough;
  let nh = max(0.0, dot(n, h));
  let d = nh * nh * (a * a - 1.0) + 1.0;
  let k = 0.5 * a + 0.1;
  return a * a / (3.1416 * d * d) * 0.25 / max(0.08, mix(max(0.05, dot(n, l)), 1.0, k) * mix(max(0.05, -dot(n, v)), 1.0, k));
}

// Everything below y = 0 seen through the surface: tannin-amber shallows into deep olive-teal.
fn throughWater(colIn: vec3f, p: vec3f, v: vec3f) -> vec3f {
  let under = F.flags.y > 0.5;
  if (!under && p.y >= 0.0) { return colIn; }
  if (under) { return colIn; }
  let depth = -p.y;
  let c = abs(v.y);
  let cr = sqrt(1.0 - (1.0 - c * c) / 1.77);
  let path = depth * (0.8 + 1.0 / cr);
  let T = exp(-path * vec3f(0.98, 0.60, 1.70) / max(0.3, F.params.w));
  let sp = F.cam.xyz + v * (F.cam.y / max(0.02, c));
  let s = textureSampleLevel(skyVol, linClamp, (vec3f(sp.x, 0.35, sp.z) - F.volOrigin.xyz) / F.volSize.xyz, 0.0).w;
  let w = textureSampleLevel(lutWater, linClamp, lutUv(vec3f(lutX(path * 0.6), dot(v, F.sun.xyz) * 0.5 + 0.5, 0.25 + 0.6 * exp(-depth))), 0.0).rgb;
  let body = w * vec3f(0.07, 0.235, 0.125) * (0.10 + 1.5 * s);
  return colIn * T + body * (1.0 - T);
}
fn caustics(p: vec3f) -> f32 {
  let t = F.res.z;
  let a = nz(vec3f(p.xz * 0.22 + vec2f(t * 0.012, -t * 0.009), t * 0.021)).w;
  let b = nz(vec3f(p.zx * 0.31 - vec2f(t * 0.010, t * 0.013), t * 0.017 + 0.4)).w;
  return pow(sat(a * b * 1.35), 5.0) * 3.0;
}
fn finish(col: vec3f, p: vec3f, v: vec3f) -> vec4f {
  return vec4f(throughWater(col, p, v), 1.0);
}
// Specialised per pipeline: a discard in the main pass would defeat hidden-surface removal.
override MIRROR: bool = false;
fn clipPlane(p: vec3f) {
  if (MIRROR) { if (p.y < -0.03) { discard; } }
}
fn project(p: vec3f) -> vec4f { return F.vp * vec4f(p, 1.0); }

// ---------- Rock, sand ----------
struct RockV { @builtin(position) pos: vec4f, @location(0) p: vec3f, @location(1) n: vec3f, @location(2) sa: vec2f };
@vertex fn rockVS(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) sa: vec2f) -> RockV {
  return RockV(project(p), p, n, sa);
}

fn rockHeight(p: vec3f) -> f32 {
  let a = nz(p * vec3f(0.27, 0.36, 0.27));
  let b = nz(p * vec3f(0.83, 1.15, 0.83) + 0.37);
  let c = nz(p * 2.7 + 0.11);
  let strata = nz(vec3f(p.x * 0.10, p.y * 0.95, p.z * 0.10) + a.x * 0.10).w;
  return a.x * 0.75 + strata * 0.34 + b.x * 0.34 + smoothstep(0.0, 0.22, b.y) * 0.10 + c.x * 0.14 + c.z * 0.035;
}
struct Moss { n: vec3f, h: f32, hue: f32 };
fn mossLayer(p: vec3f, n: vec3f, scale: f32, dx: vec3f, dy: vec3f) -> Moss {
  var w = pow(abs(n), vec3f(5.0));
  w /= w.x + w.y + w.z;
  let gx = dx * scale; let gy = dy * scale;
  let x = textureSampleGrad(mossTex, linRepeat, p.zy * scale, gx.zy, gy.zy);
  let y = textureSampleGrad(mossTex, linRepeat, p.xz * scale + 0.31, gx.xz, gy.xz);
  let z = textureSampleGrad(mossTex, linRepeat, p.xy * scale + 0.67, gx.xy, gy.xy);
  let tx = x.xy * 2.0 - 1.0; let ty = y.xy * 2.0 - 1.0; let tz = z.xy * 2.0 - 1.0;
  var m: Moss;
  m.n = vec3f(0.0, tx.y, tx.x) * w.x + vec3f(ty.x, 0.0, ty.y) * w.y + vec3f(tz.x, tz.y, 0.0) * w.z;
  m.h = x.z * w.x + y.z * w.y + z.z * w.z;
  m.hue = x.w * w.x + y.w * w.y + z.w * w.z;
  return m;
}
fn mossColor(h: f32, hue: f32, macro_: f32) -> vec3f {
  let dark = vec3f(0.012, 0.017, 0.004);
  let olive = mix(vec3f(0.060, 0.088, 0.010), vec3f(0.115, 0.118, 0.010), hue);
  let tip = mix(vec3f(0.155, 0.190, 0.018), vec3f(0.285, 0.262, 0.022), hue);
  let c = mix(dark, olive, smoothstep(0.10, 0.48, h));
  return mix(c, tip, smoothstep(0.50, 0.92, h) * (0.35 + 0.65 * macro_));
}

@fragment fn rockFS(i: RockV) -> @location(0) vec4f {
  let dx = dpdx(i.p);
  let dy = dpdy(i.p);
  clipPlane(i.p);
  let p = i.p;
  let v = normalize(p - F.cam.xyz);
  var ng = normalize(i.n);
  let dist = length(p - F.cam.xyz);
  let macro4 = nz(p * 0.115 + 0.2);
  let mid4 = nz(p * 0.53 + 0.7);

  // Sand
  let warp = nz(vec3f(p.xz * 0.45, 0.3));
  let grain = nz(vec3f(p.xz * 3.1, 0.6));
  let grit = nz(vec3f(p.xz * 9.0, 0.2));
  let sandMask = smoothstep(0.35, 0.65, i.sa.x + (mid4.x - 0.5) * 0.5);

  // Rock
  let e = clamp(dist * 0.0022, 0.008, 0.03);
  let h0 = rockHeight(p);
  let g = vec3f(rockHeight(p + vec3f(e, 0.0, 0.0)), rockHeight(p + vec3f(0.0, e, 0.0)), rockHeight(p + vec3f(0.0, 0.0, e))) - h0;
  let gt = g - ng * dot(g, ng);
  var n = normalize(ng - gt * (0.155 / e));
  let strataBand = nz(vec3f(p.x * 0.05, p.y * 0.42, p.z * 0.05) + macro4.x * 0.12);
  let stain = nz(vec3f(p.x * 0.9, p.y * 0.11, p.z * 0.9));
  var alb = mix(vec3f(0.040, 0.034, 0.027), vec3f(0.128, 0.102, 0.073), smoothstep(0.34, 0.66, mid4.x * 0.6 + strataBand.x * 0.4));
  alb = mix(alb, vec3f(0.225, 0.172, 0.108), smoothstep(0.52, 0.72, strataBand.z * 0.5 + macro4.x * 0.5) * 0.7);
  alb = mix(alb, vec3f(0.215, 0.180, 0.135), smoothstep(0.58, 0.74, nz(p * 1.3).z) * 0.45);
  alb *= mix(0.42, 1.0, smoothstep(0.34, 0.58, stain.x));
  alb *= mix(0.26, 1.12, smoothstep(0.58, 1.02, h0)) * mix(0.45, 1.0, smoothstep(0.0, 0.16, mid4.y));
  var rough = 0.62;

  // Moss only where a ledge can hold it: upward faces, thinning into noise on slopes
  let damp = smoothstep(0.05, 0.35, p.y);
  let ledge = ng.y * 0.95 + n.y * 0.25;
  let boulders = smoothstep(2.5, 2.9, p.x) * smoothstep(4.8, 4.4, p.x) * smoothstep(3.1, 2.7, p.z) * smoothstep(2.6, 2.2, p.y);
  let bank = smoothstep(-1.9, -2.4, p.x) * smoothstep(3.2, 2.0, p.z) * smoothstep(3.6, 2.9, p.y) * smoothstep(1.2, 1.9, p.y);
  let nearMound = smoothstep(-0.9, -2.0, p.z) * 0.20 + boulders * 0.62 * smoothstep(-0.95, 0.0, ng.y) + bank * 0.34 * smoothstep(-0.7, 0.3, ng.y);
  var mm = smoothstep(0.50, 0.86, ledge + (mid4.x - 0.5) * 1.35 + (macro4.z - 0.5) * 0.9 + nearMound) * damp;
  let film = smoothstep(0.52, 0.68, macro4.x * 0.55 + mid4.z * 0.45 + ledge * 0.10) * damp * 0.62;
  let mo = mossLayer(p, ng, 1.45, dx, dy);
  let mo2 = mossLayer(p, ng, 4.3, dx, dy);
  let mh0 = mo.h * 0.62 + mo2.h * 0.38;
  let mh = mix(mh0, 0.46 + (mh0 - 0.46) * 0.5, smoothstep(3.5, 7.5, dist)); // leaf gaps close up with distance
  let cover = max(mm, film * 0.9);
  let mk = smoothstep(0.0, 0.30, cover + (mh - 0.55) * 0.75 * step(0.001, cover));
  let mcol = mossColor(mh, sat(mo.hue * 0.55 + (mid4.x - 0.35) * 0.9), smoothstep(0.35, 0.65, mid4.z) * mix(0.35, 1.0, mm));
  let mn = normalize(ng + (mo.n * 0.9 + mo2.n * 0.7));
  alb = mix(alb, mcol, mk);
  n = normalize(mix(n, mn, mk));
  rough = mix(rough, 0.85, mk);

  // Wet tide line on stone
  let wetLine = 1.0 - smoothstep(0.02, 0.26 + 0.14 * mid4.x, p.y);
  alb *= mix(1.0, 0.42, wetLine);
  rough = mix(rough, 0.26, wetLine);

  // Sand layer
  let wetSand = 1.0 - smoothstep(0.015, 0.16 + (warp.x - 0.5) * 0.22, p.y);
  var sand = mix(vec3f(0.33, 0.215, 0.125), vec3f(0.50, 0.375, 0.245), smoothstep(0.38, 0.64, warp.x * 0.6 + grain.x * 0.4));
  sand *= 0.70 + 0.55 * grit.z;
  sand = mix(sand, vec3f(0.115, 0.072, 0.036), smoothstep(0.50, 0.66, warp.z * 0.45 + grain.x * 0.55) * mix(0.28, 0.75, smoothstep(-0.05, 0.03, p.y)));
  sand = mix(sand, vec3f(0.30, 0.27, 0.23), smoothstep(0.66, 0.74, grit.x) * 0.5);
  sand = mix(sand, sand * vec3f(0.44, 0.38, 0.32), wetSand);
  sand = mix(sand, sand * vec3f(1.62, 1.42, 1.0), smoothstep(0.0, -0.12, p.y));
  sand = mix(sand, vec3f(0.10, 0.085, 0.05), smoothstep(-0.6, -1.4, p.y) * 0.8);
  let sg = vec3f(grain.x - 0.5, 0.0, grain.z - 0.5) * 0.8 + vec3f(grit.x - 0.5, 0.0, grit.z - 0.5) * 0.55;
  alb = mix(alb, sand, sandMask);
  n = normalize(mix(n, normalize(ng + sg), sandMask));
  rough = mix(rough, mix(0.9, 0.34, wetSand), sandMask);

  let l = F.sun.xyz;
  var sh = sunVisibility(p, ng);
  if (p.y < 0.0) {
    // Ripples scatter the beam, so sun patches on the bed soften and fade with depth
    let r = 0.10 - p.y * 0.55;
    var soft = 0.0;
    for (var k = 0; k < 6; k++) {
      let an = f32(k) * 1.047 + mid4.z * 6.0;
      soft += sunVisibility(p + vec3f(cos(an), 0.0, sin(an)) * r, ng);
    }
    sh = (sh + soft) / 7.0 * exp(p.y * 1.5) * 0.55;
  }
  let a = ambient(p, n, v);
  let ao = mix(0.16, 1.0, i.sa.y) * mix(1.0, 0.30 + 0.9 * mh, mk * (1.0 - sandMask));
  var col = alb * (SUN * F.sun.w * max(0.0, dot(n, l)) * sh + a.e * ao);
  col += mcol * mk * (1.0 - sandMask) * SUN * F.sun.w * sh * 0.22 * pow(1.0 + dot(v, ng), 2.0);
  let f0 = mix(0.018, 0.05, max(wetLine, wetSand * sandMask)) * (1.0 - mk * 0.8 * (1.0 - sandMask));
  col += SUN * F.sun.w * sh * max(0.0, dot(n, l)) * ggx(n, v, l, rough) * f0;
  let wetness = max(wetLine, wetSand * sandMask) * step(0.0, p.y);
  let fr = f0 + mix(0.02, 0.36, wetness) * pow(1.0 + min(0.0, dot(v, normalize(mix(ng, n, 0.35)))), 5.0);
  col += a.e * fr * ao * 1.5;
  if (p.y < 0.0) { col *= 0.75 + caustics(p) * (0.25 + 1.2 * sh) * exp(p.y * 0.8); }
  return finish(col, p, v);
}

// ---------- Trunks, boughs, lianas, bamboo ----------
struct WoodV { @builtin(position) pos: vec4f, @location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) kind: f32 };
@vertex fn woodVS(@location(0) pIn: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) ks: vec2f) -> WoodV {
  var p = pIn;
  let t = F.res.z;
  p.x += sin(t * 0.9 + p.y * 0.8 + p.z * 2.0) * ks.y * F.params.z;
  p.z += cos(t * 0.7 + p.y * 0.6 + p.x * 2.0) * ks.y * 0.6 * F.params.z;
  return WoodV(project(p), p, n, uv, ks.x);
}
@fragment fn woodFS(i: WoodV) -> @location(0) vec4f {
  let dx = dpdx(i.p);
  let dy = dpdy(i.p);
  clipPlane(i.p);
  let p = i.p;
  let v = normalize(p - F.cam.xyz);
  var n = normalize(i.n);
  let a4 = nz(vec3f(i.uv.x * 1.0, i.uv.y * 0.22, 0.3) + floor(i.kind) * 0.37);
  let b4 = nz(p * 1.6);
  var alb = mix(vec3f(0.030, 0.023, 0.016), vec3f(0.120, 0.090, 0.062), smoothstep(0.35, 0.68, a4.x * 0.55 + b4.x * 0.45));
  var rough = 0.8;
  if (i.kind < 0.5) {
    let m = smoothstep(0.25, 0.7, n.y + (b4.x - 0.5) * 1.6);
    let mo = mossLayer(p, n, 2.4, dx, dy);
    alb = mix(alb, mossColor(mo.h, mo.hue, 0.4), m * 0.9);
    n = normalize(n + (b4.xyz - 0.5) * 0.9 + mo.n * m * 0.6);
  } else if (i.kind < 1.5) {
    alb = mix(vec3f(0.030, 0.034, 0.012), vec3f(0.095, 0.068, 0.038), b4.x);
  } else if (i.kind < 2.5) {
    alb = mix(vec3f(0.13, 0.082, 0.045), vec3f(0.27, 0.185, 0.105), b4.z);
  } else {
    let node = abs(fract(i.uv.y * 2.6) - 0.5);
    alb = mix(vec3f(0.052, 0.098, 0.026), vec3f(0.125, 0.135, 0.036), b4.x);
    alb *= mix(0.45, 1.0, smoothstep(0.0, 0.035, node));
    rough = 0.38;
  }
  let sh = sunVisibility(p, n);
  let a = ambient(p, n, v);
  let l = F.sun.xyz;
  var col = alb * (SUN * F.sun.w * sat(dot(n, l)) * sh + a.e);
  col += (SUN * F.sun.w * sh * sat(dot(n, l)) * ggx(n, v, l, rough) + a.e * 0.5) * 0.03;
  return finish(col, p, v);
}

// ---------- Plants ----------
struct PlantV {
  @builtin(position) pos: vec4f,
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) uv: vec2f,
  @location(3) @interpolate(flat) m: vec4f, // material, hue, brightness, leaf random
};
fn rotq(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
struct PlantIn {
  @location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) rnd: f32,
  @location(4) ps: vec4f, @location(5) q: vec4f, @location(6) m: vec4f,
};
fn placePlant(i: PlantIn) -> array<vec3f, 2> {
  var lp = i.p;
  var ln = i.n;
  if (i.m.x == 12.0) { lp.y *= i.m.z; ln.y /= i.m.z; }
  var p = rotq(i.q, lp * i.ps.w) + i.ps.xyz;
  if (i.m.x != 12.0 && i.m.x != 10.0 && i.m.x != 9.0) {
    let t = F.res.z;
    let k = dot(lp, lp) * i.ps.w * 0.035 * F.params.z;
    let gust = 0.55 + 0.45 * sin(t * 0.37 + i.ps.x * 0.4 + i.ps.z * 0.3);
    p += vec3f(sin(t * 1.25 + i.m.w + p.y * 0.9), 0.5 * sin(t * 1.9 + i.m.w * 1.7 + lp.x * 3.0), cos(t * 1.05 + i.m.w * 1.3)) * k * gust;
  }
  return array<vec3f, 2>(p, normalize(rotq(i.q, ln)));
}
@vertex fn plantVS(i: PlantIn) -> PlantV {
  let w = placePlant(i);
  return PlantV(project(w[0]), w[0], w[1], i.uv, vec4f(i.m.x, i.m.y, i.m.z, i.rnd));
}

struct Mat { a: vec3f, rough: f32, b: vec3f, rib: f32, t: vec3f, veins: f32 };
// a/b: albedo range, t: transmitted light colour
const MATS = array<Mat, 14>(
  Mat(vec3f(0.022, 0.050, 0.011), 0.36, vec3f(0.072, 0.112, 0.017), 0.55, vec3f(0.066, 0.120, 0.016), 9.0),  // shrub
  Mat(vec3f(0.034, 0.070, 0.012), 0.46, vec3f(0.105, 0.150, 0.018), 0.35, vec3f(0.150, 0.205, 0.024), 7.0),  // canopy
  Mat(vec3f(0.040, 0.100, 0.018), 0.32, vec3f(0.100, 0.172, 0.026), 0.85, vec3f(0.130, 0.225, 0.026), 24.0), // nest
  Mat(vec3f(0.032, 0.074, 0.014), 0.46, vec3f(0.090, 0.140, 0.020), 0.30, vec3f(0.088, 0.155, 0.020), 0.0),  // fern
  Mat(vec3f(0.022, 0.056, 0.020), 0.46, vec3f(0.060, 0.102, 0.026), 0.25, vec3f(0.070, 0.125, 0.030), 0.0),  // palm
  Mat(vec3f(0.125, 0.088, 0.056), 0.60, vec3f(0.245, 0.178, 0.112), 0.25, vec3f(0.120, 0.072, 0.030), 0.0),  // dry palm
  Mat(vec3f(0.032, 0.062, 0.014), 0.44, vec3f(0.082, 0.102, 0.024), 0.30, vec3f(0.082, 0.106, 0.020), 0.0),  // bamboo
  Mat(vec3f(0.016, 0.046, 0.015), 0.30, vec3f(0.050, 0.096, 0.024), 0.60, vec3f(0.090, 0.150, 0.016), 5.0),  // ivy
  Mat(vec3f(0.022, 0.066, 0.016), 0.30, vec3f(0.066, 0.122, 0.022), 0.80, vec3f(0.125, 0.205, 0.016), 8.0),  // taro
  Mat(vec3f(0.060, 0.082, 0.008), 0.75, vec3f(0.235, 0.225, 0.018), 0.10, vec3f(0.160, 0.155, 0.010), 0.0),  // moss sprig
  Mat(vec3f(0.140, 0.052, 0.018), 0.48, vec3f(0.320, 0.145, 0.040), 0.35, vec3f(0.110, 0.038, 0.008), 7.0),  // fallen leaf
  Mat(vec3f(0.620, 0.180, 0.300), 0.60, vec3f(0.780, 0.340, 0.460), 0.00, vec3f(0.300, 0.080, 0.120), 0.0),  // orchid
  Mat(vec3f(0.040, 0.040, 0.038), 0.50, vec3f(0.125, 0.118, 0.108), 0.00, vec3f(0.0), 0.0),                  // stone
  Mat(vec3f(0.030, 0.070, 0.016), 0.60, vec3f(0.095, 0.120, 0.022), 0.30, vec3f(0.100, 0.135, 0.020), 0.0),  // weed
);

@fragment fn plantFS(i: PlantV) -> @location(0) vec4f {
  clipPlane(i.p);
  let id = u32(i.m.x + 0.5);
  let m = MATS[id];
  let p = i.p;
  let v = normalize(p - F.cam.xyz);
  var n = normalize(i.n);
  let l = F.sun.xyz;

  if (id == 12u) {
    let s1 = nz(p * 1.7);
    let s2 = nz(p * 6.5);
    n = normalize(n + (s2.xyz - 0.5) * 0.55 + (s1.xyz - 0.5) * 0.5);
    let pale = smoothstep(0.66, 0.82, i.m.y);
    var alb = mix(mix(m.a, m.b, smoothstep(0.35, 0.65, s1.x)), mix(vec3f(0.27, 0.22, 0.165), vec3f(0.44, 0.38, 0.30), s1.x), pale);
    alb *= 0.62 + 0.7 * s2.z;
    let wet = 1.0 - smoothstep(0.02, 0.12 + 0.08 * s1.x, p.y);
    alb *= mix(1.0, 0.45, wet);
    alb = mix(alb, vec3f(0.05, 0.068, 0.010), smoothstep(0.55, 0.7, s1.z + n.y * 0.15) * 0.5 * (1.0 - pale));
    let sh = sunVisibility(p, n);
    let a = ambient(p, n, v);
    let nl = sat(dot(n, l));
    let r = mix(0.55, 0.24, wet);
    var col = alb * (SUN * F.sun.w * nl * sh + a.e * (0.35 + 0.65 * sat(n.y * 0.6 + 0.6)));
    col += SUN * F.sun.w * sh * nl * ggx(n, v, l, r) * 0.04 + a.e * (0.02 + 0.3 * pow(1.0 + min(0.0, dot(v, n)), 5.0)) * mix(0.6, 1.6, wet);
    if (p.y < 0.0) { col *= 0.8 + caustics(p) * 0.6; }
    return finish(col, p, v);
  }

  if (dot(n, v) > 0.0) { n = -n; }
  let hue = sat(i.m.y * 0.62 + 0.42 + (i.m.w - 0.5) * 0.42);
  var alb = mix(m.a, m.b, hue);
  var tr = m.t * mix(0.72, 1.25, hue);
  let across = abs(i.uv.x);
  if (i.uv.x > 2.5) {
    alb = vec3f(0.060, 0.058, 0.022);
    tr = vec3f(0.0);
  } else {
    let rib = 1.0 - smoothstep(0.03, 0.10, across);
    alb = mix(alb, alb * 1.7 + vec3f(0.018, 0.022, 0.004), rib * m.rib);
    if (m.veins > 0.0) {
      let q = abs(fract(i.uv.y * m.veins - across * 0.9) - 0.5);
      let vein = 1.0 - smoothstep(0.02, 0.13, q);
      alb *= 1.0 + 0.30 * vein;
      tr *= 1.0 - 0.28 * vein;
      n = normalize(n + normalize(i.n) * 0.0 + vec3f(0.0, (q - 0.25) * 0.55, 0.0));
    }
    let blotch = nz(p * 2.1);
    alb *= 0.74 + 0.52 * blotch.x;
    let age = smoothstep(0.955, 0.995, i.m.w) * step(f32(id), 4.0);
    alb = mix(alb, vec3f(0.20, 0.135, 0.030), age * 0.75);
  }
  alb *= i.m.z;
  tr *= i.m.z;

  // Leaves deep in a cluster sit in their neighbours' shade
  let root = mix(0.42, 1.0, smoothstep(0.0, 0.55, i.uv.y));
  let sh = sunVisibility(p, n * 0.4);
  let a = ambient(p, n, v);
  let nl = dot(n, l);
  var col = alb * (SUN * F.sun.w * sat(nl) * sh + a.e * root);
  col += tr * (SUN * F.sun.w * sat(-nl * 0.85 + 0.12) * sh + a.back * 0.75 * root);
  // Waxy cuticle: sun glint plus a broad cool sky sheen on upward faces
  let fres = 0.035 + 0.55 * pow(1.0 + min(0.0, dot(v, n)), 5.0) * (1.0 - m.rough);
  col += SUN * F.sun.w * sh * sat(nl) * ggx(n, v, l, m.rough) * 0.045;
  let rv = reflect(v, n);
  let gloss = smoothstep(0.1, 0.85, rv.y);
  col += SKY * a.vis * gloss * fres * (1.0 - m.rough) * 0.95 * root;
  return finish(col, p, v);
}

// ---------- Waterfall strands and splash ----------
struct FallV { @builtin(position) pos: vec4f, @location(0) p: vec3f, @location(1) uv: vec2f, @location(2) sk: vec2f };
@vertex fn fallVS(@location(0) p: vec3f, @location(1) uv: vec2f, @location(2) sk: vec2f) -> FallV {
  return FallV(project(p), p, uv, sk);
}
@fragment fn fallFS(i: FallV) -> @location(0) vec4f {
  clipPlane(i.p);
  let t = F.res.z * F.right.w;
  let s = textureSampleLevel(skyVol, linClamp, (i.p + vec3f(0.0, 0.25, -0.5) - F.volOrigin.xyz) / F.volSize.xyz, 0.0).w;
  let light = SKY * (0.34 + s * 2.5) + SUN * F.sun.w * 0.16 * sunVisibility(i.p + vec3f(0.0, 0.0, -0.3), vec3f(0.0));
  if (i.sk.y > 0.5) {
    let n1 = nz(vec3f(i.p.x * 0.55, i.p.y * 0.8 - t * 0.28, i.sk.x + t * 0.06)).x;
    let n2 = nz(vec3f(i.p.x * 1.4, i.p.y * 1.7 - t * 0.55, i.sk.x * 0.7)).x;
    let shape = exp(-i.uv.x * i.uv.x * 3.2) * pow(1.0 - i.uv.y, 1.5) * smoothstep(0.0, 0.05, i.uv.y + 0.03);
    let al = sat(shape * (0.35 + 1.5 * smoothstep(0.34, 0.66, n1 * 0.6 + n2 * 0.4)) * 0.62);
    return vec4f(light * 0.95 * al, al);
  }
  // Texture speeds up with fall distance, so threads stretch as they drop
  let fall = sqrt(i.uv.y + 0.05);
  let y = fall * 1.25 - t * 0.85;
  let x = i.p.x;
  let a = nz(vec3f(x * 1.35, y * 0.23, i.sk.x * 0.13)).x;
  let b = nz(vec3f(x * 3.6, y * 0.42, i.sk.x * 0.29 + 0.5)).x;
  let c = nz(vec3f(x * 8.5, y * 0.8, i.sk.x * 0.41)).z;
  let th = a * 0.45 + b * 0.38 + c * 0.22;
  let edge = 1.0 - smoothstep(0.45, 1.0, abs(i.uv.x) + (b - 0.5) * 0.9);
  let tear = smoothstep(0.40, 0.58, th + 0.10 * exp(-i.uv.y * 1.2));
  let al = sat(edge * mix(0.16, 0.95, tear)) * smoothstep(0.0, 0.05, i.uv.y + 0.02);
  let col = light * mix(0.34, 1.12, smoothstep(0.42, 0.66, th));
  return vec4f(col * al, al);
}

// ---------- Water surface ----------
struct WaterV { @builtin(position) pos: vec4f, @location(0) p: vec3f };
@vertex fn waterVS(@builtin(vertex_index) k: u32) -> WaterV {
  let c = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0))[k];
  let p = vec3f(mix(-8.0, 8.5, c.x), 0.0, mix(-7.6, 12.0, c.y));
  return WaterV(project(p), p);
}
fn ripple(xz: vec2f, t: f32) -> f32 {
  let a = nz(vec3f(xz * vec2f(0.10, 0.19) + vec2f(t * 0.006, -t * 0.014), t * 0.016)).x;
  let b = nz(vec3f(xz * vec2f(0.27, 0.52) + vec2f(-t * 0.010, -t * 0.028), t * 0.032 + 0.3)).x;
  let d = length(xz - vec2f(-1.5, 9.9));
  let ring = sin(d * 7.5 - t * 4.6) * exp(-d * 0.55) * 0.30;
  return a * 1.0 + b * 0.42 + ring;
}
@fragment fn waterFS(i: WaterV) -> @location(0) vec4f {
  let p = i.p;
  let t = F.res.z;
  let v = normalize(p - F.cam.xyz);
  let dist = length(p - F.cam.xyz);
  let e = 0.03 + dist * 0.004;
  let h = ripple(p.xz, t);
  let g = vec2f(ripple(p.xz + vec2f(e, 0.0), t) - h, ripple(p.xz + vec2f(0.0, e), t) - h) / e;
  let uv = i.pos.xy / F.res.xy;
  if (F.flags.y > 0.5) {
    // From below: compressed, rippled world inside Snell's window, mirror-dark water outside it
    let n = normalize(vec3f(-g.x * 0.20, -1.0, -g.y * 0.20));
    let c = sat(-dot(v, n));
    let k = 1.0 - 1.77 * (1.0 - c * c);
    let duv = n.xz * vec2f(0.34, 0.30);
    let above = textureSampleLevel(reflTex, linClamp, 1.0 - abs(1.0 - abs(uv + duv)), 0.0).rgb; // mirrored at the frame edge
    let win = smoothstep(-0.55, 0.30, k);
    let s = textureSampleLevel(skyVol, linClamp, (vec3f(p.x, 0.5, p.z) - F.volOrigin.xyz) / F.volSize.xyz, 0.0).w;
    let tir = vec3f(0.006, 0.050, 0.058) * (0.6 + 2.2 * s);
    return vec4f(mix(tir, above * vec3f(0.80, 1.05, 0.98) * 1.35 + tir * 0.3, win), 1.0);
  }
  let calm = 0.060 / (1.0 + dist * 0.035);
  let n = normalize(vec3f(-g.x * calm, 1.0, -g.y * calm));
  let c = sat(-dot(v, n));
  let fr = 0.02 + 0.98 * pow(1.0 - c, 5.0);
  // Screen-space offset of the planar mirror; vertical smear gives the long streaks
  let d = vec2f(n.x * 0.85, abs(n.z) * 1.7 + abs(n.x) * 0.5) * (0.55 + 1.6 / (1.0 + dist * 0.25)) * clamp(F.cam.y * 1.1, 0.06, 1.0);
  var refl = vec3f(0.0);
  for (var k = 0; k < 7; k++) {
    let m = (f32(k) + 0.5) / 7.0;
    refl += textureSampleLevel(reflTex, linClamp, clamp(uv + d * (0.35 + 1.3 * m) + vec2f(0.0, 0.012 * m), vec2f(0.002), vec2f(0.998)), 0.0).rgb;
  }
  refl /= 7.0;
  let sh = sunVisibility(p, vec3f(0.0));
  var a = sat(fr * 0.96 + 0.035);
  var col = refl * a;
  col += SUN * F.sun.w * sh * ggx(n, v, F.sun.xyz, 0.10) * 0.02;
  // Plunge foam
  let fd = length((p.xz - vec2f(-1.47, 9.82)) * vec2f(0.72, 1.0));
  let f1 = nz(vec3f(p.xz * 0.9 - vec2f(0.0, t * 0.05), t * 0.07)).x;
  let f2 = nz(vec3f(p.xz * 2.7, t * 0.16)).x;
  let foam = sat(exp(-fd * fd * 2.1) * 1.35 * smoothstep(0.30, 0.62, f1 * 0.5 + f2 * 0.5 + 0.22 * exp(-fd * 2.0)));
  let s = textureSampleLevel(skyVol, linClamp, (p + vec3f(0.0, 0.4, 0.0) - F.volOrigin.xyz) / F.volSize.xyz, 0.0).w;
  col = mix(col, SKY * (0.14 + s * 1.5), foam);
  a = mix(a, 1.0, foam);
  return vec4f(col, a);
}

// ---------- Shadow casters ----------
@vertex fn rockShadow(@location(0) p: vec3f) -> @builtin(position) vec4f { return F.sunVP * vec4f(p, 1.0); }
@vertex fn plantShadow(i: PlantIn) -> @builtin(position) vec4f { return F.sunVP * vec4f(placePlant(i)[0], 1.0); }
