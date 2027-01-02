// Maverick's Cloud-Lab march at weather scale: a 2.3 km storm deck lit through the 4,920 B neural scattering pack.
@group(2) @binding(0) var panoOut: texture_storage_2d<rgba16float, write>;
@group(2) @binding(1) var shadeOut: texture_storage_2d<rgba16float, write>;
@group(2) @binding(2) var panoIn: texture_2d<f32>;

const FLOOR = 520.;
const CEILING = 2850.;
const TILT = mat3x3f(.36, .48, -.8, -.8, .6, 0., .48, .64, .6);

fn vap(p: vec3f) -> vec4f { return textureSampleLevel(vapour, tile, TILT * p, 0.); }

struct Breach { q: vec3f, keep: f32, rim: f32 }
// The shock front opens a canyon (punch) or an eye (roar) and rolls the displaced cloud up along its edges.
fn breach(p: vec3f, fine: f32) -> Breach {
  var b = Breach(p, 1., 0.);
  let cloudPower = F.impulse.w;
  if (F.shock.z * cloudPower <= .005) { return b; }
  let baseD = punchDir(); let baseS = punchSide();
  let d = normalize(baseS * F.impulse.x + baseD * max(F.impulse.y, .1));
  let side = vec2f(d.y, -d.x);
  let v = p.xz - F.hero.xz; let s = dot(v, d); let a = dot(v, side);
  let roar = F.shock.y > .5;
  let reach = F.shock.x * 9.;
  var axis = side * sign(a); var gap = 0.; var span = 0.; var act = F.shock.z * cloudPower;
  if (roar) {
    let r = length(v); axis = v / max(r, 1.);
    span = min(F.shock.x * 42., 10500.); gap = r - span;
  } else {
    let coneMul = clamp(F.impulse.z / .46, .35, 1.25);
    span = (230. * coneMul + .235 * coneMul * max(s + 500., 0.)) * smoothstep(-900., 900., s);
    gap = abs(a) - span;
    act *= 1. - smoothstep(reach * .8, reach, s);
  }
  if (act <= 0.) { return b; }
  let roll = 170. + span * .30;
  let churn = vec3f(0., F.view.z * .004, 0.);
  var wobble = (vap(p / 5200. + churn).r - .5) * (span * .8 + 200.) + (.55 - vap(p / 1900. + churn).g) * (roll * .9 + 90.);
  if (fine > 0.) { wobble += (.55 - vap(p / 640. + churn * 2.).g) * 130.; }
  let e = gap + wobble;
  let c = vec2f(gap - roll * .55, p.y - 1250.);
  let turn = act * .85 * exp(-dot(c, c) / (roll * roll * 2.2)) * (1. + .05 * F.shock.w);
  let cs = cos(turn); let sn = sin(turn);
  let t = vec2f(c.x * cs - c.y * sn, c.x * sn + c.y * cs) - c;
  b.q = p + vec3f(axis.x * t.x, t.y, axis.y * t.x);
  b.keep = mix(1., smoothstep(-.10 * roll, .22 * roll, e), act);
  b.rim = act * exp(-pow((e - .35 * roll) / (.55 * roll), 2.));
  return b;
}

fn coverage(p: vec2f) -> f32 {
  let v = p - F.hero.xz;
  let clump = vap(vec3f(p.x, 300., p.y) / 21000. + vec3f(.13, .07, .02)).r;
  let sunward = dot(v, normalize(F.sun.xz));
  let off = abs(dot(v, vec2f(F.sun.z, -F.sun.x))) / max(length(F.sun.xz), .1);
  let window = smoothstep(1800., 5200., sunward) * (1. - smoothstep(.10, .55, off / max(sunward, 1.)));
  return (clump - .5) * 1.05 - window * .13 + .12 * (1. - smoothstep(1500., 6500., length(v)));
}

fn cloudDensity(p: vec3f, fine: f32, rim: ptr<function, f32>) -> f32 {
  let h = (p.y - FLOOR) / (CEILING - FLOOR);
  if (h <= 0. || h >= 1.) { return 0.; }
  let b = breach(p, fine);
  *rim = b.rim;
  if (b.keep <= .001) { return 0.; }
  let q = (b.q + vec3f(F.view.z * 9., 0., F.view.z * 4.)) / 3100.;
  let raw = (p + vec3f(F.view.z * 9., 0., F.view.z * 4.)) / 3100.;
  let cover = coverage(p.xz);
  let top = clamp(.50 + cover * 1.25, .22, 1.);
  let profile = smoothstep(0., .07, h) * (1. - smoothstep(.55 * top, top, h));
  var field = vap(q).r * .55 + vap(q * 2.17 + .37).r * .28;
  if (fine > 0.) { field += vap(raw * 5.3).g * .17 + vap(raw * 12.7).b * .09; } else { field += .13; }
  if (fine > 1.) { field += (vap(raw * 29.).b - .5) * .07; }
  let base = field - .60 + profile * .24 + cover * .62 + b.rim * .20 - .13 * (1. - smoothstep(0., .10, h));
  return saturate(base * 7.5) * smoothstep(0., .05, h) * smoothstep(0., .05, top - h) * b.keep * (1. + b.rim * 1.2);
}

fn airlight(r: vec3f) -> vec3f { return hazeColor(normalize(vec3f(r.x, max(r.y, 0.) * .5 + .03, r.z))); }

fn march(origin: vec3f, r: vec3f, jitter: f32, limit: i32, coarse: f32) -> vec4f {
  if (r.y < .0025) { return vec4f(0.); }
  var t = max(0., (FLOOR - origin.y) / r.y);
  let end = min((CEILING - origin.y) / r.y, 30000.);
  let mu = dot(r, F.sun.xyz);
  let skyCol = vec3f(.19, .285, .42); let bounce = vec3f(.018, .025, .032);
  var col = vec3f(0.); var trans = 1.; var gapStep = 1.;
  t += jitter * (34. + t * .017) * coarse;
  for (var i = 0; i < limit; i++) {
    if (t >= end || trans < .012) { break; }
    let step = (34. + t * .017) * coarse;
    let p = origin + r * t;
    var rim = 0.;
    let d = cloudDensity(p, select(select(0., 1., t < 15000.), 2., t < 4500. && coarse < 1.5), &rim);
    if (d > .003) {
      if (gapStep > 1.5) { t -= step * (gapStep - 1.); gapStep = 1.; continue; }
      var ignored = 0.;
      let s = F.sun.xyz;
      let shade = cloudDensity(p + s * 70., 0., &ignored) * .9 + cloudDensity(p + s * 210., 0., &ignored) * 1.25
                + cloudDensity(p + s * 520., 0., &ignored) * 1.5 + cloudDensity(p + s * 1250., 0., &ignored) * 1.5;
      let h = saturate((p.y - FLOOR) / (CEILING - FLOOR));
      let open = saturate(.06 + h * .92 - shade * .07 + rim * .25);
      let light = evalCloudLabLighting(scatterLut, edge, shade, mu, h, open, SUN_LIGHT * .47 * exp(-shade * .58), skyCol, bounce, .62);
      let powder = 1. - .62 * exp(-d * 2.6);
      var lit = light * exp(-shade * .16) * mix(powder, 1., saturate(mu * .5 + .2));
      lit += SUN_LIGHT * rim * .030 * exp(-shade * .8);
      let a = 1. - exp(-d * step * .0105);
      let seen = exp(-t / 15500.);
      col += trans * a * mix(airlight(r), lit, seen);
      trans *= 1. - a;
      t += step;
    } else {
      t += step * gapStep;
      gapStep = min(gapStep + .5, 2.);
    }
  }
  return vec4f(col, 1. - trans);
}

@fragment fn bankMarch(i: Screen) -> @location(0) vec4f {
  let uv = i.p.xy * F.flags.w / F.view.xy;
  let cell = vec2u(i.p.xy) & vec2u(1u);
  let jitter = (f32((2u * cell.x + 3u * cell.y) & 3u) + .5) * .25;
  return march(F.eye.xyz, viewRay(uv), jitter, 112, 1.);
}

@compute @workgroup_size(8, 8) fn panorama(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(panoOut));
  let d = panoDir((vec2f(id.xy) + .5) / size);
  let cloud = march(vec3f(F.hero.x, 20., F.hero.z), d, .5, 44, 2.5);
  let clear = clearSky(d) + sunDisc(d) * .12;
  let veil = exp(-26. * d.y);
  let c = clear * (1. - cloud.a) + cloud.rgb;
  textureStore(panoOut, id.xy, vec4f(mix(c, hazeColor(d), veil * .72), 1.));
}
@compute @workgroup_size(8, 8) fn panoHalve(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy) * 2; let lim = vec2i(textureDimensions(panoIn)) - 1;
  let c = textureLoad(panoIn, min(p, lim), 0) + textureLoad(panoIn, min(p + vec2i(1, 0), lim), 0)
        + textureLoad(panoIn, min(p + vec2i(0, 1), lim), 0) + textureLoad(panoIn, min(p + 1, lim), 0);
  textureStore(panoOut, id.xy, c * .25);
}
@compute @workgroup_size(8, 8) fn groundShade(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy) + .5) / vec2f(textureDimensions(shadeOut));
  let g = F.hero.xz + punchDir() * 5200. + (uv - .5) * SHADE_SPAN;
  let cell = id.xy & vec2u(1u);
  let j = (f32((2u * cell.x + 3u * cell.y) & 3u) + .5) * .25;
  var tau = 0.; var rim = 0.;
  for (var k = 0; k < 16; k++) {
    let y = mix(FLOOR, CEILING, (f32(k) + j) / 16.);
    let p = vec3f(g.x, 0., g.y) + F.sun.xyz * (y / F.sun.y);
    tau += cloudDensity(p, 0., &rim);
  }
  textureStore(shadeOut, id.xy, vec4f(exp(-tau * .62), 0., 0., 1.));
}
