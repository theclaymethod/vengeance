// Wet Wolf Shake — WebGPU Compute + Render Pipeline
// Prepended at load time with wolf.wgsl (relicWolfFur, wolfFurBase).

struct FrameUniforms {
  viewProj: mat4x4f,
  invViewProj: mat4x4f,
  camPos: vec4f,      // xyz = camera world pos, w = time
  camRight: vec4f,    // xyz = camera right, w = aspect
  camUp: vec4f,       // xyz = camera up, w = fovScale
  sim: vec4f,         // x = shakePhase [0..1], y = globalWetness [0..1], z = rainIntensity [0..1], w = shakeTimeSec
  sim2: vec4f,        // x = shakeEnergy [0..1], y = dryWaveFront [0..1.4], z = breathPhase, w = pad
}

struct StrandSeed {
  rootPos: vec4f,     // xyz = rest root pos, w = spine_u [0..1]
  rootNorm: vec4f,    // xyz = rest normal, w = radial_ang [0..1]
  clumpPos: vec4f,    // xyz = local clump attractor pos, w = hairLength
  colorMeta: vec4f,   // rgb = base dry fur albedo, w = thickness
}

struct StrandState {
  p0: vec4f,          // xyz = root world pos, w = localWetness
  p1: vec4f,          // xyz = mid-lower world pos, w = clumpFactor
  p2: vec4f,          // xyz = mid-upper world pos, w = shedFlux
  p3: vec4f,          // xyz = tip world pos, w = hairRadius
  color: vec4f,       // rgb = base dry albedo, w = spine_u
  rootNorm: vec4f,    // xyz = rotated body surface normal (for grazing rim gating), w = muzzleMask
}

struct DropletSeed {
  anchorPos: vec4f,   // xyz = rest launch pos on fur tip, w = spine_u
  anchorNorm: vec4f,  // xyz = rest outward normal, w = radial_ang
  launchMeta: vec4f,  // x = launchPhase [0.04..0.78], y = speedScale, z = size, w = kind (0=drop, 1=mist, 2=rain)
  randVec: vec4f,     // xyz = random scatter dir, w = phaseSeed
}

struct DropletState {
  pos: vec4f,         // xyz = world pos, w = radius
  vel: vec4f,         // xyz = world velocity, w = alpha
  info: vec4f,        // x = kind (0=drop, 1=mist, 2=rain), y = brightness, z = ageNorm, w = pad
}

const GRID_U: u32 = 32u;
const GRID_A: u32 = 16u;

@group(0) @binding(0) var<uniform> W: array<vec4f, 962>;
@group(0) @binding(1) var<uniform> U: FrameUniforms;
@group(0) @binding(2) var<storage, read> strandSeeds: array<StrandSeed>;
@group(0) @binding(3) var<storage, read_write> strandStates: array<StrandState>;
@group(0) @binding(4) var<storage, read> dropletSeeds: array<DropletSeed>;
@group(0) @binding(5) var<storage, read_write> dropletStates: array<DropletState>;
@group(0) @binding(6) var<storage, read> strandStatesR: array<StrandState>;
@group(0) @binding(7) var<storage, read> dropletStatesR: array<DropletState>;
@group(0) @binding(8) var<storage, read_write> fieldGrid: array<vec4f>;
@group(0) @binding(9) var<storage, read> fieldGridR: array<vec4f>;

// Spine centerline in wolf local space: z runs from -1.15 (shoulders) to +0.85 (nose)
fn spineCenter(u: f32) -> vec3f {
  let z = mix(0.65, -1.05, u);
  let y = 0.28 - 0.14 * smoothstep(0.0, 0.45, u) - 0.42 * smoothstep(0.45, 1.0, u);
  return vec3f(0.0, y, z);
}

// Traveling sinusoidal torsional spine shake angle (radians) at spine_u and shakePhase
fn spineTwistAngle(u: f32, ph: f32, energy: f32) -> f32 {
  let att = smoothstep(0.0, 0.16, ph);
  let dec = smoothstep(1.0, 0.74, ph);
  let env = att * dec * energy;
  let waveArg = WOLF_TWO_PI * (4.65 * ph - 0.54 * u);
  let amp = mix(0.56, 0.24, smoothstep(0.0, 1.0, u));
  let primary = sin(waveArg) + 0.18 * sin(2.0 * waveArg - 0.4);
  let idle = 0.03 * sin(U.sim2.z * 0.75) * (1.0 - u) * (1.0 - env);
  return amp * env * primary + idle;
}

// Angular velocity d(angle)/d(phase) for centrifugal launch
fn spineTwistVel(u: f32, ph: f32, energy: f32) -> f32 {
  let att = smoothstep(0.0, 0.16, ph);
  let dec = smoothstep(1.0, 0.74, ph);
  let env = att * dec * energy;
  let waveArg = WOLF_TWO_PI * (4.65 * ph - 0.54 * u);
  let amp = mix(0.56, 0.24, smoothstep(0.0, 1.0, u));
  return amp * env * WOLF_TWO_PI * 4.65 * (cos(waveArg) + 0.36 * cos(2.0 * waveArg - 0.4));
}

fn rotateAroundSpine(p: vec3f, u: f32, angle: f32) -> vec3f {
  let c = spineCenter(u);
  let rel = p - c;
  let ca = cos(angle);
  let sa = sin(angle);
  let rotXY = vec2f(rel.x * ca - rel.y * sa, rel.x * sa + rel.y * ca);
  let breath = 1.0 + 0.012 * sin(U.sim2.z * 1.6) * smoothstep(0.45, 1.0, u);
  return vec3f(rotXY.x * breath, rotXY.y * breath, rel.z) + c;
}

fn rotateVecAroundSpine(v: vec3f, angle: f32) -> vec3f {
  let ca = cos(angle);
  let sa = sin(angle);
  return vec3f(v.x * ca - v.y * sa, v.x * sa + v.y * ca, v.z);
}

fn localCoatWetness(u: f32) -> f32 {
  let baseWet = U.sim.y;
  let dryFront = U.sim2.y;
  let waveDry = smoothstep(u - 0.20, u + 0.18, dryFront);
  return clamp(baseWet * (1.0 - 0.94 * waveDry), 0.0, 1.0);
}

// ============================================================================
// COMPUTE PASS 0: Evaluate 3,848 B Relic INT8 Neural Field on 32x16 Spine Grid
// ============================================================================
@compute @workgroup_size(64)
fn evalNeuralFieldGrid(@builtin(global_invocation_id) id: vec3u) {
  let idx = id.x;
  let total = GRID_U * GRID_A;
  if (idx >= total) { return; }

  let iu = idx % GRID_U;
  let ia = idx / GRID_U;
  let u = f32(iu) / f32(GRID_U - 1u);
  let ang = f32(ia) / f32(GRID_A);
  let ph = U.sim.x * U.sim2.x;
  let wet = localCoatWetness(u);

  fieldGrid[idx] = relicWolfFur(vec4f(u, ang, ph, wet));
}

fn sampleFieldGrid(u: f32, ang: f32) -> vec4f {
  let fu = clamp(u, 0.0, 1.0) * f32(GRID_U - 1u);
  let fa = fract(ang) * f32(GRID_A);
  let u0 = u32(floor(fu));
  let u1 = min(u0 + 1u, GRID_U - 1u);
  let a0 = u32(floor(fa)) % GRID_A;
  let a1 = (a0 + 1u) % GRID_A;
  let tu = fu - f32(u0);
  let ta = fa - floor(fa);

  let v00 = fieldGridR[a0 * GRID_U + u0];
  let v10 = fieldGridR[a0 * GRID_U + u1];
  let v01 = fieldGridR[a1 * GRID_U + u0];
  let v11 = fieldGridR[a1 * GRID_U + u1];
  return mix(mix(v00, v10, tu), mix(v01, v11, tu), ta);
}

// ============================================================================
// COMPUTE PASS 1: Update 14,000 Fur Strands from Live Relic Neural Field
// ============================================================================
@compute @workgroup_size(64)
fn updateStrands(@builtin(global_invocation_id) id: vec3u) {
  let idx = id.x;
  if (idx >= arrayLength(&strandSeeds)) { return; }

  let seed = strandSeeds[idx];
  let u = seed.rootPos.w;
  let ang = seed.rootNorm.w;
  let ph = U.sim.x;
  let energy = U.sim2.x;
  let wet = localCoatWetness(u);

  let nf = sampleFieldGrid(u, ang);
  let clump = nf.x;
  let twistLag = (nf.y - 0.5) * 2.0 * energy;
  let radialSplay = nf.z;
  let shedFlux = nf.w * energy;

  let spin = spineTwistAngle(u, ph, energy);
  let rootW = rotateAroundSpine(seed.rootPos.xyz, u, spin);
  let normW = normalize(rotateVecAroundSpine(seed.rootNorm.xyz, spin));
  let clumpW = rotateAroundSpine(seed.clumpPos.xyz, u, spin);

  let c = spineCenter(u);
  let radVec = rootW - c;
  let radXY = vec2f(radVec.x, radVec.y);
  let radLen = max(length(radXY), 0.04);
  let radialOut = normalize(vec3f(radXY / radLen, normW.z * 0.35));
  let spinTan = normalize(vec3f(-radXY.y / radLen, radXY.x / radLen, 0.0));

  // Muzzle mask: short velvety fur near snout lies sleekly along the muzzle contour
  let muzzleMask = smoothstep(0.24, 0.05, u);

  // Project backward/downward flow onto the surface tangent plane so fur NEVER penetrates into chest/snout!
  let desiredFlow = normalize(vec3f(0.0, -0.34, -0.94));
  let tanFlowRaw = desiredFlow - normW * dot(desiredFlow, normW);
  let tanFlow = select(vec3f(0.0, -1.0, 0.0), normalize(tanFlowRaw), length(tanFlowRaw) > 0.05);
  let flowDir = normalize(tanFlow * mix(0.86, 0.92, muzzleMask) + normW * mix(0.45, 0.32, wet));

  // Wet fur lies sleek & matted; dry fur has plush volume; shake burst flares strands outward!
  let hairLen = seed.clumpPos.w;
  let shakeFlare = radialSplay * (0.35 + 0.65 * energy) * (1.0 - 0.68 * muzzleMask);
  let loftAmt = clamp(0.16 + 0.68 * shakeFlare + 0.18 * (1.0 - wet) * (1.0 - muzzleMask) - 0.16 * wet * (1.0 - energy), 0.08, 0.90);
  let outDir = normalize(mix(normW, radialOut, 0.45));
  let loftDir = normalize(mix(flowDir, outDir, loftAmt));

  // Gravity droop when soaked — clamped outside surface normal so wet chest/cheek fur slides over the body!
  let rawDroop = vec3f(0.0, -1.0, -0.18) * (0.46 * wet * (1.0 - 0.75 * energy) * hairLen * (1.0 - 0.60 * muzzleMask));
  let droop = rawDroop - normW * min(dot(rawDroop, normW), 0.0);

  // Cosserat torsional whip deflection (strongest at tips)
  let rawWhip = spinTan * (twistLag * hairLen * (1.28 + 0.45 * radialSplay) * (1.0 - 0.45 * muzzleMask));
  let whipVec = rawWhip - normW * min(dot(rawWhip, normW), 0.0) * 0.6;

  // Capillary clumping pulls tips into sharp wet locks (projected outside normal)
  let rawClump = (clumpW - rootW) * (0.84 * clump * (1.0 - 0.45 * muzzleMask));
  let clumpTipPull = rawClump - normW * min(dot(rawClump, normW), 0.0);

  // Anchor root cleanly at skin surface so every chest & muzzle strand emerges visibly
  let p0 = rootW + normW * 0.002;
  let dirLen = loftDir * hairLen;
  let p1 = p0 + dirLen * 0.33 + droop * 0.18 + whipVec * 0.14 + clumpTipPull * 0.36;
  let p2 = p0 + dirLen * 0.67 + droop * 0.55 + whipVec * 0.54 + clumpTipPull * 0.76;
  let p3 = p0 + dirLen * 1.00 + droop * 1.00 + whipVec * 1.08 + clumpTipPull * 0.96;

  let baseRadius = seed.colorMeta.w * mix(1.0, 1.38, clump);

  strandStates[idx] = StrandState(
    vec4f(p0, wet),
    vec4f(p1, clump),
    vec4f(p2, shedFlux),
    vec4f(p3, baseRadius),
    vec4f(seed.colorMeta.rgb, u),
    vec4f(normW, muzzleMask)
  );
}

// ============================================================================
// COMPUTE PASS 2: Ballistic Centrifugal Water Sheets, Droplets, Mist & Rain
// ============================================================================
@compute @workgroup_size(64)
fn updateDroplets(@builtin(global_invocation_id) id: vec3u) {
  let idx = id.x;
  if (idx >= arrayLength(&dropletSeeds)) { return; }

  let d = dropletSeeds[idx];
  let kind = d.launchMeta.w;
  let t = U.camPos.w;

  // Kind 2: Backlit forest rain streaks
  if (kind > 1.5) {
    let rainVis = U.sim.z;
    if (rainVis < 0.01) {
      dropletStates[idx] = DropletState(vec4f(0.0, -50.0, 0.0, 0.0), vec4f(0.0), vec4f(2.0, 0.0, 0.0, 0.0));
      return;
    }
    let speed = 4.2 + 1.8 * d.launchMeta.y;
    let fall = fract(d.randVec.w + t * speed * 0.22);
    let x = d.anchorPos.x + (fall - 0.5) * 0.36;
    let y = mix(2.4, -1.6, fall);
    let z = d.anchorPos.z;
    let edgeFade = smoothstep(0.0, 0.12, fall) * smoothstep(1.0, 0.85, fall);
    dropletStates[idx] = DropletState(
      vec4f(x, y, z, d.launchMeta.z),
      vec4f(0.36, -speed, 0.0, rainVis * edgeFade * 0.52),
      vec4f(2.0, 1.15, fall, 0.0)
    );
    return;
  }

  // Kind 0 (centrifugal water droplets & liquid arcs) & Kind 1 (misty spray plumes)
  let ph = U.sim.x;
  let energy = U.sim2.x;
  let launchPh = d.launchMeta.x;
  let dtPh = ph - launchPh;

  if (energy < 0.02 || dtPh <= 0.0 || dtPh > 0.68) {
    dropletStates[idx] = DropletState(vec4f(0.0, -50.0, 0.0, 0.0), vec4f(0.0), vec4f(kind, 0.0, 0.0, 0.0));
    return;
  }

  let u = d.anchorPos.w;
  let ang = d.anchorNorm.w;
  let launchWet = clamp(U.sim.y * (1.0 - 0.65 * smoothstep(u - 0.15, u + 0.38, launchPh * 1.12)), 0.08, 1.0);
  let nfLaunch = relicWolfFur(vec4f(u, ang, launchPh, launchWet));
  let shedAtLaunch = nfLaunch.w;

  if (shedAtLaunch < 0.03) {
    dropletStates[idx] = DropletState(vec4f(0.0, -50.0, 0.0, 0.0), vec4f(0.0), vec4f(kind, 0.0, 0.0, 0.0));
    return;
  }

  let spinAtLaunch = spineTwistAngle(u, launchPh, energy);
  let omegaAtLaunch = spineTwistVel(u, launchPh, energy);
  let launchPos = rotateAroundSpine(d.anchorPos.xyz, u, spinAtLaunch);
  let launchNorm = normalize(rotateVecAroundSpine(d.anchorNorm.xyz, spinAtLaunch));

  let c = spineCenter(u);
  let radVec = launchPos - c;
  let radXY = vec2f(radVec.x, radVec.y);
  let radLen = max(length(radXY), 0.08);
  let radialOut = normalize(vec3f(radXY / radLen, launchNorm.z * 0.28));
  let spinTan = normalize(vec3f(-radXY.y / radLen, radXY.x / radLen, 0.0));

  let spinSign = select(-1.0, 1.0, omegaAtLaunch >= 0.0);
  let speedMag = (2.15 + 2.85 * shedAtLaunch) * d.launchMeta.y * (0.7 + 0.3 * energy);
  let launchDir = normalize(
    spinTan * (spinSign * 0.72) +
    radialOut * 0.68 +
    vec3f(0.0, 0.22, 0.05) +
    d.randVec.xyz * select(0.20, 0.42, kind > 0.5)
  );
  let v0 = launchDir * speedMag;

  let dt = dtPh * 2.5;
  let drag = select(1.15, 3.2, kind > 0.5);
  let grav = select(-3.2, -0.45, kind > 0.5);
  let expDrag = exp(-drag * dt);
  let invDrag = (1.0 - expDrag) / drag;

  let pos = launchPos + v0 * invDrag + vec3f(0.0, 0.5 * grav * dt * dt, 0.0);
  let vel = v0 * expDrag + vec3f(0.0, grav * dt, 0.0);

  let life = dtPh / select(0.52, 0.64, kind > 0.5);
  let fadeIn = smoothstep(0.0, 0.05, life);
  let fadeOut = 1.0 - smoothstep(0.52, 1.0, life);
  let alpha = fadeIn * fadeOut * clamp(shedAtLaunch * 2.1, 0.0, 1.0) * select(0.96, 0.38, kind > 0.5);

  let radius = d.launchMeta.z * select(1.0 - 0.25 * life, 1.0 + 3.4 * life, kind > 0.5);

  dropletStates[idx] = DropletState(
    vec4f(pos, radius),
    vec4f(vel, alpha),
    vec4f(kind, 0.85 + 0.85 * shedAtLaunch, life, 0.0)
  );
}

// ============================================================================
// LIGHTING HELPERS (Dramatic Dark Forest-Rain Studio: Warm Key + Cool Rim)
// ============================================================================
const KEY_DIR: vec3f = vec3f(0.58, 0.52, 0.62);
const KEY_COL: vec3f = vec3f(1.22, 0.96, 0.72);
const RIM_DIR: vec3f = vec3f(-0.58, 0.44, -0.68);
const RIM_COL: vec3f = vec3f(0.75, 1.18, 1.65);
const FILL_DIR: vec3f = vec3f(-0.68, -0.15, 0.72);
const FILL_COL: vec3f = vec3f(0.14, 0.22, 0.34);

fn acesToneMap(x: vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}

fn linearToSrgb(c: vec3f) -> vec3f {
  return pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.2));
}

// ============================================================================
// RENDER PASS 1: Deep Atmospheric Twilight Forest-Rain Studio Backdrop
// ============================================================================
struct BgOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vertBg(@builtin(vertex_index) vi: u32) -> BgOut {
  let pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  let p = pts[vi];
  var out: BgOut;
  out.pos = vec4f(p, 0.9999, 1.0);
  out.uv = p * 0.5 + 0.5;
  return out;
}

@fragment
fn fragBg(in: BgOut) -> @location(0) vec4f {
  let uv = in.uv;
  let aspect = U.camRight.w;
  let centered = (uv - vec2f(0.50, 0.50)) * vec2f(aspect, 1.0);
  let r = length(centered);

  // Deep moody midnight pine-slate studio gradient
  let topCol = vec3f(0.008, 0.015, 0.025);
  let midCol = vec3f(0.016, 0.028, 0.044);
  let botCol = vec3f(0.006, 0.010, 0.016);
  var col = mix(botCol, midCol, smoothstep(0.0, 0.55, uv.y));
  col = mix(col, topCol, smoothstep(0.55, 1.0, uv.y));

  // Cool silver-blue volumetric rim halo behind the wolf
  let halo = exp(-r * r * 2.4) * (0.09 + 0.09 * U.sim2.x);
  col += vec3f(0.14, 0.26, 0.42) * halo;

  // Subtle warm key glow from upper-right
  let keyGlow = exp(-length((uv - vec2f(0.80, 0.80)) * vec2f(aspect, 1.0)) * 2.6) * 0.04;
  col += vec3f(0.42, 0.28, 0.16) * keyGlow;

  // Subtle diagonal mist shafts
  let shaft1 = exp(-pow((uv.x - 0.22 - 0.18 * uv.y) * 5.0, 2.0)) * 0.018;
  let shaft2 = exp(-pow((uv.x - 0.74 - 0.14 * uv.y) * 4.5, 2.0)) * 0.015;
  col += vec3f(0.20, 0.34, 0.48) * (shaft1 + shaft2) * (0.55 + 0.45 * U.sim.z);

  col *= 1.0 - 0.45 * smoothstep(0.45, 1.35, r);
  return vec4f(linearToSrgb(acesToneMap(col)), 1.0);
}

// ============================================================================
// RENDER PASS 2: Sculpted Wolf Undercoat, Nose & Amber Eyes
// ============================================================================
struct BodyIn {
  @location(0) pos: vec3f,
  @location(1) norm: vec3f,
  @location(2) color: vec4f, // rgb = dry albedo, a = materialId (0=coat, 1=nose, 2=eye)
  @location(3) info: vec2f,  // x = spine_u, y = ao
}

struct BodyOut {
  @builtin(position) clipPos: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) worldNorm: vec3f,
  @location(2) color: vec4f,
  @location(3) info: vec2f,
}

@vertex
fn vertBody(in: BodyIn) -> BodyOut {
  let u = in.info.x;
  let spin = spineTwistAngle(u, U.sim.x, U.sim2.x);
  let wp = rotateAroundSpine(in.pos, u, spin);
  let wn = normalize(rotateVecAroundSpine(in.norm, spin));

  var out: BodyOut;
  out.clipPos = U.viewProj * vec4f(wp, 1.0);
  out.worldPos = wp;
  out.worldNorm = wn;
  out.color = in.color;
  out.info = in.info;
  return out;
}

fn ggxSpec(N: vec3f, V: vec3f, L: vec3f, rough: f32, f0: f32) -> f32 {
  let H = normalize(V + L);
  let ndh = max(dot(N, H), 0.0);
  let ndv = max(dot(N, V), 0.001);
  let ndl = max(dot(N, L), 0.0);
  let a = rough * rough;
  let a2 = a * a;
  let denom = ndh * ndh * (a2 - 1.0) + 1.0;
  let D = a2 / (3.14159265 * denom * denom + 1e-5);
  let F = f0 + (1.0 - f0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  return D * F * ndl / (4.0 * ndv * ndl + 0.12);
}

@fragment
fn fragBody(in: BodyOut) -> @location(0) vec4f {
  let N = normalize(in.worldNorm);
  let V = normalize(U.camPos.xyz - in.worldPos);
  let Lkey = normalize(KEY_DIR);
  let Lrim = normalize(RIM_DIR);
  let Lfill = normalize(FILL_DIR);

  let u = in.info.x;
  let ao = in.info.y;
  let matId = in.color.a;
  let wet = localCoatWetness(u);

  // Material 2: Luminous amber-gold wolf eye with dark pupil & wet corneal catchlight
  if (matId > 1.5) {
    let forward = normalize(vec3f(sign(in.worldPos.x) * 0.24, 0.02, 0.97));
    let gaze = dot(N, forward);
    let pupil = smoothstep(0.92, 0.955, gaze);
    let limbal = smoothstep(0.68, 0.80, gaze);
    let irisCol = mix(vec3f(0.16, 0.07, 0.015), vec3f(0.95, 0.54, 0.09), smoothstep(0.74, 0.90, gaze));
    var eyeCol = mix(vec3f(0.03, 0.025, 0.02), irisCol, limbal);
    eyeCol = mix(eyeCol, vec3f(0.008, 0.008, 0.010), pupil);
    let spec = ggxSpec(N, V, Lkey, 0.05, 0.06) * 2.4 + ggxSpec(N, V, Lrim, 0.07, 0.06) * 1.2;
    let col = eyeCol * (0.42 + 0.78 * max(dot(N, Lkey), 0.0)) + KEY_COL * spec;
    return vec4f(linearToSrgb(acesToneMap(col)), 1.0);
  }

  // Material 1: Wet pebbled black wolf nose (rhinarium)
  if (matId > 0.5) {
    let baseCol = vec3f(0.014, 0.016, 0.019);
    let rough = mix(0.22, 0.09, wet);
    let ndl = max(dot(N, Lkey), 0.0);
    let specK = ggxSpec(N, V, Lkey, rough, 0.05) * 1.6;
    let specR = ggxSpec(N, V, Lrim, rough * 1.2, 0.05) * 1.0;
    let fres = pow(1.0 - max(dot(N, V), 0.0), 4.0) * 0.14;
    let col = baseCol * (0.20 + ndl * KEY_COL) + KEY_COL * specK + RIM_COL * (specR + fres);
    return vec4f(linearToSrgb(acesToneMap(col)), 1.0);
  }

  // Material 0: Deep matte wolf undercoat skin/dense inner fur (no plastic specular)
  let albedo = in.color.rgb * mix(0.42, 0.13, wet) * ao;
  let ndlRim = max(dot(N, Lrim), 0.0);
  let ndlFill = max(dot(N, Lfill), 0.0);
  let wrapKey = max((dot(N, Lkey) + 0.25) / 1.25, 0.0);
  let rough = mix(0.92, 0.58, wet);
  let specK = ggxSpec(N, V, Lkey, rough, 0.02) * mix(0.05, 0.18, wet);
  let rim = pow(1.0 - max(dot(N, V), 0.0), 3.4) * (0.10 + 0.32 * ndlRim);

  let col = albedo * (KEY_COL * wrapKey * 0.62 + FILL_COL * ndlFill + vec3f(0.015, 0.024, 0.036))
          + KEY_COL * specK + RIM_COL * rim * 0.16;

  return vec4f(linearToSrgb(acesToneMap(col)), 1.0);
}

// ============================================================================
// RENDER PASS 3: 14,000 GPU-Instanced Curved Fur Strands (Marschner / Kajiya-Kay)
// ============================================================================
struct FurOut {
  @builtin(position) clipPos: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) tangent: vec3f,
  @location(2) bodyNorm: vec3f,
  @location(3) color: vec3f,
  @location(4) strandMeta: vec4f, // x = t (0 root..1 tip), y = wet, z = across [-1..1], w = shedFlux
}

fn evalCubicBezier(p0: vec3f, p1: vec3f, p2: vec3f, p3: vec3f, t: f32) -> vec3f {
  let it = 1.0 - t;
  return it*it*it*p0 + 3.0*it*it*t*p1 + 3.0*it*t*t*p2 + t*t*t*p3;
}

fn evalCubicBezierTan(p0: vec3f, p1: vec3f, p2: vec3f, p3: vec3f, t: f32) -> vec3f {
  let it = 1.0 - t;
  return 3.0*it*it*(p1 - p0) + 6.0*it*t*(p2 - p1) + 3.0*t*t*(p3 - p2);
}

// 3-segment tapered fur ribbon = 8 vertices per instance (triangle-strip)
@vertex
fn vertFur(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> FurOut {
  let st = strandStatesR[ii];
  let seg = vi / 2u;                  // 0..3
  let side = select(-1.0, 1.0, (vi & 1u) == 1u);
  let t = f32(seg) * 0.33333334;

  let p = evalCubicBezier(st.p0.xyz, st.p1.xyz, st.p2.xyz, st.p3.xyz, t);
  let tanRaw = evalCubicBezierTan(st.p0.xyz, st.p1.xyz, st.p2.xyz, st.p3.xyz, t);
  let T = normalize(tanRaw + vec3f(0.0, 0.0001, 0.0));

  let V = normalize(U.camPos.xyz - p);
  let ribbonRight = normalize(cross(T, V) + vec3f(0.0001, 0.0, 0.0));

  let radius = st.p3.w * pow(max(1.0 - t * 0.94, 0.02), mix(0.75, 1.20, st.p1.w));
  let wp = p + ribbonRight * (side * radius);

  var out: FurOut;
  out.clipPos = U.viewProj * vec4f(wp, 1.0);
  out.worldPos = wp;
  out.tangent = T;
  out.bodyNorm = st.rootNorm.xyz;
  out.color = st.color.rgb;
  out.strandMeta = vec4f(t, st.p0.w, side, st.p2.w);
  return out;
}

fn kajiyaSpec(T: vec3f, V: vec3f, L: vec3f, shift: f32, power: f32) -> f32 {
  let H = normalize(V + L);
  let dotTH = clamp(dot(T, H) + shift, -0.999, 0.999);
  let sinTH = sqrt(max(0.0, 1.0 - dotTH * dotTH));
  let dirAtten = smoothstep(-0.6, 0.2, dot(T, H));
  return dirAtten * pow(sinTH, power);
}

@fragment
fn fragFur(in: FurOut) -> @location(0) vec4f {
  let T = normalize(in.tangent);
  let N = normalize(in.bodyNorm);
  let V = normalize(U.camPos.xyz - in.worldPos);
  let Lkey = normalize(KEY_DIR);
  let Lrim = normalize(RIM_DIR);
  let Lfill = normalize(FILL_DIR);

  let t = in.strandMeta.x;
  let wet = in.strandMeta.y;
  let across = abs(in.strandMeta.z);
  let shed = in.strandMeta.w;

  // Macro body shadowing so the wolf's face, cheek ruff, and shoulders have rich 3D form!
  let macroKey = clamp(dot(N, Lkey) * 0.65 + 0.35, 0.08, 1.0);
  let macroRim = clamp(dot(N, Lrim) * 0.6 + 0.4, 0.0, 1.0);
  let fresnelSilhouette = pow(1.0 - max(dot(N, V), 0.0), 2.6);

  // Root-to-tip melanin gradient: dark roots, silver-tipped dry guard hairs; soaked fur turns deep glossy charcoal!
  let rootAO = mix(0.24, 1.0, smoothstep(0.0, 0.58, t));
  let drySilverTip = mix(in.color, mix(in.color, vec3f(0.68, 0.72, 0.78), 0.32), smoothstep(0.58, 1.0, t) * (1.0 - wet));
  let albedo = drySilverTip * mix(0.72, 0.20, wet) * rootAO;

  // Cylindrical fiber diffuse modulated by macro body lighting
  let sinTLKey = sqrt(max(0.0, 1.0 - dot(T, Lkey) * dot(T, Lkey)));
  let sinTLFill = sqrt(max(0.0, 1.0 - dot(T, Lfill) * dot(T, Lfill)));

  // Primary R specular lobe: tight glossy wet sheen when soaked, soft satin when dry
  let rPow = mix(52.0, 160.0, wet);
  let specRKey = kajiyaSpec(T, V, Lkey, -0.08, rPow) * macroKey * mix(0.16, 0.78, wet);
  let specRRim = kajiyaSpec(T, V, Lrim, -0.06, rPow * 0.9) * fresnelSilhouette * mix(0.22, 0.85, wet);

  // Secondary TRT warm internal bounce (richer on dry fluffy fur)
  let specTRT = kajiyaSpec(T, V, Lkey, 0.12, 18.0) * macroKey * mix(0.28, 0.06, wet);

  // Backlit TT rim transmission ONLY on true silhouette grazing edges (keeps front face rich & sculpted!)
  let tipTrans = smoothstep(0.35, 1.0, t);
  let ttRim = fresnelSilhouette * (0.25 + 0.75 * macroRim) * tipTrans * mix(0.88, 0.42, wet);

  // Crisp water-bead glints on soaked tips & active shedding
  let beadGlint = smoothstep(0.68, 0.98, t) * (wet * 0.35 + shed * 0.75) * fresnelSilhouette * macroKey;

  let cylShade = mix(1.0, 0.68, across * across);

  var col = albedo * (
    KEY_COL * sinTLKey * macroKey * 0.78 +
    FILL_COL * sinTLFill * 0.75 +
    vec3f(0.025, 0.036, 0.050)
  );
  col += KEY_COL * specRKey + (KEY_COL * albedo) * specTRT;
  col += RIM_COL * (specRRim * 0.65 + ttRim * mix(albedo * 0.9 + vec3f(0.14), vec3f(0.62, 0.78, 0.98), 0.55));
  col += vec3f(0.82, 0.93, 1.0) * beadGlint * 0.55;
  col *= cylShade;

  return vec4f(linearToSrgb(acesToneMap(col)), 1.0);
}

// ============================================================================
// RENDER PASS 4: Luminous Glistening Centrifugal Water Streaks, Mist & Rain
// ============================================================================
struct DropOut {
  @builtin(position) clipPos: vec4f,
  @location(0) uv: vec2f,
  @location(1) info: vec4f,     // x = kind, y = alpha, z = brightness, w = speed
}

@vertex
fn vertDroplet(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> DropOut {
  let d = dropletStatesR[ii];
  var out: DropOut;

  let alpha = d.vel.w;
  if (alpha <= 0.004 || d.pos.w <= 0.0001) {
    out.clipPos = vec4f(2.0, 2.0, 2.0, 1.0);
    out.uv = vec2f(0.0);
    out.info = vec4f(0.0);
    return out;
  }

  let corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0)
  );
  let c = corners[vi];
  let kind = d.info.x;
  let radius = d.pos.w;
  let vel = d.vel.xyz;
  let speed = length(vel);

  let camR = U.camRight.xyz;
  let camU = U.camUp.xyz;
  let v2 = vec2f(dot(vel, camR), dot(vel, camU));
  let v2Len = length(v2);

  var axisMajor = camU;
  var axisMinor = camR;
  var lenMajor = radius;
  var lenMinor = radius;

  if (kind > 1.5) {
    // Crisp backlit forest rain streak
    let dir2 = select(vec2f(0.10, -0.99), v2 / max(v2Len, 1e-4), v2Len > 0.01);
    axisMajor = normalize(camR * dir2.x + camU * dir2.y);
    axisMinor = normalize(camR * (-dir2.y) + camU * dir2.x);
    lenMajor = radius * 18.0;
    lenMinor = radius * 0.45;
  } else if (kind < 0.5 && v2Len > 0.18) {
    // Centrifugal liquid droplet / water-sheet filament stretched along velocity!
    let dir2 = v2 / v2Len;
    axisMajor = normalize(camR * dir2.x + camU * dir2.y);
    axisMinor = normalize(camR * (-dir2.y) + camU * dir2.x);
    lenMajor = radius * (1.4 + min(v2Len * 2.1, 7.5));
    lenMinor = radius * 0.85;
  }

  let wp = d.pos.xyz + axisMajor * (c.y * lenMajor) + axisMinor * (c.x * lenMinor);
  out.clipPos = U.viewProj * vec4f(wp, 1.0);
  out.uv = c;
  out.info = vec4f(kind, alpha, d.info.y, speed);
  return out;
}

@fragment
fn fragDroplet(in: DropOut) -> @location(0) vec4f {
  let uv = in.uv;
  let r2 = dot(uv, uv);
  if (r2 > 1.0) { discard; }

  let kind = in.info.x;
  let alpha = in.info.y;
  let bright = in.info.z;

  // Kind 2: Backlit forest rain streak
  if (kind > 1.5) {
    let core = exp(-uv.x * uv.x * 5.0) * (1.0 - uv.y * uv.y);
    let col = vec3f(0.68, 0.84, 1.0) * core * 1.1;
    return vec4f(col * alpha, alpha * core * 0.65);
  }

  // Kind 1: Luminous backlit misty spray halo
  if (kind > 0.5) {
    let soft = pow(1.0 - r2, 2.0);
    let col = mix(vec3f(0.58, 0.78, 0.98), vec3f(0.92, 0.97, 1.0), soft) * bright * 0.95;
    let a = soft * alpha;
    return vec4f(col * a, a * 0.55);
  }

  // Kind 0: Glistening backlit refractive centrifugal droplet / liquid arc!
  let r = sqrt(r2);
  let sphereZ = sqrt(max(0.0, 1.0 - r2));
  let rim = pow(1.0 - sphereZ, 1.6);
  let spec = pow(max(dot(normalize(vec3f(uv.x, uv.y, sphereZ)), normalize(vec3f(0.45, 0.55, 0.70))), 0.0), 18.0);
  let coreAlpha = smoothstep(1.0, 0.18, r);
  let col = vec3f(0.76, 0.90, 1.0) * (0.65 + 1.25 * rim) * bright + vec3f(1.0, 0.99, 0.96) * spec * 1.8;
  let a = coreAlpha * alpha;
  return vec4f(col * a, a * 0.75);
}
