// Wet Dog Shake — WebGPU Compute + Render Pipeline
// Prepended at load time with dog.wgsl (relicDogFur, dogFurBase).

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
  curlMeta: vec4f,    // x = curlAmp, y = curlFreq, z = phaseSeed, w = zoneFlags (ear/tail/muzzle)
}

struct StrandState {
  p0: vec4f,          // xyz = root world pos, w = localWetness
  p1: vec4f,          // xyz = mid-lower world pos, w = clumpFactor
  p2: vec4f,          // xyz = mid-upper world pos, w = shedFlux
  p3: vec4f,          // xyz = tip world pos, w = hairRadius
  color: vec4f,       // rgb = base dry albedo, w = curlAmp
  rootNorm: vec4f,    // xyz = rotated body surface normal, w = packed (curlFreq + phaseSeed)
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

// Full-body spine centerline in dog local space: z runs from +0.86 (nose) to -0.84 (tail plume)
fn spineCenter(u: f32) -> vec3f {
  let z = mix(0.84, -0.84, u);
  let y = 0.40 - 0.39 * smoothstep(0.14, 0.44, u) + 0.22 * smoothstep(0.80, 1.0, u);
  return vec3f(0.0, y, z);
}

// Traveling sinusoidal torsional spine shake angle (radians) from nose & floppy ears down to tail
fn spineTwistAngle(u: f32, ph: f32, energy: f32) -> f32 {
  let att = smoothstep(0.0, 0.14, ph);
  let dec = smoothstep(1.0, 0.74, ph);
  let env = att * dec * energy;
  let waveArg = DOG_TWO_PI * (4.60 * ph - 0.82 * u);
  let tailBoost = 1.0 + 0.38 * smoothstep(0.78, 1.0, u);
  let amp = mix(0.58, 0.32, smoothstep(0.0, 0.80, u)) * tailBoost;
  let primary = sin(waveArg) + 0.20 * sin(2.0 * waveArg - 0.42);
  let idle = 0.025 * sin(U.sim2.z * 0.85) * (1.0 - 0.6 * u) * (1.0 - env);
  return amp * env * primary + idle;
}

// Angular velocity d(angle)/d(phase) for centrifugal launch
fn spineTwistVel(u: f32, ph: f32, energy: f32) -> f32 {
  let att = smoothstep(0.0, 0.14, ph);
  let dec = smoothstep(1.0, 0.74, ph);
  let env = att * dec * energy;
  let waveArg = DOG_TWO_PI * (4.60 * ph - 0.82 * u);
  let tailBoost = 1.0 + 0.38 * smoothstep(0.78, 1.0, u);
  let amp = mix(0.58, 0.32, smoothstep(0.0, 0.80, u)) * tailBoost;
  return amp * env * DOG_TWO_PI * 4.60 * (cos(waveArg) + 0.40 * cos(2.0 * waveArg - 0.42));
}

// Identify floppy ear lobes in rest pose so they whip outward centrifugally during the shake
fn earMaskRest(p: vec3f) -> f32 {
  let ax = abs(p.x);
  let side = smoothstep(0.145, 0.195, ax);
  let zBand = smoothstep(0.28, 0.38, p.z) * smoothstep(0.62, 0.54, p.z);
  let yBand = smoothstep(0.08, 0.18, p.y) * smoothstep(0.55, 0.46, p.y);
  let tipWeight = smoothstep(0.49, 0.18, p.y);
  return side * zBand * yBand * (0.25 + 0.75 * tipWeight);
}

// Deform a rest-pose dog point with grounded paws + traveling spine twist + centrifugal floppy-ear whip
fn deformDogPos(p: vec3f, u: f32, ph: f32, energy: f32) -> vec3f {
  // Paws planted on the floor at y = -0.62 stay anchored; twist ramps in cleanly above the ankles
  let groundPin = smoothstep(-0.62, -0.22, p.y);
  let spin = spineTwistAngle(u, ph, energy) * groundPin;

  // Floppy ear centrifugal outward lift & whip
  let em = earMaskRest(p);
  var q = p;
  if (em > 0.001) {
    let att = smoothstep(0.0, 0.14, ph);
    let dec = smoothstep(1.0, 0.74, ph);
    let env = att * dec * energy;
    let earWave = sin(DOG_TWO_PI * (4.60 * ph - 0.16) - 0.55);
    let flare = env * em * (0.14 + 0.10 * abs(earWave));
    let sgn = select(-1.0, 1.0, p.x >= 0.0);
    // Hinge outward and lift upward from ear attachment at (sgn*0.18, 0.47, 0.47)
    q.x += sgn * flare * 1.15;
    q.y += flare * 0.95;
    q.z -= flare * 0.25 * earWave;
  }

  let c = spineCenter(u);
  let rel = q - c;
  let ca = cos(spin);
  let sa = sin(spin);
  let rotXY = vec2f(rel.x * ca - rel.y * sa, rel.x * sa + rel.y * ca);
  let breath = 1.0 + 0.012 * sin(U.sim2.z * 1.8) * smoothstep(0.30, 0.72, u) * groundPin;
  return vec3f(rotXY.x * breath, rotXY.y * breath, rel.z) + c;
}

fn deformDogNorm(n: vec3f, p: vec3f, u: f32, ph: f32, energy: f32) -> vec3f {
  let groundPin = smoothstep(-0.62, -0.22, p.y);
  let spin = spineTwistAngle(u, ph, energy) * groundPin;
  let ca = cos(spin);
  let sa = sin(spin);
  return normalize(vec3f(n.x * ca - n.y * sa, n.x * sa + n.y * ca, n.z));
}

fn localCoatWetness(u: f32) -> f32 {
  let baseWet = U.sim.y;
  let dryFront = U.sim2.y;
  let waveDry = smoothstep(u - 0.18, u + 0.18, dryFront);
  return clamp(baseWet * (1.0 - 0.95 * waveDry), 0.0, 1.0);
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

  fieldGrid[idx] = relicDogFur(vec4f(u, ang, ph, wet));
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
// COMPUTE PASS 1: Update 26,000 Curly Doodle Fur Strands from Relic Field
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

  let rootW = deformDogPos(seed.rootPos.xyz, u, ph, energy);
  let normW = deformDogNorm(seed.rootNorm.xyz, seed.rootPos.xyz, u, ph, energy);
  let clumpW = deformDogPos(seed.clumpPos.xyz, u, ph, energy);

  let c = spineCenter(u);
  let radVec = rootW - c;
  let radXY = vec2f(radVec.x, radVec.y);
  let radLen = max(length(radXY), 0.04);
  let radialOut = normalize(vec3f(radXY / radLen, normW.z * 0.35));
  let spinTan = normalize(vec3f(-radXY.y / radLen, radXY.x / radLen, 0.0));

  let em = earMaskRest(seed.rootPos.xyz);
  let muzzleMask = smoothstep(0.14, 0.03, u);
  let legMask = smoothstep(-0.22, -0.48, seed.rootPos.y);
  let tailMask = smoothstep(0.84, 0.96, u);

  // Natural downward/backward coat drape (floppy ears drape straight down; tail fans outward/back)
  var desiredFlow = normalize(vec3f(0.0, -0.58, -0.81));
  if (em > 0.25) {
    desiredFlow = normalize(vec3f(sign(seed.rootPos.x) * 0.16, -0.96, -0.18));
  } else if (tailMask > 0.3) {
    desiredFlow = normalize(vec3f(0.0, 0.35, -0.94));
  } else if (legMask > 0.3) {
    desiredFlow = normalize(vec3f(0.0, -0.92, -0.38));
  }

  let tanFlowRaw = desiredFlow - normW * dot(desiredFlow, normW);
  let tanFlow = select(vec3f(0.0, -1.0, 0.0), normalize(tanFlowRaw), length(tanFlowRaw) > 0.05);
  // Doodle fur stands puffier off the body when dry, flattens into darker wet ringlets when soaked
  let flowDir = normalize(tanFlow * mix(0.68, 0.88, wet) + normW * mix(0.72, 0.34, wet));

  let hairLen = seed.clumpPos.w * mix(1.06, 0.88, wet * (1.0 - 0.5 * energy));
  let shakeFlare = radialSplay * (0.32 + 0.68 * energy) * (1.0 - 0.55 * muzzleMask);
  let loftAmt = clamp(
    0.26 + 0.64 * shakeFlare + 0.24 * (1.0 - wet) * (1.0 - 0.4 * muzzleMask) - 0.20 * wet * (1.0 - energy),
    0.10,
    0.94
  );
  let outDir = normalize(mix(normW, radialOut, 0.48));
  let loftDir = normalize(mix(flowDir, outDir, loftAmt));

  // Gravity droop when soaked (stronger on ears & underside, projected outside surface normal)
  let droopGain = (0.50 + 0.35 * em) * wet * (1.0 - 0.78 * energy) * hairLen * (1.0 - 0.55 * muzzleMask);
  let rawDroop = vec3f(0.0, -1.0, -0.14) * droopGain;
  let droop = rawDroop - normW * min(dot(rawDroop, normW), 0.0);

  // Cosserat torsional whip deflection (strongest on floppy ears & plumed tail!)
  let whipBoost = 1.0 + 0.55 * em + 0.45 * tailMask - 0.55 * legMask;
  let rawWhip = spinTan * (twistLag * hairLen * (1.25 + 0.48 * radialSplay) * whipBoost * (1.0 - 0.40 * muzzleMask));
  let whipVec = rawWhip - normW * min(dot(rawWhip, normW), 0.0) * 0.6;

  // Capillary ringlet clumping pulls tips into tight wet locks
  let rawClump = (clumpW - rootW) * (0.82 * clump * (1.0 - 0.35 * muzzleMask));
  let clumpTipPull = rawClump - normW * min(dot(rawClump, normW), 0.0);

  let p0 = rootW + normW * 0.002;
  let dirLen = loftDir * hairLen;
  let p1 = p0 + dirLen * 0.33 + droop * 0.18 + whipVec * 0.15 + clumpTipPull * 0.36;
  let p2 = p0 + dirLen * 0.67 + droop * 0.55 + whipVec * 0.56 + clumpTipPull * 0.74;
  let p3 = p0 + dirLen * 1.00 + droop * 1.00 + whipVec * 1.10 + clumpTipPull * 0.94;

  // Keep floor clearance so paw fur never clips below y = -0.618
  let p1c = vec3f(p1.x, max(p1.y, -0.616), p1.z);
  let p2c = vec3f(p2.x, max(p2.y, -0.616), p2.z);
  let p3c = vec3f(p3.x, max(p3.y, -0.616), p3.z);

  let baseRadius = seed.colorMeta.w * mix(1.12, 1.32, clump);
  // Dry doodle curls bloom wide & springy; wet ringlets tighten up!
  let curlAmp = seed.curlMeta.x * mix(1.0, 0.36, wet * (1.0 - 0.45 * energy));
  // Pack curlFreq (0..20) and phaseSeed (0..1) cleanly into rootNorm.w: floor(val)*0.1 = freq, fract = phase
  let packedCurl = floor(seed.curlMeta.y * 10.0) + fract(seed.curlMeta.z) * 0.999;

  strandStates[idx] = StrandState(
    vec4f(p0, wet),
    vec4f(p1c, clump),
    vec4f(p2c, shedFlux),
    vec4f(p3c, baseRadius),
    vec4f(seed.colorMeta.rgb, curlAmp),
    vec4f(normW, packedCurl)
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

  // Kind 2: Backlit studio rain streaks
  if (kind > 1.5) {
    let rainVis = U.sim.z;
    if (rainVis < 0.01) {
      dropletStates[idx] = DropletState(vec4f(0.0, -50.0, 0.0, 0.0), vec4f(0.0), vec4f(2.0, 0.0, 0.0, 0.0));
      return;
    }
    let speed = 4.2 + 1.8 * d.launchMeta.y;
    let fall = fract(d.randVec.w + t * speed * 0.22);
    let x = d.anchorPos.x + (fall - 0.5) * 0.34;
    let y = mix(2.2, -0.62, fall);
    let z = d.anchorPos.z;
    let edgeFade = smoothstep(0.0, 0.12, fall) * smoothstep(1.0, 0.88, fall);
    dropletStates[idx] = DropletState(
      vec4f(x, y, z, d.launchMeta.z),
      vec4f(0.34, -speed, 0.0, rainVis * edgeFade * 0.48),
      vec4f(2.0, 1.15, fall, 0.0)
    );
    return;
  }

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
  let nfLaunch = relicDogFur(vec4f(u, ang, launchPh, launchWet));
  let shedAtLaunch = nfLaunch.w;

  if (shedAtLaunch < 0.03) {
    dropletStates[idx] = DropletState(vec4f(0.0, -50.0, 0.0, 0.0), vec4f(0.0), vec4f(kind, 0.0, 0.0, 0.0));
    return;
  }

  let omegaAtLaunch = spineTwistVel(u, launchPh, energy);
  let launchPos = deformDogPos(d.anchorPos.xyz, u, launchPh, energy);
  let launchNorm = deformDogNorm(d.anchorNorm.xyz, d.anchorPos.xyz, u, launchPh, energy);

  let c = spineCenter(u);
  let radVec = launchPos - c;
  let radXY = vec2f(radVec.x, radVec.y);
  let radLen = max(length(radXY), 0.08);
  let radialOut = normalize(vec3f(radXY / radLen, launchNorm.z * 0.28));
  let spinTan = normalize(vec3f(-radXY.y / radLen, radXY.x / radLen, 0.0));

  let spinSign = select(-1.0, 1.0, omegaAtLaunch >= 0.0);
  let speedMag = (2.10 + 2.80 * shedAtLaunch) * d.launchMeta.y * (0.7 + 0.3 * energy);
  let launchDir = normalize(
    spinTan * (spinSign * 0.72) +
    radialOut * 0.68 +
    vec3f(0.0, 0.24, 0.05) +
    d.randVec.xyz * select(0.20, 0.42, kind > 0.5)
  );
  let v0 = launchDir * speedMag;

  let dt = dtPh * 2.4;
  let drag = select(1.15, 3.1, kind > 0.5);
  let grav = select(-3.2, -0.45, kind > 0.5);
  let expDrag = exp(-drag * dt);
  let invDrag = (1.0 - expDrag) / drag;

  var pos = launchPos + v0 * invDrag + vec3f(0.0, 0.5 * grav * dt * dt, 0.0);
  let vel = v0 * expDrag + vec3f(0.0, grav * dt, 0.0);

  let life = dtPh / select(0.52, 0.64, kind > 0.5);
  let fadeIn = smoothstep(0.0, 0.05, life);
  let fadeOut = 1.0 - smoothstep(0.52, 1.0, life);
  let floorKill = smoothstep(-0.63, -0.58, pos.y);
  let alpha = fadeIn * fadeOut * floorKill * clamp(shedAtLaunch * 2.15, 0.0, 1.0) * select(0.96, 0.40, kind > 0.5);

  let radius = d.launchMeta.z * select(1.0 - 0.25 * life, 1.0 + 3.4 * life, kind > 0.5);

  dropletStates[idx] = DropletState(
    vec4f(pos, radius),
    vec4f(vel, alpha),
    vec4f(kind, 0.88 + 0.85 * shedAtLaunch, life, 0.0)
  );
}

// ============================================================================
// LIGHTING HELPERS (Dramatic Wet-Studio Backlight + Warm Key)
// ============================================================================
const KEY_DIR: vec3f = vec3f(0.52, 0.56, 0.64);
const KEY_COL: vec3f = vec3f(1.26, 1.04, 0.84);
const RIM_DIR: vec3f = vec3f(-0.56, 0.48, -0.68);
const RIM_COL: vec3f = vec3f(0.76, 1.16, 1.62);
const FILL_DIR: vec3f = vec3f(-0.66, 0.08, 0.74);
const FILL_COL: vec3f = vec3f(0.20, 0.28, 0.40);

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
// RENDER PASS 1: Atmospheric Studio Backdrop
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
  let centered = (uv - vec2f(0.50, 0.52)) * vec2f(aspect, 1.0);
  let r = length(centered);

  let topCol = vec3f(0.010, 0.018, 0.028);
  let midCol = vec3f(0.022, 0.036, 0.052);
  let botCol = vec3f(0.008, 0.014, 0.018);
  var col = mix(botCol, midCol, smoothstep(0.0, 0.52, uv.y));
  col = mix(col, topCol, smoothstep(0.52, 1.0, uv.y));

  // Cool silver-blue backlit halo behind the dog (amplifies during shake burst!)
  let halo = exp(-r * r * 2.2) * (0.11 + 0.11 * U.sim2.x);
  col += vec3f(0.16, 0.28, 0.44) * halo;

  // Warm upper-right studio key bloom
  let keyGlow = exp(-length((uv - vec2f(0.80, 0.80)) * vec2f(aspect, 1.0)) * 2.5) * 0.045;
  col += vec3f(0.44, 0.30, 0.18) * keyGlow;

  let shaft1 = exp(-pow((uv.x - 0.22 - 0.18 * uv.y) * 5.0, 2.0)) * 0.018;
  let shaft2 = exp(-pow((uv.x - 0.74 - 0.14 * uv.y) * 4.5, 2.0)) * 0.016;
  col += vec3f(0.22, 0.36, 0.50) * (shaft1 + shaft2) * (0.55 + 0.45 * U.sim.z);

  col *= 1.0 - 0.44 * smoothstep(0.48, 1.38, r);
  return vec4f(linearToSrgb(acesToneMap(col)), 1.0);
}

// ============================================================================
// RENDER PASS 2: Sculpted Dog Undercoat, Nose, Heterochromia Eyes, Plaid Bandana & Floor
// ============================================================================
struct BodyIn {
  @location(0) pos: vec3f,
  @location(1) norm: vec3f,
  @location(2) color: vec4f, // rgb = dry albedo (or bandana UV), a = matId (0=coat, 1=nose, 2=R-eye, 2.5=L-eye, 3=bandana, 4=floor)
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
  let matId = in.color.a;
  var wp = in.pos;
  var wn = in.norm;

  // Floor (matId == 4.0) stays static in world space; dog body/eyes/bandana deform with spine twist!
  if (matId < 3.5) {
    let u = in.info.x;
    wp = deformDogPos(in.pos, u, U.sim.x, U.sim2.x);
    wn = deformDogNorm(in.norm, in.pos, u, U.sim.x, U.sim2.x);
  }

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

// Woven bias-cut warm red/rust/navy plaid bandana pattern
fn plaidBandanaColor(uv: vec2f) -> vec3f {
  // Rotate 45 deg for bias-cut folded bandana plaid
  let s = 0.70710678;
  let p = vec2f(uv.x * s - uv.y * s, uv.x * s + uv.y * s) * 4.2;
  let fx = fract(p.x);
  let fy = fract(p.y);

  // Base deep burgundy / rust-red woven cloth
  var col = vec3f(0.36, 0.065, 0.055);

  // Broad navy-blue plaid bands
  let navyX = smoothstep(0.02, 0.04, fx) * (1.0 - smoothstep(0.24, 0.26, fx));
  let navyY = smoothstep(0.02, 0.04, fy) * (1.0 - smoothstep(0.24, 0.26, fy));
  let navyCol = vec3f(0.055, 0.095, 0.21);
  col = mix(col, navyCol, clamp((navyX + navyY) * 0.58, 0.0, 0.88));

  // Warm terracotta / rust-orange stripes
  let rustX = smoothstep(0.46, 0.48, fx) * (1.0 - smoothstep(0.66, 0.68, fx));
  let rustY = smoothstep(0.46, 0.48, fy) * (1.0 - smoothstep(0.66, 0.68, fy));
  let rustCol = vec3f(0.68, 0.25, 0.07);
  col = mix(col, rustCol, clamp((rustX + rustY) * 0.56, 0.0, 0.85));

  // Crisp light sky-blue & warm cream accent threads
  let blueX = exp(-pow((fx - 0.14) * 32.0, 2.0));
  let blueY = exp(-pow((fy - 0.14) * 32.0, 2.0));
  col = mix(col, vec3f(0.34, 0.52, 0.68), clamp((blueX + blueY) * 0.55, 0.0, 0.78));

  let creamX = exp(-pow((fx - 0.56) * 38.0, 2.0)) + exp(-pow((fx - 0.82) * 44.0, 2.0));
  let creamY = exp(-pow((fy - 0.56) * 38.0, 2.0)) + exp(-pow((fy - 0.82) * 44.0, 2.0));
  col = mix(col, vec3f(0.84, 0.78, 0.66), clamp((creamX + creamY) * 0.48, 0.0, 0.72));

  // Subtle twill weave micro-texture
  let weave = 0.94 + 0.06 * sin((p.x + p.y) * 90.0);
  return col * weave;
}

fn floorHash(p: vec2f) -> f32 {
  let h = dot(p, vec2f(127.1, 311.7));
  return fract(sin(h) * 43758.5453);
}

fn floorNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = floorHash(i);
  let b = floorHash(i + vec2f(1.0, 0.0));
  let c = floorHash(i + vec2f(0.0, 1.0));
  let d = floorHash(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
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

  // Material 4: Wet slate & mossy grass studio floor with grounded contact shadows
  if (matId > 3.5) {
    let fp = in.worldPos.xz;
    let dist = length(fp);
    let n1 = floorNoise(fp * 2.8);
    let n2 = floorNoise(fp * 8.5 + vec2f(4.2, 1.7));
    let n3 = floorNoise(fp * 24.0);

    // Wet dark slate stone base + subtle damp studio grass/moss patches near outer ground
    let slate = mix(vec3f(0.032, 0.042, 0.052), vec3f(0.068, 0.082, 0.095), n1 * 0.7 + n2 * 0.3);
    let grassPatch = smoothstep(0.46, 0.74, n1 * 0.6 + n2 * 0.4) * smoothstep(0.32, 1.15, dist);
    let grassCol = mix(vec3f(0.045, 0.095, 0.038), vec3f(0.095, 0.165, 0.052), n3);
    var baseCol = mix(slate, grassCol, grassPatch * 0.72);

    // Grounded soft contact shadows under all four paws and barrel torso
    let pawFL = exp(-dot(fp - vec2f( 0.20,  0.31), fp - vec2f( 0.20,  0.31)) * 28.0);
    let pawFR = exp(-dot(fp - vec2f(-0.20,  0.31), fp - vec2f(-0.20,  0.31)) * 28.0);
    let pawBL = exp(-dot(fp - vec2f( 0.195, -0.43), fp - vec2f( 0.195, -0.43)) * 28.0);
    let pawBR = exp(-dot(fp - vec2f(-0.195, -0.43), fp - vec2f(-0.195, -0.43)) * 28.0);
    let bellySh = exp(-((fp.x * fp.x) / 0.18 + ((fp.y + 0.06) * (fp.y + 0.06)) / 0.42));
    let shadow = clamp(1.0 - 0.68 * max(max(max(pawFL, pawFR), max(pawBL, pawBR)), bellySh * 0.62), 0.22, 1.0);

    // Wet puddles catch glossy key + rim reflections (brighter when raining or shaking!)
    let puddle = smoothstep(0.42, 0.66, n1 * 0.65 + n2 * 0.35) * (1.0 - grassPatch * 0.7);
    let floorWet = clamp(0.45 + 0.45 * U.sim.z + 0.35 * U.sim2.x, 0.35, 1.0);
    let rough = mix(0.62, 0.10, puddle * floorWet);
    let specK = ggxSpec(N, V, Lkey, rough, 0.04) * (0.25 + 0.75 * puddle * floorWet) * shadow;
    let specR = ggxSpec(N, V, Lrim, rough * 1.15, 0.04) * (0.30 + 0.85 * puddle * floorWet) * shadow;

    let fadeEdge = 1.0 - smoothstep(1.15, 3.65, dist);
    let bgHorizon = vec3f(0.018, 0.030, 0.044);
    var col = baseCol * shadow * (KEY_COL * 0.52 + FILL_COL * 0.45 + vec3f(0.02, 0.03, 0.04))
            + KEY_COL * specK + RIM_COL * specR * 0.75;
    col = mix(bgHorizon, col, fadeEdge);
    return vec4f(linearToSrgb(acesToneMap(col)), 1.0);
  }

  // Material 3: Woven red/rust/navy plaid bandana around the collar
  if (matId > 2.8) {
    let plaid = plaidBandanaColor(in.color.rg);
    let albedo = plaid * mix(0.95, 0.48, wet) * ao;
    let wrapKey = max((dot(N, Lkey) + 0.30) / 1.30, 0.0);
    let ndlFill = max(dot(N, Lfill), 0.0);
    let ndlRim = max(dot(N, Lrim), 0.0);
    let fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    let rough = mix(0.86, 0.42, wet);
    let spec = ggxSpec(N, V, Lkey, rough, 0.03) * mix(0.08, 0.32, wet);
    let col = albedo * (KEY_COL * wrapKey * 0.92 + FILL_COL * ndlFill * 0.85 + vec3f(0.035, 0.042, 0.052))
            + KEY_COL * spec + RIM_COL * fres * (0.12 + 0.25 * ndlRim);
    return vec4f(linearToSrgb(acesToneMap(col)), 1.0);
  }

  // Material 2.0 (right eye, amber-brown) & 2.5 (left eye, pale hazel/gold-green)
  if (matId > 1.5) {
    let isLeftEye = matId > 2.25;
    let forward = normalize(vec3f(select(-0.12, 0.12, isLeftEye), 0.02, 0.99));
    let gaze = dot(N, forward);
    let pupil = smoothstep(0.84, 0.90, gaze);
    let limbal = smoothstep(0.56, 0.68, gaze);

    // Subtle heterochromia matching Clayton's dog:
    // Right eye (viewer's left): warm rich amber-brown
    // Left eye (viewer's right): pale hazel / gold-green
    let irisOuter = select(vec3f(0.22, 0.08, 0.015), vec3f(0.20, 0.22, 0.08), isLeftEye);
    let irisInner = select(vec3f(0.72, 0.30, 0.055), vec3f(0.62, 0.62, 0.26), isLeftEye);
    let irisCol = mix(irisOuter, irisInner, smoothstep(0.62, 0.84, gaze));

    var eyeCol = mix(vec3f(0.025, 0.022, 0.020), irisCol, limbal);
    eyeCol = mix(eyeCol, vec3f(0.005, 0.005, 0.007), pupil);
    let spec = ggxSpec(N, V, Lkey, 0.038, 0.075) * 3.2 + ggxSpec(N, V, Lrim, 0.06, 0.06) * 1.2;
    let col = eyeCol * (0.56 + 0.82 * max(dot(N, Lkey), 0.0)) + KEY_COL * spec;
    return vec4f(linearToSrgb(acesToneMap(col)), 1.0);
  }

  // Material 1: Big glossy wet black dog nose (rhinarium)
  if (matId > 0.5) {
    let baseCol = vec3f(0.014, 0.015, 0.018);
    let rough = mix(0.18, 0.08, wet);
    let ndl = max(dot(N, Lkey), 0.0);
    let specK = ggxSpec(N, V, Lkey, rough, 0.055) * 1.9;
    let specR = ggxSpec(N, V, Lrim, rough * 1.2, 0.055) * 1.1;
    let fres = pow(1.0 - max(dot(N, V), 0.0), 3.6) * 0.16;
    let col = baseCol * (0.22 + ndl * KEY_COL) + KEY_COL * specK + RIM_COL * (specR + fres);
    return vec4f(linearToSrgb(acesToneMap(col)), 1.0);
  }

  // Material 0: Matte dog undercoat skin/dense inner coat
  let albedo = in.color.rgb * mix(0.46, 0.16, wet) * ao;
  let ndlRim = max(dot(N, Lrim), 0.0);
  let ndlFill = max(dot(N, Lfill), 0.0);
  let wrapKey = max((dot(N, Lkey) + 0.28) / 1.28, 0.0);
  let rough = mix(0.92, 0.56, wet);
  let specK = ggxSpec(N, V, Lkey, rough, 0.02) * mix(0.05, 0.20, wet);
  let rim = pow(1.0 - max(dot(N, V), 0.0), 3.2) * (0.10 + 0.30 * ndlRim);

  let col = albedo * (KEY_COL * wrapKey * 0.68 + FILL_COL * ndlFill + vec3f(0.020, 0.028, 0.040))
          + KEY_COL * specK + RIM_COL * rim * 0.16;

  return vec4f(linearToSrgb(acesToneMap(col)), 1.0);
}

// ============================================================================
// RENDER PASS 3: 26,000 GPU-Instanced Curly/Wavy Doodle Fur Locks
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

// 5-segment curly doodle fur ribbon = 12 vertices per instance (triangle-strip)
@vertex
fn vertFur(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> FurOut {
  let st = strandStatesR[ii];
  let seg = vi / 2u;                  // 0..5
  let side = select(-1.0, 1.0, (vi & 1u) == 1u);
  let t = f32(seg) * 0.2;

  let baseP = evalCubicBezier(st.p0.xyz, st.p1.xyz, st.p2.xyz, st.p3.xyz, t);
  let tanRaw = evalCubicBezierTan(st.p0.xyz, st.p1.xyz, st.p2.xyz, st.p3.xyz, t);
  let T0 = normalize(tanRaw + vec3f(0.0, 0.0001, 0.0));

  // Build orthonormal basis (B1, B2) around strand tangent for 3D helical doodle curl
  let refAxis = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(T0.y) > 0.9);
  let B1 = normalize(cross(T0, refAxis));
  let B2 = cross(T0, B1);

  let curlAmp = st.color.w;
  let packed = st.rootNorm.w;
  let curlFreq = floor(packed) * 0.1;
  let curlPhase = fract(packed) * DOG_TWO_PI;

  let env = smoothstep(0.06, 0.45, t) * (1.0 - 0.15 * t);
  let ang = t * curlFreq + curlPhase;
  let cs = cos(ang);
  let sn = sin(ang);
  let curlOffset = (B1 * cs + B2 * sn) * (curlAmp * env);
  let curlDeriv = (-B1 * sn + B2 * cs) * (curlAmp * env * curlFreq);

  let p = baseP + curlOffset;
  let T = normalize(tanRaw + curlDeriv + vec3f(0.0, 0.0001, 0.0));

  let V = normalize(U.camPos.xyz - p);
  let ribbonRight = normalize(cross(T, V) + vec3f(0.0001, 0.0, 0.0));

  let radius = st.p3.w * pow(max(1.0 - t * 0.88, 0.06), mix(0.65, 1.15, st.p1.w));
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

  let macroKey = clamp(dot(N, Lkey) * 0.62 + 0.38, 0.12, 1.0);
  let macroRim = clamp(dot(N, Lrim) * 0.6 + 0.4, 0.0, 1.0);
  let fresnelSilhouette = pow(1.0 - max(dot(N, V), 0.0), 2.5);

  // Root-to-tip shading: rich depth at roots, plush fluffy tips when dry, deep glossy ringlets when soaked
  let rootAO = mix(0.30, 1.0, smoothstep(0.0, 0.55, t));
  let dryTip = mix(in.color, min(in.color * 1.08 + vec3f(0.02), vec3f(0.94)), smoothstep(0.58, 1.0, t) * (1.0 - wet));
  let albedo = dryTip * mix(0.84, 0.23, wet) * rootAO;

  let sinTLKey = sqrt(max(0.0, 1.0 - dot(T, Lkey) * dot(T, Lkey)));
  let sinTLFill = sqrt(max(0.0, 1.0 - dot(T, Lfill) * dot(T, Lfill)));

  let rPow = mix(42.0, 150.0, wet);
  let specRKey = kajiyaSpec(T, V, Lkey, -0.07, rPow) * macroKey * mix(0.14, 0.78, wet);
  let specRRim = kajiyaSpec(T, V, Lrim, -0.05, rPow * 0.9) * fresnelSilhouette * mix(0.20, 0.85, wet);

  // Warm soft internal bounce in dry doodle curls
  let specTRT = kajiyaSpec(T, V, Lkey, 0.10, 14.0) * macroKey * mix(0.30, 0.06, wet);

  let tipTrans = smoothstep(0.32, 1.0, t);
  let ttRim = fresnelSilhouette * (0.28 + 0.72 * macroRim) * tipTrans * mix(0.82, 0.40, wet);
  let beadGlint = smoothstep(0.66, 0.98, t) * (wet * 0.35 + shed * 0.78) * fresnelSilhouette * macroKey;

  let cylShade = mix(1.0, 0.72, across * across);

  var col = albedo * (
    KEY_COL * sinTLKey * macroKey * 0.82 +
    FILL_COL * sinTLFill * 0.82 +
    vec3f(0.032, 0.042, 0.056)
  );
  col += KEY_COL * specRKey + (KEY_COL * albedo) * specTRT;
  col += RIM_COL * (specRRim * 0.62 + ttRim * mix(albedo * 0.85 + vec3f(0.12), vec3f(0.64, 0.80, 0.98), 0.48));
  col += vec3f(0.84, 0.94, 1.0) * beadGlint * 0.55;
  col *= cylShade;

  return vec4f(linearToSrgb(acesToneMap(col)), 1.0);
}

// ============================================================================
// RENDER PASS 4: Luminous Backlit Centrifugal Water Streaks, Mist & Rain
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
    let dir2 = select(vec2f(0.10, -0.99), v2 / max(v2Len, 1e-4), v2Len > 0.01);
    axisMajor = normalize(camR * dir2.x + camU * dir2.y);
    axisMinor = normalize(camR * (-dir2.y) + camU * dir2.x);
    lenMajor = radius * 18.0;
    lenMinor = radius * 0.45;
  } else if (kind < 0.5 && v2Len > 0.18) {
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

  if (kind > 1.5) {
    let core = exp(-uv.x * uv.x * 5.0) * (1.0 - uv.y * uv.y);
    let col = vec3f(0.68, 0.84, 1.0) * core * 1.1;
    return vec4f(col * alpha, alpha * core * 0.65);
  }

  if (kind > 0.5) {
    let soft = pow(1.0 - r2, 2.0);
    let col = mix(vec3f(0.58, 0.78, 0.98), vec3f(0.92, 0.97, 1.0), soft) * bright * 0.95;
    let a = soft * alpha;
    return vec4f(col * a, a * 0.55);
  }

  let r = sqrt(r2);
  let sphereZ = sqrt(max(0.0, 1.0 - r2));
  let rim = pow(1.0 - sphereZ, 1.6);
  let spec = pow(max(dot(normalize(vec3f(uv.x, uv.y, sphereZ)), normalize(vec3f(0.45, 0.55, 0.70))), 0.0), 18.0);
  let coreAlpha = smoothstep(1.0, 0.18, r);
  let col = vec3f(0.76, 0.90, 1.0) * (0.65 + 1.25 * rim) * bright + vec3f(1.0, 0.99, 0.96) * spec * 1.8;
  let a = coreAlpha * alpha;
  return vec4f(col * a, a * 0.75);
}
