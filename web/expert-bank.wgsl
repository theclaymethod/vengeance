// Relic Homogeneous Data-Indexed MoE Expert Bank WGSL Library.
//
// Strictly data-indexed: `EXPERT_BANK[expId * STRIDE_VEC4 + idx]`.
// ZERO branching on expert ID — avoids the 77.6x divergent branch cliff on
// SIMD/warp GPUs while keeping 4-way per-pixel regime divergence at +0.6%.
//
// Expected module-scope binding (emitted by `bank.wgslHeader()` or `bank.mjs`):
//   @group(0) @binding(0) var<uniform> EXPERT_BANK: array<vec4f, K_TIMES_STRIDE>;
// or (for K > 6 x 1,104 B):
//   @group(0) @binding(0) var<storage, read> EXPERT_BANK: array<vec4f>;
//
// Supported homogeneous Relic FiLM-Looped INT8 layouts:
//   - 840 B   (width=20, groups=5, stride=210 vec4f, 3,360 B FP32/expert, K<=8 fits <= 27 KB)
//   - 1,104 B (width=24, groups=6, stride=276 vec4f, 4,416 B FP32/expert, K<=6 fits <= 27 KB)

const EXPERT_840_STRIDE_VEC4: u32 = 210u;
const EXPERT_840_GROUPS: u32 = 5u;
const EXPERT_840_BODY_OFFSET: u32 = 80u;  // 16 * 5
const EXPERT_840_FILM_OFFSET: u32 = 180u; // (16 + 20) * 5
const EXPERT_840_HEAD_OFFSET: u32 = 190u; // (16 + 20 + 2) * 5

const EXPERT_1104_STRIDE_VEC4: u32 = 276u;
const EXPERT_1104_GROUPS: u32 = 6u;
const EXPERT_1104_BODY_OFFSET: u32 = 96u;  // 16 * 6
const EXPERT_1104_FILM_OFFSET: u32 = 240u; // (16 + 24) * 6
const EXPERT_1104_HEAD_OFFSET: u32 = 252u; // (16 + 24 + 2) * 6

// Evaluate a single 840 B (w=20) FiLM-Looped expert by data-indexed offset.
fn evalExpert840Freq(expId: u32, p: vec4f, freq: f32) -> vec3f {
  let base = expId * EXPERT_840_STRIDE_VEC4;
  let r = p * 2.0 - 1.0;

  var x: array<vec4f, 4>;
  x[0] = r;
  x[1] = sin(r * freq);
  x[2] = cos(r * freq);
  x[3] = vec4f(1.0, r.x * r.y, r.z * r.w, r.x * r.w);

  // Stem: 16 -> 20 (5 vec4 groups)
  var a: array<vec4f, 5>;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = base + i * 20u + j;
      z += v[0] * EXPERT_BANK[k];
      z += v[1] * EXPERT_BANK[k + 5u];
      z += v[2] * EXPERT_BANK[k + 10u];
      z += v[3] * EXPERT_BANK[k + 15u];
    }
    a[j] = max(z, vec4f(0.0));
  }

  // Looped body pass 1 (+r.w FiLM): 20 -> 20
  var b: array<vec4f, 5>;
  let bodyBase = base + EXPERT_840_BODY_OFFSET;
  let filmBase = base + EXPERT_840_FILM_OFFSET;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 5u; i++) {
      let v = a[i];
      let k = bodyBase + i * 20u + j;
      z += v[0] * EXPERT_BANK[k];
      z += v[1] * EXPERT_BANK[k + 5u];
      z += v[2] * EXPERT_BANK[k + 10u];
      z += v[3] * EXPERT_BANK[k + 15u];
    }
    let t = r.w;
    z = z * (1.0 + t * EXPERT_BANK[filmBase + j]) + t * EXPERT_BANK[filmBase + 5u + j];
    b[j] = max(z, vec4f(0.0));
  }

  // Looped body pass 2 (-r.w FiLM): 20 -> 20
  var c: array<vec4f, 5>;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 5u; i++) {
      let v = b[i];
      let k = bodyBase + i * 20u + j;
      z += v[0] * EXPERT_BANK[k];
      z += v[1] * EXPERT_BANK[k + 5u];
      z += v[2] * EXPERT_BANK[k + 10u];
      z += v[3] * EXPERT_BANK[k + 15u];
    }
    let t = -r.w;
    z = z * (1.0 + t * EXPERT_BANK[filmBase + j]) + t * EXPERT_BANK[filmBase + 5u + j];
    c[j] = max(z, vec4f(0.0));
  }

  // Output head: 20 -> 3 (stored as 20 x vec4f)
  let headBase = base + EXPERT_840_HEAD_OFFSET;
  var out = vec4f(0.0);
  for (var i = 0u; i < 5u; i++) {
    let v = c[i];
    let k = headBase + i * 4u;
    out += v[0] * EXPERT_BANK[k];
    out += v[1] * EXPERT_BANK[k + 1u];
    out += v[2] * EXPERT_BANK[k + 2u];
    out += v[3] * EXPERT_BANK[k + 3u];
  }
  return out.xyz;
}

fn evalExpert840(expId: u32, p: vec4f) -> vec3f {
  return evalExpert840Freq(expId, p, 2.0);
}

fn evalExpertBank840(expId: u32, p: vec4f) -> vec3f {
  return evalExpert840Freq(expId, p, 2.0);
}

// Smooth 2-expert crossfade for regime/octave transitions without popping (840 B).
fn evalExpertBlend840Freq(expA: u32, expB: u32, blend: f32, p: vec4f, freq: f32) -> vec3f {
  let t = clamp(blend, 0.0, 1.0);
  if (expA == expB || t <= 0.0) {
    return evalExpert840Freq(expA, p, freq);
  }
  if (t >= 1.0) {
    return evalExpert840Freq(expB, p, freq);
  }
  let va = evalExpert840Freq(expA, p, freq);
  let vb = evalExpert840Freq(expB, p, freq);
  return mix(va, vb, t);
}

fn evalExpertBlend840(expA: u32, expB: u32, blend: f32, p: vec4f) -> vec3f {
  return evalExpertBlend840Freq(expA, expB, blend, p, 2.0);
}

fn evalExpertBankBlend840(expA: u32, expB: u32, blend: f32, p: vec4f) -> vec3f {
  return evalExpertBlend840Freq(expA, expB, blend, p, 2.0);
}

// Evaluate a single 1,104 B (w=24) FiLM-Looped expert by data-indexed offset.
fn evalExpert1104Freq(expId: u32, p: vec4f, freq: f32) -> vec3f {
  let base = expId * EXPERT_1104_STRIDE_VEC4;
  let r = p * 2.0 - 1.0;

  var x: array<vec4f, 4>;
  x[0] = r;
  x[1] = sin(r * freq);
  x[2] = cos(r * freq);
  x[3] = vec4f(1.0, r.x * r.y, r.z * r.w, r.x * r.w);

  // Stem: 16 -> 24 (6 vec4 groups)
  var a: array<vec4f, 6>;
  for (var j = 0u; j < 6u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = base + i * 24u + j;
      z += v[0] * EXPERT_BANK[k];
      z += v[1] * EXPERT_BANK[k + 6u];
      z += v[2] * EXPERT_BANK[k + 12u];
      z += v[3] * EXPERT_BANK[k + 18u];
    }
    a[j] = max(z, vec4f(0.0));
  }

  // Looped body pass 1 (+r.w FiLM): 24 -> 24
  var b: array<vec4f, 6>;
  let bodyBase = base + EXPERT_1104_BODY_OFFSET;
  let filmBase = base + EXPERT_1104_FILM_OFFSET;
  for (var j = 0u; j < 6u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 6u; i++) {
      let v = a[i];
      let k = bodyBase + i * 24u + j;
      z += v[0] * EXPERT_BANK[k];
      z += v[1] * EXPERT_BANK[k + 6u];
      z += v[2] * EXPERT_BANK[k + 12u];
      z += v[3] * EXPERT_BANK[k + 18u];
    }
    let t = r.w;
    z = z * (1.0 + t * EXPERT_BANK[filmBase + j]) + t * EXPERT_BANK[filmBase + 6u + j];
    b[j] = max(z, vec4f(0.0));
  }

  // Looped body pass 2 (-r.w FiLM): 24 -> 24
  var c: array<vec4f, 6>;
  for (var j = 0u; j < 6u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 6u; i++) {
      let v = b[i];
      let k = bodyBase + i * 24u + j;
      z += v[0] * EXPERT_BANK[k];
      z += v[1] * EXPERT_BANK[k + 6u];
      z += v[2] * EXPERT_BANK[k + 12u];
      z += v[3] * EXPERT_BANK[k + 18u];
    }
    let t = -r.w;
    z = z * (1.0 + t * EXPERT_BANK[filmBase + j]) + t * EXPERT_BANK[filmBase + 6u + j];
    c[j] = max(z, vec4f(0.0));
  }

  // Output head: 24 -> 3 (stored as 24 x vec4f)
  let headBase = base + EXPERT_1104_HEAD_OFFSET;
  var out = vec4f(0.0);
  for (var i = 0u; i < 6u; i++) {
    let v = c[i];
    let k = headBase + i * 4u;
    out += v[0] * EXPERT_BANK[k];
    out += v[1] * EXPERT_BANK[k + 1u];
    out += v[2] * EXPERT_BANK[k + 2u];
    out += v[3] * EXPERT_BANK[k + 3u];
  }
  return out.xyz;
}

fn evalExpert1104(expId: u32, p: vec4f) -> vec3f {
  return evalExpert1104Freq(expId, p, 2.0);
}

fn evalExpertBank1104(expId: u32, p: vec4f) -> vec3f {
  return evalExpert1104Freq(expId, p, 2.0);
}

// Smooth 2-expert crossfade for regime/octave transitions without popping (1,104 B).
fn evalExpertBlend1104Freq(expA: u32, expB: u32, blend: f32, p: vec4f, freq: f32) -> vec3f {
  let t = clamp(blend, 0.0, 1.0);
  if (expA == expB || t <= 0.0) {
    return evalExpert1104Freq(expA, p, freq);
  }
  if (t >= 1.0) {
    return evalExpert1104Freq(expB, p, freq);
  }
  let va = evalExpert1104Freq(expA, p, freq);
  let vb = evalExpert1104Freq(expB, p, freq);
  return mix(va, vb, t);
}

fn evalExpertBlend1104(expA: u32, expB: u32, blend: f32, p: vec4f) -> vec3f {
  return evalExpertBlend1104Freq(expA, expB, blend, p, 2.0);
}

fn evalExpertBankBlend1104(expA: u32, expB: u32, blend: f32, p: vec4f) -> vec3f {
  return evalExpertBlend1104Freq(expA, expB, blend, p, 2.0);
}
