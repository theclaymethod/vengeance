// Appended to data/pillars_teacher.wgsl. Decodes the 4-expert bank over the astro-sim grid into one
// field texture, epochs stacked along z: x = dust density, y = [S II], z = H-alpha, w = [O III].
@group(0) @binding(1) var tmu: texture_3d<f32>;
@group(0) @binding(2) var tmuSampler: sampler;
@group(0) @binding(3) var fieldOut: texture_storage_3d<rgba16float, write>;
@group(0) @binding(4) var<uniform> cosmos: array<vec4f, 53>;

@compute @workgroup_size(4, 4, 4)
fn bake(@builtin(global_invocation_id) id: vec3u) {
  let n = textureDimensions(fieldOut).x;
  let epoch = id.z / n;
  let uvw = (vec3f(vec2f(id.xy), f32(id.z % n)) + 0.5) / f32(n);
  let base = textureSampleLevel(tmu, tmuSampler, uvw, 0.0);
  let physics = cosmos[52];
  let v = EVAL_EPOCH(epoch, uvw * 2.0 - 1.0, base, physics.x, physics.y, physics.z);
  let density = clamp(base[epoch] * 0.5 + 0.5 + v.x, 0.0, 1.0);
  textureStore(fieldOut, id, vec4f(density, v.w, v.y, v.z));
}
