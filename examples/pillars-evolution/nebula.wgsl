// Volumetric nebula over the distilled astro-sim field: compose -> light -> march -> composite.

struct Epoch { id: f32, weight: f32, contraction: f32, settle: f32, shear: f32, blast: f32, sweep: f32, disc: f32 }

struct Cosmos {
  eye: vec3f, tanHalf: f32,
  right: vec3f, aspect: f32,
  up: vec3f, time: f32,
  fwd: vec3f, clock: f32,
  epochA: Epoch,
  epochB: Epoch,
  sii: vec3f, refresh: f32,
  ha: vec3f, frame: f32,
  oiii: vec3f, pad2: f32,
  dust: vec3f, ir: f32,
  extinction: vec3f, opacity: f32,
  key: vec4f,
  progenitor: vec4f,
  starTint: vec3f, hex: f32,
  youngTint: vec3f, pad3: f32,
  blastRadius: f32, shell: f32, flash: f32, shred: f32,
  erosion: f32, warp: f32, starless: f32, seam: f32,
  galaxy: f32, starfield: f32, ignite: f32, pad4: f32,
  size: vec2f, texel: vec2f,
  band: vec4f,
  young: array<vec4f, 8>,
  jet: array<vec4f, 8>,
  sprite: array<vec4f, 14>,
  physics: vec4f,
}

const CENTER = vec3f(0.0, -0.2, 0.0);
const HALF = vec3f(2.0, 1.7, 1.1);
const SIGMA = 34.0;
// From the teacher's S_64 adding-doubling oracle (albedo 0.62, g 0.65): T(tau) ~ exp(-0.53 tau).
const ALBEDO = 0.62;
const HG_G = 0.65;
const DIFFUSION = 0.53;

override MAX_STEPS: u32 = 96u;
override STEP_MIN: f32 = 0.016;
override STEP_FINE: f32 = 0.0075;
override STEP_MAX: f32 = 0.075;

@group(0) @binding(0) var<uniform> U: Cosmos;
@group(0) @binding(1) var wrap: sampler;
@group(0) @binding(2) var clampS: sampler;
@group(0) @binding(3) var noiseTex: texture_3d<f32>;
@group(0) @binding(4) var fieldTex: texture_3d<f32>;
@group(0) @binding(5) var mediumTex: texture_3d<f32>;
@group(0) @binding(6) var lightTex: texture_3d<f32>;
@group(0) @binding(7) var volumeTex: texture_2d<f32>;
@group(0) @binding(8) var noiseOut: texture_storage_3d<rgba8unorm, write>;
@group(0) @binding(9) var mediumOut: texture_storage_3d<rgba16float, write>;
@group(0) @binding(10) var lightOut: texture_storage_3d<rgba16float, write>;

fn hash3(v: vec3u) -> vec3f {
  var q = v * 1664525u + 1013904223u;
  q.x += q.y * q.z; q.y += q.z * q.x; q.z += q.x * q.y;
  q ^= q >> vec3u(16u);
  q.x += q.y * q.z; q.y += q.z * q.x; q.z += q.x * q.y;
  return vec3f(q) * (1.0 / 4294967296.0);
}

// ---- tileable sub-grid turbulence, baked once ----------------------------------------------------

fn gradientNoise(p: vec3f, period: u32, seed: u32) -> f32 {
  let i = vec3u(floor(p)); let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  var s = 0.0;
  for (var c = 0u; c < 8u; c++) {
    let o = vec3u(c & 1u, (c >> 1u) & 1u, c >> 2u);
    let g = hash3((i + o) % period + seed * 131u) * 2.0 - 1.0;
    let w = mix(1.0 - u, u, vec3f(o));
    s += dot(g, f - vec3f(o)) * w.x * w.y * w.z;
  }
  return s;
}
fn worley(p: vec3f, period: u32, seed: u32) -> f32 {
  let i = vec3i(floor(p)); let f = fract(p);
  var d = 1.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let o = vec3i(x, y, z);
    let cell = vec3u((i + o + i32(period)) % i32(period)) + seed * 57u;
    let r = vec3f(o) + hash3(cell) - f;
    d = min(d, dot(r, r));
  } } }
  return sqrt(d);
}

@compute @workgroup_size(4, 4, 4)
fn bake_noise(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec3f(id) + 0.5) / f32(textureDimensions(noiseOut).x);
  var billow = 0.0; var ridge = 0.0; var coarse = 0.0; var fine = 0.0;
  var amp = 1.0; var period = 4u; var total = 0.0;
  for (var o = 0u; o < 4u; o++) {
    let x = p * f32(period);
    billow += amp * gradientNoise(x, period, o);
    ridge += amp * (1.0 - abs(gradientNoise(x + 0.37, period, o + 7u)) * 3.2);
    total += amp; amp *= 0.55; period *= 2u;
  }
  amp = 0.6; period = 5u;
  for (var o = 0u; o < 3u; o++) {
    coarse += amp * (1.0 - worley(p * f32(period), period, o));
    fine += amp * (1.0 - worley(p * f32(period * 2u), period * 2u, o + 5u));
    amp *= 0.5; period *= 2u;
  }
  textureStore(noiseOut, id, clamp(vec4f(billow * 0.85 + 0.5, coarse / 1.05, fine / 1.05, ridge / total), vec4f(0.0), vec4f(1.0)));
}

// Two-armed trailing density wave.
fn spiral(p: vec3f, r: f32) -> f32 {
  let c = 0.5 + 0.5 * cos(2.0 * (atan2(p.z, p.x) - 3.0 * log(r + 0.1) - U.clock * 1.4));
  return c * c * (0.35 + 0.65 * c);
}

fn noise(p: vec3f) -> vec4f { return textureSampleLevel(noiseTex, wrap, p, 0.0); }

// ---- compose: advect the two active epochs and crossfade ------------------------------------------

fn taper(x: f32) -> f32 {
  let a = abs(x);
  return sign(x) * (min(a, 0.8) + 0.17 * (1.0 - exp(-max(a - 0.8, 0.0) / 0.35)));
}

fn sampleEpoch(world: vec3f, e: Epoch, n: vec4f) -> vec4f {
  // Sedov Lagrangian map: gas inside the shock comes from r_src = R (r/R)^k, piling up at the shell.
  let d = world - U.progenitor.xyz;
  let r = max(length(d), 1e-3);
  let front = e.blast * (1.0 + 0.5 * (n.x - 0.5));
  let x = clamp(r / max(front, 1e-3), 0.0, 1.0);
  let hit = r < front;
  let pull = select(1.0, pow(x, e.sweep - 1.0), hit);
  let pile = select(1.0, min(e.sweep * pow(x, 3.0 * e.sweep - 3.0), 3.5), hit);
  var p = U.progenitor.xyz + d * pull;

  p *= vec3f(1.0, e.settle, 1.0) * e.contraction;
  let rc = length(p.xz);
  let turn = e.shear * log2(rc + 0.22);
  let c = cos(turn); let s = sin(turn);
  p = vec3f(c * p.x - s * p.z, p.y, s * p.x + c * p.z);

  let cloud = 1.0 - min(e.id, 1.0);
  let outer = smoothstep(0.75, 1.4, abs(p.x)) * (1.0 - e.disc);
  let q = vec3f(taper(p.x), p.y + (n.y - 0.5) * 0.42 * outer, taper(p.z + (n.x - 0.5) * 0.3 * outer));
  let discFade = (1.0 - smoothstep(0.7, 1.08, rc)) * (1.0 - smoothstep(0.55, 1.0, abs(p.y)));
  let cloudFade = 1.0 - smoothstep(0.8, 1.7, length(p * vec3f(0.85, 1.15, 0.9)));
  let fade = mix(1.0, discFade, e.disc) * mix(1.0, cloudFade, cloud);

  let n3 = f32(textureDimensions(fieldTex).x);
  let uvw = clamp(q * 0.5 + 0.5, vec3f(0.5 / n3), vec3f(1.0 - 0.5 / n3));
  let v = textureSampleLevel(fieldTex, clampS, vec3f(uvw.xy, (uvw.z + e.id) * 0.25), 0.0);
  let wave = mix(1.0, 0.25 + 0.75 * spiral(world, length(world.xz)), e.disc);
  return v * vec4f(sqrt(pile) * mix(1.0, 0.5 * wave, e.disc), vec3f(pile * wave)) * fade;
}

// Evaporating gas streams away from the cluster, so sub-grid structure is stretched along its rays.
fn flow(p: vec3f) -> vec3f {
  let axis = normalize(vec3f(-0.14, 1.0, -0.1));
  return p - axis * dot(p, axis) * 0.58 * (1.0 - U.galaxy) + vec3f(0.0, U.time * 0.0035, U.time * 0.0012);
}

@compute @workgroup_size(4, 4, 4)
fn compose(@builtin(global_invocation_id) id: vec3u) {
  let uvw = (vec3f(id) + 0.5) / vec3f(textureDimensions(mediumOut));
  let world = CENTER + (uvw * 2.0 - 1.0) * HALF;
  let n = noise(world * 0.47 + vec3f(0.0, U.time * 0.0016, 0.0));
  let m = noise(world.zxy * 0.9 + 0.31);
  let a = noise(flow(world) * 0.92);
  let a2 = noise(flow(world) * 2.1 + (a.xyz - 0.5) * 0.25);
  let calm = smoothstep(-0.9, -0.3, world.y);
  let shift = mix(0.5, 1.0, calm) * ((a.xwy - 0.5) * vec3f(0.12, 0.3, 0.17) + (a2.xwz - 0.5) * vec3f(0.07, 0.12, 0.07));
  let p = world + (vec3f(n.x, m.x, n.y * 0.5 + m.y * 0.5) - 0.5) * U.warp * 2.2 + shift * (0.35 + 1.3 * U.erosion + 1.5 * U.shred);
  var v = sampleEpoch(p, U.epochA, n) * U.epochA.weight + sampleEpoch(p, U.epochB, n) * U.epochB.weight;
  let carve = min((U.erosion + U.shred) * mix(0.3, 1.0, calm) * (0.72 * (1.0 - a.y) + 0.22 * (1.0 - a2.y)), 0.9);
  v.x = mix((smoothstep(0.2, 0.66, v.x) - carve) / (1.0 - carve), v.x, U.galaxy);

  // O++ gas is fully ionised hydrogen too, so each band sees its own share of the same hot gas.
  let wisp = a.x * a.x * (0.35 + 1.5 * a.w * a.w);
  let hot = max(v.w - 0.38, 0.0) * 1.1 + v.w * 0.1;
  let hydrogen = dot(U.band.xyz, vec3f(0.24, 0.4, 0.1)); let oxygen = dot(U.band.xyz, vec3f(0.5, 0.3, 0.5));
  let lines = vec3f(v.y * 0.9, v.z * (0.9 - 0.5 * U.starless) + hot * hydrogen, hot * oxygen * (0.55 + 1.1 * smoothstep(-0.3, 1.1, world.y)));
  v = vec4f(v.x, lines * (0.03 + wisp) * (1.0 - 0.55 * U.ir) * (1.0 + 0.8 * U.galaxy));
  let edge = 1.0 - smoothstep(vec3f(0.78, 0.86, 0.82), vec3f(1.0), abs(uvw * 2.0 - 1.0));
  textureStore(mediumOut, id, v * edge.x * mix(edge.y, 1.0, step(world.y, 0.0)) * edge.z);
}

fn toUvw(p: vec3f) -> vec3f { return (p - CENTER) / HALF * 0.5 + 0.5; }
fn body(d: f32) -> f32 { return smoothstep(0.06, 0.5, d); }
fn medium(p: vec3f) -> vec4f { return textureSampleLevel(mediumTex, clampS, toUvw(p), 0.0); }

// ---- light: stellar transmittance, protostellar glow, dilated occupancy ----------------------------

fn starDepth(p: vec3f, star: vec3f) -> f32 {
  let d = star - p; let len = length(d);
  let count = 22.0;
  var tau = 0.0; var last = 0.0;
  for (var i = 1.0; i <= count; i += 1.0) {
    let t = pow(i / count, 1.5) * len;
    tau += body(medium(p + d / len * (t + last) * 0.5).x) * (t - last);
    last = t;
  }
  return tau * SIGMA;
}

@compute @workgroup_size(4, 4, 4)
fn light(@builtin(global_invocation_id) id: vec3u) {
  let uvw = (vec3f(id) + 0.5) / vec3f(textureDimensions(lightOut));
  let p = CENTER + (uvw * 2.0 - 1.0) * HALF;
  var near = smoothstep(0.0, 0.25, medium(p).x);
  for (var i = 0u; i < 6u; i++) {
    let s = select(-0.045, 0.045, (i & 1u) == 1u);
    near = max(near, smoothstep(0.0, 0.25, medium(p + select(vec3f(0.0), vec3f(s), vec3u(i >> 1u) == vec3u(0u, 1u, 2u))).x));
  }
  var glow = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let d = p - U.young[i].xyz; let r2 = dot(d, d);
    glow += U.young[i].w * (exp(-r2 * 1400.0) * 1.6 + 0.0012 / (r2 + 0.0012) * exp(-sqrt(r2) * 8.0));
  }
  textureStore(lightOut, id, vec4f(starDepth(p, U.key.xyz), starDepth(p, U.progenitor.xyz), glow, near));
}

// ---- march ------------------------------------------------------------------------------------------

struct Varying { @builtin(position) at: vec4f, @location(0) ndc: vec2f }

@vertex fn screen(@builtin(vertex_index) i: u32) -> Varying {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  return Varying(vec4f(p, 0.0, 1.0), p);
}

fn henyey(c: f32, g: f32) -> f32 {
  let k = 1.0 + g * g - 2.0 * g * c;
  return (1.0 - g * g) / (k * sqrt(k));
}

struct Gas { rho: f32, b: vec4f }

// Grid density displaced and eroded by turbulence finer than a grid cell.
fn gas(p: vec3f) -> Gas {
  let f = flow(p);
  let b = noise(vec3f(f.x * 0.94 + f.z * 0.34, f.y + f.x * 0.11, f.z * 0.94 - f.x * 0.34) * 2.6);
  let base = medium(p + (b.xwz - 0.5) * vec3f(0.06, 0.1, 0.06) * (0.35 + 1.3 * U.erosion + 1.5 * U.shred)).x;
  let e = min((U.erosion + U.shred) * 0.5 * (1.0 - b.z), 0.9);
  return Gas(smoothstep(0.0, 0.42, (base - e) / (1.0 - e)), b);
}

fn sky(rd: vec3f) -> vec3f {
  let a = noise(rd * 0.33 + 0.17); let b = noise(rd * 0.9 + vec3f(0.5, 0.2, 0.7) + (a.xyz - 0.5) * 0.2);
  let haze = smoothstep(0.35, 0.75, a.x * 0.6 + b.x * 0.4);
  let lane = smoothstep(0.35, 0.7, b.y * 0.6 + a.y * 0.4);
  let hydrogen = dot(U.band.xyz, vec3f(0.22, 0.34, 0.08)); let oxygen = dot(U.band.xyz, vec3f(0.5, 0.3, 0.42));
  let air = (U.oiii * oxygen * (0.6 + 0.4 * rd.y) + U.ha * hydrogen) * (0.1 + 0.95 * haze * haze) + (U.ha * 0.16 * (1.0 - 0.7 * U.starless) + U.sii * 0.24) * lane * haze;
  return air * mix(0.062, 0.006, max(U.galaxy, U.starless * 0.4)) * mix(1.0, 0.5, U.ir);
}

@fragment fn march(in: Varying) -> @location(0) vec4f {
  let halton = fract(vec2f(0.7548777, 0.5698403) * (U.frame + 1.0)) - 0.5;
  let ndc = in.ndc + halton * 2.0 * fwidth(in.ndc);
  let rd = normalize(U.fwd + U.right * ndc.x * U.tanHalf * U.aspect + U.up * ndc.y * U.tanHalf);
  let inv = 1.0 / rd;
  let ta = (CENTER - HALF - U.eye) * inv; let tb = (CENTER + HALF - U.eye) * inv;
  let lo = min(ta, tb); let hi = max(ta, tb);
  let t0 = max(max(lo.x, lo.y), max(lo.z, 0.05)); let t1 = min(hi.x, min(hi.y, hi.z));

  var T = vec3f(1.0); var C = vec3f(0.0);
  var reach: array<vec4f, 2>; reach[0] = vec4f(1.0); reach[1] = vec4f(1.0);
  var when: array<vec4f, 2>;
  for (var i = 0u; i < 8u; i++) { when[i >> 2u][i & 3u] = dot(U.young[i].xyz - U.eye, rd); }

  let ign = fract(52.9829189 * fract(dot(floor(in.at.xy), vec2f(0.06711056, 0.00583715))) + U.frame * 0.6180340);
  var t = t0 + STEP_MIN * ign;
  let opacity = SIGMA * U.opacity;
  var inside = false; var stride = 0.0;

  for (var i = 0u; i < MAX_STEPS && t < t1; i++) {
    let p = U.eye + rd * t;
    let uvw = toUvw(p);
    let L = textureSampleLevel(lightTex, clampS, uvw, 0.0);
    var dt = mix(STEP_MAX, STEP_MIN, smoothstep(0.0, 0.1, L.w));
    let m = textureSampleLevel(mediumTex, clampS, uvw, 0.0);
    var S = U.sii * m.y + U.ha * m.z + U.oiii * m.w;
    var sigma = vec3f(0.0);

    if (L.w > 0.004) {
      // Photoevaporating sheath: ionised gas lifting off the lit side of every dense surface.
      let sheath = smoothstep(-0.28, 0.0, m.x) * (1.0 - smoothstep(0.02, 0.2, m.x)) * (1.0 - U.galaxy);
      let a = U.key.xyz - p; let b = U.progenitor.xyz - p;
      S += (U.oiii * 1.7 + U.ha * 0.3) * sheath * (1.0 - 0.72 * U.ir) * smoothstep(-0.55, 0.05, p.y) * smoothstep(0.02, 0.5, L.w) * (U.key.w * exp(-L.x * 0.9) / (0.22 + dot(a, a)) + U.progenitor.w * exp(-L.y * 0.9) / (0.12 + dot(b, b)));
      let g = gas(p);
      let rho = g.rho * (1.0 - U.galaxy);
      if (rho > 0.002 && !inside) {
        inside = true;
        if (stride > STEP_FINE * 1.5) { t -= stride * 0.75; stride = 0.0; continue; }
      }
      inside = rho > 0.002;
      if (rho > 0.002) {
        dt = min(dt, STEP_FINE * mix(1.0, 2.4, U.ir) * (2.4 - 1.4 * T.g));
        let toKey = U.key.xyz - p; let keyLen = length(toKey); let keyDir = toKey / keyLen;
        let toBack = U.progenitor.xyz - p; let backLen = length(toBack); let backDir = toBack / backLen;
        var near = rho;
        if (U.ir < 0.995) { near = mix(gas(p + keyDir * 0.026).rho, rho, U.ir); }
        let tauKey = L.x * 0.8 + near * SIGMA * 0.07;
        let tauBack = L.y * 0.85 + rho * 0.9;
        let fluxKey = U.key.w / (0.22 + keyLen * keyLen);
        let fluxBack = U.progenitor.w / (0.12 + backLen * backLen);
        let ionKey = exp(-tauKey); let ionBack = exp(-tauBack);

        // Photoionisation strata: [O III] outside, H-alpha at the front, [S II] just behind it.
        let skinKey = smoothstep(0.5, 0.95, ionKey) * (1.0 - 0.75 * rho); let skinBack = smoothstep(0.5, 0.95, ionBack) * (1.0 - 0.75 * rho);
        let strata = (U.oiii * skinKey * 1.0 + U.ha * ionKey * smoothstep(0.0, 0.5, ionKey) * 0.5 + U.sii * smoothstep(0.01, 0.3, ionKey) * 0.8) * fluxKey
                   + (U.oiii * skinBack * 1.0 + U.ha * ionBack * 0.5 + U.sii * smoothstep(0.02, 0.4, ionBack) * 0.7) * fluxBack;
        let rim = strata * rho * (1.1 - rho) * SIGMA * mix(1.0, 0.24, U.ir);

        sigma = rho * opacity * U.extinction;
        let phaseKey = mix(0.5, henyey(dot(-keyDir, -rd), HG_G), 0.45);
        let phaseBack = mix(0.4, henyey(dot(-backDir, -rd), HG_G), 0.6);
        let lit = phaseKey * fluxKey * exp(-tauKey * DIFFUSION) + phaseBack * fluxBack * exp(-tauBack * DIFFUSION);
        let warmDust = U.dust * U.dust * (0.3 + 0.9 * g.b.y);
        let scattered = ALBEDO * rho * SIGMA * mix(1.0, 0.34, U.ir) * warmDust * (lit * dot(U.band.xyz, vec3f(0.85, 0.5, 1.5)) + 0.01 + 0.05 * U.ir)
          + ALBEDO * rho * SIGMA * U.starless * mix(1.0, 0.34, U.ir) * (U.starTint * vec3f(0.5, 0.8, 1.0) * 0.06 * exp(-tauKey * 0.55) + U.dust * U.dust * (0.012 + 0.16 * exp(-tauBack * 0.4)) * (0.4 + g.b.y));
        let embedded = rho * SIGMA * U.youngTint * U.youngTint * L.z * mix(0.12, 0.42, U.ir);
        S += rim * 1.15 + scattered + embedded;
      }
    }

    if (U.shell + U.flash > 0.001) {
      let d = p - U.progenitor.xyz; let r = length(d);
      let width = 0.012 + 0.02 * U.blastRadius;
      S += U.flash * vec3f(1.0, 0.94, 0.86) * 0.05 / (r * r + 0.006);
      if (r < U.blastRadius * 1.3 && r > U.blastRadius * 0.5) {
        let w = noise(d / max(r, 1e-3) * 0.3 + 0.21);
        let fil = noise(d * 0.62 + (w.xyz - 0.5) * 0.4);
        let s = (r - U.blastRadius * (1.0 + 0.5 * (w.x - 0.5) + 0.16 * (fil.x - 0.5))) / width;
        if (s < 3.0 && s > -14.0) {
          let knot = noise(d * 1.7 + (fil.xyz - 0.5) * 0.3);
          dt = min(dt, mix(max(width * 0.55, STEP_MIN), STEP_MAX * 0.7, smoothstep(2.5, 6.0, abs(s + 0.8))));
          let thread = smoothstep(0.62, 0.97, fil.w * 0.62 + knot.w * 0.42); let sheet = thread * thread * 3.0;
          let outer = exp(-s * s * 1.3); let inner = exp(-(s + 1.7) * (s + 1.7) * 0.45);
          let web = smoothstep(0.3, -2.0, s) * smoothstep(-14.0, -4.0, s) * sheet * knot.y;
          S += U.shell * (U.oiii * outer * (sheet * 1.7 + 0.1) + (U.ha * 0.9 + U.sii * 1.7) * inner * (sheet * 1.5 + 0.03) + (U.sii * 1.2 + U.ha * 0.3) * web * 0.55);
        }
      }
      S += U.shell * U.oiii * 0.018 * smoothstep(1.05, 0.9, r / max(U.blastRadius, 0.01));
    }

    if (U.galaxy > 0.001) {
      let r = length(p.xz); let y = abs(p.y);
      dt = min(dt, mix(STEP_MAX, 0.0095, exp(-y * 14.0)));
      if (y < 0.2 && r < 1.1) {
        let flat = vec3f(p.x, p.y * 0.3, p.z);
        let n = noise(flat * 0.7); let n2 = noise(p.zyx * 2.3 + (n.xyz - 0.5) * 0.2); let n3 = noise(p * 6.1);
        let arm = spiral(p + vec3f(n.x - 0.5, 0.0, n.y - 0.5) * 0.34 + vec3f(n2.x - 0.5, 0.0, n2.y - 0.5) * 0.1, r);
        let sheet = exp(-y * 48.0) * 1.5 * (1.0 - smoothstep(0.65, 1.05, r));
        let bulge = exp(-length(vec3f(p.x, p.y * 1.6, p.z)) * 17.0) * 17.0 + exp(-r * 7.0 - y * 18.0) * 2.0;
        let grain = 0.35 + 1.5 * n3.y * n3.y;
        let old = vec3f(1.0, 0.72, 0.46) * (bulge + sheet * exp(-r * 2.6) * 2.4 * grain);
        let clusters = vec3f(0.36, 0.6, 1.0) * sheet * exp(-r * 1.1) * arm * (0.25 + 5.0 * n2.y * n2.y * n3.y) * 4.2;
        let knots = smoothstep(0.55, 0.9, n2.z * 0.55 + n3.y * 0.55 + m.z * 0.2) * arm * smoothstep(0.1, 0.3, r);
        S += U.galaxy * (old + clusters + (U.ha + U.sii * 0.25 + U.oiii * 0.2) * sheet * knots * 7.0);
        let lane = spiral(p + vec3f(n.y - 0.5, 0.0, n.x - 0.5) * 0.34 + vec3f(n2.y - 0.5, 0.0, n2.x - 0.5) * 0.14, r * 1.17);
        sigma += U.galaxy * U.opacity * vec3f(0.62, 1.0, 1.5) * sheet * smoothstep(0.03, 0.14, r)
          * (lane * (0.25 + 1.4 * n2.w * n3.w) + 0.5 * smoothstep(0.5, 0.75, n2.w * 0.6 + n.w * 0.4) + m.x * 0.25) * 34.0;
      }
    }

    dt *= 0.92 + 0.16 * ign;
    let fadeStep = exp(-sigma * dt);
    C += T * S * select((1.0 - fadeStep) / max(sigma, vec3f(1e-3)), vec3f(dt), sigma < vec3f(1e-3));
    for (var k = 0u; k < 2u; k++) { reach[k] = select(reach[k], vec4f(T.g * fadeStep.g), vec4f(t) < when[k]); }
    T *= fadeStep;
    t += dt; stride = dt;
    if (T.g < 0.02) { T = vec3f(0.0); break; }
  }

  // Bipolar protostellar jets: closest approach of the view ray to each outflow axis.
  for (var i = 0u; i < 8u; i++) {
    let o = U.young[i].xyz; let axis = U.jet[i].xyz; let reachLen = U.jet[i].w;
    let w0 = U.eye - o; let b = dot(rd, axis);
    let along = (dot(axis, w0) - b * dot(rd, w0)) / max(1.0 - b * b, 0.02);
    let s = clamp(along, -reachLen, reachLen);
    let near = o + axis * s; let gap = length(cross(near - U.eye, rd));
    let u = abs(s) / reachLen;
    let knots = 0.35 + 1.3 * pow(noise(vec3f(s * 3.2 - sign(s) * U.time * 0.02, f32(i) * 0.37, 0.5)).y, 2.0);
    let width = 0.0022 + 0.0075 * u;
    let beam = exp(-gap * gap / (width * width)) * (1.0 - u) * knots + exp(-gap / (width * 3.5)) * 0.12 * (1.0 - u);
    let core = 0.00004 / (dot(cross(w0, rd), cross(w0, rd)) + 0.00003);
    let T_i = reach[i >> 2u][i & 3u];
    C += T_i * U.young[i].w * (U.ir * 0.95 + 0.05) * (U.youngTint * beam * 1.4 + mix(U.youngTint, vec3f(1.0, 0.9, 0.75), 0.6) * core * 1.2);
  }

  C += T * sky(rd);
  return vec4f(C, dot(T, vec3f(0.25, 0.5, 0.25)));
}

// ---- resolve: temporal supersampling, clamped to the current neighbourhood -------------------------------

@group(0) @binding(11) var historyTex: texture_2d<f32>;

@fragment fn resolve(in: Varying) -> @location(0) vec4f {
  let at = vec2i(in.at.xy); let top = vec2i(textureDimensions(volumeTex)) - 1;
  let now = textureLoad(volumeTex, at, 0);
  var sum = vec4f(0.0); var square = vec4f(0.0);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let c = textureLoad(volumeTex, clamp(at + vec2i(x, y), vec2i(0), top), 0);
    sum += c; square += c * c;
  } }
  let mean = sum / 9.0; let spread = sqrt(max(square / 9.0 - mean * mean, vec4f(0.0))) * 1.4;
  let past = clamp(textureLoad(historyTex, at, 0), mean - spread, mean + spread);
  return mix(past, now, U.refresh);
}

// ---- composite: starfield, diffraction spikes, HDR out ------------------------------------------------

struct Sight { @builtin(position) at: vec4f, @location(0) ndc: vec2f, @location(1) @interpolate(flat) a: vec4f, @location(2) @interpolate(flat) b: vec4f, @location(3) @interpolate(flat) c: vec4f, @location(4) @interpolate(flat) d: vec4f }

fn veil(i: u32) -> f32 {
  let uv = U.sprite[i].xy * vec2f(0.5, -0.5) + 0.5;
  let r = vec2f(0.006 / U.aspect, 0.006);
  var s = textureSampleLevel(volumeTex, clampS, uv, 0.0).a * 0.4;
  s += 0.15 * (textureSampleLevel(volumeTex, clampS, uv + r, 0.0).a + textureSampleLevel(volumeTex, clampS, uv - r, 0.0).a);
  s += 0.15 * (textureSampleLevel(volumeTex, clampS, uv + r * vec2f(1.0, -1.0), 0.0).a + textureSampleLevel(volumeTex, clampS, uv - r * vec2f(1.0, -1.0), 0.0).a);
  return s * U.sprite[i].w;
}

@vertex fn sight(@builtin(vertex_index) i: u32) -> Sight {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
  return Sight(vec4f(p, 0.0, 1.0), p,
    vec4f(U.sprite[0].w, veil(1u), veil(2u), veil(3u)), vec4f(veil(4u), veil(5u), veil(6u), veil(7u)),
    vec4f(veil(8u), veil(9u), veil(10u), veil(11u)), vec4f(veil(12u), veil(13u), 0.0, 0.0));
}

fn sharpVolume(uv: vec2f) -> vec4f {
  let size = vec2f(textureDimensions(volumeTex));
  let p = uv * size; let c = floor(p - 0.5) + 0.5; let f = p - c;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2; let m = (c + w2 / w12) / size; let l = (c - 1.0) / size; let h = (c + 2.0) / size;
  var s = textureSampleLevel(volumeTex, clampS, m, 0.0) * w12.x * w12.y;
  s += textureSampleLevel(volumeTex, clampS, vec2f(l.x, m.y), 0.0) * w0.x * w12.y;
  s += textureSampleLevel(volumeTex, clampS, vec2f(h.x, m.y), 0.0) * w3.x * w12.y;
  s += textureSampleLevel(volumeTex, clampS, vec2f(m.x, l.y), 0.0) * w12.x * w0.y;
  s += textureSampleLevel(volumeTex, clampS, vec2f(m.x, h.y), 0.0) * w12.x * w3.y;
  return max(s / (w12.x * w12.y + (w0.x + w3.x) * w12.y + (w0.y + w3.y) * w12.x), vec4f(0.0));
}

const WAVELENGTH = vec3f(1.0, 0.83, 0.7);

fn vane(p: vec2f, axis: vec2f, reach: f32, width: f32) -> vec3f {
  let u = abs(dot(p, axis)); let v = abs(dot(p, vec2f(-axis.y, axis.x)));
  let taperW = width * (1.0 + 1.5 * exp(-u / (reach * 0.12)));
  let fringe = 0.74 + 0.26 * cos(u * 260.0 / (WAVELENGTH * (0.3 + reach)));
  return exp(-v / taperW) * exp(-u / (reach * WAVELENGTH * 0.34)) * fringe;
}

// Strut diffraction for a 4-vane spider (Hubble) and a hexagonal segmented mirror (Webb).
fn star(p: vec2f, flux: f32, tint: vec3f) -> vec3f {
  let r = length(p); let px = U.texel.y * 2.0;
  let reach = 0.5 * sqrt(min(flux, 4.0));
  if (flux < 0.002 || r > reach * 2.4 + 0.05) { return vec3f(0.0); }
  let w = max(px * 0.62, 0.0011);
  var arms = vec3f(0.0);
  if (U.hex < 0.99) { arms += (1.0 - U.hex) * (vane(p, vec2f(0.9781, 0.2079), reach, w) + vane(p, vec2f(-0.2079, 0.9781), reach, w)); }
  if (U.hex > 0.01) {
    arms += U.hex * (vane(p, vec2f(0.0, 1.0), reach * 1.15, w) + vane(p, vec2f(0.8660, 0.5), reach * 1.15, w) + vane(p, vec2f(0.8660, -0.5), reach * 1.15, w)
      + 0.5 * vane(p, vec2f(1.0, 0.0), reach * 0.45, w));
  }
  let disc = 0.000012 * (1.0 + 6.0 * flux) / (r * r + 0.000012) * 2.4;
  let halo = flux * (0.0011 / (r * r + 0.004) * exp(-r * 7.0));
  return (tint * (arms * (0.55 + 0.9 * flux) + halo) + mix(tint, vec3f(1.0), 0.75) * disc * min(flux * 4.0, 2.5));
}

// `fringe` is the lens preset's red/blue displacement in pixels; drawing stars counter-shifted keeps them whole.
fn starLayer(rd: vec3f, density: f32, seed: u32, rare: f32, fringe: vec2f) -> vec3f {
  let cell = floor(rd * density);
  let h = hash3(vec3u(vec3i(cell) + 4096) + seed);
  let s = (cell + 0.5 + (h - 0.5) * 0.7) / density;
  let len = length(s);
  let k = hash3(vec3u(h * 65535.0) + seed);
  if (abs(len - 1.0) > 0.42 / density || k.x > rare) { return vec3f(0.0); }
  let px = U.texel.y * 2.0 * U.tanHalf;
  let gap = rd - s / len; let q = vec2f(dot(gap, U.right), dot(gap, U.up)) / px;
  let d2 = vec3f(dot(q - fringe, q - fringe), dot(q, q), dot(q + fringe, q + fringe));
  let mag = pow(k.y, 9.0) * 4.0 + 0.05;
  let tint = mix(vec3f(1.0, 0.68, 0.42), vec3f(0.62, 0.8, 1.0), smoothstep(0.2, 0.8, k.z));
  return tint * mag * (exp(-d2 * 1.6) + 0.05 * mag / (1.0 + d2));
}

fn heroLayer(rd: vec3f) -> vec3f {
  let density = 11.0; let cell = floor(rd * density);
  let h = hash3(vec3u(vec3i(cell) + 4096) + 977u);
  let s = (cell + 0.5 + (h - 0.5) * 0.3) / density; let len = length(s);
  if (abs(len - 1.0) > 0.035 || fract(h.x * 91.7) > 0.55) { return vec3f(0.0); }
  let d = s / len - rd;
  let tint = mix(vec3f(1.0, 0.74, 0.5), U.starTint, smoothstep(0.3, 0.7, h.z));
  return star(vec2f(dot(d, U.right), dot(d, U.up)) / U.tanHalf, 0.006 + 0.03 * h.y * h.y, tint);
}

const LENS_CA = 0.0018;

fn scene(in: Sight, lens: f32) -> vec3f {
  let wide = in.ndc * vec2f(U.aspect, 1.0);
  let fringe = in.ndc * U.size * 0.5 * LENS_CA * 0.8 * lens * (0.35 + 0.4625 * dot(wide, wide));
  let uv = in.ndc * vec2f(0.5, -0.5) + 0.5;
  let v = sharpVolume(uv);
  let rd = normalize(U.fwd + U.right * in.ndc.x * U.tanHalf * U.aspect + U.up * in.ndc.y * U.tanHalf);
  var field = vec3f(0.0);
  if (v.a > 0.02) { field = starLayer(rd, 34.0, 11u, 0.8, fringe) + starLayer(rd, 71.0, 23u, 0.75, fringe) * 0.7 + starLayer(rd, 148.0, 37u, 0.7, fringe) * 0.4 + heroLayer(rd); }
  var c = v.rgb + field * v.a * v.a * U.starfield;
  let scale = vec2f(U.aspect, 1.0);
  for (var i = 0u; i < 14u; i++) {
    let flux = select(select(in.a, in.b, i > 3u), select(in.c, in.d, i > 11u), i > 7u)[i & 3u];
    let young = i >= 2u && i < 10u;
    c += star((in.ndc - U.sprite[i].xy) * scale, flux * select(1.0, 0.1, young), select(U.starTint, mix(U.youngTint, vec3f(1.0, 0.85, 0.66), 0.35), young));
  }
  return c;
}

@fragment fn composite(in: Sight) -> @location(0) vec4f { return vec4f(min(scene(in, 1.0), vec3f(2.6)), 1.0); }

@fragment fn composite_display(in: Sight) -> @location(0) vec4f {
  let x = scene(in, 0.0) * 0.8;
  let c = clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
  return vec4f(pow(c, vec3f(1.0 / 2.2)) + (hash3(vec3u(vec2u(in.at.xy), 13u)) - 0.5) / 255.0, 1.0);
}
