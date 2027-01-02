// Dark plate harness and a cloth cloak, both driven every frame by the capsules warrior.wasm writes.
struct Proxy { @builtin(position) clip: vec4f, @location(0) ray: vec3f }
@vertex fn heroVertex(@builtin(vertex_index) i: u32) -> Proxy {
  let c = F.hero.xyz + vec3f(0., 1., 0.); let v = c - F.eye.xyz;
  let z = max(dot(v, F.fwd.xyz) - 1.35, NEAR * 2.);
  let corner = vec2f(f32(i & 1u), f32(i >> 1u)) * 2. - 1.;
  let middle = F.eye.xyz + v * (z / max(dot(v, F.fwd.xyz), .2));
  let p = middle + (F.right.xyz * corner.x + F.up.xyz * corner.y) * 1.42;
  return Proxy(project(p), p - F.eye.xyz);
}
fn toLocal(v: vec3f) -> vec3f {
  let c = cos(F.hero.w); let s = sin(F.hero.w);
  return vec3f(v.x * c - v.z * s, v.y, v.x * s + v.z * c);
}
fn toWorld(v: vec3f) -> vec3f {
  let c = cos(F.hero.w); let s = sin(F.hero.w);
  return vec3f(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}
// Overlapping plates: the radius swells toward each lower lip, then steps back in.
fn limb(p: vec3f, i: u32, plates: f32, lip: f32, grow: f32) -> f32 {
  let a = caps[i * 3u]; let b = caps[i * 3u + 1u];
  let ba = b.xyz - a.xyz; let pa = p - a.xyz;
  let h = saturate(dot(pa, ba) / max(dot(ba, ba), 1e-5));
  return length(pa - ba * h) - mix(a.w, b.w, h) * grow - lip * lame(h * plates) * step(.001, h) * step(h, .999);
}
fn lame(x: f32) -> f32 { let s = fract(x); return s * smoothstep(1., .82, s); }
fn roundBox(p: vec3f, b: vec3f, r: f32) -> f32 {
  let q = abs(p) - b + r; return length(max(q, vec3f(0.))) + min(max(q.x, max(q.y, q.z)), 0.) - r;
}
struct Rig { r: vec3f, u: vec3f, f: vec3f }
fn torsoFrame() -> Rig {
  let r = normalize(caps[4].xyz - caps[3].xyz); let u = normalize(caps[1].xyz - caps[0].xyz);
  return Rig(r, u, cross(r, u));
}
// Marks the parts a ray can touch, so each step evaluates a handful of them instead of all nineteen.
struct Reach { parts: u32, near: f32 }
fn reachable(o: vec3f, d: vec3f, g: Rig) -> Reach {
  var out = Reach(0u, 99.);
  for (var i = 0u; i < 19u; i++) {
    var a = caps[i * 3u]; var b = caps[i * 3u + 1u];
    var pad = max(a.w, b.w) * 1.1 + .034;
    switch i {
      case 0u: { pad = .285; }
      case 1u: { continue; }
      case 2u: { a = vec4f(a.xyz - g.u * .22, 0.); pad = .225; }
      case 4u: { pad = .20; }
      case 6u: { pad = .215; }
      case 13u, 16u: { pad = .175; }
      case 15u, 18u: { a = vec4f(mix(b.xyz, caps[(i - 1u) * 3u].xyz, .45), 0.); pad = .105; }
      default: {}
    }
    let ba = b.xyz - a.xyz; let oa = o - a.xyz;
    let baba = dot(ba, ba); let bd = dot(ba, d); let baoa = dot(ba, oa); let od = dot(oa, d);
    let h = saturate((baoa - od * bd) / max(baba - bd * bd, 1e-5));
    let t = h * bd - od; let gap = oa + d * t - ba * h;
    if (dot(gap, gap) < pad * pad) { out.parts |= 1u << i; out.near = min(out.near, t - pad - sqrt(baba) * .5); }
  }
  return out;
}
// A closed mailed hand: knuckle ridge, finger grooves and a flared cuff around the wrist.
fn gauntlet(p: vec3f, i: u32) -> f32 {
  let hand = caps[i * 3u + 1u].xyz; let axis = normalize(hand - caps[(i - 1u) * 3u].xyz);
  let side = normalize(cross(axis, vec3f(.12, 1., .09))); let back = cross(side, axis);
  let v = p - hand; let q = vec3f(dot(v, side), dot(v, back), dot(v, axis));
  let groove = .007 * smoothstep(.30, .5, abs(fract(q.x * 38. + .5) - .5)) * smoothstep(-.03, .02, q.z);
  let fist = roundBox(q - vec3f(0., -.006 * cos(q.z * 30.), .004), vec3f(.055, .044, .056), .024) + groove;
  let cuff = max(abs(length(q.xy) - .050 - .16 * clamp(-q.z - .05, 0., .12)) - .006, abs(q.z + .105) - .055);
  return min(fist, cuff) * .85;
}
fn has(parts: u32, i: u32) -> bool { return (parts & (1u << i)) != 0u; }
fn armour(p: vec3f, parts: u32, g: Rig) -> vec2f {
  let r = g.r; let u = g.u; let f = g.f;
  var plate = 1.;
  if (has(parts, 0u)) {
    let v = p - (caps[1].xyz - u * .03);
    let q = vec3f(dot(v, r), dot(v, u), dot(v, f));
    let taper = 1. + clamp(q.y, -.25, .2) * .75;
    plate = roundBox(vec3f(q.x / taper, q.y, q.z - .012 * cos(q.x * 9.)), vec3f(.172, .185, .118), .085) * .86;
    plate += .008 * smoothstep(.014, .0, abs(q.x)) + .007 * smoothstep(.010, 0., abs(q.y + .03 + abs(q.x) * .35));
    plate = min(plate, limb(p, 0u, 5., .016, .86));
  }
  if (has(parts, 2u)) {
    let skirt = p - caps[0].xyz; let low = dot(skirt, -u);
    let around = atan2(dot(skirt, r), dot(skirt, f));
    let flare = length(skirt + u * clamp(low, -.02, .23)) - (.132 + .30 * clamp(low, 0., .23)) + .010 * smoothstep(.93, 1., abs(fract(around * 1.2732) * 2. - 1.));
    plate = min(plate, max(flare, low - .24) * .8);
  }
  for (var i = 0u; i < 2u; i++) {
    let j = 13u + i * 3u; let out = select(-1., 1., i == 1u);
    if (has(parts, j)) {
      let s = p - caps[j * 3u].xyz - r * out * .018;
      let k = vec3f(dot(s, r) * out, dot(s, u), dot(s, f));
      let dome = length(k * vec3f(.86, 1.08, .90)) - .132 - .014 * lame((k.x - k.y * .8) * 11. + .2);
      plate = min(plate, max(dome, -k.y - .075) * .8);
      plate = min(plate, limb(p, j, 3., .012, .82));
    }
    if (has(parts, j + 1u)) { plate = min(plate, min(limb(p, j + 1u, 3., .013, .98), length(p - caps[j * 3u + 1u].xyz) - .070)); }
    let l = 7u + i * 3u;
    if (has(parts, l)) { plate = min(plate, min(limb(p, l, 3., .014, .98), length(p - caps[l * 3u + 1u].xyz) - .088)); }
    if (has(parts, l + 1u)) { plate = min(plate, limb(p, l + 1u, 2., .016, 1.)); }
    if (has(parts, l + 2u)) { plate = min(plate, limb(p, l + 2u, 3., .007, 1.)); }
  }
  if (has(parts, 15u)) { plate = min(plate, gauntlet(p, 15u)); }
  if (has(parts, 4u)) {
    let head = p - caps[12].xyz - vec3f(0., .03, 0.);
    let hq = vec3f(dot(head, r), head.y, dot(head, f));
    var helm = (length(hq / vec3f(.104, .138, .128)) - 1.) * .104;
    helm -= .010 * smoothstep(.016, 0., abs(hq.x)) * smoothstep(-.04, .08, hq.y);
    helm = max(helm, -roundBox(hq - vec3f(0., .012, .13), vec3f(.075, .010, .05), .006));
    let nape = clamp(-hq.y, .01, .125);
    helm = min(helm, max(abs(length(hq.xz * vec2f(1., .88) + vec2f(0., .010)) - .092 - nape * .10) - .006, abs(hq.y + .058) - .050) * .8);
    let comb = vec2f(hq.y * .95 + .01, hq.z * .92 + .012);
    helm = min(helm, max(length(comb) - .158 - .020 * smoothstep(.05, -.12, hq.z), max(abs(hq.x) - .007, -hq.y - .01)) * .8);
    plate = min(plate, helm);
  }
  var best = vec2f(plate, 1.);
  if (has(parts, 6u)) {
    let n = p - caps[10].xyz - u * .030; let ring = vec3f(dot(n, r), dot(n, u), dot(n, f));
    let turn = atan2(ring.x, ring.z);
    let cowl = length(vec2f(length(ring.xz * vec2f(.86, 1.)) - .112, ring.y * .85 + .018 * sin(turn * 2. + 1.))) - .046 - .009 * sin(turn * 5. + ring.y * 60.);
    if (cowl * .8 < best.x) { best = vec2f(cowl * .8, 3.); }
  }
  if (has(parts, 18u)) {
    let fist = gauntlet(p, 18u);
    if (fist < best.x) { best = vec2f(fist, 2.); }
  }
  return best;
}
fn steel(n: vec3f, V: vec3f, P: vec3f, albedo: vec3f, f0: vec3f, rough: f32, occl: f32, sun: f32) -> vec3f {
  let nv = saturate(dot(n, V)); let R = reflect(-V, n);
  let fr = f0 + (1. - f0) * pow(1. - nv, 5.) * (1. - rough * .6);
  var c = albedo * (ambient(n) * occl + SUN_LIGHT * sun * saturate(dot(n, F.sun.xyz)) * .32);
  c += mix(vec3f(.03, .034, .036), envSky(vec3f(R.x, max(R.y, .02), R.z), 1.5 + rough * 4.5), smoothstep(-.45, .2, R.y)) * fr * occl;
  c += ggx(n, V, F.sun.xyz, rough, f0) * SUN_LIGHT * sun * 1.2;
  let back = pow(saturate(dot(-V, F.sun.xyz) * .5 + .5), 2.);
  c += SUN_LIGHT * pow(1. - nv, 4.) * back * saturate(dot(n, F.sun.xyz) * 1.4 + .32) * sun * .22;
  let burst = F.sun.w * .07 + F.shock.z * exp(-F.shock.w * 3.4) * .22;
  let to = F.hero.xyz + vec3f(punchDir().x * .9, 1.3, punchDir().y * .9) - P;
  return c + (albedo + fr * .3) * vec3f(1.5, 1.9, 2.3) * burst * saturate(dot(n, normalize(to)) + .15) / (.4 + dot(to, to)) * occl;
}
struct Solid { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 }
@fragment fn heroFragment(i: Proxy) -> Solid {
  let rd = normalize(i.ray); let ro = F.eye.xyz - F.hero.xyz;
  let o = toLocal(ro); let d = toLocal(rd);
  let g = torsoFrame(); let reach = reachable(o, d, g);
  let miss = Solid(vec4f(0.), 0.); // discard alone only demotes the ray; returning is what stops the march
  if (reach.parts == 0u) { discard; return miss; }
  var t = max(reach.near, .05); let end = length(o - vec3f(0., 1., 0.)) + 1.45; var hit = vec2f(1., -1.);
  for (var k = 0; k < 44; k++) {
    hit = armour(o + d * t, reach.parts, g);
    if (hit.x < .0009 * (1. + t * .25)) { break; }
    t += hit.x * .9;
    if (t > end) { discard; return miss; }
  }
  if (hit.x > .02) { discard; return miss; }
  let p = o + d * t; let e = vec2f(.0022, -.0022);
  let ln = normalize(e.xyy * armour(p + e.xyy, reach.parts, g).x + e.yyx * armour(p + e.yyx, reach.parts, g).x + e.yxy * armour(p + e.yxy, reach.parts, g).x + e.xxx * armour(p + e.xxx, reach.parts, g).x);
  let P = F.hero.xyz + toWorld(p); let V = -rd;
  let worn = textureSampleLevel(rockTex, wrap, p.xy * .9 + p.z * .7, 1.);
  let n = normalize(toWorld(ln) + toWorld(vec3f(worn.yz - .5, 0.)) * .22);
  let occl = saturate(.35 + armour(p + ln * .05, reach.parts, g).x / .05 * .65) * saturate(.5 + p.y * .9);
  var lit = 1.; var ls = .03; let sl = toLocal(F.sun.xyz);
  let block = reachable(p + ln * .03, sl, g).parts;
  for (var k = 0; k < 8 && block != 0u; k++) { let w = armour(p + ln * .012 + sl * ls, block, g).x; lit = min(lit, saturate(w * 1.7 / ls + .05)); ls += clamp(w, .035, .2); }
  let sun = max(sunThrough(P), .45) * lit;
  var col: vec3f;
  if (hit.y > 2.5) {
    col = steel(n, V, P, vec3f(.062, .0075, .0080), vec3f(.03), .78, occl, sun);
  } else if (hit.y > 1.5) {
    col = steel(n, V, P, vec3f(.030), vec3f(.30, .31, .33), .36, occl, sun) + vec3f(2.2, 2.8, 3.3) * (F.sun.w * .030 * smoothstep(.10, .0, length(p - caps[55].xyz) - .05) + F.shock.z * exp(-F.shock.w * 2.6) * 2.2);
  } else if (hit.y > .5) {
    let bare = smoothstep(.56, .78, worn.a);
    col = steel(n, V, P, vec3f(.024, .025, .028), mix(vec3f(.17, .175, .19), vec3f(.36, .35, .34), bare), mix(.50, .33, bare), occl, sun);
  } else { col = steel(n, V, P, vec3f(.020, .018, .017), vec3f(.04), .62, occl, sun); }
  return Solid(vec4f(col, 1.), NEAR / (t * dot(rd, F.fwd.xyz)));
}

struct Cloth { @builtin(position) clip: vec4f, @location(0) pos: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f }
fn strand(s: i32, k: i32) -> vec3f {
  let base = 19u + u32(clamp(s, 0, 4)) * 4u;
  if (k <= 0) { return caps[base * 3u].xyz; }
  return caps[(base + u32(min(k, 4) - 1)) * 3u + 1u].xyz;
}
fn spline(a: vec3f, b: vec3f, c: vec3f, d: vec3f, t: f32) -> vec3f {
  return .5 * (2. * b + (c - a) * t + (2. * a - 5. * b + 4. * c - d) * t * t + (3. * b - a - 3. * c + d) * t * t * t);
}
fn cloak(s: f32, u: f32) -> vec3f {
  let x = s * 4.; let i = min(i32(x), 3); let y = u * 4.; let j = min(i32(y), 3);
  var row: array<vec3f, 4>;
  for (var k = 0; k < 4; k++) {
    let c = clamp(i + k - 1, 0, 4);
    row[k] = spline(strand(c, max(j - 1, 0)), strand(c, j), strand(c, j + 1), strand(c, min(j + 2, 4)), y - f32(j));
  }
  var p = spline(row[0], row[1], row[2], row[3], x - f32(i));
  let root = spline(strand(max(i - 1, 0), 0), strand(i, 0), strand(i + 1, 0), strand(min(i + 2, 4), 0), x - f32(i));
  let r = normalize(caps[4].xyz - caps[3].xyz);
  let t = F.view.z; let across = s - .5;
  p = root + (p - root) * vec3f(1.18, 1.95, 1.75) + r * across * (.16 + .58 * u) + vec3f(0., -.20 * u, -.05 * u);
  let front = normalize(vec3f(-r.z, 0., r.x));
  let yoke = pow(1. - u, 9.);
  p += vec3f(0., .155 - .22 * across * across, 0.) * yoke + front * yoke * (.10 + .10 * abs(across));
  let pleat = s * 23. + u * 3.2 * sin(s * 5. + 1.) + sin(t * 1.9 + u * 3.) * .8;
  let fold = .075 * sin(pleat) * (1. - .35 * u) + .034 * sin(s * 47. - u * 6. + t * 3.1) + .020 * sin(s * 83. + u * 11. - t * 4.) * u + .075 * sin(u * 6.5 - t * 7.4 + s * 3.4) * u;
  p -= front * (fold * smoothstep(0., .35, u) + .105 * (1. - u) * (1. - yoke));
  p.y = max(p.y, .03 + .02 * sin(s * 31.));
  return p;
}
@vertex fn cloakVertex(@builtin(vertex_index) id: u32) -> Cloth {
  let uv = vec2f(vec2u(id % 73u, id / 73u)) / vec2f(72., 56.);
  let p = cloak(uv.x, uv.y); let e = .006;
  let n = cross(cloak(min(uv.x + e, 1.), uv.y) - cloak(max(uv.x - e, 0.), uv.y), cloak(uv.x, min(uv.y + e, 1.)) - cloak(uv.x, max(uv.y - e, 0.)));
  let P = F.hero.xyz + toWorld(p);
  return Cloth(project(P), P, toWorld(normalize(n + vec3f(1e-6))), uv);
}
@fragment fn cloakFragment(i: Cloth) -> @location(0) vec4f {
  let torn = textureSample(foamTex, wrap, i.uv * vec2f(1.1, .34)).a;
  let frayed = textureSample(foamTex, wrap, i.uv * vec2f(3.1, .8) + .3).b;
  if (i.uv.y > 1.02 - .17 * torn - .05 * frayed || min(i.uv.x, 1. - i.uv.x) < .018 * frayed) { discard; }
  let V = normalize(F.eye.xyz - i.pos); var n = normalize(i.n);
  if (dot(n, V) < 0.) { n = -n; }
  let weave = textureSample(rockTex, wrap, i.uv * vec2f(2.6, 3.6));
  n = normalize(n + F.right.xyz * (weave.y - .5) * .30 + F.up.xyz * (weave.z - .5) * .30);
  let dirt = smoothstep(.45, 1., i.uv.y + (weave.a - .5) * .5);
  let dye = mix(vec3f(.050, .0062, .0066), vec3f(.018, .0095, .0090), dirt * .85) * (.70 + .55 * weave.a);
  let sun = max(sunThrough(i.pos), .45);
  let s = F.sun.xyz;
  let nv = saturate(dot(n, V));
  let sheen = pow(1. - nv, 3.) * .10;
  let cavity = .45 + .55 * smoothstep(-.9, .7, sin(i.uv.x * 23. + i.uv.y * 3.2 * sin(i.uv.x * 5. + 1.) + sin(F.view.z * 1.9 + i.uv.y * 3.) * .8) * select(1., -1., dot(i.n, V) < 0.));
  var c = dye * cavity * (ambient(n) * 1.05 + SUN_LIGHT * sun * (saturate(dot(n, s)) * .30 + saturate(dot(-n, s)) * .13));
  c += (dye * 1.5 + .015) * SUN_LIGHT * sheen * sun * saturate(dot(-V, s) * .5 + .5);
  c += envSky(vec3f(n.x, abs(n.y) + .2, n.z), 5.) * (.018 + sheen * .2);
  return vec4f(c, 1.);
}
