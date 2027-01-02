// Breaking Surf — 4-Act Continuous WebGPU Showcase (examples/breaking-surf/scene.wgsl)
//
// Act 1: Underwater Neural Caustics (chromatic RGB refracted caustics, volumetric god-rays,
//        rising micro-bubbles, Snell's window underside of the rolling wave)
// Act 2: Surface Breach -> Drone Surf (4,920 B Relic INT8 FLIP barrel lip curl, backlit jade SSS,
//        4-step POM capillary ripples, whitewater foam lace, golden spit mist)
// Act 3: Procedural PBR + 4-step POM Basalt Sea Cliff + Zero-Import Blood 0.0.30 WASM Warrior
//        (39 articulated capsules + billowing hero cape/sash cloth physics)
// Act 4: DBZ / One-Punch Man Shockwave — Conical Mach Punch or 360° Roar:
//        Physically parts the ocean into a colossal V-trench with towering vertical water walls
//        and blows open the volumetric multi-layer storm cloud deck with golden sunbeams!

struct Uniforms {
  resTime: vec4f,    // xy = resolution, z = time (s), w = curlPhase [0, 1]
  camPos: vec4f,     // xyz = camera position, w = fovY (rad)
  camFwd: vec4f,     // xyz = camera forward, w = breachAmt [0, 1]
  camRight: vec4f,   // xyz = camera right, w = shockProg [0, 1.5]
  camUp: vec4f,      // xyz = camera up, w = shockMode (0=Punch Mach cone, 1=Roar 360°)
  actParams: vec4f,  // x = actIdx [0..3], y = chargeGlow [0..1], z = sunElev, w = capsuleCount
  warriorPos: vec4f, // xyz = warrior feet world pos on cliff, w = warriorYaw (rad)
}

@group(0) @binding(0) var<uniform> U: Uniforms;
@group(0) @binding(1) var surfLut: texture_3d<f32>;
@group(0) @binding(2) var linClamp: sampler;
@group(0) @binding(3) var<uniform> WCAPS: array<vec4f, 132>; // up to 44 capsules * 3 vec4f

const PI: f32 = 3.14159265359;

// ---------------------------------------------------------------------------
// Fast Procedural Noise, Foam Lace, Basalt Strata & Chromatic Caustics
// ---------------------------------------------------------------------------
fn hash21(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn hash33(p3_in: vec3f) -> vec3f {
  var p3 = fract(p3_in * vec3f(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}

fn noise2(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2f(1.0, 0.0));
  let c = hash21(i + vec2f(0.0, 1.0));
  let d = hash21(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbm3(p_in: vec2f) -> f32 {
  var p = p_in;
  var acc = 0.0;
  var amp = 0.52;
  let rot = mat2x2f(0.80, -0.60, 0.60, 0.80);
  for (var i = 0; i < 3; i++) {
    acc += amp * noise2(p);
    p = rot * p * 2.07 + vec2f(13.7, 7.3);
    amp *= 0.48;
  }
  return acc;
}

fn fbm4(p_in: vec2f) -> f32 {
  var p = p_in;
  var acc = 0.0;
  var amp = 0.50;
  let rot = mat2x2f(0.80, -0.60, 0.60, 0.80);
  for (var i = 0; i < 4; i++) {
    acc += amp * noise2(p);
    p = rot * p * 2.05 + vec2f(11.3, 5.9);
    amp *= 0.50;
  }
  return acc;
}

fn foamLace(uv: vec2f) -> f32 {
  let warp = vec2f(fbm3(uv * 1.3), fbm3(uv * 1.3 + vec2f(5.2, 1.3))) * 0.42;
  let n1 = abs(fbm3((uv + warp) * vec2f(2.6, 1.15)) * 2.0 - 1.0);
  let n2 = abs(fbm3((uv - warp * 0.5) * vec2f(6.4, 2.6) + vec2f(4.1, 2.7)) * 2.0 - 1.0);
  return clamp(smoothstep(0.18, 0.02, n1) * 0.72 + smoothstep(0.16, 0.02, n2) * 0.48, 0.0, 1.0);
}

// Sharp Voronoi-interference caustic network (Jacobian focusing approximation)
fn causticScalar(p: vec2f, t: f32) -> f32 {
  let q1 = p * 0.85 + vec2f(t * 0.32, -t * 0.41);
  let q2 = p * 1.18 + vec2f(-t * 0.38, t * 0.27);
  let w1 = sin(q1.x * 2.3 + sin(q1.y * 1.9 + t * 1.1)) * cos(q1.y * 2.1 - cos(q1.x * 1.7 - t * 0.9));
  let w2 = sin(q2.x * 2.7 - cos(q2.y * 2.4 - t * 1.3)) * cos(q2.y * 2.5 + sin(q2.x * 2.2 + t * 1.0));
  let r1 = 1.0 - abs(w1);
  let r2 = 1.0 - abs(w2);
  let n = 1.0 - abs(noise2(p * 1.65 + vec2f(t * 0.25, -t * 0.32)) * 2.0 - 1.0);
  return pow(clamp(r1 * r2 * 1.25 + n * 0.35, 0.0, 1.0), 3.4);
}

// Chromatic RGB dispersed underwater caustics (Snell dispersion across R/G/B)
fn chromaticCaustics(p: vec2f, t: f32) -> vec3f {
  let disp = vec2f(0.055, -0.032);
  let cr = causticScalar(p + disp, t);
  let cg = causticScalar(p, t);
  let cb = causticScalar(p - disp, t);
  return vec3f(cr * 1.15, cg * 1.22, cb * 1.18);
}

fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// ---------------------------------------------------------------------------
// Relic 4,920 B INT8 Neural Surf Field 4D Lookup (via 32x16x64 LUT)
// ---------------------------------------------------------------------------
fn sampleSurfField(uArc: f32, vBarrel: f32, zSun: f32, curlPhase: f32) -> vec3f {
  let x = (0.5 + clamp(uArc, 0.0, 1.0) * 31.0) / 32.0;
  let y = (0.5 + clamp(vBarrel, 0.0, 1.0) * 15.0) / 16.0;
  let zCl = clamp(zSun, 0.0, 1.0) * 7.0;
  let cCl = clamp(curlPhase, 0.0, 1.0) * 7.0;
  let k0 = floor(cCl);
  let k1 = min(7.0, k0 + 1.0);
  let s0 = textureSampleLevel(surfLut, linClamp, vec3f(x, y, (k0 * 8.0 + 0.5 + zCl) / 64.0), 0.0).rgb;
  let s1 = textureSampleLevel(surfLut, linClamp, vec3f(x, y, (k1 * 8.0 + 0.5 + zCl) / 64.0), 0.0).rgb;
  return mix(s0, s1, cCl - k0);
}

// ---------------------------------------------------------------------------
// Shockwave Geometry Helpers (Punch V-Wedge & Roar 360° Radial Blast)
// ---------------------------------------------------------------------------
fn getPunchDir() -> vec3f {
  let yaw = U.warriorPos.w;
  return normalize(vec3f(sin(yaw), 0.0, cos(yaw)));
}

// Returns vec4f(trenchDepth [0..1], wallLift [0..1], foamBoost [0..1], insideCorridor [0..1])
fn evalOceanParting(xz: vec2f, shockProg: f32, shockMode: f32) -> vec4f {
  if (shockProg <= 0.002) { return vec4f(0.0); }
  let dir3 = getPunchDir();
  let dir2 = normalize(dir3.xz);
  let right2 = vec2f(dir2.y, -dir2.x);
  let originXZ = U.warriorPos.xz + dir2 * 2.4;
  let rel = xz - originXZ;

  let ramp = smoothstep(0.0, 0.14, shockProg);

  if (shockMode < 0.5) {
    // Punch mode: colossal expanding V-shaped split trench straight toward the horizon!
    let along = dot(rel, dir2);
    let perp = abs(dot(rel, right2));
    let frontDist = shockProg * 460.0 + 14.0;
    let behindFront = smoothstep(frontDist + 22.0, frontDist - 12.0, along);
    let aheadStart = smoothstep(0.5, 9.0, along);
    let isAct = ramp * behindFront * aheadStart;

    let halfW = (3.8 + max(0.0, along) * 0.21) * (0.45 + 0.55 * smoothstep(0.0, 0.35, shockProg));
    let wallBand = 4.2 + max(0.0, along) * 0.095;

    // Deep V-canyon trench carved straight through the ocean
    let trench = smoothstep(halfW * 1.05, halfW * 0.50, perp) * isAct;

    // Towering vertical water walls surging up on BOTH flanks of the parted trench!
    let wallDist = abs(perp - (halfW + wallBand * 0.42));
    let wallShape = exp(-pow(wallDist / max(2.0, wallBand * 0.46), 2.0));
    let waveSurge = 1.0 + 0.34 * sin(along * 0.22 - U.resTime.z * 5.2 + perp * 0.14)
                  + 0.18 * cos(along * 0.47 + perp * 0.31 - U.resTime.z * 3.8);
    let wallLift = wallShape * isAct * waveSurge * (0.78 + 0.50 * smoothstep(8.0, 80.0, along));

    // Leading Mach bow-wave crest right at the advancing shock front
    let frontCrest = exp(-pow((along - frontDist) / 14.0, 2.0)) * smoothstep(halfW * 2.2, halfW * 0.4, perp) * ramp;

    let foam = clamp(wallShape * isAct * 1.35 + frontCrest * 1.4 + smoothstep(halfW * 1.2, halfW * 0.72, perp) * (1.0 - trench) * isAct, 0.0, 1.0);
    return vec4f(trench, clamp(wallLift + frontCrest * 0.65, 0.0, 1.7), foam, smoothstep(halfW * 1.15, halfW * 0.3, perp) * isAct);
  } else {
    // Roar mode: colossal 360° spherical pressure wave parting the sea radially!
    let r = length(rel);
    let ringR = shockProg * 280.0 + 10.0;
    let trench = smoothstep(ringR + 4.0, ringR - 14.0, r) * smoothstep(4.5, 11.0, r) * ramp;
    let wallBand = 6.5 + ringR * 0.08;
    let wallShape = exp(-pow((r - (ringR + wallBand * 0.35)) / max(3.5, wallBand * 0.55), 2.0)) * ramp;
    let foam = clamp(wallShape * 1.35 + smoothstep(ringR + 6.0, ringR - 6.0, r) * (1.0 - trench) * ramp, 0.0, 1.0);
    return vec4f(trench, wallShape * 1.35, foam, trench);
  }
}

// ---------------------------------------------------------------------------
// Act 2: Continuous C-Arc Plunging-Barrel SDF + Neural Lip-Curl Residual
// ---------------------------------------------------------------------------
struct BarrelCoords {
  uArc: f32,
  vBarrel: f32,
  theta: f32,
  rBase: f32,
  center: vec2f,
  shoulder: f32,
}

fn barrelCenter(z: f32, t: f32) -> vec2f {
  let bend = 0.18 + 0.038 * z + 0.14 * sin(z * 0.16 - t * 0.55);
  let lift = 1.44 + 0.05 * sin(z * 0.19 - t * 0.45) + 0.014 * z;
  return vec2f(bend, lift);
}

fn getBarrelCoords(p: vec3f, t: f32, curlPhase: f32) -> BarrelCoords {
  let c = barrelCenter(p.z, t);
  let d = p.xy - c;
  let theta = atan2(d.x, d.y);
  let uArc = clamp((2.35 - theta) / 4.55, 0.0, 1.0);
  let vBarrel = clamp((p.z + 1.5) / 18.0, 0.0, 1.0);
  let shoulder = smoothstep(13.5, 21.0, p.z);
  let rBase = mix(1.42, 2.12, pow(vBarrel, 0.85)) * (1.0 - 0.08 * curlPhase);
  return BarrelCoords(uArc, vBarrel, theta, rBase, c, shoulder);
}

// Open ocean heightfield (with Act 4 parted trench & towering water walls!)
fn evalOceanHeight(xz: vec2f, t: f32, shockProg: f32, shockMode: f32) -> vec2f {
  let swell = 0.14 * sin(xz.y * 0.24 - t * 1.45 + xz.x * 0.16)
            + 0.07 * sin(xz.y * 0.58 + xz.x * 0.42 - t * 2.15)
            + 0.04 * cos(xz.x * 0.31 - xz.y * 0.19 + t * 1.2);
  let part = evalOceanParting(xz, shockProg, shockMode);
  // Carve down to -8.6m seabed inside the parted trench; lift +11.5m vertical water walls on flanks!
  let y = 0.08 + swell - part.x * 8.6 + part.y * 11.2;
  return vec2f(y, part.y);
}

// ---------------------------------------------------------------------------
// Act 3 & 4: Procedural Jagged Basalt Sea Cliff SDF (Zero FBM in march loop!)
// ---------------------------------------------------------------------------
// Promontory jutting out from left-rear to warriorPos = (-11.0, 9.25, 24.4)
fn mapCliff(p: vec3f) -> f32 {
  // Fast bounding rejection so Act 1 & Act 2 pay virtually 0 cost!
  let rel = p - vec3f(-17.5, 4.5, 23.5);
  let bound = length(rel) - 18.5;
  if (bound > 2.5) { return bound; }

  // Local coordinates relative to warrior's cliff prow (-11.0, 9.25, 24.4)
  let q = p - vec3f(-11.0, 0.0, 24.4);
  let spur = vec2f(q.x + 5.8, q.z + 1.2);
  let rXZ = length(spur * vec2f(0.72, 1.05)) - 6.8;

  // Jagged angular basalt strata ledges + vertical columnar ribs (pure fast trig)
  let colRib = 0.44 * sin(q.x * 1.35 + q.z * 0.95) * cos(q.z * 1.45 - q.x * 0.65)
             + 0.24 * sin(q.x * 2.9 - q.z * 2.2);
  let strata = 0.30 * sin(p.y * 1.85 + 0.5 * sin(q.x * 0.6))
             + 0.14 * sin(p.y * 4.3 + q.z * 0.8);
  let slope = (p.y - 4.5) * 0.24;

  // Flat-ish windswept top plateau right at y = 9.25 under the warrior's boots!
  let topMask = smoothstep(7.2, 9.25, p.y);
  let topUndul = 0.16 * sin(q.x * 0.55) * cos(q.z * 0.55) * (1.0 - exp(-dot(q.xz, q.xz) * 0.32));
  let dTop = p.y - (9.25 + topUndul);
  let dSide = rXZ + slope + (colRib + strata) * (1.0 - 0.65 * topMask);

  let d = max(dSide, dTop);
  let shelfRel = p - vec3f(-9.4, 2.2, 21.8);
  let dShelf = length(shelfRel * vec3f(0.55, 0.85, 0.55)) - 2.6 + 0.22 * sin(p.x * 2.1 + p.y * 2.5);
  return smin(d, dShelf, 1.1);
}

// ---------------------------------------------------------------------------
// Unified Scene SDF: Water (Barrel + Parted Ocean) + Sea Cliff
// Returns vec3f(dist, matId: 0=water, 1=cliff, wallBlend)
// ---------------------------------------------------------------------------
fn mapScene(p: vec3f, t: f32, curlPhase: f32, shockProg: f32, shockMode: f32) -> vec3f {
  // 1. Open ocean + Act 4 shockwave parted sea trench & water walls
  let oc = evalOceanHeight(p.xz, t, shockProg, shockMode);
  var waterDist = p.y - oc.x;
  var wallBlend = clamp(oc.y * 0.85, 0.0, 1.0);

  // 2. Act 2 Relic 4,920 B INT8 FLIP plunging barrel (localized to z in [-4, 22], x in [-5, 7])
  let barrelEnv = smoothstep(23.0, 16.0, p.z) * smoothstep(-6.0, -1.0, p.z)
                * smoothstep(9.0, 4.0, abs(p.x - 0.4))
                * (1.0 - smoothstep(0.02, 0.22, shockProg));
  if (barrelEnv > 0.005 && p.y > -1.0 && p.y < 5.5) {
    let bc = getBarrelCoords(p, t, curlPhase);
    let nn = sampleSurfField(bc.uArc, bc.vBarrel, 0.65, curlPhase);
    let lipCurl = (nn.r - 0.5) * 0.46;

    let thetaStart = 2.35;
    let lipReach = mix(-1.68 - 0.46 * curlPhase, 0.85, bc.shoulder)
                 - 0.08 * sin(p.z * 0.65 - t * 2.4);
    let thetaEnd = min(thetaStart - 0.25, lipReach);
    let thC = clamp(bc.theta, thetaEnd, thetaStart);

    let undul = 0.052 * sin(p.z * 0.50 - t * 2.0 + thC * 1.8)
              + 0.022 * sin(p.z * 1.15 - t * 3.1 - thC * 3.2);
    let throwOut = 0.28 * smoothstep(0.0, 1.5, -thC) * (0.7 + 0.3 * curlPhase) * (1.0 - bc.shoulder);
    let rSpine = bc.rBase + throwOut + lipCurl * (1.0 - 0.6 * bc.shoulder) + undul;
    let spinePt = bc.center + vec2f(sin(thC) * 1.08, cos(thC) * 0.96) * rSpine;

    let tipT = smoothstep(thetaEnd + 0.65, thetaEnd, thC);
    let halfThick = mix(0.32, 0.085, tipT) * (1.0 - 0.16 * bc.shoulder);
    let barrelWall = length(p.xy - spinePt) - halfThick;

    let troughDraw = -0.13 * exp(-pow((p.x - bc.center.x) * 0.62, 2.0)) * (1.0 - bc.shoulder);
    let impactX = bc.center.x - (bc.rBase + 0.34) * 1.05;
    let impactMask = exp(-pow((p.x - impactX) * 1.15, 2.0)) * (1.0 - smoothstep(13.5, 19.0, p.z));
    let impactHeave = impactMask * (0.14 + 0.09 * sin(p.z * 2.3 - t * 5.2) * cos(p.x * 3.1 + t * 2.8));

    let localFloor = waterDist - troughDraw - impactHeave;
    let bDist = smin(localFloor, barrelWall, 0.52);
    waterDist = mix(waterDist, bDist, barrelEnv);
    let bWallBlend = smoothstep(-0.35, 0.35, localFloor - barrelWall);
    wallBlend = max(wallBlend, bWallBlend * barrelEnv);
  }

  // 3. Act 3 & 4 Procedural Basalt Sea Cliff
  let cliffDist = mapCliff(p);
  if (cliffDist < waterDist) {
    return vec3f(cliffDist, 1.0, 0.0);
  }
  return vec3f(waterDist, 0.0, wallBlend);
}

fn calcSceneNormal(p: vec3f, t: f32, curlPhase: f32, shockProg: f32, shockMode: f32, eps: f32) -> vec3f {
  let e = vec2f(eps, -eps);
  return normalize(
    e.xyy * mapScene(p + e.xyy, t, curlPhase, shockProg, shockMode).x +
    e.yyx * mapScene(p + e.yyx, t, curlPhase, shockProg, shockMode).x +
    e.yxy * mapScene(p + e.yxy, t, curlPhase, shockProg, shockMode).x +
    e.xxx * mapScene(p + e.xxx, t, curlPhase, shockProg, shockMode).x
  );
}

// ---------------------------------------------------------------------------
// Blood 0.0.30 WASM Warrior Capsule Tracer (Analytic Bounding Sphere Culled!)
// ---------------------------------------------------------------------------
fn sdTaperedCapsule(p: vec3f, a: vec3f, b: vec3f, r0: f32, r1: f32) -> f32 {
  let ba = b - a;
  let pa = p - a;
  let h = clamp(dot(pa, ba) / max(1e-5, dot(ba, ba)), 0.0, 1.0);
  return length(pa - ba * h) - mix(r0, r1, h);
}

fn worldToWarrior(p: vec3f) -> vec3f {
  let rel = p - U.warriorPos.xyz;
  let cy = cos(-U.warriorPos.w);
  let sy = sin(-U.warriorPos.w);
  return vec3f(rel.x * cy + rel.z * sy, rel.y, -rel.x * sy + rel.z * cy);
}

struct WarriorHit {
  dist: f32,
  col: vec3f,
  mat: f32,
}

fn mapWarriorLocal(lp: vec3f) -> WarriorHit {
  let count = min(44u, u32(U.actParams.w));
  var bestD = 1e5;
  var bestCol = vec3f(0.1);
  var bestMat = 0.0;
  var capeD = 1e5;
  var capeCol = vec3f(0.84, 0.06, 0.05);
  for (var i = 0u; i < count; i++) {
    let c0 = WCAPS[i * 3u];
    let c1 = WCAPS[i * 3u + 1u];
    let c2 = WCAPS[i * 3u + 2u];
    let d = sdTaperedCapsule(lp, c0.xyz, c1.xyz, c0.w, c1.w);
    if (c2.w > 2.5) {
      // Smooth-blend cape strands into one continuous flowing cloth cloak!
      if (d < capeD) { capeCol = c2.rgb; }
      capeD = smin(capeD, d, 0.085);
    } else if (d < bestD) {
      bestD = d;
      bestCol = c2.rgb;
      bestMat = c2.w;
    }
  }
  if (capeD < bestD) {
    return WarriorHit(capeD, capeCol, 0.0);
  }
  return WarriorHit(bestD, bestCol, bestMat);
}

fn calcWarriorNormal(lp: vec3f) -> vec3f {
  let e = vec2f(0.004, -0.004);
  let nLocal = normalize(
    e.xyy * mapWarriorLocal(lp + e.xyy).dist +
    e.yyx * mapWarriorLocal(lp + e.yyx).dist +
    e.yxy * mapWarriorLocal(lp + e.yxy).dist +
    e.xxx * mapWarriorLocal(lp + e.xxx).dist
  );
  let cy = cos(U.warriorPos.w);
  let sy = sin(U.warriorPos.w);
  return normalize(vec3f(nLocal.x * cy + nLocal.z * sy, nLocal.y, -nLocal.x * sy + nLocal.z * cy));
}

// Returns vec2f(tHit, hitFlag). Only runs for rays intersecting the warrior's 2.9m bounding sphere!
fn traceWarrior(ro: vec3f, rd: vec3f, maxT: f32) -> vec2f {
  if (U.actParams.w < 1.0) { return vec2f(maxT, 0.0); }
  let center = U.warriorPos.xyz + vec3f(0.0, 1.05, 0.0);
  let oc = ro - center;
  let b = dot(oc, rd);
  let c = dot(oc, oc) - 2.85 * 2.85;
  let disc = b * b - c;
  if (disc < 0.0) { return vec2f(maxT, 0.0); }
  let s = sqrt(disc);
  let t0 = max(0.05, -b - s);
  let t1 = min(maxT, -b + s);
  if (t0 >= t1) { return vec2f(maxT, 0.0); }

  var tw = t0;
  for (var i = 0; i < 32; i++) {
    let lp = worldToWarrior(ro + rd * tw);
    let d = mapWarriorLocal(lp).dist;
    if (d < 0.003 * (1.0 + tw * 0.04)) {
      return vec2f(tw, 1.0);
    }
    tw += max(d * 0.85, 0.008);
    if (tw > t1) { break; }
  }
  return vec2f(maxT, 0.0);
}

// ---------------------------------------------------------------------------
// 4-Step POM Capillary Water Ripples & 4-Step POM Basalt Cliff Fracture Strata
// ---------------------------------------------------------------------------
fn rippleHeight(uv: vec2f, t: f32, wallFactor: f32) -> f32 {
  let ribPhase = uv.x * 11.5 - t * 3.1 + fbm3(vec2f(uv.x * 1.8, uv.y * 2.2 - t * 1.2)) * 2.4;
  let ribs = (sin(ribPhase) * 0.5 + 0.5) * wallFactor;
  let cap1 = fbm4(vec2f(uv.x * 3.6 - t * 1.2, uv.y * 2.2 - t * 2.1));
  let cap2 = fbm3(vec2f(uv.x * 9.5 + t * 0.8, uv.y * 5.8 - t * 3.8));
  return ribs * 0.30 + cap1 * 0.48 + cap2 * 0.22;
}

fn applyWaterPom(p: vec3f, N: vec3f, V: vec3f, t: f32, wallFactor: f32, foamAmt: f32) -> vec3f {
  let B = normalize(vec3f(0.0, 0.0, 1.0) - N * N.z);
  let T = cross(B, N);
  let uv = vec2f(p.x * 0.48 + (p.y - 0.1) * 0.62, p.z * 0.44);
  let vT = vec3f(dot(V, T), dot(V, B), max(0.26, dot(V, N)));
  let pomScale = mix(0.032, 0.062, wallFactor) * (1.0 - 0.72 * foamAmt);
  let stepUV = (vT.xy / vT.z) * (pomScale / 4.0);
  var curUV = uv;
  var layerH = 1.0;
  for (var i = 0; i < 4; i++) {
    let h = rippleHeight(curUV, t, wallFactor);
    if (h >= layerH) { break; }
    curUV -= stepUV;
    layerH -= 0.25;
  }
  let eps = 0.020;
  let h0 = rippleHeight(curUV, t, wallFactor);
  let hx = rippleHeight(curUV + vec2f(eps, 0.0), t, wallFactor);
  let hy = rippleHeight(curUV + vec2f(0.0, eps), t, wallFactor);
  let bumpAmp = mix(0.085, 0.155, wallFactor) * (1.0 - 0.68 * foamAmt);
  return normalize(N - T * ((hx - h0) / eps * bumpAmp) - B * ((hy - h0) / eps * bumpAmp));
}

// Columnar basalt strata height for 4-step cliff POM
fn basaltHeight(uv: vec2f) -> f32 {
  let strata = abs(sin(uv.y * 7.5 + fbm3(uv * 1.4) * 2.2));
  let cracks = 1.0 - smoothstep(0.02, 0.16, abs(fbm3(uv * vec2f(3.8, 1.4)) * 2.0 - 1.0));
  let grain = fbm3(uv * 6.5);
  return clamp(strata * 0.45 + grain * 0.55 - cracks * 0.38, 0.0, 1.0);
}

fn applyCliffPom(p: vec3f, N: vec3f, V: vec3f) -> vec4f {
  let upRef = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(N.y) > 0.82);
  let T = normalize(cross(upRef, N));
  let B = cross(N, T);
  // Triplanar-style UV: crisp rock fractures on horizontal ledges AND vertical basalt cliffs!
  let sideUV = vec2f(p.x * 0.34 + p.z * 0.34, p.y * 0.42);
  let topUV = p.xz * 0.48;
  let uv = mix(sideUV, topUV, smoothstep(0.55, 0.85, abs(N.y)));

  let vT = vec3f(dot(V, T), dot(V, B), max(0.30, dot(V, N)));
  let stepUV = (vT.xy / vT.z) * (0.068 / 4.0);
  var curUV = uv;
  var layerH = 1.0;
  for (var i = 0; i < 4; i++) {
    let h = basaltHeight(curUV);
    if (h >= layerH) { break; }
    curUV -= stepUV;
    layerH -= 0.25;
  }
  let eps = 0.018;
  let h0 = basaltHeight(curUV);
  let hx = basaltHeight(curUV + vec2f(eps, 0.0));
  let hy = basaltHeight(curUV + vec2f(0.0, eps));
  let bump = 0.22;
  let nPom = normalize(N - T * ((hx - h0) / eps * bump) - B * ((hy - h0) / eps * bump));
  return vec4f(nPom, h0);
}

// ---------------------------------------------------------------------------
// Sky + Volumetric Multi-Layer Storm Cloud Deck Blown Open by Shockwave!
// ---------------------------------------------------------------------------
fn evalBaseSky(rd: vec3f, sunDir: vec3f, partedSkyBoost: f32) -> vec3f {
  let y = clamp(rd.y, 0.0, 1.0);
  let mu = max(0.0, dot(rd, sunDir));

  // Rich golden-hour oceanic sky; turns vibrant cobalt-azure + golden sunbeams inside the parted cloud canyon!
  let zenith = mix(vec3f(0.028, 0.08, 0.22), vec3f(0.035, 0.24, 0.62), partedSkyBoost);
  let midSky = mix(vec3f(0.18, 0.19, 0.32), vec3f(0.24, 0.56, 0.88), partedSkyBoost);
  let horizon = mix(vec3f(1.05, 0.42, 0.14), vec3f(1.25, 0.64, 0.26), partedSkyBoost);

  var col = mix(horizon, midSky, pow(y, 0.34));
  col = mix(col, zenith, smoothstep(0.12, 0.68, y));

  let sunGlow = vec3f(1.10, 0.44, 0.12) * pow(mu, 8.0) * (0.50 + 0.45 * partedSkyBoost)
              + vec3f(1.90, 1.05, 0.38) * pow(mu, 48.0) * (0.75 + 0.35 * partedSkyBoost);
  let sunDisc = vec3f(6.5, 4.0, 1.8) * smoothstep(0.9985, 0.9995, mu);
  return col + sunGlow + sunDisc;
}

// Evaluates volumetric multi-layer storm cloud deck with Act 4 shockwave canyon parting!
fn evalSkyAndPartedClouds(ro: vec3f, rd: vec3f, sunDir: vec3f, t: f32, shockProg: f32, shockMode: f32) -> vec3f {
  let dir3 = getPunchDir();
  let dir2 = normalize(dir3.xz);
  let right2 = vec2f(dir2.y, -dir2.x);
  let originXZ = U.warriorPos.xz + dir2 * 2.4;

  var corridorGlow = 0.0;
  if (shockProg > 0.02 && rd.y > -0.02) {
    let tMid = max(8.0, (42.0 - ro.y) / max(0.055, rd.y));
    let pMid = ro + rd * min(tMid, 650.0);
    let rel = pMid.xz - originXZ;
    if (shockMode < 0.5) {
      let along = dot(rel, dir2);
      let perp = abs(dot(rel, right2));
      let front = shockProg * 950.0 + 35.0;
      let halfW = (14.0 + max(0.0, along) * 0.32) * smoothstep(0.02, 0.36, shockProg);
      corridorGlow = smoothstep(halfW * 1.05, halfW * 0.20, perp) * smoothstep(0.0, 18.0, along) * smoothstep(front + 40.0, front - 20.0, along);
    } else {
      let r = length(rel);
      let ringR = shockProg * 520.0 + 25.0;
      corridorGlow = smoothstep(ringR + 20.0, ringR - 30.0, r) * smoothstep(0.02, 0.25, shockProg);
    }
  }

  var col = evalBaseSky(rd, sunDir, corridorGlow * 0.95);
  if (rd.y < 0.005) { return col; }

  let mu = max(0.0, dot(rd, sunDir));
  let hg = 0.20 + 0.80 * pow(mu, 4.0);

  // Fast 5-step volumetric storm cloud deck (deep dramatic thunderheads blown wide open in Act 4!)
  var trans = 1.0;
  var cloudAcc = vec3f(0.0);
  let yBot = 24.0;
  let yTop = 78.0;
  let t0 = max(14.0, (yBot - ro.y) / max(0.045, rd.y));
  let t1 = min(920.0, (yTop - ro.y) / max(0.045, rd.y));
  if (t1 > t0) {
    let steps = 5;
    let dt = (t1 - t0) / f32(steps);
    for (var i = 0; i < steps; i++) {
      let tc = t0 + (f32(i) + 0.5) * dt;
      let pc = ro + rd * tc;
      let hNorm = clamp((pc.y - yBot) / (yTop - yBot), 0.0, 1.0);
      let heightEnv = smoothstep(0.0, 0.24, hNorm) * smoothstep(1.0, 0.55, hNorm);

      let cuv = pc.xz * 0.0095 + vec2f(t * 0.012, -t * 0.008) + vec2f(hNorm * 0.35, 0.0);
      var dens = smoothstep(0.26, 0.70, fbm3(cuv)) * heightEnv * 1.18;

      var edgePile = 0.0;
      if (shockProg > 0.02) {
        let rel = pc.xz - originXZ;
        if (shockMode < 0.5) {
          let along = dot(rel, dir2);
          let perp = abs(dot(rel, right2));
          let front = shockProg * 950.0 + 35.0;
          let isAct = smoothstep(0.02, 0.20, shockProg) * smoothstep(front + 55.0, front - 25.0, along) * smoothstep(-6.0, 20.0, along);
          let halfW = (14.0 + max(0.0, along) * 0.32) * (0.4 + 0.6 * smoothstep(0.02, 0.38, shockProg));
          let carve = smoothstep(halfW * 1.05, halfW * 0.45, perp) * isAct;
          let wallDist = abs(perp - (halfW * 1.15));
          edgePile = exp(-pow(wallDist / max(8.0, halfW * 0.30), 2.0)) * isAct;
          dens = dens * (1.0 - carve) + edgePile * 0.85 * heightEnv;
        } else {
          let r = length(rel);
          let ringR = shockProg * 540.0 + 25.0;
          let isAct = smoothstep(0.02, 0.20, shockProg);
          let carve = smoothstep(ringR + 14.0, ringR - 22.0, r) * isAct;
          edgePile = exp(-pow((r - (ringR + 18.0)) / max(12.0, ringR * 0.14), 2.0)) * isAct;
          dens = dens * (1.0 - carve) + edgePile * 0.85 * heightEnv;
        }
      }

      if (dens > 0.01) {
        let stepAlpha = 1.0 - exp(-dens * 0.88);
        // High-contrast dark slate-indigo storm thunderheads with blazing golden-amber rims & cyan shock edges!
        let darkStorm = vec3f(0.045, 0.062, 0.115);
        let midStorm = vec3f(0.14, 0.16, 0.24);
        let warmRim = vec3f(1.35, 0.68, 0.26) * hg;
        let shockRim = vec3f(1.45, 1.95, 2.35) * edgePile * (0.55 + 0.45 * hNorm);
        let cLit = mix(darkStorm, mix(midStorm, warmRim, hg * 0.85), clamp(hNorm * 0.72 + 0.15 * hg, 0.0, 1.0)) + shockRim * 0.52;
        cloudAcc += trans * cLit * stepAlpha;
        trans *= (1.0 - stepAlpha);
        if (trans < 0.05) { break; }
      }
    }
  }

  let horizFade = smoothstep(0.005, 0.09, rd.y);
  col = col * mix(1.0, trans, horizFade) + cloudAcc * horizFade;

  // Radiant golden crepuscular sunbeams pouring down through the parted cloud canyon!
  if (corridorGlow > 0.02) {
    let beamAng = atan2(rd.x - sunDir.x, max(0.05, rd.y));
    let rays = pow(0.5 + 0.5 * sin(beamAng * 16.0 + t * 0.6), 3.0) * 0.65 + 0.35;
    let beamEnv = smoothstep(0.01, 0.18, rd.y) * smoothstep(0.65, 0.16, rd.y);
    col += vec3f(1.35, 0.88, 0.40) * corridorGlow * rays * beamEnv * 0.48;
  }

  return col;
}

// ---------------------------------------------------------------------------
// Act 4: Conical Mach Shockwave, Vapor Rings & Blazing Plasma Core
// ---------------------------------------------------------------------------
fn evalShockwaveVolume(ro: vec3f, rd: vec3f, maxT: f32, t: f32, shockProg: f32, shockMode: f32, chargeGlow: f32) -> vec3f {
  let dir3 = getPunchDir();
  let origin = U.warriorPos.xyz + vec3f(0.0, 1.25, 0.0) + dir3 * 1.15;
  var glow = vec3f(0.0);

  // 1. Crisp fist charge-up plasma orb (Act 3 coil -> Act 4 strike)
  if (chargeGlow > 0.01 || shockProg > 0.001) {
    let oc = origin - ro;
    let proj = clamp(dot(oc, rd), 0.0, maxT);
    let closest = ro + rd * proj;
    let dCore = length(closest - origin);
    let coreAmp = chargeGlow * 0.65 + exp(-shockProg * 4.5) * step(0.001, shockProg) * 1.8;
    let coreR = 0.28 + 0.95 * exp(-shockProg * 3.2) * step(0.001, shockProg);
    glow += vec3f(0.45, 1.35, 2.45) * exp(-dCore * dCore / (coreR * coreR)) * coreAmp;
    glow += vec3f(2.2, 2.5, 2.9) * exp(-dCore * dCore / (0.10 * 0.10)) * coreAmp * 0.85;
  }

  if (shockProg <= 0.002) { return glow; }

  // 2. Razor-sharp Conical Mach Shockwave + Prandtl-Glauert Vapor Rings (6 fast steps)
  let tMax = min(maxT, 280.0);
  let tMin = 0.5;
  if (tMax <= tMin) { return glow; }

  let fade = (1.0 - smoothstep(0.75, 1.45, shockProg)) * smoothstep(0.0, 0.04, shockProg);
  let dt = (tMax - tMin) / 6.0;
  for (var i = 0; i < 6; i++) {
    let tm = tMin + (f32(i) + 0.5) * dt;
    let pm = ro + rd * tm;
    let rel = pm - origin;

    if (shockMode < 0.5) {
      let along = dot(rel, dir3);
      let front = shockProg * 360.0 + 8.0;
      if (along > 0.5 && along < front + 10.0) {
        let perpVec = rel - dir3 * along;
        let perp = length(perpVec);
        let coneR = 1.4 + along * 0.22;
        // Thin, crisp luminous Mach cone edge (no whiteout wash!)
        let shellD = abs(perp - coneR);
        let coneShell = exp(-pow(shellD / max(0.85, coneR * 0.075), 2.0));
        // Distinct supersonic vapor condensation rings
        let ringWave = pow(0.5 + 0.5 * sin(along * 0.16 - shockProg * 26.0), 8.0);
        let frontRing = exp(-pow((along - front) / 9.0, 2.0)) * exp(-pow(abs(perp - coneR * 0.92) / max(1.8, coneR * 0.16), 2.0));
        let intensity = (coneShell * (0.14 + 0.72 * ringWave) + frontRing * 1.1)
                      * fade * smoothstep(0.5, 4.0, along) * (dt / max(24.0, tm));
        glow += mix(vec3f(0.28, 1.15, 2.25), vec3f(2.0, 2.35, 2.65), frontRing) * intensity * 1.85;
      }
    } else {
      let r = length(rel);
      let domeR = shockProg * 240.0 + 4.0;
      let shellD = abs(r - domeR);
      let domeShell = exp(-pow(shellD / max(1.6, domeR * 0.055), 2.0));
      let innerRing = exp(-pow(abs(r - domeR * 0.68) / max(1.4, domeR * 0.045), 2.0)) * 0.55;
      let intensity = (domeShell + innerRing) * fade * (dt / max(22.0, tm));
      glow += vec3f(1.6, 1.25, 0.45) * intensity * 1.8 + vec3f(0.35, 1.25, 2.2) * domeShell * fade * 0.42 * (dt / max(22.0, tm));
    }
  }
  return glow;
}

// ---------------------------------------------------------------------------
// Act 1: Underwater Neural Caustics, Volumetric God-Rays & Micro-Bubbles
// ---------------------------------------------------------------------------
fn renderUnderwater(ro: vec3f, rd: vec3f, sunDir: vec3f, t: f32, curlPhase: f32) -> vec3f {
  // Rich deep sapphire-emerald ocean volume
  let deepAbyss = vec3f(0.002, 0.032, 0.088);
  let shallowTeal = vec3f(0.010, 0.16, 0.24);

  var col = mix(deepAbyss, shallowTeal, clamp(rd.y * 0.6 + 0.40, 0.0, 1.0));
  var dist = 48.0;

  if (rd.y < -0.005) {
    let tBed = (-3.75 - ro.y) / rd.y;
    if (tBed > 0.1 && tBed < 65.0) {
      dist = tBed;
      let pb = ro + rd * tBed;
      let sandRip = sin(pb.x * 3.8 + fbm3(pb.xz * 0.6) * 2.5) * 0.5 + 0.5;
      let rockMask = smoothstep(0.56, 0.74, fbm3(pb.xz * 0.32 + vec2f(4.2, 1.8)));
      let sandAlbedo = mix(vec3f(0.18, 0.22, 0.18), vec3f(0.46, 0.42, 0.32), sandRip);
      let rockAlbedo = vec3f(0.05, 0.08, 0.10);
      let albedo = mix(sandAlbedo, rockAlbedo, rockMask);

      let nn = sampleSurfField(fract(pb.x * 0.08 + 0.5), clamp((pb.z + 2.0) / 22.0, 0.0, 1.0), 0.75, curlPhase);
      let caust = chromaticCaustics(pb.xz * 0.64, t) * (0.80 + 1.25 * nn.g);
      let lit = albedo * (vec3f(0.07, 0.24, 0.32) + caust * vec3f(2.6, 2.9, 2.5));

      let absorb = exp(-tBed * vec3f(0.18, 0.058, 0.036));
      col = mix(deepAbyss, lit, absorb);
    }
  } else {
    let tSurf = (0.12 - ro.y) / max(0.015, rd.y);
    if (tSurf > 0.05 && tSurf < 60.0) {
      dist = tSurf;
      let ps = ro + rd * tSurf;
      let waveH = fbm3(ps.xz * 0.55 - vec2f(0.0, t * 1.4));
      let nSurf = normalize(vec3f(
        sin(ps.x * 1.6 + t * 2.1) * 0.16 + (waveH - 0.5) * 0.25,
        -1.0,
        cos(ps.z * 1.3 - t * 2.4) * 0.18 + (waveH - 0.5) * 0.25
      ));
      let cosI = max(0.0, dot(-rd, -nSurf));
      let snellWindow = smoothstep(0.56, 0.78, cosI);
      let refrDir = normalize(vec3f(rd.x * 1.33, max(0.08, rd.y), rd.z * 1.33));
      let skyThru = evalBaseSky(refrDir, sunDir, 0.35) * vec3f(0.55, 0.92, 0.95);
      let tirCol = mix(vec3f(0.005, 0.095, 0.165), vec3f(0.05, 0.44, 0.48), pow(1.0 - cosI, 2.2))
                 + chromaticCaustics(ps.xz * 0.75, t) * 0.28;
      let surfCol = mix(tirCol, skyThru, snellWindow);
      let absorb = exp(-tSurf * vec3f(0.18, 0.058, 0.034));
      col = mix(deepAbyss * 1.4, surfCol, absorb);
    }
  }

  // Crisp volumetric underwater god-rays (6 fast steps) + rising shimmering micro-bubbles
  let tEnd = min(dist, 22.0);
  let dt = tEnd / 6.0;
  var rayAcc = vec3f(0.0);
  var bubAcc = vec3f(0.0);
  for (var i = 0; i < 6; i++) {
    let tm = (f32(i) + 0.5) * dt;
    let pm = ro + rd * tm;
    let surfP = pm.xz + sunDir.xz * ((0.1 - pm.y) / max(0.28, sunDir.y));
    let beam = pow(causticScalar(surfP * 0.38, t * 0.75), 0.75);
    let depthAtten = exp(-max(0.0, -pm.y) * 0.22);
    let mu = max(0.0, dot(rd, sunDir));
    let scatter = 0.22 + 1.35 * pow(mu, 3.0);
    rayAcc += vec3f(0.16, 0.88, 0.82) * beam * depthAtten * scatter * dt * 0.11;

    // Rising shimmering micro-bubbles
    let q = pm * 2.2 - vec3f(0.0, t * 1.15, 0.0);
    let cell = floor(q);
    let f = fract(q);
    let rnd = hash33(cell);
    if (rnd.x > 0.56) {
      let bPos = vec3f(0.2 + 0.6 * rnd.y, 0.2 + 0.6 * rnd.z, 0.2 + 0.6 * fract(rnd.x * 13.7));
      let dBub = length(f - bPos);
      let bub = smoothstep(0.11, 0.02, dBub);
      bubAcc += vec3f(0.85, 1.30, 1.38) * bub * depthAtten * 0.75;
    }
  }
  col += rayAcc + bubAcc;
  return col;
}

// ---------------------------------------------------------------------------
// Volumetric Golden-Hour Barrel "Spit" Mist (Act 2)
// ---------------------------------------------------------------------------
fn evalSpitAndSpray(ro: vec3f, rd: vec3f, maxT: f32, t: f32, sunDir: vec3f, curlPhase: f32) -> vec4f {
  let mu = dot(rd, sunDir);
  let g = 0.70;
  let hg = (1.0 - g * g) / pow(max(0.12, 1.0 + g * g - 2.0 * g * mu), 1.5);
  let mistCol = mix(vec3f(0.14, 0.36, 0.42), vec3f(1.35, 0.68, 0.26), smoothstep(-0.1, 0.92, mu)) * (0.34 + 0.15 * hg);

  var accCol = vec3f(0.0);
  var accAlpha = 0.0;
  let tStart = 1.6;
  let tEnd = min(maxT, 19.5);
  if (tEnd > tStart) {
    let dt = (tEnd - tStart) / 5.0;
    for (var i = 0; i < 5; i++) {
      let tm = tStart + (f32(i) + 0.5) * dt;
      let pm = ro + rd * tm;
      if (pm.z < 1.2 || pm.z > 19.2 || pm.y < 0.08 || pm.y > 3.5) { continue; }
      let c = barrelCenter(pm.z, t);
      let dCore = length((pm.xy - c) * vec2f(0.92, 1.12));
      let coreMask = smoothstep(1.85, 0.25, dCore);
      let zEnv = smoothstep(2.0, 7.5, pm.z) * (1.0 - smoothstep(12.8, 18.8, pm.z));
      let n = fbm3(vec2f(pm.x * 0.95 + pm.y * 0.45, pm.z * 0.45 - t * 4.8));
      let density = coreMask * zEnv * smoothstep(0.42, 0.84, n) * (0.015 + 0.013 * curlPhase) * dt;
      let stepA = clamp(density, 0.0, 0.25);
      accCol += (1.0 - accAlpha) * mistCol * stepA;
      accAlpha += (1.0 - accAlpha) * stepA;
      if (accAlpha > 0.35) { break; }
    }
  }
  return vec4f(accCol, accAlpha);
}

fn acesFilm(x: vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}

// ---------------------------------------------------------------------------
// Fullscreen Vertex + Unified 4-Act Fragment Pipeline
// ---------------------------------------------------------------------------
struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs(@builtin(vertex_index) vid: u32) -> VsOut {
  let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[vid];
  var out: VsOut;
  out.pos = vec4f(p, 0.0, 1.0);
  out.uv = p * 0.5 + 0.5;
  return out;
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4f {
  let res = U.resTime.xy;
  let t = U.resTime.z;
  let curlPhase = U.resTime.w;
  let breachAmt = U.camFwd.w;
  let shockProg = U.camRight.w;
  let shockMode = U.camUp.w;
  let actIdx = U.actParams.x;
  let chargeGlow = U.actParams.y;
  let sunElev = U.actParams.z;

  var ndc = in.uv * 2.0 - 1.0;

  // Brief sparkling water-line refraction ripple during Act 1 -> Act 2 surface breach
  if (breachAmt > 0.005) {
    let rip = sin(ndc.y * 22.0 - t * 18.0 + ndc.x * 8.0) * 0.022 * breachAmt;
    ndc.x += rip;
    ndc.y += rip * 0.7;
  }

  let aspect = res.x / max(1.0, res.y);
  let tanHalfFov = tan(U.camPos.w * 0.5);

  let ro = U.camPos.xyz;
  let rd = normalize(
    U.camFwd.xyz +
    U.camRight.xyz * (ndc.x * aspect * tanHalfFov) +
    U.camUp.xyz * (ndc.y * tanHalfFov)
  );

  // Golden-hour sun framed cleanly across the ocean horizon & parted cloud corridor
  let sunDir = normalize(vec3f(0.18, sunElev, 0.96));
  let sunCol = vec3f(3.3, 1.58, 0.66);

  var col = vec3f(0.0);

  // =========================================================================
  // ACT 1: SUBMERGED UNDERWATER NEURAL CAUSTICS
  // =========================================================================
  if (ro.y < 0.04) {
    col = renderUnderwater(ro, rd, sunDir, t, curlPhase);
    // Sparkling surface breach shimmer right as the camera nears y = 0.04
    if (breachAmt > 0.01) {
      let flash = vec3f(0.85, 1.45, 1.38) * breachAmt * (0.45 + 0.55 * noise2(ndc * 9.0 + vec2f(t * 4.0, 0.0)));
      col = mix(col, flash, breachAmt * 0.55);
    }
    let vig = 1.0 - dot(ndc * vec2f(0.26, 0.32), ndc * vec2f(0.26, 0.32));
    col = pow(acesFilm(col * clamp(vig, 0.75, 1.0) * 0.98), vec3f(1.0 / 2.2));
    return vec4f(col, 1.0);
  }

  // =========================================================================
  // ACTS 2, 3, 4: ABOVE-WATER RAYMARCH (BARREL + CLIFF + PARTED OCEAN + WARRIOR)
  // =========================================================================
  let maxDist = select(58.0, 520.0, actIdx > 1.35 || shockProg > 0.01);
  var tHit = 0.08;
  var prevT = 0.08;
  var hit = false;
  var matId = 0.0;
  var wallBlend = 0.0;

  let maxSteps = select(46, 48, actIdx > 1.35 || shockProg > 0.01);
  for (var i = 0; i < maxSteps; i++) {
    let p = ro + rd * tHit;
    if (p.y > 24.0 && rd.y > 0.02) { break; }
    let d = mapScene(p, t, curlPhase, shockProg, shockMode);
    let tol = 0.004 * (1.0 + tHit * 0.075);
    if (d.x < tol) {
      let midT = 0.5 * (prevT + tHit);
      let dMid = mapScene(ro + rd * midT, t, curlPhase, shockProg, shockMode);
      if (dMid.x < 0.0) { tHit = midT; matId = dMid.y; wallBlend = dMid.z; }
      else { matId = d.y; wallBlend = d.z; }
      hit = true;
      break;
    }
    prevT = tHit;
    let stepScale = select(0.78, 0.66, shockProg > 0.02 && d.y < 0.5);
    tHit += max(d.x * stepScale, 0.024 + tHit * 0.011);
    if (tHit > maxDist) { break; }
  }

  // Analytic far-ocean plane fallback out to the distant horizon
  if (!hit && rd.y < -0.002) {
    let tOcean = (0.08 - ro.y) / rd.y;
    if (tOcean > 0.1 && tOcean < 1400.0) {
      tHit = tOcean;
      hit = true;
      matId = 0.0;
      wallBlend = 0.0;
    }
  }

  // Test Blood 0.0.30 WASM Warrior (bounding-sphere culled: ~0 cost outside warrior silhouette!)
  let wRes = traceWarrior(ro, rd, select(maxDist, tHit, hit));
  let hitWarrior = wRes.y > 0.5;
  if (hitWarrior) {
    tHit = wRes.x;
    hit = true;
    matId = 2.0;
  }

  // Only evaluate volumetric storm clouds for sky rays (saves ~55% GPU time on ocean/cliff pixels!)
  if (!hit) {
    col = evalSkyAndPartedClouds(ro, rd, sunDir, t, shockProg, shockMode);
  } else {
    let p = ro + rd * tHit;
    let V = -rd;

    if (matId > 1.5) {
      // ---------------------------------------------------------------------
      // BLOOD 0.0.30 WASM WARRIOR PBR SHADING
      // ---------------------------------------------------------------------
      let lp = worldToWarrior(p);
      let wh = mapWarriorLocal(lp);
      let N = calcWarriorNormal(lp);

      if (wh.mat > 1.5) {
        // Blazing white-cyan plasma fist energy!
        col = wh.col * (1.8 + 1.2 * chargeGlow);
      } else {
        let NoL = max(0.0, dot(N, sunDir));
        let NoV = max(0.001, dot(N, V));
        let H = normalize(sunDir + V);
        let NoH = max(0.0, dot(N, H));
        let isMetal = wh.mat > 0.5;
        let rough = select(0.55, 0.24, isMetal);
        let f0 = select(vec3f(0.04), wh.col * 0.85, isMetal);
        let fresnel = f0 + (1.0 - f0) * pow(1.0 - NoV, 5.0);
        let a2 = rough * rough * rough * rough;
        let denom = NoH * NoH * (a2 - 1.0) + 1.0;
        let spec = (a2 / max(1e-5, PI * denom * denom)) * fresnel * sunCol * NoL * 0.45;

        let skyAmb = mix(vec3f(0.06, 0.14, 0.20), vec3f(0.32, 0.38, 0.52), N.y * 0.5 + 0.5);
        // Cyan-white rim backlight from fist aura / shockwave flash
        let auraBoost = chargeGlow + exp(-shockProg * 3.0) * step(0.001, shockProg) * 1.4;
        let rim = pow(1.0 - NoV, 3.0) * (vec3f(1.2, 0.65, 0.32) * 0.45 + vec3f(0.45, 1.45, 2.2) * auraBoost * 1.2);
        col = wh.col * (skyAmb * 0.65 + sunCol * NoL * 0.85) + spec + rim;
      }
    } else if (matId > 0.5) {
      // ---------------------------------------------------------------------
      // ACT 3 & 4: PROCEDURAL PBR + 4-STEP POM BASALT SEA CLIFF
      // ---------------------------------------------------------------------
      let N0 = calcSceneNormal(p, t, curlPhase, shockProg, shockMode, 0.035);
      let pom = applyCliffPom(p, N0, V);
      let N = pom.xyz;
      let cavAO = 0.45 + 0.55 * pom.w;

      let wetZone = smoothstep(3.2, 0.6, p.y);
      let mossZone = smoothstep(7.4, 9.0, p.y) * smoothstep(0.55, 0.82, N0.y);
      let strataCol = mix(vec3f(0.055, 0.062, 0.075), vec3f(0.14, 0.135, 0.13), fbm3(vec2f(p.x * 0.4 + p.z * 0.4, p.y * 0.9)));
      var albedo = mix(strataCol, vec3f(0.028, 0.034, 0.042), wetZone);
      albedo = mix(albedo, vec3f(0.085, 0.145, 0.065), mossZone * (0.45 + 0.55 * fbm3(p.xz * 0.8)));

      // Ocean foam collar crashing at the base of the sea cliff
      let crashFoam = smoothstep(1.35, 0.05, p.y) * smoothstep(0.32, 0.72, fbm3(p.xz * 1.4 - vec2f(0.0, t * 2.2)));
      albedo = mix(albedo, vec3f(0.85, 0.92, 0.95), crashFoam * 0.75);

      let NoL = max(0.0, dot(N, sunDir));
      let NoV = max(0.001, dot(N, V));
      let H = normalize(sunDir + V);
      let NoH = max(0.0, dot(N, H));
      let rough = mix(0.68, 0.14, wetZone);
      let f0 = mix(0.04, 0.06, wetZone);
      let fresnel = f0 + (1.0 - f0) * pow(1.0 - NoV, 5.0);
      let a2 = rough * rough * rough * rough;
      let denom = NoH * NoH * (a2 - 1.0) + 1.0;
      let spec = sunCol * (a2 / max(1e-5, PI * denom * denom)) * fresnel * (0.25 + 0.75 * NoL) * 0.35;

      let amb = mix(vec3f(0.04, 0.10, 0.14), vec3f(0.24, 0.28, 0.38), N.y * 0.5 + 0.5) * cavAO;
      // Cyan-white shockwave bounce lighting across the cliff face during Act 4 impact!
      let shockBounce = vec3f(0.38, 1.15, 1.85) * exp(-shockProg * 2.6) * step(0.001, shockProg) * (0.35 + 0.65 * max(0.0, dot(N, getPunchDir())));
      col = albedo * (amb + sunCol * NoL * 0.82 + shockBounce) + spec;

      // Atmospheric haze at wide Act 4 pullback
      let fogAmt = 1.0 - exp(-max(0.0, tHit - 28.0) * 0.0045);
      let fogCol = evalBaseSky(vec3f(rd.x, max(rd.y, 0.02), rd.z), sunDir, 0.25);
      col = mix(col, fogCol, clamp(fogAmt, 0.0, 0.72));
    } else {
      // ---------------------------------------------------------------------
      // WATER SHADING: ACT 2 NEURAL BARREL + ACT 4 PARTED SEA TRENCH & WALLS
      // ---------------------------------------------------------------------
      let bc = getBarrelCoords(p, t, curlPhase);
      let zSun = clamp(dot(rd, sunDir) * 0.5 + 0.5, 0.0, 1.0);
      let nn = sampleSurfField(bc.uArc, bc.vBarrel, zSun, curlPhase);
      let sssNeural = nn.g;
      let foamNeural = nn.b;

      let part = evalOceanParting(p.xz, shockProg, shockMode);
      let isTrenchFloor = part.x > 0.62 && p.y < -3.5;

      var N = vec3f(0.0, 1.0, 0.0);
      if (tHit < 360.0) {
        N = calcSceneNormal(p, t, curlPhase, shockProg, shockMode, select(0.015, 0.09, tHit > 45.0));
      }

      if (isTrenchFloor) {
        // Exposed dark wet seabed inside the colossal parted ocean trench!
        let bedTex = fbm3(p.xz * 0.35);
        let bedAlbedo = mix(vec3f(0.035, 0.065, 0.085), vec3f(0.14, 0.17, 0.14), bedTex);
        let caust = chromaticCaustics(p.xz * 0.38, t) * 0.55;
        let NoL = max(0.0, dot(N, sunDir));
        let NoV = max(0.001, dot(N, V));
        let fresnel = 0.03 + 0.97 * pow(1.0 - NoV, 5.0);
        let skyR = evalBaseSky(reflect(rd, N), sunDir, 0.75);
        var bedCol = bedAlbedo * (vec3f(0.14, 0.32, 0.40) + sunCol * NoL * 0.7 + caust) + skyR * fresnel * 0.42;
        // Roaring whitewater spray along the bottom edges of the parted trench
        bedCol = mix(bedCol, vec3f(0.82, 0.94, 0.98), clamp((1.0 - part.x) * 1.4, 0.0, 0.85));
        let fogAmt = 1.0 - exp(-max(0.0, tHit - 24.0) * 0.0038);
        let fogCol = evalBaseSky(vec3f(rd.x, max(rd.y, 0.03), rd.z), sunDir, 0.55);
        col = mix(bedCol, fogCol, clamp(fogAmt, 0.0, 0.82));
      } else {
        let wallFactor = clamp(wallBlend * (1.0 - bc.shoulder * 0.85) + part.y * 0.95, 0.0, 1.0);
        let flowUV = vec2f(p.x * 0.65 - t * 0.55, p.z * 0.34 - t * 1.55);
        let lace = foamLace(flowUV);

        // Barrel foam + Act 4 parted water-wall roaring whitewater crests!
        let barrelMask = smoothstep(23.0, 16.0, p.z) * (1.0 - smoothstep(0.02, 0.22, shockProg));
        let impactX = bc.center.x - (bc.rBase + 0.34) * 1.05;
        let impactBand = exp(-pow((p.x - impactX) * 1.05, 2.0)) * (1.0 - wallFactor) * barrelMask;
        let impactFoam = impactBand * smoothstep(0.24, 0.72, fbm4(vec2f(p.x * 1.85, p.z * 1.15 - t * 3.1)) + 0.25 * foamNeural);
        let lipEdge = smoothstep(0.66, 0.88, bc.uArc) * wallFactor * barrelMask;

        // Towering parted wall crest foam
        let wallFoam = part.z * (0.48 + 0.72 * lace) * smoothstep(0.15, 0.85, part.y + 0.25);
        let foamBase = clamp(foamNeural * 0.52 * lace * barrelMask + impactFoam * 1.25 + lipEdge * (0.35 + 0.55 * lace) + wallFoam * 1.15, 0.0, 1.0);
        let foamMask = smoothstep(0.28, 0.76, foamBase) * (1.0 - smoothstep(140.0, 480.0, tHit));

        if (tHit < 42.0) {
          N = applyWaterPom(p, N, V, t, wallFactor, foamMask);
        } else {
          let farRip = fbm3(p.xz * 0.08 - vec2f(0.0, t * 0.42));
          N = normalize(N + vec3f((farRip - 0.5) * 0.16, 0.0, (farRip - 0.5) * 0.16));
        }

        let NoV = max(0.001, dot(N, V));
        let fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);

        let R = reflect(rd, N);
        var reflCol = evalBaseSky(vec3f(R.x, max(R.y, 0.01), R.z), sunDir, part.w * 0.75) * 0.82;
        let insideTube = (1.0 - bc.shoulder) * smoothstep(16.5, 2.5, p.z) * barrelMask;
        let tubeRefl = vec3f(0.012, 0.16, 0.19) * (0.55 + 0.75 * sssNeural);
        reflCol = mix(reflCol, tubeRefl, insideTube * (0.48 + 0.28 * (1.0 - wallFactor)));

        let H = normalize(sunDir + V);
        let NoH = max(0.0, dot(N, H));
        let NoL = max(0.0, dot(N, sunDir));
        let rough = mix(0.048, 0.54, foamMask);
        let a2 = rough * rough * rough * rough;
        let denom = NoH * NoH * (a2 - 1.0) + 1.0;
        let spec = sunCol * ((a2 / max(1e-5, PI * denom * denom)) * fresnel * 0.28) * (0.32 + 0.68 * NoL);

        let deepWater = vec3f(0.003, 0.032, 0.064);
        let midTurquoise = vec3f(0.010, 0.175, 0.225);
        let brightEmerald = vec3f(0.08, 0.68, 0.52);

        var bodyCol = mix(deepWater, midTurquoise, clamp(0.22 + 0.56 * sssNeural + 0.45 * part.y, 0.0, 1.0));

        // Shallow reef caustics inside Act 2 barrel trough
        if (wallFactor < 0.72 && tHit < 34.0 && shockProg < 0.05) {
          let refr = refract(rd, N, 0.75);
          let tReef = max(0.45, p.y + 1.05) / max(0.20, -refr.y);
          let pReef = p + refr * tReef;
          let reefAlbedo = mix(vec3f(0.10, 0.14, 0.12), vec3f(0.32, 0.30, 0.20), fbm3(pReef.xz * 0.95));
          let caust = chromaticCaustics(pReef.xz * 0.7, t);
          let reefLit = reefAlbedo * (vec3f(0.18, 0.38, 0.42) + caust * sunCol * 0.65);
          let absorb = exp(-tReef * vec3f(0.88, 0.24, 0.16));
          bodyCol = mix(bodyCol, reefLit * absorb, 0.70 * (1.0 - wallFactor) * (1.0 - smoothstep(18.0, 34.0, tHit)));
        }

        // Backlit emerald-jade subsurface transmission on BOTH Act 2 barrel & Act 4 towering parted water walls!
        let sunBack = pow(max(0.0, dot(rd, sunDir)), 2.5);
        let sssGlow = max(sssNeural * barrelMask, part.y * 0.92);
        let sssIntensity = sssGlow * (0.35 + 0.95 * wallFactor) * (0.42 + 0.95 * sunBack + 0.30 * part.y);
        let sssCol = mix(midTurquoise, brightEmerald, clamp(sssGlow, 0.0, 1.0))
                   * mix(vec3f(0.80, 1.08, 1.02), vec3f(1.25, 1.12, 0.64), sunBack * 0.75);
        bodyCol += sssCol * sssIntensity;

        var waterCol = mix(bodyCol, reflCol, clamp(fresnel * 0.88, 0.04, 0.94)) + spec;

        let foamWrap = clamp(dot(N, sunDir) * 0.55 + 0.45, 0.0, 1.0);
        let foamLit = mix(vec3f(0.14, 0.32, 0.40), vec3f(1.18, 0.96, 0.76), foamWrap)
                    + vec3f(0.45, 1.15, 1.55) * part.y * exp(-shockProg * 2.2) * 0.45;
        waterCol = mix(waterCol, foamLit, foamMask);

        let fogRate = select(0.014, 0.0024, actIdx > 1.35 || shockProg > 0.01);
        let fogAmt = 1.0 - exp(-max(0.0, tHit - 22.0) * fogRate);
        let fogCol = evalBaseSky(vec3f(rd.x, max(rd.y, 0.03), rd.z), sunDir, part.w * 0.55);
        col = mix(waterCol, fogCol, clamp(fogAmt, 0.0, 0.86));
      }
    }
  }

  // Act 2 barrel "spit" mist (only when near the barrel)
  if (actIdx < 1.85 && shockProg < 0.05) {
    let spit = evalSpitAndSpray(ro, rd, select(40.0, tHit, hit), t, sunDir, curlPhase);
    col = col * (1.0 - spit.a) + spit.rgb;
  }

  // Act 3/4 fist plasma aura + colossal conical Mach shockwave & vapor rings!
  if (chargeGlow > 0.01 || shockProg > 0.002) {
    col += evalShockwaveVolume(ro, rd, select(340.0, tHit, hit), t, shockProg, shockMode, chargeGlow);
  }

  // Brief sparkling lens mist on surface breach
  if (breachAmt > 0.005) {
    let spray = smoothstep(0.55, 0.92, noise2(ndc * 14.0 + vec2f(t * 5.0, -t * 3.0)));
    col += vec3f(0.95, 1.35, 1.42) * breachAmt * (0.28 + 0.55 * spray);
  }

  // Golden solar halation
  let sunMu = max(0.0, dot(rd, sunDir));
  col += vec3f(0.38, 0.17, 0.05) * pow(sunMu, 16.0) * select(0.45, 0.10, hit);

  let vig = 1.0 - dot(ndc * vec2f(0.26, 0.32), ndc * vec2f(0.26, 0.32));
  col *= clamp(vig, 0.76, 1.0);
  col = acesFilm(col * 0.96);
  col = pow(col, vec3f(1.0 / 2.2));

  return vec4f(col, 1.0);
}
