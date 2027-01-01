@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var linear: sampler;
@group(0) @binding(2) var halo: texture_2d<f32>;
@group(0) @binding(3) var depth: texture_depth_multisampled_2d;
@group(0) @binding(4) var<uniform> focus: vec4f;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn full(@builtin(vertex_index) i: u32) -> V {
  let p = vec2f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0);
  return V(vec4f(p, 0.0, 1.0), p * vec2f(0.5, -0.5) + 0.5);
}
fn stretch(c: vec3f) -> vec3f { return c / (3.0 * max(1.0 - max(c.r, max(c.g, c.b)), 0.02)); }
fn box(uv: vec2f) -> vec4f {
  let d = 1.0 / vec2f(textureDimensions(image));
  return 0.25 * (textureSampleLevel(image, linear, uv + d * vec2f(1, 1), 0.0) + textureSampleLevel(image, linear, uv + d * vec2f(-1, 1), 0.0)
    + textureSampleLevel(image, linear, uv + d * vec2f(1, -1), 0.0) + textureSampleLevel(image, linear, uv - d, 0.0));
}
@fragment fn shrink(v: V) -> @location(0) vec4f { return box(v.uv); }
@fragment fn lift(v: V) -> @location(0) vec4f { return vec4f(stretch(box(v.uv).rgb), 1.0); }
fn curve(x: vec3f) -> vec3f { return saturate(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14)); }
@fragment fn film(v: V) -> @location(0) vec4f {
  var c = stretch(textureSampleLevel(image, linear, v.uv, 0.0).rgb);
  // Recover inverse metres from the camera projection. Use the existing
  // linear-light pyramid so the pile stays crisp on the selected panel.
  let z = textureLoad(depth, vec2i(v.p.xy), 0);
  let diopters = mix(1./focus.y, 1./focus.z, z);
  let coc = abs(diopters - 1./focus.x) * f32(textureDimensions(image).y) * .009;
  if (coc > .55) {
    let mip = max(0.,log2(coc*.55));
    let spread = vec2f(0., min(7.,coc)*.38/f32(textureDimensions(image).y));
    let blur = .5*(textureSampleLevel(halo,linear,v.uv+spread,mip).rgb+
                   textureSampleLevel(halo,linear,v.uv-spread,mip).rgb);
    c = mix(c,blur,.92*smoothstep(.55,2.6,coc));
  }
  var glow = vec3f(0.0);
  for (var i = 0; i < 4; i++) { glow += textureSampleLevel(halo, linear, v.uv, f32(i) + 1.0).rgb * 0.25; }
  c = mix(c, glow, 0.045);
  let q = v.uv - 0.5;
  c *= 1.0 - 0.55 * dot(q, q);
  c = mat3x3f(0.974, 0.011, 0.015, 0.03, 0.94, 0.03, 0.02, 0.03, 0.95) * c;
  c = curve(c * 0.92);
  c = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c < vec3f(0.0031308));
  let n = fract(52.9829189 * fract(dot(floor(v.p.xy), vec2f(0.06711056, 0.00583715))));
  return vec4f(c + (n - 0.5) / 255.0, 1.0);
}
