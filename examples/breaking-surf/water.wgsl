// Every water surface: open sea, the plunging barrel, the parted walls, plus the seabed beneath them.
struct Wet {
  @builtin(position) clip: vec4f,
  @location(0) pos: vec3f,
  @location(1) q: vec2f,       // undisplaced sea coordinates
  @location(2) n: vec3f,
  @location(3) tangent: vec3f,
  @location(4) sheet: vec4f,   // surface uv in metres, height on the face 0..1, kind
}

fn sunGlint(n: vec3f, v: vec3f, variance: f32) -> vec3f {
  let a = sqrt(.00045 + variance * 1.1);
  return ggx(n, v, F.sun.xyz, sqrt(clamp(a, .012, .8)), vec3f(.02));
}
fn fresnel(nv: f32, variance: f32) -> f32 {
  let s = sqrt(variance);
  return .02 + .98 * pow(1. - nv, 5. * exp(-2.1 * s)) / (1. + 16. * pow(s, 1.5));
}

fn causticLight(p: vec3f, lod: f32) -> vec3f {
  let g = p.xz + F.sun.xz * (-p.y) * .62;
  let a = textureSampleLevel(causticTex, wrap, g / 13., lod).rgb;
  let b = textureSampleLevel(causticTex, wrap, g.yx / 19. + .37, lod).rgb;
  let c = min(a * 1.15, b * 1.5) * 1.1 + a * b * .18;
  return mix(vec3f(c.g), c, .45) * vec3f(.92, 1., 1.38);
}

struct Foam { cover: f32, tint: f32, h: vec2f }
// Foam breaks from solid froth into lace and then single strands as coverage falls.
fn foamSheet(uv: vec2f, amount: f32) -> Foam {
  if (amount < .004) { return Foam(0., 0., vec2f(0.)); }
  let a = textureSample(foamTex, wrap, uv / 5.3);
  let b = textureSample(foamTex, wrap, uv.yx / 1.37 + .3);
  let far = textureSample(foamTex, wrap, uv / 37. + .17);
  let web = a.r * .58 + b.r * .24 + far.b * .34;
  let k = 1.12 - amount * 1.15;
  let cover = smoothstep(k, k + .30, web);
  return Foam(cover, a.g * .5 + b.g * .5, vec2f(dpdx(web), dpdy(web)));
}

fn shadeWater(P: vec3f, n: vec3f, macroN: vec3f, variance: f32, foam: Foam, thin: f32, churn: f32, sunlit: f32, mirror: vec4f) -> vec3f {
  let V = normalize(F.eye.xyz - P);
  let nv = max(dot(n, V), .015);
  let R = reflect(-V, n);
  let fr = fresnel(nv, variance);
  let lod = clamp(log2(1. + sqrt(variance) * 60.), 0., 5.);
  var refl = envSky(vec3f(R.x, abs(R.y) + .012, R.z), lod);
  refl = mix(refl, vec3f(.016, .026, .030), saturate(-R.y * 2.2));
  refl = mix(refl, mirror.rgb, mirror.a);
  let sky = ambient(macroN);
  let s = F.sun.xyz;
  let through = pow(saturate(dot(-V, s) * .5 + .5), 3.) * (.35 + .65 * saturate(1. - abs(dot(macroN, s))));
  var body = vec3f(.0045, .0125, .0175) * (sky * 1.3 + SUN_LIGHT * sunlit * .10);
  body += vec3f(.0215, .0410, .0285) * SUN_LIGHT * thin * through * (.06 + .94 * sunlit);
  body += vec3f(.016, .038, .034) * sky * thin;
  let aerated = vec3f(.066, .096, .096) * (sky * .8 + SUN_LIGHT * sunlit * .11);
  body = mix(body, aerated, saturate(churn) * .55);
  var c = mix(body, refl, fr) + sunGlint(n, V, variance) * SUN_LIGHT * sunlit;
  if (foam.cover > .003) {
    let wrapLight = saturate(dot(n, s) * .55 + .45);
    let back = pow(saturate(dot(-V, s)), 4.) * .5;
    let white = vec3f(.62, .65, .66) * (.58 + .55 * foam.tint);
    let lit = white * (sky * 1.1 + SUN_LIGHT * sunlit * (wrapLight + back) * .26);
    c = mix(c, lit, foam.cover * .96);
  }
  return c;
}

struct Ripple { n: vec3f, variance: f32, fold: f32 }
fn seaRipple(q: vec2f, dx: vec2f, dy: vec2f, amp: f32) -> Ripple {
  let a = textureSampleGrad(seaSlope, wrap, q / PATCHES.x, 0, dx / PATCHES.x, dy / PATCHES.x);
  let b = textureSampleGrad(seaSlope, wrap, q / PATCHES.y, 1, dx / PATCHES.y, dy / PATCHES.y);
  let c = textureSampleGrad(seaSlope, wrap, q / PATCHES.z, 2, dx / PATCHES.z, dy / PATCHES.z);
  let gust = .62 + .75 * textureSample(foamTex, wrap, q / 410.).b;
  let s = (a.xy + b.xy) * amp + c.xy * gust;
  let v = (max(a.z - dot(a.xy, a.xy), 0.) + max(b.z - dot(b.xy, b.xy), 0.)) * amp * amp + max(c.z - dot(c.xy, c.xy), 0.) * gust * gust;
  return Ripple(normalize(vec3f(-s.x, 1., -s.y)), v + .0006, (a.w + b.w) * amp + c.w * .25);
}

// ---- Open sea: a polar grid that follows the camera, dense near the lens and out to the horizon.
const RINGS = 620u;
const SPOKES = 560u;
fn polar(id: u32) -> vec3f {
  let ring = id / (SPOKES + 1u); let spoke = id % (SPOKES + 1u);
  let u = f32(ring) / f32(RINGS);
  let lift = max(abs(F.eye.y), 1.2);
  let r = lift * .12 * (exp(u * log(38000. / (lift * .12))) - .96);
  let a = F.grid.x + (f32(spoke) / f32(SPOKES) * 2. - 1.) * F.grid.y;
  return vec3f(F.eye.xz + vec2f(sin(a), cos(a)) * r, r);
}
@vertex fn seaVertex(@builtin(vertex_index) id: u32) -> Wet {
  let g = polar(id); let q = g.xy;
  let span = g.z * .018 + .02;
  let p = seaPoint(q, span);
  let e = max(span, .25);
  var n = vec3f(0., 1., 0.);
  if (F.shock.z > 0.) {
    let r = parted(q);
    if (r.w > 0. && r.x < 200.) {
      let px = seaPoint(q + vec2f(e, 0.), 40.).y - seaPoint(q, 40.).y; let pz = seaPoint(q + vec2f(0., e), 40.).y - seaPoint(q, 40.).y;
      n = normalize(vec3f(-px / e, 1., -pz / e));
    }
  }
  return Wet(project(p), p, q, n, vec3f(1., 0., 0.), vec4f(q, 0., 0.));
}

fn insideBarrel(q: vec2f) -> bool {
  if (F.flags.x < .5) { return false; }
  let c = tubeCentre(q.y);
  let d = q.x - c.x;
  return q.y > -13. && q.y < 78. && d > -12.5 && d < 21.;
}

fn surfaceColor(i: Wet, n: vec3f, rip: Ripple, amount: f32, thin: f32, churn: f32, mirror: vec4f) -> vec3f {
  let near = parted(i.q);
  let foam = foamSheet(select(i.q + vec2f(rip.n.x, rip.n.z) * .5, crestUV(near.yx), near.w > 0. && near.x < 70.), amount);
  let rough = normalize(n + vec3f(foam.h.x, 0., foam.h.y) * foam.cover * 1.5);
  return shadeWater(i.pos, rough, i.n, rip.variance + foam.cover * .2, foam, thin, churn, sunThrough(i.pos), mirror);
}

// Looking up through the surface: Snell's window inside total internal reflection.
fn fromBelow(P: vec3f, n: vec3f) -> vec3f {
  let I = normalize(P - F.eye.xyz);
  let down = -n;
  let t = refract(I, down, 1.333);
  let deep = vec3f(.010, .030, .036);
  let bed = mix(deep, vec3f(.020, .046, .048), saturate(.5 - reflect(I, down).y));
  if (dot(t, t) < .1) { return bed; }
  let f = .02 + .98 * pow(1. - saturate(dot(t, n)), 5.);
  let sky = envSky(vec3f(t.x, max(t.y, .01), t.z), .5) * 1.25 + SUN_LIGHT * 5. * pow(saturate(dot(t, F.sun.xyz)), 420.);
  return mix(sky * vec3f(.62, .86, .86), bed, f);
}

@fragment fn seaFragment(i: Wet) -> @location(0) vec4f {
  if (insideBarrel(i.q)) { discard; }
  let r = parted(i.q);
  if (r.w > 0. && r.x < 6.5) { discard; }
  let amp = swell(i.q);
  let rip = seaRipple(i.q, dpdx(i.q), dpdy(i.q), amp);
  let n = normalize(vec3f(rip.n.x + i.n.x, rip.n.y * i.n.y, rip.n.z + i.n.z));
  if (F.up.w > .5) { return vec4f(fromBelow(i.pos, n), 1.); }
  let big = textureSample(foamTex, wrap, i.q / 173.).b;
  var amount = smoothstep(-.10, -.62, rip.fold) * (.35 + .8 * big);
  let shore = headland(i.q);
  amount = max(amount, 1.05 * exp(-max(shore, 0.) / (4. + 3. * big)));
  amount = max(amount, .46 * exp(-max(shore, 0.) / 26.) * big * 1.5);
  if (r.w > 0.) { amount = max(amount, crestFoam(r.yx, r.w)); }
  let thin = saturate(min(i.pos.y, 4.) * .16 + .05) * smoothstep(0., .35, 1. - rip.n.y) * .8 * (1. - r.w * smoothstep(120., 40., r.x));
  return vec4f(surfaceColor(i, n, rip, amount, thin, amount * .35, vec4f(0.)), 1.);
}

// ---- Plunging barrel. Cross-section: trough, overturning face, falling lip, back slope.
const ALONG = 300u;
const ACROSS = 220u;
fn tubeCentre(z: f32) -> vec2f {
  let t = F.view.z;
  return vec2f(.9 + .030 * z + .30 * sin(z * .11 - t * .5), 0.);
}
fn tubeOpen(z: f32) -> f32 { return smoothstep(F.flags.y, F.flags.y + 18., z); }
fn barrelPoint(u: f32, z: f32) -> vec3f {
  let t = F.view.z;
  let c = tubeCentre(z).x;
  let open = tubeOpen(z);
  let tall = (1. - .55 * open) * smoothstep(-13., -7., z) * (1. - smoothstep(50., 76., z));
  let b = mix(3.35, 4.3, smoothstep(-4., 26., z)) * (1. + .035 * sin(z * .42 - t * 1.1)) * (.86 + .14 * F.view.w) * max(tall, .03);
  let a = b * 1.10;
  let cy = b * .985;
  let ragged = .22 * sin(z * .83 + t * 1.7) + .16 * sin(z * 2.1 - t * 2.3) + .10 * sin(z * 4.7 + t * 1.1);
  let lip = mix(PI * 1.26, PI * .30, open) + ragged * (1. - open) * .55;
  let curl = textureSampleLevel(surfLut, edge, vec3f(saturate(u / .62), saturate((z + 4.) / 40.), (floor(F.view.w * 7.) * 8. + 5.) / 64.), 0.).r - .5;
  var x = 0.; var y = 0.;
  if (u < .12) {
    let k = u / .12;
    x = mix(-13. , 0., k); y = mix(0., cy - b, k * k);
    return vec3f(c + x, y, z);
  }
  var phi = 0.; var grow = 0.;
  if (u < .62) { phi = mix(-PI * .5, lip, (u - .12) / .50); }
  else if (u < .88) {
    let k = (u - .62) / .26;
    phi = mix(lip, PI * .24, k);
    grow = mix(.05, 1.25, smoothstep(0., 1., pow(k, .8))) * b * .30;
  } else {
    let k = (u - .88) / .12;
    let root = vec2f(cos(PI * .24) * (a + 1.25 * b * .30), cy + sin(PI * .24) * (b + 1.25 * b * .30));
    return vec3f(c + mix(root.x, 21.5, k), root.y * pow(1. - k, 1.9) * (1. + .7 * k), z);
  }
  let swing = curl * .55 * smoothstep(0., 1.6, phi);
  let pulse = .055 * sin(z * 1.3 - t * 2.6 + phi * 1.7) + .03 * sin(z * 3.1 - t * 3.7 - phi * 2.9);
  let ra = a + grow + swing + pulse; let rb = b + grow + swing * .5 + pulse;
  if (phi <= PI) { x = cos(phi) * ra; y = cy + sin(phi) * rb; }
  else { let drop = phi - PI; x = -ra * (1. + .05 * drop + .10 * drop * drop); y = cy - drop * rb * 1.05; }
  return vec3f(c + x, y, z);
}
fn barrelArc(u: f32) -> f32 { return select(4.1 * (min(u, .62) - .12) / .5 * PI * 1.35 + max(u - .62, 0.) * 40., 13. * (u / .12 - 1.), u < .12); }
fn barrelSurface(u: f32, z: f32) -> vec3f {
  let p = barrelPoint(u, z);
  let sea = seaPoint(p.xz, .4);
  let seam = smoothstep(0., .05, u) * (1. - smoothstep(.955, 1., u)) * smoothstep(-13., -9., z) * (1. - smoothstep(66., 78., z));
  return mix(vec3f(p.x, sea.y, z), p + vec3f(0., (sea.y) * .6, 0.), seam);
}
@vertex fn barrelVertex(@builtin(vertex_index) id: u32) -> Wet {
  let u = f32(id % (ACROSS + 1u)) / f32(ACROSS);
  let z = mix(-13., 78., f32(id / (ACROSS + 1u)) / f32(ALONG));
  let p = barrelSurface(u, z);
  let du = barrelSurface(min(u + .003, 1.), z) - barrelSurface(max(u - .003, 0.), z);
  let dz = barrelSurface(u, z + .15) - barrelSurface(u, z - .15);
  let n = normalize(cross(dz, du));
  return Wet(project(p), p, p.xz, n, normalize(dz), vec4f(barrelArc(u), z, u, 1.));
}
@fragment fn barrelFragment(i: Wet) -> @location(0) vec4f {
  let V = normalize(F.eye.xyz - i.pos);
  var n = normalize(i.n);
  let facing = dot(n, V) > 0.;
  if (!facing) { n = -n; }
  let T = normalize(i.tangent - n * dot(i.tangent, n)); let B = cross(n, T);
  let t = F.view.z; let u = i.sheet.z;
  let face = smoothstep(.10, .24, u) * (1. - smoothstep(.90, .97, u));
  // Water climbs the face, so ripples are stretched along the draw and drift up it.
  let q = vec2f(i.sheet.y, i.sheet.x * mix(1., .55, smoothstep(.10, .40, u)) - t * 1.6);
  let dx = dpdx(q); let dy = dpdy(q);
  let wide = textureSampleGrad(seaSlope, wrap, q / 41., 1, dx / 41., dy / 41.);
  let small = textureSampleGrad(seaSlope, wrap, q / 9.1 + .3, 2, dx / 9.1, dy / 9.1);
  let tiny = textureSampleGrad(seaSlope, wrap, q / 3.1 + .7, 2, dx / 3.1, dy / 3.1);
  let s = wide.xy * .55 + small.xy * .62 + tiny.xy * .34;
  let variance = .0008 + .3 * max(small.z - dot(small.xy, small.xy), 0.) + .1 * max(tiny.z - dot(tiny.xy, tiny.xy), 0.);
  let bumped = normalize(n - T * s.x - B * s.y);
  if (F.up.w > .5) {
    let boil = foamSheet(i.q * .6, .62 * exp(-pow((i.pos.x - tubeCentre(i.pos.z).x + 4.) / 4.2, 2.)) + .22);
    let under = fromBelow(i.pos, normalize(vec3f(bumped.x, abs(bumped.y) + .05, bumped.z)));
    return vec4f(mix(under, vec3f(.13, .19, .20) * (.5 + boil.tint), boil.cover * .8), 1.);
  }
  let arc = saturate((u - .12) / .50);
  let level = F.view.w * 7.;
  let nn = textureSampleLevel(surfLut, edge, vec3f((.5 + arc * 31.) / 32., (.5 + saturate((i.pos.z + 4.) / 44.) * 15.) / 16., (floor(level) * 8. + .5 + 7. * saturate(dot(-V, F.sun.xyz) * .5 + .5)) / 64.), 0.).rgb;
  let streak = textureSample(foamTex, wrap, vec2f(i.sheet.y / 7.5, i.sheet.x / 52. - t * .05)).a;
  let lip = smoothstep(.50, .62, u) * (1. - smoothstep(.62, .72, u));
  let tip = exp(-pow((u - .62) / .014, 2.));
  let closed = 1. - tubeOpen(i.pos.z);
  let trough = 1. - smoothstep(.06, .15, u);
  var amount = .30 * nn.b * closed + .56 * tip + lip * (.10 + .42 * smoothstep(.45, .8, streak)) + .40 * smoothstep(.62, .85, streak) * face * (.35 + .65 * arc);
  let landing = exp(-pow((i.pos.x - tubeCentre(i.pos.z).x + 4.9) / 2.3, 2.)) * trough * closed;
  amount = max(amount, landing * 1.15);
  amount = max(amount, trough * .44 * closed);
  let foam = foamSheet(q, amount);
  let thickness = mix(1., .0, smoothstep(.34, .60, u));
  let veil = .35 + 1.25 * smoothstep(.25, .8, streak) * (.6 + .4 * saturate(1. - s.y * 2.));
  let thin = (1. - thickness) * (.4 + .9 * nn.g) * veil * (1. - smoothstep(.70, .88, u)) + .07 * face * veil;
  // The tube mirrors its own dark ceiling; only rays that leave through the mouth see the sky.
  let R = reflect(-V, bumped);
  let centre = vec3f(tubeCentre(i.pos.z).x, 3.5, i.pos.z);
  let rel = (i.pos - centre).xy; let rd = R.xy;
  let aa = max(dot(rd, rd), 1e-4); let bb = dot(rel, rd);
  let exit = i.pos.z + R.z * (-bb + sqrt(max(bb * bb + aa * (14. - dot(rel, rel)), 0.))) / aa;
  let inner = step(u, .62) * step(.03, u);
  let trapped = inner * (1. - smoothstep(F.flags.y - 2., F.flags.y + 20., exit)) * step(0., R.z + .35);
  let mirror = vec4f(mix(vec3f(.030, .044, .050), vec3f(.15, .19, .18), smoothstep(F.flags.y - 18., F.flags.y + 14., exit)), trapped * .88);
  let sun = sunThrough(i.pos) * mix(1., .55 + .45 * smoothstep(F.flags.y - 14., F.flags.y + 12., i.pos.z), inner);
  let c = shadeWater(i.pos, normalize(bumped + (T * foam.h.x + B * foam.h.y) * foam.cover), n, variance + foam.cover * .2, foam, thin, amount * .5 + streak * .10 * face, sun, mirror);
  return vec4f(c, 1.);
}

// Foam is torn off the back slope, drawn over the crest and down the face in one continuous sheet.
// uv: metres along the wall, metres outward from the crest (negative down the face).
fn crestFoam(uv: vec2f, power: f32) -> f32 {
  let torn = textureSample(foamTex, wrap, vec2f(uv.x, uv.y * .45 + F.view.z * 2.) / 61.).b;
  let big = textureSample(foamTex, wrap, uv / 173.).b;
  return power * (.16 + .80 * torn) * exp(-max(uv.y - 2., 0.) / (5. + 24. * big * torn));
}
fn crestUV(uv: vec2f) -> vec2f { return vec2f(uv.x, uv.y + F.view.z * 5.) * .30; }

// ---- Walls of the parted sea.
const WALL_LENGTH = 520u;
const WALL_RISE = 110u;
fn wallPoint(k: f32, v: f32, side: f32) -> vec3f {
  let roar = F.shock.y > .5;
  let d = punchDir(); let sideDir = punchSide();
  var origin: vec2f; var outward: vec2f; var s = 0.; var a = 0.; var metre = 0.;
  if (roar) {
    let ang = k * PI * side;
    let radial = d * cos(ang) + sideDir * sin(ang);
    origin = F.hero.xz + radial * F.shock.x; outward = radial; s = F.shock.x; a = dot(radial * F.shock.x, sideDir);
    metre = ang * F.shock.x;
  } else {
    s = -24. + 30. * (exp(k * log(1. + (F.shock.x + 24.) / 30.)) - 1.);
    a = side * trenchWidth(s);
    origin = F.hero.xz + d * s + sideDir * a; outward = sideDir * side; metre = s;
  }
  let power = select(trenchPower(s), F.shock.z, roar);
  if (v < .22) { return seaPoint(origin + outward * mix(9., 0., v / .22), 2.); }
  let w = (v - .22) / .78;
  let crest = seaPoint(origin, 2.);
  let foot = seabed(origin) - 1.5;
  let height = crest.y - foot;
  let t = F.view.z;
  let g = vec3f(metre * .062, w * height * .055 + t * .45, select(side * 7., 0., roar));
  let bulge = (smoothNoise(g) - .5) * 11. + (smoothNoise(g * 2.7 + 3.) - .5) * 5.2 + (smoothNoise(g * 6.1 + 9.) - .5) * 2.3;
  let curl = -(2.4 + 6.5 * smoothNoise(vec3f(metre * .05, 2., t * .3))) * sin(saturate(w * 4.6) * PI);
  let hollow = 6.5 * sin(saturate((w - .12) / .8) * PI) - 8. * smoothstep(.74, 1., w);
  let push = (curl + hollow + bulge * smoothstep(0., .08, w)) * power;
  let y = mix(crest.y, foot, pow(w, 1.12)) + 2.6 * sin(saturate(w * 8.) * PI) * power;
  let p = origin + outward * push;
  return vec3f(p.x, y, p.y);
}
@vertex fn wallVertex(@builtin(vertex_index) id: u32, @builtin(instance_index) which: u32) -> Wet {
  let v = f32(id % (WALL_RISE + 1u)) / f32(WALL_RISE);
  let k = f32(id / (WALL_RISE + 1u)) / f32(WALL_LENGTH);
  let side = select(-1., 1., which == 1u);
  let p = wallPoint(k, v, side);
  let dk = wallPoint(min(k + .0015, 1.), v, side) - wallPoint(max(k - .0015, 0.), v, side);
  let dv = wallPoint(k, min(v + .008, 1.), side) - wallPoint(k, max(v - .008, 0.), side);
  let n = normalize(cross(dk, dv)) * side;
  let rel = p.xz - F.hero.xz;
  let along = select(dot(rel, punchDir()), k * side * PI * F.shock.x, F.shock.y > .5);
  let arc = select(-(v - .22) / .78 * 66., mix(9., 0., v / .22), v < .22);
  return Wet(project(p), p, p.xz, n, normalize(dk), vec4f(along, arc, v, 2.));
}
@fragment fn wallFragment(i: Wet) -> @location(0) vec4f {
  let V = normalize(F.eye.xyz - i.pos);
  var n = normalize(i.n);
  if (dot(n, V) < 0.) { n = -n; }
  let T = normalize(i.tangent - n * dot(i.tangent, n)); let B = normalize(cross(n, T));
  let t = F.view.z; let v = i.sheet.z;
  let q = vec2f(i.sheet.x, i.sheet.y * .6 + t * 4.5);
  let dx = dpdx(q); let dy = dpdy(q);
  let a = textureSampleGrad(seaSlope, wrap, q / 47., 1, dx / 47., dy / 47.);
  let b = textureSampleGrad(seaSlope, wrap, q / 11.3, 2, dx / 11.3, dy / 11.3);
  let s = a.xy * .95 + b.xy * 1.0;
  let variance = .004 + .5 * max(a.z - dot(a.xy, a.xy), 0.) + max(b.z - dot(b.xy, b.xy), 0.);
  let bumped = normalize(n - T * s.x - B * s.y);
  let fall = textureSample(foamTex, wrap, vec2f(i.sheet.x / 23., (i.sheet.y + t * 9.) / 150.)).a;
  let fallFine = textureSample(foamTex, wrap, vec2f(i.sheet.x / 7.1, (i.sheet.y + t * 12.) / 61.)).a;
  let big = textureSample(foamTex, wrap, vec2f(i.sheet.x, i.sheet.y + t * 4.) / 88.).b;
  let w = saturate((v - .22) / .78);
  let crest = 1. - smoothstep(.02, .20, w);
  let foot = smoothstep(.80, 1., w);
  let veins = smoothstep(.50, .78, fall * .62 + fallFine * .48);
  let lace = textureSample(foamTex, wrap, vec2f(i.sheet.x, (i.sheet.y + t * 5.) * .3) / 31.).a;
  let falling = saturate(foot * (.34 + .3 * big) + veins * (.42 + .30 * big) * (1. - .35 * w) + .05 * big);
  let amount = max(falling * smoothstep(0., .10, w), crestFoam(i.sheet.xy, 1.) * crest);
  let foam = foamSheet(crestUV(i.sheet.xy * vec2f(1., .7)), amount);
  let thin = (1. - smoothstep(.0, .22, w)) * smoothstep(.20, .30, v) * (.20 + .55 * lace);
  let R = reflect(-V, bumped);
  let low = saturate(w * 1.3);
  let mirror = vec4f(.020, .028, .030, saturate(low * .8 - R.y * .7));
  let sun = sunThrough(i.pos) * mix(1., .28, smoothstep(.1, .75, w));
  var c = shadeWater(i.pos, normalize(bumped + (T * foam.h.x + B * foam.h.y) * foam.cover * 1.4), n, variance + foam.cover * .2, foam, thin, amount * .55 + .08, sun, mirror);
  c *= mix(1., .46, smoothstep(.18, .7, w));
  let churn = pow(foot, 1.6) * (.35 + .75 * big) * (.75 + .5 * lace);
  c = mix(c, vec3f(.40, .43, .44) * (ambient(vec3f(0., 1., 0.)) * .9 + SUN_LIGHT * sun * .12), saturate(churn));
  return vec4f(c, 1.);
}

// ---- Seabed: lit by caustics in Act 1, exposed and streaming in Act 4.
const BED_RINGS = 420u;
fn bedGrid(id: u32) -> vec3f {
  let ring = id / (SPOKES + 1u); let spoke = id % (SPOKES + 1u);
  let u = f32(ring) / f32(BED_RINGS);
  let r = .8 * (exp(u * log(9000. / .8)) - .9);
  let a = F.grid.x + (f32(spoke) / f32(SPOKES) * 2. - 1.) * F.grid.y;
  return vec3f(F.eye.xz + vec2f(sin(a), cos(a)) * r, r);
}
@vertex fn bedVertex(@builtin(vertex_index) id: u32) -> Wet {
  let g = bedGrid(id); let e = max(.12, g.z * .016);
  let h = seabed(g.xy);
  let n = normalize(vec3f(h - seabed(g.xy + vec2f(e, 0.)), e, h - seabed(g.xy + vec2f(0., e))));
  let p = vec3f(g.x, h, g.y);
  return Wet(project(p), p, g.xy, n, vec3f(1., 0., 0.), vec4f(g.xy, 0., 3.));
}
@fragment fn bedFragment(i: Wet) -> @location(0) vec4f {
  let r = parted(i.q);
  if (F.up.w < .5 && (r.w <= 0. || r.x > 4.)) { discard; return vec4f(0.); }
  let V = normalize(F.eye.xyz - i.pos);
  let uv = i.q / 3.7;
  let fineH = textureSample(rockTex, wrap, uv); let wideH = textureSample(rockTex, wrap, i.q / 21.);
  let sand = smoothstep(.50, .66, textureSample(foamTex, wrap, i.q / 61.).b + .25 * (i.n.y - .9));
  let calm = 1. - smoothstep(20., 160., distance(i.pos, F.eye.xyz));
  let g = ((fineH.yz - .5) * mix(1.0, .25, sand) + (wideH.yz - .5) * .6) * calm;
  let dune = sin(i.q.x * 5.3 + sin(i.q.y * 1.1) * 1.9 + i.q.y * 2.1);
  var n = normalize(i.n - vec3f(g.x + dune * .10 * sand, 0., g.y));
  let stone = mix(vec3f(.018, .021, .022), vec3f(.062, .060, .054), fineH.a * .7 + wideH.a * .3);
  let grit = mix(vec3f(.095, .088, .070), vec3f(.16, .145, .112), fineH.a);
  var albedo = mix(stone, grit, sand);
  albedo = mix(albedo, vec3f(.022, .030, .012), smoothstep(.56, .8, textureSample(foamTex, wrap, i.q / 9.).b) * (1. - sand) * .7);
  albedo *= .45 + .75 * smoothstep(.15, .6, fineH.r);
  if (F.up.w > .5) {
    let dim = exp(i.pos.y * vec3f(.30, .085, .070));
    let light = causticLight(i.pos, .4) * SUN_LIGHT * dim * (.22 + saturate(dot(n, normalize(vec3f(F.sun.x, .9, F.sun.z)))));
    return vec4f(albedo * (light * .27 + vec3f(.085, .15, .18) * dim), 1.);
  }
  albedo = mix(albedo, stone * .62 * (.45 + .75 * smoothstep(.15, .6, fineH.r)), .86);
  let pool = smoothstep(.57, .47, wideH.r + (i.pos.y - seabed(i.q)) * .2) * smoothstep(.22, .5, textureSample(foamTex, wrap, i.q / 33.).b);
  n = normalize(mix(n, vec3f(0., 1., 0.), pool * .93));
  let sun = sunThrough(i.pos) * .9;
  let rough = mix(mix(.62, .46, calm), .12, pool);
  let sky = ambient(n);
  let R = reflect(-V, n);
  let fr = .03 + .97 * pow(1. - saturate(dot(n, V)), 5.) * pow(1. - rough, 1.6);
  var c = albedo * mix(.50, .22, pool) * (sky * .8 + SUN_LIGHT * sun * saturate(dot(n, F.sun.xyz)) * .32);
  c += envSky(vec3f(R.x, abs(R.y) + .05, R.z), mix(3.4, .8, pool)) * fr * mix(.05, .42, pool);
  c += ggx(n, V, F.sun.xyz, rough, vec3f(.03)) * SUN_LIGHT * sun * mix(.05, .4, pool);
  let wash = .80 * smoothstep(select(-9., -22., F.shock.y > .5), 2., r.x) + .26 * smoothstep(.55, .85, textureSample(foamTex, wrap, (i.q + punchDir() * F.view.z * 1.6) / 47.).b);
  let foam = foamSheet(i.q + punchDir() * F.view.z * 1.2, wash);
  c = mix(c, vec3f(.55, .58, .59) * (.6 + .5 * foam.tint) * (sky * .9 + SUN_LIGHT * sun * .14), foam.cover * .92);
  return vec4f(c, 1.);
}

// ---- Caustics: a photon sheet refracted through the live surface and added up on the seabed.
struct Photon { @builtin(position) clip: vec4f, @location(0) origin: vec2f, @location(1) @interpolate(flat) band: u32 }
@vertex fn photonVertex(@builtin(vertex_index) id: u32, @builtin(instance_index) band: u32) -> Photon {
  let g = vec2f(vec2u(id % 301u, id / 301u)) / 300. * 1.3 - .15;
  let s = textureSampleLevel(seaSlope, wrap, g, 2, 0.6).xy;
  let bend = (array<f32, 3>(1.30, 1.36, 1.43))[band] * .25;
  let to = g - s * bend * 5.2 / 13.;
  return Photon(vec4f(to.x * 2. - 1., 1. - to.y * 2., 0., 1.), g, band);
}
@fragment fn photonFragment(i: Photon) -> @location(0) vec4f {
  let a = dpdx(i.origin) * 512.; let b = dpdy(i.origin) * 512.;
  let e = min(abs(a.x * b.y - a.y * b.x), 14.);
  return vec4f(vec3f(f32(i.band == 0u), f32(i.band == 1u), f32(i.band == 2u)) * e, 1.);
}
