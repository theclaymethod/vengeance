// Relic Composable Cinematic Optics & Post-Processing WGSL Shader.
// Prefix injected by web/lens.js defines:
//   - Optional `enable f16;` + `alias H = f16; alias H2 = vec2<f16>; alias H3 = vec3<f16>; alias H4 = vec4<f16>;`
//   - Or f32 fallback aliases when `shader-f16` is unavailable.
//
// Pass 1 (@compute): Single-pass 4-mip workgroup Karis-weighted bloom + halation downsampler.
// Pass 2 (@fragment): Fused final pass — Bloom, Anamorphic Streaks & Ghost Flares,
//   Red-Channel Film Halation, Optical Vignette, Lateral Chromatic Aberration,
//   3D Film-Print LUT, AgX/ACES ToneMapping, Luminance-Weighted Organic Grain, FSR1 RCAS Sharpen.

struct PostUniforms {
  // [width, height, timeSeconds, inputIsDisplay]
  frame: vec4f,
  // [exposureGain, lutIntensity, lutSize, toneMapMode (0=AgX,1=ACES,2=LUT)]
  grade: vec4f,
  // [bloomIntensity, bloomThreshold, bloomKnee, bloomRadius]
  bloom: vec4f,
  // [halationIntensity, halationThreshold, caStrength, anamorphicSqueeze]
  optics: vec4f,
  // [halationR, halationG, halationB, vignetteStrength]
  halationTintVig: vec4f,
  // [streakIntensity, ghostIntensity, starburstIntensity, vignetteSoftness]
  flare: vec4f,
  // [flareTintR, flareTintG, flareTintB, sharpenIntensity]
  flareTintSharp: vec4f,
  // [grainIntensity, grainSize, grainChroma, focalFactor]
  grain: vec4f,
}

// ============================================================================
// PASS 1: Single-Pass 4-Mip Workgroup Karis-Weighted Compute Downsampler
// ============================================================================
// One 8x8 workgroup processes an 8x8 tile of mip0 (= 16x16 scene pixels),
// then reduces in shared workgroup memory to mip1 (4x4), mip2 (2x2), mip3 (1x1).
// RGB stores Karis-weighted bloom excess; A stores red-weighted halation excess.

@group(0) @binding(0) var<uniform> uDown: PostUniforms;
@group(0) @binding(1) var sceneIn: texture_2d<f32>;
@group(0) @binding(2) var linearSamp: sampler;
@group(0) @binding(3) var mip0Out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var mip1Out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var mip2Out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var mip3Out: texture_storage_2d<rgba16float, write>;

var<workgroup> shMip0: array<vec4<f32>, 64>;
var<workgroup> shMip1: array<vec4<f32>, 16>;
var<workgroup> shMip2: array<vec4<f32>, 4>;

fn srgbToLinear3(c: H3) -> H3 {
  let lo = c / H(12.92);
  let hi = pow(max((c + H(0.055)) / H(1.055), H3(H(0.0))), H3(H(2.4)));
  return select(hi, lo, c <= H3(H(0.04045)));
}

fn fetchLinear(tex: texture_2d<f32>, samp: sampler, uv: vec2f, isDisplay: f32) -> H3 {
  let raw = H3(max(textureSampleLevel(tex, samp, clamp(uv, vec2f(0.0), vec2f(1.0)), 0.0).rgb, vec3f(0.0)));
  if (isDisplay > 0.5) {
    // Expand display sRGB slightly into HDR-like headroom so highlights bloom naturally.
    let lin = srgbToLinear3(raw);
    let peak = max(lin.r, max(lin.g, lin.b));
    let boost = H(1.0) + H(0.65) * smoothstep(H(0.72), H(1.0), peak);
    return lin * boost;
  }
  return min(raw, H3(H(32.0)));
}

fn softExcess(value: H, threshold: H, knee: H) -> H {
  let soft = clamp(value - threshold + knee, H(0.0), H(2.0) * knee);
  let quad = (soft * soft) / (H(4.0) * knee + H(1e-4));
  return max(value - threshold, quad);
}

fn karisSample(uv: vec2f) -> vec4f {
  let rgb = fetchLinear(sceneIn, linearSamp, uv, uDown.frame.w);
  let luma = dot(rgb, H3(H(0.2126), H(0.7152), H(0.0722)));
  // Karis average weight suppresses single-pixel firefly aliasing on mip 0.
  let w = H(1.0) / (H(1.0) + luma);
  let peak = max(rgb.r, max(rgb.g, rgb.b));
  let bOver = softExcess(peak, H(uDown.bloom.y), H(uDown.bloom.z)) / max(peak, H(1e-4));
  let bloomRgb = rgb * bOver;
  // Halation responds primarily to deep red / orange-red energy penetrating the emulsion.
  let redEnergy = dot(rgb, H3(H(0.62), H(0.28), H(0.10)));
  let halOver = softExcess(redEnergy, H(uDown.optics.y), H(uDown.bloom.z));
  return vec4f(vec3f(bloomRgb * w), f32(halOver * w));
}

fn karisWeight(uv: vec2f) -> f32 {
  let rgb = fetchLinear(sceneIn, linearSamp, uv, uDown.frame.w);
  let luma = dot(rgb, H3(H(0.2126), H(0.7152), H(0.0722)));
  return f32(H(1.0) / (H(1.0) + luma));
}

@compute @workgroup_size(8, 8, 1)
fn bloom_downsample_4mip(
  @builtin(global_invocation_id) gid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
  @builtin(workgroup_id) wid: vec3u,
) {
  let m0Dim = vec2u(textureDimensions(mip0Out));
  let texel = 1.0 / max(uDown.frame.xy, vec2f(1.0));
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(m0Dim);

  // 4 bilinear footprints spanning the 2x2 source pixel neighborhood with Karis weighting.
  let d = texel * 0.5;
  let uv0 = uv + vec2f(-d.x, -d.y);
  let uv1 = uv + vec2f( d.x, -d.y);
  let uv2 = uv + vec2f(-d.x,  d.y);
  let uv3 = uv + vec2f( d.x,  d.y);

  let s0 = karisSample(uv0);
  let s1 = karisSample(uv1);
  let s2 = karisSample(uv2);
  let s3 = karisSample(uv3);
  let wSum = max(karisWeight(uv0) + karisWeight(uv1) + karisWeight(uv2) + karisWeight(uv3), 1e-4);
  let m0 = (s0 + s1 + s2 + s3) / wSum;

  let flatIdx = lid.y * 8u + lid.x;
  shMip0[flatIdx] = m0;
  if (gid.x < m0Dim.x && gid.y < m0Dim.y) {
    textureStore(mip0Out, vec2i(gid.xy), m0);
  }
  workgroupBarrier();

  // Mip 1 (1/4 res): 4x4 active threads per workgroup
  if (lid.x < 4u && lid.y < 4u) {
    let bx = lid.x * 2u;
    let by = lid.y * 2u;
    let v = 0.25 * (
      shMip0[by * 8u + bx] +
      shMip0[by * 8u + bx + 1u] +
      shMip0[(by + 1u) * 8u + bx] +
      shMip0[(by + 1u) * 8u + bx + 1u]
    );
    shMip1[lid.y * 4u + lid.x] = v;
    let coord = wid.xy * 4u + lid.xy;
    let m1Dim = vec2u(textureDimensions(mip1Out));
    if (coord.x < m1Dim.x && coord.y < m1Dim.y) {
      textureStore(mip1Out, vec2i(coord), v);
    }
  }
  workgroupBarrier();

  // Mip 2 (1/8 res): 2x2 active threads per workgroup
  if (lid.x < 2u && lid.y < 2u) {
    let bx = lid.x * 2u;
    let by = lid.y * 2u;
    let v = 0.25 * (
      shMip1[by * 4u + bx] +
      shMip1[by * 4u + bx + 1u] +
      shMip1[(by + 1u) * 4u + bx] +
      shMip1[(by + 1u) * 4u + bx + 1u]
    );
    shMip2[lid.y * 2u + lid.x] = v;
    let coord = wid.xy * 2u + lid.xy;
    let m2Dim = vec2u(textureDimensions(mip2Out));
    if (coord.x < m2Dim.x && coord.y < m2Dim.y) {
      textureStore(mip2Out, vec2i(coord), v);
    }
  }
  workgroupBarrier();

  // Mip 3 (1/16 res): 1 active thread per workgroup
  if (lid.x == 0u && lid.y == 0u) {
    let v = 0.25 * (shMip2[0] + shMip2[1] + shMip2[2] + shMip2[3]);
    let coord = wid.xy;
    let m3Dim = vec2u(textureDimensions(mip3Out));
    if (coord.x < m3Dim.x && coord.y < m3Dim.y) {
      textureStore(mip3Out, vec2i(coord), v);
    }
  }
}

// ============================================================================
// PASS 2: Fused Final Cinematic Pass (Fragment)
// ============================================================================

@group(0) @binding(0) var<uniform> uPost: PostUniforms;
@group(0) @binding(1) var postScene: texture_2d<f32>;
@group(0) @binding(2) var postSampler: sampler;
@group(0) @binding(3) var postMip0: texture_2d<f32>;
@group(0) @binding(4) var postMip1: texture_2d<f32>;
@group(0) @binding(5) var postMip2: texture_2d<f32>;
@group(0) @binding(6) var postMip3: texture_2d<f32>;
@group(0) @binding(7) var postLut: texture_3d<f32>;

@vertex
fn fullscreen(@builtin(vertex_index) idx: u32) -> @builtin(position) vec4f {
  let uv = vec2f(f32((idx << 1u) & 2u), f32(idx & 2u));
  return vec4f(uv * 2.0 - 1.0, 0.0, 1.0);
}

fn tentSample(tex: texture_2d<f32>, uv: vec2f, radiusScale: f32, squeeze: f32) -> H4 {
  let dim = max(vec2f(textureDimensions(tex)), vec2f(1.0));
  let d = (radiusScale / dim) * vec2f(squeeze, 1.0);
  let s0 = textureSampleLevel(tex, postSampler, clamp(uv + vec2f(-d.x, -d.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let s1 = textureSampleLevel(tex, postSampler, clamp(uv + vec2f( d.x, -d.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let s2 = textureSampleLevel(tex, postSampler, clamp(uv + vec2f(-d.x,  d.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let s3 = textureSampleLevel(tex, postSampler, clamp(uv + vec2f( d.x,  d.y), vec2f(0.0), vec2f(1.0)), 0.0);
  return H4(0.25 * (s0 + s1 + s2 + s3));
}

fn encodeShaperH3(lin: H3) -> vec3f {
  let f = max(vec3f(lin), vec3f(1e-6));
  let ev = log2(f / 0.18);
  return clamp((ev - (-10.0)) / 16.5, vec3f(0.0), vec3f(1.0));
}

fn toneMapACES(x: H3) -> H3 {
  let a = H(2.51);
  let b = H(0.03);
  let c = H(2.43);
  let d = H(0.59);
  let e = H(0.14);
  let lin = clamp((x * (a * x + b)) / (x * (c * x + d) + e), H3(H(0.0)), H3(H(1.0)));
  return pow(lin, H3(H(1.0 / 2.2)));
}

fn toneMapAgX(lin: H3) -> H3 {
  // Fast inline AgX approximation for lutIntensity < 1.0 or toneMapMode == 0.
  let f = max(vec3f(lin), vec3f(0.0));
  let inset = vec3f(
    0.842479 * f.r + 0.078434 * f.g + 0.079224 * f.b,
    0.042328 * f.r + 0.878469 * f.g + 0.079166 * f.b,
    0.042376 * f.r + 0.078434 * f.g + 0.879143 * f.b,
  );
  let x = clamp((log2(max(inset, vec3f(1e-6)) / 0.18) + 10.0) / 16.5, vec3f(0.0), vec3f(1.0));
  let x2 = x * x;
  let x4 = x2 * x2;
  let y = clamp(15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232, vec3f(0.0), vec3f(1.0));
  let outset = vec3f(
    1.196879 * y.r - 0.098021 * y.g - 0.099030 * y.b,
    -0.052897 * y.r + 1.151903 * y.g - 0.098961 * y.b,
    -0.052972 * y.r - 0.098043 * y.g + 1.151074 * y.b,
  );
  return H3(clamp(outset, vec3f(0.0), vec3f(1.0)));
}

fn pcg3(v: vec3u) -> vec3f {
  var q = v * 1664525u + 1013904223u;
  q.x += q.y * q.z;
  q.y += q.z * q.x;
  q.z += q.x * q.y;
  q ^= q >> vec3u(16u);
  q.x += q.y * q.z;
  q.y += q.z * q.x;
  q.z += q.x * q.y;
  return vec3f(q) * (1.0 / 4294967296.0);
}

fn organicGrain(xy: vec2f, frameIdx: u32) -> H3 {
  let i = floor(xy);
  let f = smoothstep(vec2f(0.0), vec2f(1.0), xy - i);
  let k = vec3u(vec2u(i), frameIdx);
  let n00 = pcg3(k);
  let n10 = pcg3(k + vec3u(1u, 0u, 0u));
  let n01 = pcg3(k + vec3u(0u, 1u, 0u));
  let n11 = pcg3(k + vec3u(1u, 1u, 0u));
  let n = mix(mix(n00, n10, f.x), mix(n01, n11, f.x), f.y) - 0.5;
  return H3(n);
}

fn sampleLinearAt(uv: vec2f) -> H3 {
  return fetchLinear(postScene, postSampler, uv, uPost.frame.w);
}

// AMD FSR1 RCAS (Robust Contrast-Adaptive Sharpening) in perceptual luma space,
// fused directly into the final pass with anti-ringing lobe clamping.
fn rcasSharpen(center: H3, uv: vec2f, texel: vec2f, strength: H) -> H3 {
  if (strength <= H(1e-4)) {
    return center;
  }
  let n = sampleLinearAt(uv + vec2f(0.0, -texel.y));
  let s = sampleLinearAt(uv + vec2f(0.0,  texel.y));
  let w = sampleLinearAt(uv + vec2f(-texel.x, 0.0));
  let e = sampleLinearAt(uv + vec2f( texel.x, 0.0));

  let lC = sqrt(max(dot(center, H3(H(0.2126), H(0.7152), H(0.0722))), H(1e-5)));
  let lN = sqrt(max(dot(n, H3(H(0.2126), H(0.7152), H(0.0722))), H(1e-5)));
  let lS = sqrt(max(dot(s, H3(H(0.2126), H(0.7152), H(0.0722))), H(1e-5)));
  let lW = sqrt(max(dot(w, H3(H(0.2126), H(0.7152), H(0.0722))), H(1e-5)));
  let lE = sqrt(max(dot(e, H3(H(0.2126), H(0.7152), H(0.0722))), H(1e-5)));

  let mn = min(lC, min(min(lN, lS), min(lW, lE)));
  let mx = max(lC, max(max(lN, lS), max(lW, lE)));

  // RCAS anti-ringing adaptive lobe (max negative weight -0.1875).
  let hitMin = mn / max(H(4.0) * mx, H(1e-4));
  let hitMax = (H(1.0) - mx) / max(H(4.0) * mn - H(4.0), H(-1e-4));
  let lobe = max(H(-0.1875), min(hitMin, hitMax)) * strength;
  let weight = clamp(lobe, H(-0.1875), H(0.0));

  let sharp = (center + (n + s + w + e) * weight) / (H(1.0) + H(4.0) * weight);
  return max(sharp, H3(H(0.0)));
}

@fragment
fn cinematic_final(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let size = max(uPost.frame.xy, vec2f(1.0));
  let texel = 1.0 / size;
  let uv = pixel.xy * texel;
  let aspect = size.x / size.y;
  let centered = (uv - 0.5) * vec2f(aspect, 1.0);
  let r2 = dot(centered, centered);

  // 1. Center sample + lateral chromatic aberration (radial R/B edge dispersion)
  var color = sampleLinearAt(uv);
  let ca = uPost.optics.z;
  if (ca > 1e-5) {
    let shift = (uv - 0.5) * ca * (0.35 + r2 * 1.85);
    color.r = sampleLinearAt(uv + shift).r;
    color.b = sampleLinearAt(uv - shift).b;
  }

  // 2. FSR1 RCAS contrast-adaptive sharpen
  color = rcasSharpen(color, uv, texel, H(uPost.flareTintSharp.w));

  // 3. Multi-mip soft-tent Bloom + Red-Channel Film Halation
  let bloomInt = H(uPost.bloom.x);
  let halInt = H(uPost.optics.x);
  let streakInt = H(uPost.flare.x);
  let ghostInt = H(uPost.flare.y);
  let starInt = H(uPost.flare.z);
  let radius = max(uPost.bloom.w, 0.5);
  let squeeze = max(uPost.optics.w, 1.0);

  if (bloomInt > H(0.0) || halInt > H(0.0) || streakInt > H(0.0) || ghostInt > H(0.0)) {
    let m0 = tentSample(postMip0, uv, 0.85 * radius, squeeze);
    let m1 = tentSample(postMip1, uv, 1.05 * radius, squeeze);
    let m2 = tentSample(postMip2, uv, 1.25 * radius, squeeze);
    let m3 = tentSample(postMip3, uv, 1.45 * radius, squeeze);

    // Energy-conserving multi-octave bloom sum
    let bloomSum = m0.rgb * H(0.32) + m1.rgb * H(0.30) + m2.rgb * H(0.24) + m3.rgb * H(0.14);
    color += bloomSum * bloomInt;

    // Red-channel halation: broad scatter from m1+m2 masked around saturated white cores
    if (halInt > H(0.0)) {
      let halScatter = m1.a * H(0.45) + m2.a * H(0.38) + m3.a * H(0.17);
      let coreLuma = dot(color, H3(H(0.55), H(0.35), H(0.10)));
      let coreMask = H(1.0) - H(0.72) * clamp(coreLuma * H(0.6), H(0.0), H(1.0));
      let halTint = H3(uPost.halationTintVig.xyz);
      color += halTint * (halScatter * halInt * coreMask);
    }

    // 4. Physical Anamorphic Streaks & Inverted Chromatic Ghost Lens Flares
    let flareTint = H3(uPost.flareTintSharp.xyz);
    if (streakInt > H(0.0)) {
      let m2TexelX = 1.0 / max(f32(textureDimensions(postMip2).x), 1.0);
      let stride = m2TexelX * (2.5 * squeeze);
      var streak = H3(H(0.0));
      streak += H3(textureSampleLevel(postMip2, postSampler, clamp(uv + vec2f(-stride * 3.0, 0.0), vec2f(0.0), vec2f(1.0)), 0.0).rgb) * H(0.10);
      streak += H3(textureSampleLevel(postMip2, postSampler, clamp(uv + vec2f(-stride * 1.5, 0.0), vec2f(0.0), vec2f(1.0)), 0.0).rgb) * H(0.22);
      streak += m2.rgb * H(0.36);
      streak += H3(textureSampleLevel(postMip2, postSampler, clamp(uv + vec2f( stride * 1.5, 0.0), vec2f(0.0), vec2f(1.0)), 0.0).rgb) * H(0.22);
      streak += H3(textureSampleLevel(postMip2, postSampler, clamp(uv + vec2f( stride * 3.0, 0.0), vec2f(0.0), vec2f(1.0)), 0.0).rgb) * H(0.10);
      color += streak * flareTint * streakInt;
    }

    if (ghostInt > H(0.0) || starInt > H(0.0)) {
      // Inverted optical-axis ghost reflections (3 chromatic elements)
      let ghostVec = (vec2f(0.5) - uv);
      var ghost = H3(H(0.0));
      let gUv1 = uv + ghostVec * 1.45;
      let gUv2 = uv + ghostVec * 2.15;
      let gUv3 = uv + ghostVec * 0.72;
      let w1 = H(pow(clamp(1.0 - length(gUv1 - 0.5) * 1.4, 0.0, 1.0), 2.5));
      let w2 = H(pow(clamp(1.0 - length(gUv2 - 0.5) * 1.4, 0.0, 1.0), 3.0));
      let w3 = H(pow(clamp(1.0 - length(gUv3 - 0.5) * 1.4, 0.0, 1.0), 2.0));
      let g1 = H3(textureSampleLevel(postMip2, postSampler, clamp(gUv1, vec2f(0.0), vec2f(1.0)), 0.0).rgb);
      let g2 = H3(textureSampleLevel(postMip3, postSampler, clamp(gUv2, vec2f(0.0), vec2f(1.0)), 0.0).rgb);
      let g3 = H3(textureSampleLevel(postMip2, postSampler, clamp(gUv3, vec2f(0.0), vec2f(1.0)), 0.0).rgb);
      ghost += g1 * H3(H(1.05), H(0.92), H(0.75)) * w1 * H(0.45);
      ghost += g2 * H3(H(0.75), H(0.95), H(1.15)) * w2 * H(0.35);
      ghost += g3 * H3(H(0.90), H(1.05), H(0.95)) * w3 * H(0.20);

      // 6-blade aperture starburst modulation
      if (starInt > H(0.0)) {
        let ang = atan2(centered.y, centered.x);
        let blades = H(pow(abs(cos(ang * 3.0)), 10.0));
        let starFalloff = H(exp(-r2 * 4.5));
        ghost += m3.rgb * (blades * starFalloff * starInt);
      }
      color += ghost * flareTint * ghostInt;
    }
  }

  // 5. Exposure + Optical Vignette (physical cos^4 lens falloff)
  let vigStrength = H(uPost.halationTintVig.w);
  let vigSoft = max(H(uPost.flare.w), H(0.15));
  let cosTheta = H(1.0) / sqrt(H(1.0) + H(r2) * H(uPost.grain.w));
  let cos4 = cosTheta * cosTheta * cosTheta * cosTheta;
  let vignette = select(H(1.0), mix(H(1.0) - vigStrength, H(1.0), smoothstep(H(1.0) - vigSoft, H(1.0), cos4)), vigStrength > H(0.0));
  color *= H(uPost.grade.x) * vignette;

  // 6. 3D Film-Print LUT + AgX/ACES ToneMapping
  let lutInt = H(uPost.grade.y);
  let lutN = max(uPost.grade.z, 2.0);
  var display: H3;
  if (lutInt > H(0.001)) {
    let sh = encodeShaperH3(color);
    let uvw = sh * ((lutN - 1.0) / lutN) + (0.5 / lutN);
    let lutColor = H3(textureSampleLevel(postLut, postSampler, uvw, 0.0).rgb);
    if (lutInt >= H(0.999) || uPost.grade.w > 1.5) {
      display = lutColor;
    } else {
      let baseTm = select(toneMapAgX(color), toneMapACES(color), uPost.grade.w > 0.5);
      display = mix(baseTm, lutColor, lutInt);
    }
  } else {
    display = select(toneMapAgX(color), toneMapACES(color), uPost.grade.w > 0.5);
  }

  // 7. Luminance-Weighted Organic Film Grain (peaked in midtones, quiet in blacks/whites)
  let grainAmt = H(uPost.grain.x);
  if (grainAmt > H(0.0001)) {
    let gSize = max(uPost.grain.y, 1.0);
    let frameIdx = u32(uPost.frame.z * 24.0) & 2047u;
    let rawNoise = organicGrain(pixel.xy / gSize, frameIdx);
    let chromaNoise = mix(H3(rawNoise.x), rawNoise, H(uPost.grain.z));
    let luma = dot(display, H3(H(0.2126), H(0.7152), H(0.0722)));
    // Bell curve peaks at mid-grey (luma ~ 0.45), tapers gently in shadows & highlights.
    let lumaWeight = H(0.25) + H(0.75) * clamp(H(4.0) * luma * (H(1.0) - luma), H(0.0), H(1.0));
    display = clamp(display + chromaNoise * (grainAmt * lumaWeight), H3(H(0.0)), H3(H(1.0)));
  }

  // 8. Subtle 8-bit dither to prevent gradient banding in dark skies
  let dither = (pcg3(vec3u(vec2u(pixel.xy), 13u)) - 0.5) * (1.0 / 255.0);
  return vec4f(clamp(vec3f(display) + dither, vec3f(0.0), vec3f(1.0)), 1.0);
}

// ============================================================================
// OPTIONAL SPLIT-PASS ENTRY POINTS (for fused vs split experimental benchmarks)
// ============================================================================

@fragment
fn split_bloom_flare(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let size = max(uPost.frame.xy, vec2f(1.0));
  let uv = pixel.xy / size;
  let squeeze = max(uPost.optics.w, 1.0);
  let radius = max(uPost.bloom.w, 0.5);
  var color = sampleLinearAt(uv);
  let m0 = tentSample(postMip0, uv, 0.85 * radius, squeeze);
  let m1 = tentSample(postMip1, uv, 1.05 * radius, squeeze);
  let m2 = tentSample(postMip2, uv, 1.25 * radius, squeeze);
  let m3 = tentSample(postMip3, uv, 1.45 * radius, squeeze);
  color += (m0.rgb * H(0.32) + m1.rgb * H(0.30) + m2.rgb * H(0.24) + m3.rgb * H(0.14)) * H(uPost.bloom.x);
  let halScatter = m1.a * H(0.45) + m2.a * H(0.38) + m3.a * H(0.17);
  color += H3(uPost.halationTintVig.xyz) * (halScatter * H(uPost.optics.x));
  return vec4f(vec3f(color), 1.0);
}

@fragment
fn split_grade_lut(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let size = max(uPost.frame.xy, vec2f(1.0));
  let uv = pixel.xy / size;
  let color = H3(max(textureSampleLevel(postScene, postSampler, uv, 0.0).rgb, vec3f(0.0))) * H(uPost.grade.x);
  let lutN = max(uPost.grade.z, 2.0);
  let uvw = encodeShaperH3(color) * ((lutN - 1.0) / lutN) + (0.5 / lutN);
  let lutColor = H3(textureSampleLevel(postLut, postSampler, uvw, 0.0).rgb);
  return vec4f(vec3f(lutColor), 1.0);
}

@fragment
fn split_grain_rcas(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let size = max(uPost.frame.xy, vec2f(1.0));
  let texel = 1.0 / size;
  let uv = pixel.xy * texel;
  let c = H3(textureSampleLevel(postScene, postSampler, uv, 0.0).rgb);
  let rawNoise = organicGrain(pixel.xy / max(uPost.grain.y, 1.0), u32(uPost.frame.z * 24.0) & 2047u);
  let out = clamp(c + rawNoise * H(uPost.grain.x), H3(H(0.0)), H3(H(1.0)));
  return vec4f(vec3f(out), 1.0);
}
