// Half-resolution volumetrics + ambient occlusion, bloom, and the filmic grade.

override FOG_STEPS: i32 = 26;
override AO_STEPS: i32 = 10;
override BLUR_RAD: i32 = 6;
override UP_LO: i32 = -1;
override UP_HI: i32 = 2;

struct Frame {
  vp: mat4x4f, sunVP: mat4x4f,
  cam: vec4f, res: vec4f, sun: vec4f, fwd: vec4f, right: vec4f, params: vec4f, flags: vec4f,
  volOrigin: vec4f, volSize: vec4f,
};
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var linClamp: sampler;
@group(0) @binding(2) var linRepeat: sampler;
@group(0) @binding(3) var depthTex: texture_depth_multisampled_2d;
@group(0) @binding(4) var shadowMap: texture_depth_2d;
@group(0) @binding(5) var shadowCmp: sampler_comparison;
@group(0) @binding(6) var skyVol: texture_3d<f32>;
@group(0) @binding(7) var noiseVol: texture_3d<f32>;
@group(0) @binding(8) var lutMist: texture_3d<f32>;
@group(0) @binding(9) var lutWater: texture_3d<f32>;
@group(0) @binding(10) var srcA: texture_2d<f32>;
@group(0) @binding(11) var srcB: texture_2d<f32>;
@group(0) @binding(12) var srcC: texture_2d<f32>;
@group(0) @binding(13) var srcD: texture_2d<f32>;

struct V { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn quadVS(@builtin(vertex_index) k: u32) -> V {
  let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[k];
  return V(vec4f(p, 0.0, 1.0), p * vec2f(0.5, -0.5) + 0.5);
}
fn sat(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
fn linearZ(d: f32) -> f32 { let n = F.flags.z; let f = F.flags.w; return n * f / (d * (f - n) + n); }
fn ray(uv: vec2f) -> vec3f {
  let up = cross(F.fwd.xyz, F.right.xyz);
  let q = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  return F.fwd.xyz + F.right.xyz * (q.x * F.res.w / F.cam.w) + up * (q.y / F.cam.w);
}
fn ign(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715)))); }
fn lutX(tau: f32) -> f32 { return sat((-0.72 + sqrt(0.5184 + 17.6 * max(0.0, tau))) / 8.8); }
fn lutUv(p: vec3f) -> vec3f { return clamp(p, vec3f(0.0), vec3f(1.0)) * (31.0 / 32.0) + 0.5 / 32.0; }
fn depthAt(c: vec2i) -> f32 {
  return textureLoad(depthTex, clamp(c, vec2i(0), vec2i(F.res.xy) - 1), 0);
}

struct Half { @location(0) fog: vec4f, @location(1) ao: vec4f };
@fragment fn halfFS(i: V) -> Half {
  let full = vec2i(i.pos.xy) * 2;
  let z = linearZ(depthAt(full));
  let r = ray(i.uv);
  let len = length(r);
  let d = r / len;
  let eye = F.cam.xyz;
  let end = min(z * len, 24.0);
  let j = ign(floor(i.pos.xy) + 5.588 * floor(fract(F.res.z * 8.0) * 8.0));
  let under = F.flags.y > 0.5;
  let sun = F.sun.xyz;
  let mu = dot(d, sun);

  // Axes across the sun direction: streaks constant along the light read as diagonal beams
  let bx = normalize(cross(sun, vec3f(0.0, 0.0, 1.0)));
  let by = cross(bx, sun);

  var T = 1.0;
  var acc = vec3f(0.0);
  let N = FOG_STEPS;
  for (var k = 0; k < N; k++) {
    let a = (f32(k) + j) / f32(N);
    let t = end * a * (0.35 + 0.65 * a) + 0.05;
    let dt = end / f32(N) * (0.35 + 1.3 * a);
    let p = eye + d * t;
    let s = textureSampleLevel(skyVol, linClamp, (p - F.volOrigin.xyz) / F.volSize.xyz, 0.0).w;
    let c = F.sunVP * vec4f(p, 1.0);
    let sh = textureSampleCompareLevel(shadowMap, shadowCmp, c.xy * vec2f(0.5, -0.5) + 0.5, c.z - 0.001);
    let q = vec2f(dot(p, bx), dot(p, by));
    if (under && p.y < 0.0) {
      let ca = textureSampleLevel(noiseVol, linRepeat, vec3f(q * 0.34 + F.res.z * 0.006, F.res.z * 0.02), 0.0).w;
      let beam = pow(sat(ca * 1.15), 6.0) * exp(p.y * 0.45);
      let sg = 0.20;
      let w = textureSampleLevel(lutWater, linClamp, lutUv(vec3f(lutX(t * 0.16), mu * 0.5 + 0.5, 0.5 + d.y * 0.5)), 0.0).rgb;
      let st = exp(-sg * dt);
      let L = w * vec3f(0.10, 0.34, 0.47) * (0.10 + 1.3 * s * exp(p.y * 0.3)) + vec3f(0.07, 0.25, 0.30) * beam * (0.20 + 1.4 * s);
      acc += T * (1.0 - st) * L;
      T *= st;
      continue;
    }
    // Sage haze: clear foreground, building through the mid-ground, dense at the falls
    let fp = (p - vec3f(-1.45, 0.25, 9.9)) * vec3f(0.62, 0.55, 0.50);
    let n = textureSampleLevel(noiseVol, linRepeat, p * 0.09 + vec3f(F.res.z * 0.006, -F.res.z * 0.004, 0.0), 0.0).x;
    let back = smoothstep(2.5, 12.0, p.z);
    let sg = F.fwd.w * ((0.003 + 0.098 * back * (0.45 + 1.1 * n)) + 0.34 * exp(-dot(fp, fp)) * (0.3 + 1.3 * n) + 0.030 * smoothstep(11.0, 14.5, p.z));
    let g1 = textureSampleLevel(noiseVol, linRepeat, vec3f(q * vec2f(0.19, 0.07), 0.37), 0.0).x;
    let g2 = textureSampleLevel(noiseVol, linRepeat, vec3f(q * vec2f(0.62, 0.20), 0.81), 0.0).x;
    let gobo = smoothstep(0.42, 0.68, g1 * 0.62 + g2 * 0.38);
    let m = textureSampleLevel(lutMist, linClamp, lutUv(vec3f(lutX(0.35), mu * 0.5 + 0.5, p.y / 8.0)), 0.0).rgb;
    let zone = smoothstep(1.0, 5.0, p.z) * (1.0 - smoothstep(10.0, 12.5, p.z));
    let L = vec3f(0.80, 0.93, 0.76) * s * (0.74 + 0.5 * m) + vec3f(1.0, 0.95, 0.78) * m * (F.sun.w * sh * (0.05 + 0.20 * gobo));
    let sgB = sg + F.fwd.w * 0.075 * gobo * sh * zone;
    let st = exp(-sgB * dt);
    acc += T * (1.0 - st) * L;
    T *= st;
  }

  // Contact occlusion between leaves
  var occ = 0.0;
  let rot = ign(i.pos.xy * 1.7 + 11.0) * 6.283;
  let rad = clamp(0.20 * F.cam.w / z * F.res.y * 0.5, 4.0, 70.0);
  let aoN = AO_STEPS;
  for (var k = 0; k < aoN; k++) {
    let a = rot + f32(k) * 2.39996;
    let rr = rad * sqrt((f32(k) + 0.6) / f32(aoN));
    let q = linearZ(depthAt(full + vec2i(vec2f(cos(a), sin(a)) * rr)));
    let dz = z - q;
    occ += smoothstep(0.012, 0.10, dz) * (1.0 - smoothstep(0.25, 0.9, dz));
  }
  var o: Half;
  o.fog = vec4f(acc, T);
  o.ao = vec4f(sat(1.0 - occ / f32(aoN) * 1.25), min(z, 60.0) / 60.0, 0.0, 1.0);
  return o;
}

@fragment fn downFS(i: V) -> @location(0) vec4f {
  let px = 1.0 / vec2f(textureDimensions(srcA));
  var c = vec3f(0.0);
  for (var k = 0; k < 4; k++) {
    let o = vec2f(f32(k & 1) * 2.0 - 1.0, f32(k >> 1) * 2.0 - 1.0);
    c += min(textureSampleLevel(srcA, linClamp, i.uv + o * px, 0.0).rgb, vec3f(6.0));
  }
  return vec4f(c * 0.25, 1.0);
}
fn blur(uv: vec2f, dir: vec2f) -> vec4f {
  let px = dir / vec2f(textureDimensions(srcA));
  var c = vec3f(0.0);
  var w = 0.0;
  for (var k = -BLUR_RAD; k <= BLUR_RAD; k++) {
    let g = exp(-f32(k * k) / 14.0);
    c += textureSampleLevel(srcA, linClamp, uv + px * f32(k) * 1.5, 0.0).rgb * g;
    w += g;
  }
  return vec4f(c / w, 1.0);
}
@fragment fn blurX(i: V) -> @location(0) vec4f { return blur(i.uv, vec2f(1.0, 0.0)); }
@fragment fn blurY(i: V) -> @location(0) vec4f { return blur(i.uv, vec2f(0.0, 1.0)); }

fn filmic(x: vec3f) -> vec3f {
  let y = max(vec3f(0.0), x - 0.0125);
  return (y * (2.51 * y + 0.03)) / (y * (2.43 * y + 0.59) + 0.14);
}
@fragment fn finalFS(i: V) -> @location(0) vec4f {
  let c = vec2i(i.pos.xy);
  var hdr = textureLoad(srcA, c, 0).rgb;
  let z = min(linearZ(depthAt(c)), 60.0) / 60.0;

  // Depth-aware upsample of fog and AO
  let hs = vec2f(textureDimensions(srcB));
  let hp = i.uv * hs - 0.5;
  let b = floor(hp);
  let f = hp - b;
  var fog = vec4f(0.0);
  var ao = 0.0;
  var w = 0.0;
  for (var y = UP_LO; y <= UP_HI; y++) { for (var x = UP_LO; x <= UP_HI; x++) {
    let q = clamp(vec2i(b) + vec2i(x, y), vec2i(0), vec2i(hs) - 1);
    let a = textureLoad(srcC, q, 0).xy;
    let o = vec2f(f32(x), f32(y)) - f;
    let k = exp(-dot(o, o) * 0.55) * (1e-4 + exp(-abs(a.y - z) / (z * 0.03 + 1e-4)));
    fog += textureLoad(srcB, q, 0) * k;
    ao += a.x * k;
    w += k;
  } }
  fog /= w;
  ao /= w;

  hdr *= mix(0.30, 1.0, ao);
  hdr = hdr * fog.a + fog.rgb;
  hdr = mix(hdr, textureSampleLevel(srcD, linClamp, i.uv, 0.0).rgb, 0.055);

  hdr = hdr / (1.0 + max(vec3f(0.0), hdr - 0.16) * 0.95); // hold detail in sunlit leaves

  let d = (i.uv - 0.5) * vec2f(1.15, 1.0);
  hdr *= 1.0 - 0.62 * dot(d, d);
  var x = filmic(hdr * F.params.y);

  // Grade: pull greens toward olive, hold highlights warm and let shadows settle cool-neutral
  let l = dot(x, vec3f(0.2126, 0.7152, 0.0722));
  let green = sat((x.g - max(x.r, x.b)) * 3.0);
  x = mix(x, vec3f(l), 0.06 + 0.16 * green);
  x += vec3f(0.018, 0.004, -0.008) * smoothstep(0.15, 0.7, l);
  x = mix(x * vec3f(0.97, 1.0, 1.03), x, smoothstep(0.0, 0.25, l));
  x = pow(clamp(x, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
  x += (ign(i.pos.xy + 0.5) - 0.5) / 255.0;
  return vec4f(x, 1.0);
}
