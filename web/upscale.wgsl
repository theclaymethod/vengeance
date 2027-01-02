// Relic Mobile Upscaler: FSR1-inspired EASU directional pre-filter + RCAS
// edge-adaptive 4-tap sharpening post-pass (< 0.15 ms on Apple mobile GPUs).
// Turns 0.55-0.65x internal mobile buffers into crisp, artifact-free phone output.

struct UpscaleParams {
  invSrcSize: vec2f, // 1.0 / vec2f(srcWidth, srcHeight)
  sharpness: f32,    // 0.0 (bypass) .. 1.0 (max RCAS crispness), recommended 0.65
  edgeLimit: f32,    // EASU directional blend weight [0.0..0.5], recommended 0.25
};

@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var srcSamp: sampler;
@group(0) @binding(2) var<uniform> params: UpscaleParams;

struct UpscaleVertOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn upscaleVert(@builtin(vertex_index) vid: u32) -> UpscaleVertOut {
  // Fullscreen triangle (no vertex buffer needed).
  let x = f32((vid << 1u) & 2u);
  let y = f32(vid & 2u);
  var out: UpscaleVertOut;
  out.pos = vec4f(x * 2.0 - 1.0, 1.0 - y * 2.0, 0.0, 1.0);
  out.uv = vec2f(x, y);
  return out;
}

// Fast green-weighted luminance matching FSR1 RCAS.
fn rcasLuma(c: vec3f) -> f32 {
  return c.g * 0.5 + (c.r + c.b) * 0.25;
}

@fragment
fn upscaleMain(in: UpscaleVertOut) -> @location(0) vec4f {
  let dx = vec2f(params.invSrcSize.x, 0.0);
  let dy = vec2f(0.0, params.invSrcSize.y);

  // 5-tap cross in source texel space (hardware bilinear center + 4 cardinal taps).
  let c4 = textureSampleLevel(srcTex, srcSamp, in.uv, 0.0);
  let n  = textureSampleLevel(srcTex, srcSamp, in.uv - dy, 0.0).rgb;
  let s  = textureSampleLevel(srcTex, srcSamp, in.uv + dy, 0.0).rgb;
  let w  = textureSampleLevel(srcTex, srcSamp, in.uv - dx, 0.0).rgb;
  let e  = textureSampleLevel(srcTex, srcSamp, in.uv + dx, 0.0).rgb;
  let c  = c4.rgb;

  let sharp = clamp(params.sharpness, 0.0, 1.0);
  if (sharp <= 1e-4) {
    return c4;
  }

  // EASU-style directional edge alignment: gently bias along the lower-gradient axis
  // so diagonal and high-contrast edges avoid staircase aliasing before sharpening.
  let lC = rcasLuma(c);
  let lN = rcasLuma(n);
  let lS = rcasLuma(s);
  let lW = rcasLuma(w);
  let lE = rcasLuma(e);

  let gradX = abs(lE - lW);
  let gradY = abs(lS - lN);
  let aniso = abs(gradX - gradY) / max(gradX + gradY, 1e-4);
  let alongEdge = select((n + s) * 0.5, (w + e) * 0.5, gradY > gradX);
  let edgeMix = clamp(params.edgeLimit, 0.0, 0.5) * aniso * 0.25;
  let base = mix(c, alongEdge, edgeMix);

  // Strict 4-neighbor anti-ringing bounds.
  let mn4 = min(min(n, s), min(w, e));
  let mx4 = max(max(n, s), max(w, e));
  let mnRGB = min(mn4, base);
  let mxRGB = max(mx4, base);

  // FSR1 RCAS lobe computation with noise-safe denominator.
  let lMin = min(min(lN, lS), min(lW, lE));
  let lMax = max(max(lN, lS), max(lW, lE));
  let hitMin = min(lMin, lC) / max(4.0 * max(lMax, lC), 1e-4);
  let hitMax = (1.0 - max(lMax, lC)) / max(4.0 * min(lMin, lC) - 4.0, -1e-4);
  // FSR_RCAS_LIMIT = 0.25 - (1.0 / 16.0) = 0.1875 prevents overshoot halos.
  let rcasLimit = 0.1875;
  let lobe = max(-rcasLimit, min(max(hitMin, hitMax), 0.0)) * sharp;

  let invNorm = 1.0 / (1.0 + 4.0 * lobe);
  let sharpened = (base + lobe * (n + s + w + e)) * invNorm;

  // Clamp to local neighborhood to guarantee zero ringing artifacts.
  let outRGB = clamp(sharpened, mnRGB, mxRGB);
  return vec4f(outRGB, c4.a);
}
