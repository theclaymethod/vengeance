// Turns the 2 m solver grid into a 0.83 m displaced sheet: smooth reconstruction, crests pitched along their own
// motion, and boiling relief where the solver reports turbulence. Then measures its normals and folding.
@group(2) @binding(0) var solved: texture_2d<f32>;
@group(2) @binding(1) var groundTex: texture_2d<f32>;
@group(2) @binding(2) var shapeIn: texture_2d<f32>;
@group(2) @binding(3) var sheetOut: texture_storage_2d<rgba16float, write>;
@group(2) @binding(4) var airState: texture_2d<f32>;
@group(2) @binding(5) var driftState: texture_2d<f32>;

fn smoothed(uv: vec2f) -> vec4f {
  let q = uv * 320. - .5; let i = floor(q); let f = q - i; let g = 1. - f;
  let w0 = g * g * g / 6.; let w3 = f * f * f / 6.;
  let w1 = 2. / 3. - .5 * f * f * (2. - f); let w2 = 1. - w0 - w1 - w3;
  let lo = w0 + w1; let hi = w2 + w3;
  let a = (i - .5 + w1 / lo) / 320.; let b = (i + 1.5 + w3 / hi) / 320.;
  return (textureSampleLevel(solved, edge, a, 0.) * lo.x + textureSampleLevel(solved, edge, vec2f(b.x, a.y), 0.) * hi.x) * lo.y
       + (textureSampleLevel(solved, edge, vec2f(a.x, b.y), 0.) * lo.x + textureSampleLevel(solved, edge, b, 0.) * hi.x) * hi.y;
}
fn boil(p: vec2f) -> vec3f {
  let t = F.basin.z;
  let a = textureSampleLevel(vapour, tile, vec3f(p / 47., t * .045), 0.);
  let b = textureSampleLevel(vapour, tile, vec3f(p.yx / 19. + .31, t * .10), 0.);
  let c = textureSampleLevel(vapour, tile, vec3f(p / 8.3 + .7, t * .17), 0.);
  return vec3f(a.g - .5 + (b.g - .5) * .5 + (c.g - .5) * .25, (a.r - .5) * 1.1 + (b.r - .5) * .65 + (c.r - .5) * .34, a.b - .5 + (b.b - .5) * .5 + (c.b - .5) * .25);
}
@compute @workgroup_size(8, 8) fn sculpt(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy) + .5) / 768.;
  let w = smoothed(uv); let ground = textureSampleLevel(groundTex, edge, uv, 0.).x;
  let air = textureSampleLevel(airState, edge, uv, 0.);
  var around = 0.;
  for (var k = 0; k < 8; k++) {
    let a = f32(k) * .7854;
    around += textureSampleLevel(solved, edge, uv + vec2f(cos(a), sin(a)) * 11. / BASIN, 0.).x * .125;
  }
  let crest = clamp(w.x - around, 0., 9.);
  let speed = length(w.yz);
  let pitch = crest * smoothstep(5., 17., speed) * (.55 + .9 * air.w) * 1.5;
  var shift = basinToWorld(w.yz / max(speed, 1.)) * min(pitch, 9.);
  let depth = max(w.x - ground, 0.);
  let drift = textureSampleLevel(driftState, edge, uv, 0.);
  let p = (uv - .5) * BASIN;
  let rough = smoothstep(.04, .8, air.x) * smoothstep(0., 5., depth) * 5.2;
  let lump = mix(boil(p - drift.xy), boil(p - drift.zw + 23.), F.basin.y) * rough;
  let solid = smoothstep(4., 9., ground);
  let spout = smoothstep(5., 15., w.x - around) * .75;
  let y = mix(mix(w.x + crest * .35, around + 5., spout), min(w.x, -1.5), solid);
  textureStore(sheetOut, id.xy, vec4f(shift.x + lump.x * .9, y + lump.y, shift.y + lump.z * .9, depth));
}
fn shapeAt(p: vec2i) -> vec3f { return textureLoad(shapeIn, clamp(p, vec2i(0), vec2i(767)), 0).xyz; }
@compute @workgroup_size(8, 8) fn relief(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy); let side = vec3f(punchSide().x, 0., punchSide().y); let ahead = vec3f(punchDir().x, 0., punchDir().y);
  let x = shapeAt(p + vec2i(1, 0)) - shapeAt(p - vec2i(1, 0)) + side * 2. * BASIN_TEXEL;
  let y = shapeAt(p + vec2i(0, 1)) - shapeAt(p - vec2i(0, 1)) + ahead * 2. * BASIN_TEXEL;
  let n = cross(y, x);
  let fold = n.y / (4. * BASIN_TEXEL * BASIN_TEXEL);
  let foam = smoothed((vec2f(p) + .5) / 768.).w;
  textureStore(sheetOut, id.xy, vec4f(normalize(n), saturate(foam + .55 * smoothstep(.45, -.1, fold))));
}
