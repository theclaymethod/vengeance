// Spray curtains: the solver's airborne water, given height and torn apart by wind, marched at half size.
@group(3) @binding(0) var sceneDepth: texture_depth_2d;
const STEPS = 36;

fn airborne(p: vec3f, lod: f32, fine: bool) -> f32 {
  let uv = basinUV(p.xz); let m = basinMask(uv);
  if (m <= 0.) { return 0.; }
  let air = textureSampleLevel(basinAir, edge, uv, 0.);
  if (air.y < .004) { return 0.; }
  let base = textureSampleLevel(basinShape, edge, uv, lod).y;
  let up = p.y - base;
  let lift = 2.5 + air.z * .62 + F.shock.z * .65 * max(F.hand.w, .25);
  let body = air.y * (1. + .28 * F.shock.z * max(F.hand.w, .25)) * m * exp(-max(up, 0.) / lift) * smoothstep(-6., 0., up);
  let t = F.view.z;
  let w = p + vec3f(-2., -2.6, 7.) * t;
  var n = textureSampleLevel(vapour, tile, w / 92., 0.).r * .62 + textureSampleLevel(vapour, tile, w.zxy / 37., 0.).g * .38;
  if (fine) { n += (textureSampleLevel(vapour, tile, w.yzx / 15.5 + .4, 0.).g - .5) * .34; }
  let torn = mix(.40, .66, saturate(up / (lift * 2.2)));
  return body * smoothstep(torn - .08, torn + .20, n + min(body, 1.) * .12);
}

// Shadow taps only need how much spray hangs there, not its shape.
fn hanging(p: vec3f) -> f32 {
  let uv = basinUV(p.xz); let air = textureSampleLevel(basinAir, edge, uv, 0.);
  return air.y * .55 * basinMask(uv) * exp(-max(p.y - textureSampleLevel(basinShape, edge, uv, 3.).y, 0.) / (2.5 + air.z * .62));
}
@fragment fn spindrift(i: Screen) -> @location(0) vec4f {
  let px = min(vec2i(i.p.xy) * 2, vec2i(F.view.xy) - 1);
  let r = viewRay((vec2f(px) + .5) / F.view.xy);
  let raw = textureLoad(sceneDepth, px, 0);
  var end = min(select(NEAR / max(raw, 1e-7) / max(dot(r, F.fwd.xyz), .05), 1e5, raw <= 0.), 560.);
  if (r.y > 0.) { end = min(end, (72. - F.eye.y) / max(r.y, 1e-3)); }
  let start = 9.; if (end <= start) { return vec4f(0.); }
  let mu = dot(r, F.sun.xyz);
  let glow = .018 + .055 * (1. - .36) / pow(1.36 - 1.2 * mu, 1.5) * .5 + .05 * pow(saturate(mu), 24.);
  let up = ambient(vec3f(0., 1., 0.)) * .50;
  var trans = 1.; var acc = vec3f(0.); let j = ign(i.p.xy);
  for (var k = 0; k < STEPS; k++) {
    let u = (f32(k) + j) / f32(STEPS); let at = start + (end - start) * pow(u, 1.55); let dt = (end - start) * 1.55 * pow(u, .55) / f32(STEPS); let p = F.eye.xyz + r * at;
    let d = airborne(p, 1., at < 150.);
    if (d > .002) {
      let s = F.sun.xyz;
      let tau = hanging(p + s * 9.) * 9. + hanging(p + s * 30.) * 26.;
      let a = 1. - exp(-d * dt * .15 * smoothstep(10., 34., at));
      let sun = SUN_LIGHT * vec3f(.92, 1., 1.1) * sunThrough(p) * (exp(-tau * .05) * .8 + .2 * exp(-tau * .012));
      acc += trans * a * (up * (.55 + .45 * exp(-tau * .02)) + sun * glow);
      trans *= 1. - a; if (trans < .06) { break; }
    }
  }
  return vec4f(acc, 1. - trans);
}
