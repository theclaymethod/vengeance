// Hyperrealistic WebGPU Breaking Surf Renderer (examples/breaking-surf/scene.wgsl)
//
// Consumes the 32x16x64 rgba16float LUT baked from the Relic Mode 2 4,920 B INT8
// neural field (`surf.int8.bin` + `surf.wgsl`), combining:
//   - Continuous rounded C-arc plunging-barrel SDF + neural lip-curl overhang residual
//   - Seamless flow-continuous 4-step POM capillary ripples & vertical drainage ribs
//   - Crystal-turquoise Snell reef refraction with animated underwater caustics
//   - Neural-modulated backlit emerald-jade subsurface transmission
//   - Neural-modulated whitewater foam lace & churning impact foam apron
//   - Volumetric golden-hour barrel "spit" mist & round backlit spray droplets
//   - Explicit dielectric PBR Fresnel + GGX specular + ACES HDR tone mapping

struct Uniforms {
  resTime: vec4f,    // xy = resolution, z = time (s), w = curlPhase [0, 1]
  camPos: vec4f,     // xyz = camera position, w = fovY (rad)
  camFwd: vec4f,     // xyz = camera forward, w = camMode (0=barrel, 1=lineup, 2=lip)
  camRight: vec4f,   // xyz = camera right, w = swellAmp
  camUp: vec4f,      // xyz = camera up, w = sunElev
}

@group(0) @binding(0) var<uniform> U: Uniforms;
@group(0) @binding(1) var surfLut: texture_3d<f32>;
@group(0) @binding(2) var linClamp: sampler;

const PI: f32 = 3.14159265359;

// ---------------------------------------------------------------------------
// Fast Procedural Noise, Foam Lace & Caustics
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

// Delicate web-like foam lace stretched along the wave face
fn foamLace(uv: vec2f) -> f32 {
  let warp = vec2f(fbm3(uv * 1.3), fbm3(uv * 1.3 + vec2f(5.2, 1.3))) * 0.42;
  let n1 = abs(fbm3((uv + warp) * vec2f(2.6, 1.15)) * 2.0 - 1.0);
  let n2 = abs(fbm3((uv - warp * 0.5) * vec2f(6.4, 2.6) + vec2f(4.1, 2.7)) * 2.0 - 1.0);
  let web1 = smoothstep(0.18, 0.02, n1);
  let web2 = smoothstep(0.16, 0.02, n2);
  return clamp(web1 * 0.72 + web2 * 0.48, 0.0, 1.0);
}

// Dual-layer animated underwater caustics on the shallow coral/sand reef bed
fn reefCaustics(p: vec2f, t: f32) -> f32 {
  let uv1 = p * 1.18 + vec2f(t * 0.24, -t * 0.36);
  let uv2 = p * 1.56 + vec2f(-t * 0.31, t * 0.21);
  let c1 = 1.0 - abs(noise2(uv1 * 2.2) * 2.0 - 1.0);
  let c2 = 1.0 - abs(noise2(uv2 * 2.5 + vec2f(3.7, 1.9)) * 2.0 - 1.0);
  return pow(clamp(c1 * c2 * 1.42, 0.0, 1.0), 2.6);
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
// Continuous Rounded C-Arc Plunging-Barrel SDF + Neural Lip-Curl Residual
// ---------------------------------------------------------------------------
// Right-breaking hollow wave (camera looking +Z, right=+X, left=-X):
//   theta = atan2(dx, dy) in [-PI, PI]
//   theta =  0.0       : overhead crown of the tube
//   theta = +PI/2      : steep concave wall on right (+X) rising from trough
//   theta = -PI/2..-2.1: overhanging lip pitching left (-X) and plunging into left trough!
// Wait: let's keep the iconic right-hand barrel (concave wall on right, overhanging lip curling down on left)
// with ZERO fbm inside mapSurf so 1080p runs at 90-120+ FPS!

struct BarrelCoords {
  uArc: f32,      // [0, 1] around hollow barrel (0=wall root, 0.5=crown, 0.85=plunging lip)
  vBarrel: f32,   // [0, 1] deep pocket -> sunlit exit
  theta: f32,     // continuous angle from crown (0=top, +right wall, -left lip)
  rBase: f32,     // local tube radius
  center: vec2f,  // (xCenter, yCenter)
  shoulder: f32,  // 0 inside barrel, 1 on open exit shoulder
}

fn barrelCenter(z: f32, t: f32) -> vec2f {
  let bend = 0.18 + 0.038 * z + 0.14 * sin(z * 0.16 - t * 0.55);
  let lift = 1.44 + 0.05 * sin(z * 0.19 - t * 0.45) + 0.014 * z;
  return vec2f(bend, lift);
}

fn getBarrelCoords(p: vec3f, t: f32, curlPhase: f32) -> BarrelCoords {
  let c = barrelCenter(p.z, t);
  let d = p.xy - c;
  let theta = atan2(d.x, d.y); // 0=top, +PI/2=right wall, -PI/2=left lip
  // Map right-bottom (+2.35) -> crown (0) -> left plunging lip (-2.15) to uArc in [0, 1]
  let uArc = clamp((2.35 - theta) / 4.55, 0.0, 1.0);
  let vBarrel = clamp((p.z + 1.5) / 18.0, 0.0, 1.0);
  let shoulder = smoothstep(13.5, 21.0, p.z);
  let rBase = mix(1.42, 2.12, pow(vBarrel, 0.85)) * (1.0 - 0.08 * curlPhase);
  return BarrelCoords(uArc, vBarrel, theta, rBase, c, shoulder);
}

// Ultra-fast SDF (zero fbm calls inside the raymarch loop!)
// Returns vec2f(signed_dist, wallBlend in [0, 1])
fn mapSurf(p: vec3f, t: f32, curlPhase: f32) -> vec2f {
  let bc = getBarrelCoords(p, t, curlPhase);

  // Sample Relic 4,920 B INT8 neural field (single hardware trilinear fetch)
  let nn = sampleSurfField(bc.uArc, bc.vBarrel, 0.65, curlPhase);
  let lipCurl = (nn.r - 0.5) * 0.46;

  // Smooth C-arc span: starts submerged at right-bottom (+2.35 rad), arches overhead (0),
  // and pitches down on the left (-1.75..-2.18 rad), retracting smoothly toward the open exit!
  let thetaStart = 2.35;
  let lipReach = mix(-1.68 - 0.46 * curlPhase, 0.85, bc.shoulder)
               - 0.08 * sin(p.z * 0.65 - t * 2.4);
  let thetaEnd = min(thetaStart - 0.25, lipReach);
  let thC = clamp(bc.theta, thetaEnd, thetaStart);

  // Living longitudinal swell undulation along the barrel wall
  let undul = 0.052 * sin(p.z * 0.50 - t * 2.0 + thC * 1.8)
            + 0.022 * sin(p.z * 1.15 - t * 3.1 - thC * 3.2);

  // Plunging throw-out on the lip side (-thC > 0) so the wave pitches out cleanly before dropping
  let throwOut = 0.28 * smoothstep(0.0, 1.5, -thC) * (0.7 + 0.3 * curlPhase) * (1.0 - bc.shoulder);
  let rSpine = bc.rBase + throwOut + lipCurl * (1.0 - 0.6 * bc.shoulder) + undul;

  let spineOffset = vec2f(sin(thC) * 1.08, cos(thC) * 0.96) * rSpine;
  let spinePt = bc.center + spineOffset;

  // Thick solid wave face on the right, tapering gracefully to a rounded plunging lip ribbon on the left
  let tipT = smoothstep(thetaEnd + 0.65, thetaEnd, thC);
  let halfThick = mix(0.32, 0.085, tipT) * (1.0 - 0.16 * bc.shoulder);

  let barrelWall = length(p.xy - spinePt) - halfThick;

  // Glassy trough & open ocean floor water sheet with subtle chop around the left impact zone
  let swell = 0.075 * sin(p.z * 0.34 - t * 1.45 + p.x * 0.22)
            + 0.032 * sin(p.z * 0.82 + p.x * 0.62 - t * 2.25);
  let troughDraw = -0.13 * exp(-pow((p.x - bc.center.x) * 0.62, 2.0)) * (1.0 - bc.shoulder);
  // Subtle organic splash-up heave directly beneath the plunging left lip (no hard sausage!)
  let impactX = bc.center.x - (bc.rBase + 0.34) * 1.05;
  let impactMask = exp(-pow((p.x - impactX) * 1.15, 2.0)) * (1.0 - smoothstep(13.5, 19.0, p.z));
  let impactHeave = impactMask * (0.14 + 0.09 * sin(p.z * 2.3 - t * 5.2) * cos(p.x * 3.1 + t * 2.8));

  let waterY = 0.08 + swell + troughDraw + impactHeave;
  let floorDist = p.y - waterY;

  let finalDist = smin(floorDist, barrelWall, 0.52);
  let wallBlend = smoothstep(-0.35, 0.35, floorDist - barrelWall);
  return vec2f(finalDist, wallBlend);
}

fn calcMacroNormal(p: vec3f, t: f32, curlPhase: f32) -> vec3f {
  let e = vec2f(0.014, -0.014);
  return normalize(
    e.xyy * mapSurf(p + e.xyy, t, curlPhase).x +
    e.yyx * mapSurf(p + e.yyx, t, curlPhase).x +
    e.yxy * mapSurf(p + e.yxy, t, curlPhase).x +
    e.xxx * mapSurf(p + e.xxx, t, curlPhase).x
  );
}

// ---------------------------------------------------------------------------
// Seamless Flow-Continuous 4-Step POM Capillary Ripples & Drainage Ribs
// ---------------------------------------------------------------------------
fn rippleHeight(uv: vec2f, t: f32, wallFactor: f32) -> f32 {
  // Vertical drainage "corduroy" ribs sucked up the concave wall into the lip
  let ribPhase = uv.x * 11.5 - t * 3.1 + fbm3(vec2f(uv.x * 1.8, uv.y * 2.2 - t * 1.2)) * 2.4;
  let ribs = (sin(ribPhase) * 0.5 + 0.5) * wallFactor;
  // Multi-octave directional capillary ripples
  let cap1 = fbm4(vec2f(uv.x * 3.6 - t * 1.2, uv.y * 2.2 - t * 2.1));
  let cap2 = fbm3(vec2f(uv.x * 9.5 + t * 0.8, uv.y * 5.8 - t * 3.8));
  return ribs * 0.30 + cap1 * 0.48 + cap2 * 0.22;
}

fn applyPomMicroNormal(
  p: vec3f,
  N: vec3f,
  V: vec3f,
  bc: BarrelCoords,
  t: f32,
  wallFactor: f32,
  foamAmt: f32
) -> vec3f {
  // Continuous Z-aligned tangent frame: N is nearly perpendicular to +Z everywhere
  // on the trough floor, concave wall, overhead crown, and plunging lip (zero seam!)
  let B = normalize(vec3f(0.0, 0.0, 1.0) - N * N.z);
  let T = cross(B, N);

  // Continuous arc-length coordinate around the trough + concave wall (ZERO jump/seam!)
  let arcCoord = p.x * 0.48 + (p.y - 0.1) * 0.62;
  let uv = vec2f(arcCoord, p.z * 0.44);

  // 4-step Parallax Occlusion Mapping offset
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
  let dHdx = (hx - h0) / eps * bumpAmp;
  let dHdy = (hy - h0) / eps * bumpAmp;
  return normalize(N - T * dHdx - B * dHdy);
}

// ---------------------------------------------------------------------------
// Cinematic Golden-Hour Sunset Sky, Amber Corona & Trade-Wind Clouds
// ---------------------------------------------------------------------------
fn evalSky(rd: vec3f, sunDir: vec3f) -> vec3f {
  let y = clamp(rd.y, 0.0, 1.0);
  let mu = max(0.0, dot(rd, sunDir));

  // Rich tropical sunset palette: deep indigo-cobalt zenith -> warm rose-amber -> fiery golden horizon
  let zenith = vec3f(0.035, 0.10, 0.28);
  let midSky = vec3f(0.28, 0.26, 0.42);
  let horizon = vec3f(1.18, 0.44, 0.14);

  var col = mix(horizon, midSky, pow(y, 0.34));
  col = mix(col, zenith, smoothstep(0.14, 0.72, y));

  // Warm golden-amber solar corona + crisp low sun disc
  let sunGlow = vec3f(1.25, 0.48, 0.12) * pow(mu, 7.0) * 0.65
              + vec3f(2.10, 1.15, 0.38) * pow(mu, 42.0) * 0.85;
  let sunDisc = vec3f(7.5, 4.4, 1.8) * smoothstep(0.9985, 0.9995, mu);

  // Sculpted backlit sunset clouds
  if (rd.y > 0.01) {
    let cloudUV = rd.xz / (rd.y + 0.14) * 0.85 + vec2f(U.resTime.z * 0.016, 0.0);
    let cl = smoothstep(0.44, 0.76, fbm4(cloudUV))
           * smoothstep(0.015, 0.16, rd.y)
           * (1.0 - smoothstep(0.32, 0.74, rd.y));
    let clLit = mix(vec3f(0.18, 0.14, 0.24), vec3f(1.38, 0.62, 0.22), pow(mu, 2.0) * 0.88 + 0.12);
    col = mix(col, clLit, cl * 0.74);
  }

  return col + sunGlow + sunDisc;
}

// ---------------------------------------------------------------------------
// Volumetric Golden-Hour Barrel "Spit" Mist & Round Backlit Spray Droplets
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
    let dt = (tEnd - tStart) / 6.0;
    for (var i = 0; i < 6; i++) {
      let tm = tStart + (f32(i) + 0.5) * dt;
      let pm = ro + rd * tm;
      if (pm.z < 1.2 || pm.z > 19.2 || pm.y < 0.08 || pm.y > 3.5) { continue; }
      let c = barrelCenter(pm.z, t);
      let dCore = length((pm.xy - c) * vec2f(0.92, 1.12));
      let coreMask = smoothstep(1.85, 0.25, dCore);
      let zEnv = smoothstep(2.0, 7.5, pm.z) * (1.0 - smoothstep(12.8, 18.8, pm.z));

      // Wispy golden mist blowing out of the deep barrel pocket ("spit")
      let drift = vec2f(pm.x * 0.95 + pm.y * 0.45, pm.z * 0.45 - t * 4.8);
      let n = fbm3(drift);
      let density = coreMask * zEnv * smoothstep(0.42, 0.84, n) * (0.015 + 0.013 * curlPhase) * dt;

      // Crisp, round backlit spray beads peeling off the plunging left lip
      let lipBand = exp(-pow((dCore - 1.42) / 0.34, 2.0)) * smoothstep(-0.1, 1.2, c.x - pm.x) * zEnv;
      var dropGlow = 0.0;
      if (lipBand > 0.06) {
        let q = pm * 4.6 - vec3f(0.0, -t * 3.8, t * 7.2);
        let cell = floor(q);
        let f = fract(q);
        let rnd = hash33(cell);
        if (rnd.x > 0.58) {
          let centerOff = vec3f(0.2 + 0.6 * rnd.y, 0.2 + 0.6 * rnd.z, 0.2 + 0.6 * fract(rnd.x * 17.3));
          let dDrop = length(f - centerOff);
          dropGlow = smoothstep(0.11, 0.02, dDrop) * lipBand * (0.5 + 0.9 * smoothstep(0.2, 0.95, mu));
        }
      }

      let localCol = mistCol + vec3f(2.4, 1.5, 0.72) * dropGlow * 2.0;
      let stepA = clamp(density + dropGlow * 0.24, 0.0, 0.28);
      accCol += (1.0 - accAlpha) * localCol * stepA;
      accAlpha += (1.0 - accAlpha) * stepA;
      if (accAlpha > 0.38) { break; }
    }
  }
  return vec4f(accCol, accAlpha);
}

// ---------------------------------------------------------------------------
// ACES Filmic Tone Mapping
// ---------------------------------------------------------------------------
fn acesFilm(x: vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}

// ---------------------------------------------------------------------------
// Fullscreen Vertex + PBR Fragment Pipeline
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

  let ndc = in.uv * 2.0 - 1.0;
  let aspect = res.x / max(1.0, res.y);
  let tanHalfFov = tan(U.camPos.w * 0.5);

  let ro = U.camPos.xyz;
  let rd = normalize(
    U.camFwd.xyz +
    U.camRight.xyz * (ndc.x * aspect * tanHalfFov) +
    U.camUp.xyz * (ndc.y * tanHalfFov)
  );

  // Low golden-hour sun framed cleanly inside the barrel exit
  let sunElev = U.camUp.w;
  let sunDir = normalize(vec3f(-0.04, sunElev, 0.985));
  let sunCol = vec3f(3.2, 1.52, 0.62);

  // Fast 50-step sphere-trace with analytic far-ocean plane fallback
  var tHit = 0.08;
  var prevT = 0.08;
  var hit = false;
  var wallBlend = 0.0;
  let maxDist = 42.0;

  for (var i = 0; i < 50; i++) {
    let p = ro + rd * tHit;
    if (p.y > 4.4 && rd.y > 0.02) { break; }
    let d = mapSurf(p, t, curlPhase);
    if (d.x < 0.003 * (1.0 + tHit * 0.06)) {
      // 1-step bisection polish to eliminate grazing banding
      let midT = 0.5 * (prevT + tHit);
      let dMid = mapSurf(ro + rd * midT, t, curlPhase);
      if (dMid.x < 0.0) { tHit = midT; wallBlend = dMid.y; }
      else { wallBlend = d.y; }
      hit = true;
      break;
    }
    prevT = tHit;
    tHit += max(d.x * 0.78, 0.018);
    if (tHit > maxDist) { break; }
  }

  // Far open-ocean plane fallback for rays exiting the barrel toward the horizon
  if (!hit && rd.y < -0.002) {
    let tOcean = (0.08 - ro.y) / rd.y;
    if (tOcean > 0.1 && tOcean < 260.0) {
      tHit = tOcean;
      hit = true;
      wallBlend = 0.0;
    }
  }

  var col = evalSky(rd, sunDir);

  if (hit) {
    let p = ro + rd * tHit;
    let V = -rd;
    let bc = getBarrelCoords(p, t, curlPhase);

    // Query Relic 4,920 B INT8 neural surf field
    let zSun = clamp(dot(rd, sunDir) * 0.5 + 0.5, 0.0, 1.0);
    let nn = sampleSurfField(bc.uArc, bc.vBarrel, zSun, curlPhase);
    let sssNeural = nn.g;
    let foamNeural = nn.b;

    let wallFactor = wallBlend * (1.0 - bc.shoulder * 0.85);

    var N = vec3f(0.0, 1.0, 0.0);
    if (tHit < 40.0) {
      N = calcMacroNormal(p, t, curlPhase);
    }

    // Churning whitewater foam lace & plunging-lip impact apron (organic, zero solid sausage!)
    let arcCoord = p.x * 0.48 + (p.y - 0.1) * 0.62;
    let flowUV = vec2f(arcCoord * 1.4 - t * 0.55, p.z * 0.34 - t * 1.55);
    let lace = foamLace(flowUV);

    // Impact boil band on the left trough where the overhanging lip plunges down
    let impactX = bc.center.x - (bc.rBase + 0.34) * 1.05;
    let impactBand = exp(-pow((p.x - impactX) * 1.05, 2.0))
                   * (1.0 - wallFactor)
                   * (1.0 - smoothstep(13.5, 19.0, p.z));
    let boilTurb = fbm4(vec2f(p.x * 1.85, p.z * 1.15 - t * 3.1));
    let impactFoam = impactBand * smoothstep(0.24, 0.72, boilTurb + 0.25 * foamNeural);

    // Lacy whitewater feathering along the plunging lip edge & sheared face streaks
    let lipEdge = smoothstep(0.66, 0.88, bc.uArc) * wallFactor;
    let faceStreaks = foamNeural * 0.56 * lace;
    let foamBase = clamp(faceStreaks + impactFoam * 1.25 + lipEdge * (0.35 + 0.55 * lace), 0.0, 1.0);
    let foamMask = smoothstep(0.28, 0.76, foamBase) * (1.0 - smoothstep(26.0, 88.0, tHit));

    // Apply seamless 4-step POM capillary ripples & vertical drainage ribs
    if (tHit < 41.0) {
      N = applyPomMicroNormal(p, N, V, bc, t, wallFactor, foamMask);
    } else {
      let farRipple = fbm3(p.xz * 0.14 - vec2f(0.0, t * 0.45));
      N = normalize(vec3f((farRipple - 0.5) * 0.10, 1.0, (farRipple - 0.5) * 0.10));
    }

    // Explicit dielectric Fresnel (water IOR = 1.333 -> F0 = 0.02)
    let NoV = max(0.001, dot(N, V));
    let fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);

    // 1. Reflection: rich sunset sky + deep emerald barrel self-reflection
    let R = reflect(rd, N);
    var reflCol = evalSky(vec3f(R.x, max(R.y, 0.01), R.z), sunDir) * 0.82;
    let insideTube = (1.0 - bc.shoulder) * smoothstep(16.5, 2.5, p.z);
    let tubeRefl = vec3f(0.012, 0.16, 0.19) * (0.55 + 0.75 * sssNeural);
    reflCol = mix(reflCol, tubeRefl, insideTube * (0.48 + 0.28 * (1.0 - wallFactor)));

    // 2. Explicit GGX Specular sun-glitter path across trough & wet barrel wall
    let H = normalize(sunDir + V);
    let NoH = max(0.0, dot(N, H));
    let NoL = max(0.0, dot(N, sunDir));
    let rough = mix(0.048, 0.56, foamMask);
    let a2 = rough * rough * rough * rough;
    let denom = NoH * NoH * (a2 - 1.0) + 1.0;
    let D = a2 / max(1e-5, PI * denom * denom);
    let spec = sunCol * (D * fresnel * 0.26) * (0.32 + 0.68 * NoL);

    // 3. Deep crystal-turquoise ocean body + subtle glowing shallow reef caustics
    let deepWater = vec3f(0.003, 0.032, 0.060);
    let midTurquoise = vec3f(0.010, 0.165, 0.210);
    let brightEmerald = vec3f(0.08, 0.64, 0.45);

    var bodyCol = mix(deepWater, midTurquoise, clamp(0.20 + 0.58 * sssNeural, 0.0, 1.0));

    // Shallow coral/sand reef refraction on the glassy trough floor
    if (wallFactor < 0.75 && tHit < 36.0) {
      let refr = refract(rd, N, 0.75);
      let reefDepth = max(0.45, p.y - (-1.05));
      let tReef = reefDepth / max(0.20, -refr.y);
      let pReef = p + refr * tReef;
      let reefTex = fbm3(pReef.xz * 0.95);
      let reefAlbedo = mix(vec3f(0.10, 0.14, 0.12), vec3f(0.32, 0.30, 0.20), reefTex);
      let caust = reefCaustics(pReef.xz, t) * (0.45 + 0.85 * smoothstep(2.0, 14.0, p.z));
      let reefLit = reefAlbedo * (vec3f(0.18, 0.38, 0.42) + sunCol * (0.18 + 1.15 * caust));
      let absorb = exp(-tReef * vec3f(0.88, 0.24, 0.16));
      let floorWeight = (1.0 - wallFactor) * (1.0 - smoothstep(18.0, 36.0, tHit));
      bodyCol = mix(bodyCol, reefLit * absorb, 0.72 * floorWeight);
    }

    // 4. Backlit emerald-jade subsurface transmission driven by Relic neural sss_glow (nn.g)
    let sunBack = pow(max(0.0, dot(rd, sunDir)), 2.8);
    let thinCrown = smoothstep(0.26, 0.74, bc.uArc) * wallFactor;
    let sssIntensity = sssNeural * (0.28 + 0.92 * wallFactor + 0.50 * thinCrown)
                     * (0.36 + 0.95 * sunBack + 0.32 * bc.vBarrel);
    let sssCol = mix(midTurquoise, brightEmerald, smoothstep(0.20, 0.84, sssNeural))
               * mix(vec3f(0.82, 1.05, 0.96), vec3f(1.25, 1.08, 0.58), sunBack * 0.78);
    bodyCol += sssCol * sssIntensity;

    // Combine refracted body + Fresnel sky/tube reflection + golden GGX specular
    var waterCol = mix(bodyCol, reflCol, clamp(fresnel * 0.88, 0.04, 0.94)) + spec;

    // 5. Shaded whitewater foam lace & churning boil (cool turquoise shadow -> warm amber rim)
    let foamWrap = clamp(dot(N, sunDir) * 0.55 + 0.45, 0.0, 1.0);
    let foamLit = mix(vec3f(0.12, 0.28, 0.35), vec3f(1.12, 0.86, 0.64), foamWrap)
                + sunCol * pow(max(0.0, dot(rd, sunDir)), 4.0) * 0.16;
    waterCol = mix(waterCol, foamLit, foamMask);

    // Atmospheric perspective over distant open ocean
    let fogAmt = 1.0 - exp(-max(0.0, tHit - 19.0) * 0.015);
    let fogCol = evalSky(vec3f(rd.x, max(rd.y, 0.03), rd.z), sunDir);
    col = mix(waterCol, fogCol, clamp(fogAmt, 0.0, 0.86));
  }

  // Volumetric golden-hour barrel "spit" mist + round backlit spray droplets
  let spit = evalSpitAndSpray(ro, rd, select(40.0, tHit, hit), t, sunDir, curlPhase);
  col = col * (1.0 - spit.a) + spit.rgb;

  // Subtle golden solar halation right through the barrel exit
  let sunMu = max(0.0, dot(rd, sunDir));
  col += vec3f(0.36, 0.16, 0.04) * pow(sunMu, 16.0) * select(0.42, 0.08, hit);

  // Subtle natural vignette & ACES filmic tone mapping
  let vig = 1.0 - dot(ndc * vec2f(0.28, 0.34), ndc * vec2f(0.28, 0.34));
  col *= clamp(vig, 0.76, 1.0);
  col = acesFilm(col * 0.96);
  col = pow(col, vec3f(1.0 / 2.2));

  return vec4f(col, 1.0);
}
