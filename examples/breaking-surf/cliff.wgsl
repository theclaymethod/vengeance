// Columnar basalt headland: real Voronoi prisms with parallax-marched fracture relief and rain-slick tops.
struct Rock {
  @builtin(position) clip: vec4f,
  @location(0) pos: vec3f,
  @location(1) n: vec3f,
  @location(2) uv: vec2f,
  @location(3) @interpolate(flat) cell: vec2f, // random, column top
}
fn reliefAt(uv: vec2f, lod: f32) -> f32 { return textureSampleLevel(rockTex, tile, uv, lod).r; }
fn sunSpace(p: vec3f) -> vec3f {
  let s = F.sun.xyz; let x = normalize(vec3f(s.z, 0., -s.x)); let y = cross(s, x);
  let v = p - (F.hero.xyz - vec3f(0., 6., 0.) - vec3f(punchDir().x, 0., punchDir().y) * 14.);
  return vec3f(dot(v, x) / 34., dot(v, y) / 34., .5 - dot(v, s) / 120.);
}
@vertex fn rockVertex(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) cell: vec2f) -> Rock {
  return Rock(project(p), p, n, uv, cell);
}
@vertex fn rockShadow(@location(0) p: vec3f) -> @builtin(position) vec4f { return vec4f(sunSpace(p), 1.); }

fn rockSun(p: vec3f, n: vec3f) -> f32 {
  let c = sunSpace(p + n * .05);
  if (any(abs(c.xy) > vec2f(.98))) { return 1.; }
  var s = 0.;
  for (var k = 0; k < 8; k++) {
    let a = f32(k) * 2.4 + ign(p.xz * 91.) * 6.28; let r = sqrt((f32(k) + .5) / 8.) * 1.9 / 2048.;
    s += textureSampleCompareLevel(cliffShadow, shadowCmp, c.xy * vec2f(.5, -.5) + .5 + vec2f(cos(a), sin(a)) * r, c.z - .0006);
  }
  return s / 8.;
}
// The warrior stands between the sun and the lens, so this shadow is what plants the boots on the rock.
fn heroShadow(p: vec3f) -> f32 {
  let c = F.hero.xyz + vec3f(0., .95, 0.) - p; let along = dot(c, F.sun.xyz);
  if (along < -1. || length(c - F.sun.xyz * along) > 1.7) { return 1.; }
  let yaw = F.hero.w; let cs = cos(yaw); let sn = sin(yaw);
  let v = p - F.hero.xyz;
  let o = vec3f(v.x * cs - v.z * sn, v.y, v.x * sn + v.z * cs);
  let d = vec3f(F.sun.x * cs - F.sun.z * sn, F.sun.y, F.sun.x * sn + F.sun.z * cs);
  var lit = 1.;
  for (var i = 0u; i < 39u; i++) {
    let a = caps[i * 3u]; let b = caps[i * 3u + 1u];
    let ba = b.xyz - a.xyz; let oa = o - a.xyz;
    let baba = dot(ba, ba); let bd = dot(ba, d); let baoa = dot(ba, oa); let od = dot(oa, d);
    let h = clamp((baoa - od * bd) / max(baba - bd * bd, 1e-4), 0., 1.);
    let t = max(h * bd - od, .02);
    let gap = length(oa + d * t - ba * h) - max(a.w, b.w) * select(1.1, 2.4, i > 18u);
    lit = min(lit, smoothstep(-.02, .05 * t + .03, gap));
  }
  return lit;
}

@fragment fn rockFragment(i: Rock) -> @location(0) vec4f {
  let P = i.pos; let V = normalize(F.eye.xyz - P); let dist = length(F.eye.xyz - P);
  let N = normalize(i.n);
  let level = abs(N.y) > .9;
  let T = select(normalize(vec3f(N.z, 0., -N.x) + vec3f(1e-5, 0., 0.)), normalize(vec3f(1., 0., 0.) - N * N.x), level);
  let B = select(vec3f(0., 1., 0.) - N * N.y, normalize(cross(T, N)), level);
  let scale = 2.3;
  var uv = i.uv / scale + vec2f(hash1(i.cell.x), hash1(i.cell.x + 3.)) * 7.;
  let gx = dpdx(uv); let gy = dpdy(uv);
  let depth = .085 / scale * (1. - smoothstep(18., 45., dist));
  let vt = vec3f(dot(V, T), dot(V, B), max(dot(V, N), .14));
  let lod = log2(max(length(gx), length(gy)) * 1024.);
  var h = reliefAt(uv, lod);
  if (depth > 0.) {
    let steps = mix(20., 8., smoothstep(4., 24., dist));
    let shift = -vt.xy / vt.z * depth / steps;
    var layer = 1.; var before = 1. - h; var at = uv;
    for (var k = 0.; k < steps; k += 1.) {
      if (h >= layer) { break; }
      before = layer - h;
      at += shift; layer -= 1. / steps;
      h = reliefAt(at, lod);
    }
    let over = h - layer;
    uv = at - shift * saturate(over / max(over + before, 1e-4));
  }
  let tex = textureSampleGrad(rockTex, wrap, uv, gx, gy);
  let broad = textureSample(rockTex, wrap, uv * .23 + .4);
  var slope = (tex.yz - .5) * .95 + (broad.yz - .5) * .6;
  var groove = 0.;
  if (!level) {
    let y = P.y / 1.35 + hash1(i.cell.x + 9.) * 5. + (broad.r - .5) * .7;
    let j = abs(fract(y) - .5) * 2.;
    groove = smoothstep(.93, .995, j);
    slope.y += groove * sign(fract(y) - .5) * .9;
  }
  let crease = smoothstep(.16, .52, tex.r) * smoothstep(.1, .5, broad.r);
  let away = P.xz - F.hero.xz;
  let pools = textureSample(foamTex, wrap, P.xz / 17.).b;
  let water = select(0., smoothstep(.50, .38, tex.r * .6 + broad.r * .3 + (1. - pools) * .55 - .18), level && N.y > .97);
  var n = normalize(N - (T * slope.x + B * slope.y) * (1. - water * .96));
  if (water > .5) {
    let rip = textureSample(seaSlope, wrap, P.xz / 1.9 + F.view.z * vec2f(.05, .03), 2).xy;
    n = normalize(n + vec3f(-rip.x, 0., -rip.y) * .10);
  }
  var albedo = mix(vec3f(.022, .024, .027), vec3f(.070, .068, .066), tex.a * .75 + broad.a * .25) * mix(.72, 1.2, hash1(i.cell.x + 1.));
  albedo = mix(albedo, vec3f(.072, .060, .040), smoothstep(.66, .86, pools + tex.a * .2) * select(.25, .55, level) * .6);
  let salt = smoothstep(.60, .85, tex.r) * smoothstep(.5, .75, textureSample(foamTex, wrap, P.xz / 5.).g);
  albedo = mix(albedo, vec3f(.19, .19, .185), salt * .16);
  let below = smoothstep(6., -2., P.y);
  albedo = mix(albedo, vec3f(.012, .015, .012), below * .7);
  let occl = crease * (1. - groove * .8) * mix(1., smoothstep(-7., 1., P.y - i.cell.y) * .75 + .25, select(1., 0., level));
  let wet = clamp(.55 + .3 * (1. - tex.r) + below * .3, 0., 1.);
  let rough = mix(mix(.72, .50, wet), .07, water);
  let sun = sunThrough(P) * rockSun(P, N) * heroShadow(P) * smoothstep(.05, .35, crease + water);
  let nv = saturate(dot(n, V));
  let R = reflect(-V, n);
  let fr = .035 + .965 * pow(1. - nv, 5.) * (1. - rough * .7);
  let blur = mix(5.2 * sqrt(rough), .6, water);
  var spec = envSky(vec3f(R.x, abs(R.y) + .02, R.z), blur) * saturate(R.y * 2.5 + .55);
  let body = length(away);
  let contact = mix(1., smoothstep(.1, 1.1, body), .55 * f32(level));
  var c = albedo * (1. - water * .6) * (ambient(n) * occl * contact + SUN_LIGHT * sun * saturate(dot(n, F.sun.xyz)) * .32);
  c += spec * fr * occl * contact * mix(.8, 1., water);
  c += ggx(n, V, F.sun.xyz, rough, vec3f(.04)) * SUN_LIGHT * sun * mix(.55, 1., water);
  let burst = F.sun.w * .9 + F.shock.z * exp(-F.shock.w * 3.2) * 2.4;
  let fist = F.hero.xyz + vec3f(punchDir().x, 1.25, punchDir().y) - P;
  c += albedo * vec3f(1.5, 1.9, 2.3) * burst * saturate(dot(n, normalize(fist))) / (1. + dot(fist, fist));
  let spill = foamSheet(P.xz + vec2f(0., P.y), .9 * smoothstep(3.5, -1., P.y + pools * 3.));
  c = mix(c, vec3f(.55) * (ambient(N) + SUN_LIGHT * sun * .2), spill * .85);
  return vec4f(c, 1.);
}
fn foamSheet(uv: vec2f, amount: f32) -> f32 {
  let w = textureSample(foamTex, wrap, uv / 4.1); let k = 1.05 - amount;
  return smoothstep(k, k + .3, w.r * .7 + w.b * .35);
}
