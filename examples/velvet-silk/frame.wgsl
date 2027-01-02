// Appended to cloth.wgsl: per-frame compute for bounce light and fuzz colour.
@group(2) @binding(0) var<storage, read> transfer: array<vec4f>;
@group(2) @binding(1) var<storage, read_write> bounceOut: array<f32>;
@group(2) @binding(2) var<storage, read_write> glowOut: array<Glow>;
@group(2) @binding(3) var groundOut: texture_storage_2d<rgba16float, write>;
@group(2) @binding(4) var<storage, read> skyProbes: array<u32>;
@group(2) @binding(5) var<storage, read> lain: array<vec4f>;

@compute @workgroup_size(64) fn gather(@builtin(global_invocation_id) g: vec3u) {
  let i = g.x;
  let count = arrayLength(&bounceOut);
  if (i >= count) { return; }
  let toKey = scene.key.xyz - vec3f(spun(vec2f(0.1, -0.1), pose.turn) + pose.at, 0.7);
  let l = normalize(vec3f(spun(toKey.xy, vec2f(pose.turn.x, -pose.turn.y)), toKey.z));
  let a = transfer[i * 3u]; let b = transfer[i * 3u + 1u];
  let value = a.x * 0.282095 + 0.488603 * (a.y * l.y + a.z * l.z + a.w * l.x)
    + b.x * 1.092548 * l.x * l.y + b.y * 1.092548 * l.y * l.z + b.z * 0.315392 * (3.0 * l.z * l.z - 1.0) + b.w * 1.092548 * l.x * l.z
    + transfer[i * 3u + 2u].x * 0.546274 * (l.x * l.x - l.y * l.y);
  bounceOut[i] = max(value, 0.0);
  if (i + 9216u >= count) {
    let k = i + 9216u - count;
    // Shade and red light leave the stone with the cloth that cast them.
    let now = lain[k];
    textureStore(groundOut, vec2u(k % 96u, k / 96u), vec4f(mix(1.0, unpack4x8unorm(skyProbes[i]).w, now.x) * (1.0 - 0.6 * now.y), max(value, 0.0) * now.x, 0.0, 1.0));
  }
}
@compute @workgroup_size(8, 8) fn illuminate(@builtin(global_invocation_id) g: vec3u) {
  // Every other row and column is enough for fuzz and reflections.
  let at = g.xy * 2u;
  if (at.x >= sheet.cols || at.y >= sheet.rows) { return; }
  let i = at.y * sheet.cols + at.x;
  let m = mesh[i];
  let v = normalize(scene.eye.xyz - m.p);
  let silky = sheet.silk > 0.5;
  let outer = dot(m.n, v) > 0.0 || !silky;
  let n = select(-m.n, m.n, outer);
  let f = velvetFrame(n, m.t, m.home);
  let d = normalize(scene.key.xyz - m.p);
  let lit = light(m.p, f, v, silky, 0.02, sky(select(m.back, m.front, outer)), bounced(i, select(1u, 0u, outer)), rimShade(m.p, n));
  glowOut[i] = Glow(vec4f(dyed(lit.key, silky), shade(keyMap, scene.keyView, m.p, n, d, 1.0)), vec4f(dyed(lit.rest, silky), 1.0));
}
