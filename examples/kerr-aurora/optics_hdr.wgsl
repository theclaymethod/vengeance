// BT.2020 Optics, Lens Bloom & Filmic ACES Display Shader (WGSL)
// Adapted from https://github.com/bcjordan/astro-sim (MIT License).

struct OpticsParams {
  tone0: vec4<f32>, // exposure, bloom_strength, bloom_threshold, hdr_headroom
  tone1: vec4<f32>, // blur_dx, blur_dy, pad, shoulder_knee
  dims: vec4<u32>,  // trace_w, trace_h, bloom_w, bloom_h
  flags: vec4<u32>, // srgb_oetf, pad, pad, pad
};

@group(0) @binding(0) var<uniform> O: OpticsParams;
@group(0) @binding(1) var rad_tex: texture_2d<f32>;
@group(0) @binding(2) var bloom_src: texture_2d<f32>;
@group(0) @binding(3) var lin_samp: sampler;
@group(1) @binding(0) var bloom_dst: texture_storage_2d<rgba16float, write>;

fn bt709_to_bt2020(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(
    0.6274039 * c.r + 0.3292830 * c.g + 0.0433131 * c.b,
    0.0690973 * c.r + 0.9195404 * c.g + 0.0113623 * c.b,
    0.0163914 * c.r + 0.0880133 * c.g + 0.8955953 * c.b
  );
}

fn bt2020_to_bt709(c: vec3<f32>) -> vec3<f32> {
  return max(vec3<f32>(
     1.6604910 * c.r - 0.5876411 * c.g - 0.0728499 * c.b,
    -0.1245505 * c.r + 1.1328999 * c.g - 0.0083494 * c.b,
    -0.0181508 * c.r - 0.1005789 * c.g + 1.1187297 * c.b
  ), vec3<f32>(0.0));
}

fn aces_filmic_linear(c_in: vec3<f32>) -> vec3<f32> {
  var c = max(c_in, vec3<f32>(0.0));
  let m = max(c.r, max(c.g, c.b));
  var t = clamp((m - 3.0) / 21.0, 0.0, 1.0);
  t = t * t * (3.0 - 2.0 * t) * 0.5;
  c = c * (1.0 - t) + vec3<f32>(m * 0.92) * t;
  let a = vec3<f32>(
    0.59719 * c.r + 0.35458 * c.g + 0.04823 * c.b,
    0.07600 * c.r + 0.90834 * c.g + 0.01566 * c.b,
    0.02840 * c.r + 0.13383 * c.g + 0.83777 * c.b
  );
  let q = (a * (a + 0.0245786) - 0.000090537) / (a * (0.983729 * a + 0.4329510) + 0.238081);
  return clamp(vec3<f32>(
     1.60475 * q.r - 0.53108 * q.g - 0.07367 * q.b,
    -0.10208 * q.r + 1.10813 * q.g - 0.00605 * q.b,
    -0.00327 * q.r - 0.07276 * q.g + 1.07602 * q.b
  ), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn srgb_oetf(c: vec3<f32>) -> vec3<f32> {
  let x = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(
    1.055 * pow(max(x, vec3<f32>(1e-12)), vec3<f32>(1.0 / 2.4)) - 0.055,
    12.92 * x,
    x <= vec3<f32>(0.0031308)
  );
}

@compute @workgroup_size(8, 8)
fn bloom_extract(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= O.dims.z || gid.y >= O.dims.w) { return; }
  let uv = (vec2<f32>(f32(gid.x), f32(gid.y)) + 0.5) / vec2<f32>(f32(O.dims.z), f32(O.dims.w));
  let avg = textureSampleLevel(rad_tex, lin_samp, uv, 0.0).rgb;
  let c2020 = bt709_to_bt2020(max(avg, vec3<f32>(0.0))) * O.tone0.x;
  let luma = dot(c2020, vec3<f32>(0.2627, 0.6780, 0.0593));
  let glow = min(c2020 * (max(luma - O.tone0.z, 0.0) / max(luma, 1e-4)), vec3<f32>(12.0));
  textureStore(bloom_dst, vec2<i32>(i32(gid.x), i32(gid.y)), vec4<f32>(glow, 1.0));
}

@compute @workgroup_size(8, 8)
fn bloom_blur(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= O.dims.z || gid.y >= O.dims.w) { return; }
  let inv = vec2<f32>(1.0 / f32(O.dims.z), 1.0 / f32(O.dims.w));
  let uv = (vec2<f32>(f32(gid.x), f32(gid.y)) + 0.5) * inv;
  let step = O.tone1.xy * inv;
  let offs = array<f32, 5>(0.0, 1.3846, 3.2308, 5.10, 7.05);
  let wts  = array<f32, 5>(0.2042, 0.2586, 0.0985, 0.0315, 0.0093);
  var acc = textureSampleLevel(bloom_src, lin_samp, uv, 0.0).rgb * wts[0];
  for (var i: i32 = 1; i < 5; i = i + 1) {
    let d = step * offs[i];
    acc = acc + (
      textureSampleLevel(bloom_src, lin_samp, uv + d, 0.0).rgb +
      textureSampleLevel(bloom_src, lin_samp, uv - d, 0.0).rgb
    ) * wts[i];
  }
  textureStore(bloom_dst, vec2<i32>(i32(gid.x), i32(gid.y)), vec4<f32>(acc, 1.0));
}

struct VsOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> };

@vertex
fn vs_fullscreen(@builtin(vertex_index) vid: u32) -> VsOut {
  let xy = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  let p = xy[vid];
  return VsOut(vec4<f32>(p, 0.0, 1.0), vec2<f32>(0.5 * p.x + 0.5, 0.5 - 0.5 * p.y));
}

@fragment
fn fs_composite(in: VsOut) -> @location(0) vec4<f32> {
  let rad = textureSampleLevel(rad_tex, lin_samp, in.uv, 0.0).rgb;
  var c2020 = bt709_to_bt2020(max(rad, vec3<f32>(0.0))) * O.tone0.x;
  if (O.tone0.y > 0.0) {
    c2020 = c2020 + textureSampleLevel(bloom_src, lin_samp, in.uv, 0.0).rgb * O.tone0.y;
  }
  var out_rgb = aces_filmic_linear(bt2020_to_bt709(c2020));
  if (O.flags.x != 0u) {
    out_rgb = srgb_oetf(out_rgb);
  }
  return vec4<f32>(out_rgb, 1.0);
}
