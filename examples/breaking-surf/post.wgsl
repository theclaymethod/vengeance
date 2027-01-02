// Air, light shafts, water column, lens and film.
@group(2) @binding(0) var sceneTex: texture_2d<f32>;
@group(2) @binding(1) var sceneDepth: texture_depth_2d;
@group(2) @binding(2) var cloudTex: texture_2d<f32>;
@group(2) @binding(3) var bloomTex: texture_2d<f32>;

// Four bilinear taps form a tent that cancels the 2x2 march jitter.
fn cloudLayer(uv: vec2f) -> vec4f {
  let size = vec2f(textureDimensions(cloudTex));
  let q = uv * size - .5; let base = floor(q); let f = q - base;
  let wx = vec4f((1. - f.x) * .25, .5 - f.x * .25, .25 + f.x * .25, f.x * .25);
  let wy = vec4f((1. - f.y) * .25, .5 - f.y * .25, .25 + f.y * .25, f.y * .25);
  let low = vec2f(wx.x + wx.y, wy.x + wy.y);
  let a = base - 1. + vec2f(wx.y, wy.y) / low; let b = base + 1. + vec2f(wx.w, wy.w) / (1. - low);
  var c = vec4f(0.);
  for (var k = 0; k < 4; k++) {
    let r = (k & 1) == 1; let d = k > 1;
    let tap = (vec2f(select(a.x, b.x, r), select(a.y, b.y, d)) + .5) / size;
    c += textureSampleLevel(cloudTex, edge, tap, 0.) * select(low.x, 1. - low.x, r) * select(low.y, 1. - low.y, d);
  }
  return c;
}
fn phase(mu: f32, g: f32) -> f32 { return (1. - g * g) / (12.566 * pow(1. + g * g - 2. * g * mu, 1.5)); }

fn waterColumn(scene: vec3f, r: vec3f, dist: f32, px: vec2f) -> vec3f {
  let sigma = vec3f(.235, .083, .066);
  let mu = dot(r, F.sun.xyz); let eyeDim = exp(min(F.eye.y, 0.) * vec3f(.16, .05, .042));
  let tint = mix(vec3f(.0016, .0062, .0105), vec3f(.0085, .030, .036), saturate(r.y * .8 + .30)) * eyeDim * 1.25;
  var c = scene * exp(-min(dist, 90.) * sigma) + tint * (1. - exp(-min(dist, 90.) * sigma * .8));
  let reach = min(dist, 24.); let n = 28; let j = ign(px);
  var shaft = vec3f(0.);
  for (var k = 0; k < n; k++) {
    let u = (f32(k) + j) / f32(n); let t = reach * u * u + .2; let dt = reach * 2. * u / f32(n);
    let p = F.eye.xyz + r * t;
    let g = p.xz + vec2f(F.sun.x, F.sun.z) * (-p.y) * .62;
    let beam = textureSampleLevel(causticTex, wrap, g / 26., 3.6).g * textureSampleLevel(causticTex, wrap, g.yx / 41. + .21, 3.2).g;
    shaft += pow(beam, 2.) * exp(-t * sigma * 1.15 + min(p.y, 0.) * vec3f(.24, .07, .06)) * dt;
  }
  c += shaft * vec3f(.60, .80, .80) * (phase(mu, .72) * .95 + .012) * .019;
  var motes = 0.;
  for (var k = 0; k < 4; k++) {
    let t = .7 + f32(k) * 1.15; let p = F.eye.xyz + r * t + vec3f(.05, -.03, .02) * F.view.z;
    let q = p * (5.2 - f32(k) * .6); let cell = floor(q); let h = hash2(cell.xy + cell.z * 17.3); let h2 = hash2(cell.zy + cell.x * 5.1);
    let v = fract(q) - .5 - (vec3f(h, h2.x) - .5) * .7; let away = v - r * dot(v, r);
    motes += step(.72, h2.y) * smoothstep(.030 + .035 * h.x, .004, length(away)) * (.25 + .75 * h.y) * exp(-t * .28);
  }
  return c + motes * vec3f(.10, .15, .145) * (.35 + 3.5 * phase(mu, .6)) * eyeDim;
}

fn air(scene: vec3f, r: vec3f, dist: f32, sky: bool, px: vec2f) -> vec3f {
  let reach = min(dist, 16000.);
  let mu = dot(r, F.sun.xyz);
  let haze = hazeColor(r);
  let low = exp(-max(F.eye.y, 0.) / 60.);
  let k = select((1. - exp(-clamp(r.y * reach / 60., -30., 30.))) / (r.y * reach / 60. + 1e-5), 1., abs(r.y * reach) < .05);
  let depth = reach * 4.6e-5 + reach * low * k * 1.25e-4;
  let fog = select(1. - exp(-depth), 0., sky);
  var c = mix(scene, haze, fog);
  let n = 14; let j = ign(px); var beam = 0.; let far = min(reach, 9000.);
  for (var i = 0; i < n; i++) {
    let u = (f32(i) + j) / f32(n); let t = far * u * u; let p = F.eye.xyz + r * t;
    if (p.y > 900.) { break; }
    beam += sunThrough(p) * exp(-max(p.y, 0.) / 420.) * exp(-t / 7000.) * far * 2. * u / f32(n);
  }
  return c + SUN_LIGHT * vec3f(1.05, .94, .76) * beam * (phase(mu, .78) * .85 + phase(mu, .2) * .25) * mix(2.3e-5, 3.6e-5, F.shock.z);
}
// Aerated mist pools between the parted walls and rolls over the bared seabed.
fn trenchMist(c0: vec3f, r: vec3f, dist: f32, px: vec2f) -> vec3f {
  if (F.shock.z <= 0. || r.y > .05) { return c0; }
  let top = 15.; let enter = max((top - F.eye.y) / min(r.y, -1e-3), 0.);
  let end = min(dist, 1500.); if (enter >= end) { return c0; }
  var c = c0; var trans = 1.; var acc = vec3f(0.); let j = ign(px + 31.);
  let ratio = pow(end / max(enter, 6.), 1. / 14.);
  var t = max(enter, 6.);
  let mu = dot(r, F.sun.xyz); let glow = phase(mu, .55) * .30 + .015;
  let up = ambient(vec3f(0., 1., 0.)) * .42;
  for (var i = 0; i < 14; i++) {
    let dt = t * (ratio - 1.); let p = F.eye.xyz + r * (t + dt * j);
    let w = parted(p.xz);
    if (w.w > 0. && w.x < 14. && w.y > 10.) {
      let bed = -20.; let h = p.y - bed;
      let drift = vec3f(p.x, p.y * 1.5 - F.view.z * 2.2, p.z + F.view.z * 5.);
      let n = smoothNoise(drift * .035) * .65 + smoothNoise(drift * .11 + 4.) * .35;
      let wall = exp(-abs(w.x + 4.) / 11.);
      let d = w.w * smoothstep(.34, .78, n + wall * .26) * (exp(-h / 11.) * .9 + wall * exp(-abs(h - 10.) / 22.) * .9) * smoothstep(14., 2., w.x) * smoothstep(top, top - 20., p.y);
      let a = 1. - exp(-d * dt * .0020 * smoothstep(10., 40., w.y));
      acc += trans * a * (up + vec3f(.84, 1., 1.22) * SUN_LIGHT * sunThrough(p) * glow); trans *= 1. - a;
    }
    t *= ratio; if (trans < .05) { break; }
  }
  return c * trans + acc;
}
fn barrelMist(c: vec3f, r: vec3f, dist: f32, px: vec2f) -> vec3f {
  if (F.flags.x < .5 || F.grid.w > 2.05) { return c; }
  let end = min(dist, 60.); var a = 0.; let j = ign(px + 7.);
  for (var i = 0; i < 8; i++) {
    let t = end * (f32(i) + j) / 8.; let p = F.eye.xyz + r * t;
    let n = smoothNoise(vec3f(p.x * .3, p.y * .3, p.z * .2 - F.view.z * 1.3));
    a += (.35 + n) * smoothstep(7.5, 1., p.y) * smoothstep(2., 14., t) * end / 8.;
  }
  let mu = dot(r, F.sun.xyz);
  let k = 1. - exp(-a * .0020);
  return mix(c, ambient(vec3f(0., 1., 0.)) * .55 + SUN_LIGHT * (phase(mu, .6) * .55 + .012), k);
}

@fragment fn compose(i: Screen) -> @location(0) vec4f {
  var uv = i.uv;
  let breach = F.fwd.w;
  if (breach > .003) {
    let w = textureSample(foamTex, wrap, uv * vec2f(.55, .22) + vec2f(0., -F.view.z * .35));
    uv += (vec2f(w.b, w.a) - .5) * .10 * breach;
  }
  let front = F.shock.w * 2.4;
  if (F.shock.z > 0. && F.shock.w < 1.1) {
    let c = project(F.hero.xyz + vec3f(punchDir().x, 1.3, punchDir().y));
    if (c.w > .2) {
      let at = vec2f(c.x, -c.y) / c.w * .5 + .5; let v = (uv - at) * vec2f(F.right.w, 1.); let d = length(v);
      uv -= v / max(d, .01) * exp(-pow((d - front * .55) / .05, 2.)) * .020 * (1. - F.shock.w / 1.1);
    }
  }
  uv = clamp(uv, vec2f(.001), vec2f(.999));
  let px = vec2i(uv * F.view.xy); let r = viewRay(uv);
  let raw = textureLoad(sceneDepth, px, 0); let sky = raw <= 0.;
  let dist = select(NEAR / max(raw, 1e-7) / max(dot(r, F.fwd.xyz), .05), 1e5, sky);
  var c: vec3f;
  if (F.up.w > .5) {
    c = waterColumn(select(textureSampleLevel(sceneTex, edge, uv, 0.).rgb, vec3f(0.), sky), r, dist, i.p.xy);
  } else {
    if (sky) {
      let cloud = cloudLayer(uv);
      c = (clearSky(r) + sunDisc(r) * pow(1. - cloud.a, 2.)) * (1. - cloud.a) + cloud.rgb;
      c = mix(c, hazeColor(r), exp(-26. * max(r.y, 0.)) * .72);
    } else { c = textureSampleLevel(sceneTex, edge, uv, 0.).rgb; }
    c = air(c, r, dist, sky, i.p.xy);
    c = trenchMist(c, r, dist, i.p.xy);
    c = barrelMist(c, r, dist, i.p.xy);
    let fist = F.hero.xyz + vec3f(punchDir().x * .85, 1.28, punchDir().y * .85) - F.eye.xyz;
    let near = dot(fist, r); let off = length(fist - r * near);
    if (near > 0. && near < dist + 1.2) {
      let burst = F.shock.z * exp(-F.shock.w * 3.4);
      c += vec3f(.75, .92, 1.1) * (F.sun.w * .045 * exp(-off * off * 16.) + burst * .38 * exp(-off * 3.2));
    }
  }
  if (breach > .003) {
    let rush = vec2f(.1, F.view.z * .5);
    let broad = textureSampleLevel(foamTex, wrap, uv * vec2f(.34, .19) + rush * .6, 3.); let fizz = textureSampleLevel(foamTex, wrap, uv * vec2f(1.6, .9) + rush * 1.7, 1.);
    let body = broad.b * .75 + fizz.b * .30 + fizz.g * .18;
    let sheet = smoothstep(1.02 - breach * .72, 1.42 - breach * .72, body);
    c = mix(c, ambient(vec3f(0., 1., 0.)) * (.55 + .75 * fizz.g * broad.b) + vec3f(.02, .035, .036), sheet * .94);
  }
  return vec4f(min(c, vec3f(400.)), 1.);
}

@fragment fn shrink(i: Screen) -> @location(0) vec4f {
  let t = 1. / vec2f(textureDimensions(sceneTex)); var c = vec3f(0.); var w = 0.;
  for (var k = 0; k < 9; k++) {
    let o = vec2f(f32(k % 3), f32(k / 3)) - 1.; let s = min(textureSampleLevel(sceneTex, edge, i.uv + o * t * 1.6, 0.).rgb, vec3f(60.));
    let g = exp(-dot(o, o) * .7) / (1. + .25 * max(s.r, max(s.g, s.b)));
    c += s * g; w += g;
  }
  return vec4f(c / w, 1.);
}
@fragment fn spread(i: Screen) -> @location(0) vec4f {
  let t = 1. / vec2f(textureDimensions(sceneTex)); var c = vec3f(0.);
  let w = array<f32, 3>(1., 2., 1.);
  for (var k = 0; k < 9; k++) { c += textureSampleLevel(sceneTex, edge, i.uv + (vec2f(f32(k % 3), f32(k / 3)) - 1.) * t, 0.).rgb * w[k % 3] * w[k / 3]; }
  return vec4f(c / 16., 1.);
}

fn agx(c0: vec3f) -> vec3f {
  let m = mat3x3f(.842479062253094, .0423282422610123, .0423756549057051, .0784335999999992, .878468636469772, .0784336, .0792237451477643, .0791661274605434, .879142973793104);
  let v = saturate((log2(max(m * c0, vec3f(1e-10))) + 12.47393) / (4.026069 + 12.47393));
  let x2 = v * v; let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * v + 31.96 * x4 - 6.868 * x2 * v + .4298 * x2 + .1191 * v - .00232;
}
fn agxOut(c: vec3f) -> vec3f {
  let m = mat3x3f(1.19687900512017, -.0528968517574562, -.0529716355144438, -.0980208811401368, 1.15190312990417, -.0980434501171241, -.0990297440797205, -.0989611768448433, 1.15107367264116);
  return m * c;
}
@fragment fn develop(i: Screen) -> @location(0) vec4f {
  let uv = i.uv; let centre = uv - .5;
  var c = textureSampleLevel(sceneTex, edge, uv, 0.).rgb;
  c.r = textureSampleLevel(sceneTex, edge, uv - centre * .0011, 0.).r; c.b = textureSampleLevel(sceneTex, edge, uv + centre * .0011, 0.).b;
  if (F.lastEye.w > 0.) {
    let r = viewRay(uv); let raw = textureLoad(sceneDepth, vec2i(i.p.xy), 0);
    let p = F.eye.xyz + r * select(NEAR / max(raw, 1e-7) / max(dot(r, F.fwd.xyz), .05), 9000., raw <= 0.);
    let v = p - F.lastEye.xyz; let z = max(dot(v, F.lastFwd.xyz), .05);
    let was = vec2f(dot(v, F.lastRight.xyz) / (F.eye.w * F.right.w), -dot(v, F.lastUp.xyz) / F.eye.w) / z * .5 + .5;
    var m = (uv - was) * F.lastEye.w; let l = length(m); m *= min(1., .045 / max(l, 1e-5));
    if (l > .0008) {
      let j = ign(i.p.xy) - .5;
      for (var k = 0; k < 9; k++) { c += textureSampleLevel(sceneTex, edge, clamp(uv + m * ((f32(k) + j) / 9. - .45), vec2f(.001), vec2f(.999)), 0.).rgb; }
      c /= 10.;
    }
  }
  c = mix(c, textureSampleLevel(bloomTex, edge, uv, 0.).rgb, .085);
  let vig = 1. - dot(centre, centre) * .62;
  c *= mix(vec3f(.90, 1., 1.16), vec3f(1.06, 1., .93), F.up.w);
  c *= vig * vig * F.lastRight.w;
  if (F.up.w > .5) { c = mix(vec3f(dot(c, vec3f(.25, .55, .20))), c, .78); }
  var g = agx(c);
  let l = dot(g, vec3f(.2126, .7152, .0722));
  g = pow(max(g, vec3f(0.)), vec3f(1.16)) * 1.03;
  g = mix(vec3f(l), g, 1.12);
  g += (vec3f(-.006, .001, .010) * (1. - l) + vec3f(.014, .004, -.012) * l);
  let o = saturate(agxOut(g));
  return vec4f(o, dot(o, vec3f(.299, .587, .114)));
}
@fragment fn finish(i: Screen) -> @location(0) vec4f {
  let t = 1. / vec2f(textureDimensions(sceneTex));
  let m = textureSampleLevel(sceneTex, edge, i.uv, 0.);
  let nw = textureSampleLevel(sceneTex, edge, i.uv + vec2f(-t.x, -t.y), 0.).a; let ne = textureSampleLevel(sceneTex, edge, i.uv + vec2f(t.x, -t.y), 0.).a;
  let sw = textureSampleLevel(sceneTex, edge, i.uv + vec2f(-t.x, t.y), 0.).a; let se = textureSampleLevel(sceneTex, edge, i.uv + vec2f(t.x, t.y), 0.).a;
  let lo = min(m.a, min(min(nw, ne), min(sw, se))); let hi = max(m.a, max(max(nw, ne), max(sw, se)));
  var c = m.rgb;
  if (hi - lo > max(.035, hi * .09)) {
    var d = vec2f(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
    let k = 1. / (min(abs(d.x), abs(d.y)) + max((nw + ne + sw + se) * .03, .0078));
    d = clamp(d * k, vec2f(-8.), vec2f(8.)) * t;
    let a = .5 * (textureSampleLevel(sceneTex, edge, i.uv + d * (1. / 3. - .5), 0.) + textureSampleLevel(sceneTex, edge, i.uv + d * (2. / 3. - .5), 0.));
    let b = a * .5 + .25 * (textureSampleLevel(sceneTex, edge, i.uv - d * .5, 0.) + textureSampleLevel(sceneTex, edge, i.uv + d * .5, 0.));
    c = select(b.rgb, a.rgb, b.a < lo || b.a > hi);
  }
  let g = hash2(i.p.xy + fract(F.view.z * 7.13) * 511.); let l = dot(c, vec3f(.3, .6, .1));
  return vec4f(c + (g.x + g.y - 1.) * .020 * (1. - l * .7), 1.);
}
