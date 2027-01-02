// Sculpted Martial Arts Character (19-joint LBS skinned mesh from Blender 5.3.0 driven by Blood warrior.wasm)
// + Anchored Dynamic Billowing Crimson Cloak (72x56 Catmull-Rom cloth mesh).

fn toWorld(v: vec3f) -> vec3f {
  let c = cos(F.hero.w); let s = sin(F.hero.w);
  return vec3f(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}

fn mulJointPos(j: u32, p: vec3f) -> vec3f {
  let b = j * 3u;
  let r0 = caps[b];
  let r1 = caps[b + 1u];
  let r2 = caps[b + 2u];
  return vec3f(dot(r0.xyz, p) + r0.w, dot(r1.xyz, p) + r1.w, dot(r2.xyz, p) + r2.w);
}

fn mulJointNrm(j: u32, n: vec3f) -> vec3f {
  let b = j * 3u;
  let r0 = caps[b];
  let r1 = caps[b + 1u];
  let r2 = caps[b + 2u];
  return vec3f(dot(r0.xyz, n), dot(r1.xyz, n), dot(r2.xyz, n));
}

struct HeroIn {
  @location(0) pos: vec3f,
  @location(1) nrm: vec3f,
  @location(2) joints: vec4u,
  @location(3) weights: vec4f,
  @location(4) uvMat: vec4f, // u, v, mat_id / 255, ao
}

struct HeroOut {
  @builtin(position) clip: vec4f,
  @location(0) pos: vec3f,
  @location(1) nrm: vec3f,
  @location(2) uvMat: vec4f,
  @location(3) localPos: vec3f,
}

@vertex fn heroVertex(v: HeroIn) -> HeroOut {
  let w = v.weights;
  let wsum = max(w.x + w.y + w.z + w.w, 1e-4);
  let wn = w / wsum;

  let lp = mulJointPos(v.joints.x, v.pos) * wn.x
         + mulJointPos(v.joints.y, v.pos) * wn.y
         + mulJointPos(v.joints.z, v.pos) * wn.z
         + mulJointPos(v.joints.w, v.pos) * wn.w;
  let ln = normalize(
           mulJointNrm(v.joints.x, v.nrm) * wn.x
         + mulJointNrm(v.joints.y, v.nrm) * wn.y
         + mulJointNrm(v.joints.z, v.nrm) * wn.z
         + mulJointNrm(v.joints.w, v.nrm) * wn.w + vec3f(1e-6));

  let P = F.hero.xyz + toWorld(lp);
  let N = normalize(toWorld(ln));
  return HeroOut(project(P), P, N, v.uvMat, lp);
}

fn shadeHero(n: vec3f, V: vec3f, P: vec3f, albedo: vec3f, f0: vec3f, rough: f32, occl: f32, sun: f32) -> vec3f {
  let nv = saturate(dot(n, V));
  let R = reflect(-V, n);
  let fr = f0 + (1. - f0) * pow(1. - nv, 5.) * (1. - rough * .6);
  var c = albedo * (ambient(n) * occl + SUN_LIGHT * sun * saturate(dot(n, F.sun.xyz)) * .34);
  c += mix(vec3f(.03, .034, .036), envSky(vec3f(R.x, max(R.y, .02), R.z), 1.5 + rough * 4.5), smoothstep(-.45, .2, R.y)) * fr * occl;
  c += ggx(n, V, F.sun.xyz, rough, f0) * SUN_LIGHT * sun * 1.25;
  let back = pow(saturate(dot(-V, F.sun.xyz) * .5 + .5), 2.);
  c += SUN_LIGHT * pow(1. - nv, 4.) * back * saturate(dot(n, F.sun.xyz) * 1.4 + .32) * sun * .26;
  let burst = F.sun.w * .14 + F.shock.z * exp(-F.shock.w * 3.2) * .32 * max(F.hand.w, .25);
  let to = F.hand.xyz - P;
  return c + (albedo + fr * .35) * vec3f(1.4, 1.9, 2.5) * burst * saturate(dot(n, normalize(to)) + .2) / (.28 + dot(to, to)) * occl;
}

@fragment fn heroFragment(i: HeroOut) -> @location(0) vec4f {
  let V = normalize(F.eye.xyz - i.pos);
  var n = normalize(i.nrm);
  if (dot(n, V) < 0.) { n = -n; }
  let worn = textureSampleLevel(rockTex, wrap, i.uvMat.xy * vec2f(3.2, 4.4), 1.);
  let matId = u32(round(i.uvMat.z * 255.));
  let ao = mix(.42, 1., i.uvMat.w) * saturate(.55 + i.localPos.y * .75);
  let sun = max(sunThrough(i.pos), .48);
  let auraState = caps[84]; // x=l_aura, y=r_aura, z=charge, w=hit_stop

  var col: vec3f;
  switch matId {
    case 0u: {
      // Deep obsidian-navy woven martial-arts gi
      n = normalize(n + (F.right.xyz * (worn.y - .5) + F.up.xyz * (worn.z - .5)) * .18);
      let giAlb = vec3f(.024, .030, .048) * (.82 + .36 * worn.a);
      col = shadeHero(n, V, i.pos, giAlb, vec3f(.035), .76, ao, sun);
    }
    case 1u: {
      // Burnished gunmetal/steel pauldrons, bracers & shin greaves
      n = normalize(n + (F.right.xyz * (worn.y - .5) + F.up.xyz * (worn.z - .5)) * .14);
      let bare = smoothstep(.52, .76, worn.a);
      col = shadeHero(n, V, i.pos, vec3f(.028, .030, .036), mix(vec3f(.22, .23, .26), vec3f(.44, .45, .48), bare), mix(.42, .26, bare), ao, sun);
    }
    case 2u: {
      // Crimson obi sash, headband, lapel trim & tabi boots
      n = normalize(n + (F.right.xyz * (worn.y - .5) + F.up.xyz * (worn.z - .5)) * .20);
      let trimAlb = vec3f(.095, .011, .012) * (.80 + .40 * worn.a);
      col = shadeHero(n, V, i.pos, trimAlb, vec3f(.035), .72, ao, sun);
    }
    case 3u: {
      // Burnished gold obi buckle & clasps
      col = shadeHero(n, V, i.pos, vec3f(.05, .035, .01), vec3f(.78, .56, .18), .28, ao, sun);
    }
    case 4u: {
      // Weathered skin with subtle warm subsurface rim
      let skinAlb = vec3f(.22, .135, .105);
      col = shadeHero(n, V, i.pos, skinAlb, vec3f(.028), .58, ao, sun);
      let rim = pow(1. - saturate(dot(n, V)), 3.) * saturate(dot(n, F.sun.xyz) + .4);
      col += vec3f(.12, .05, .03) * rim * sun * .35;
    }
    case 5u: {
      // Wind-swept dark hair
      col = shadeHero(n, V, i.pos, vec3f(.016, .017, .022), vec3f(.06), .46, ao, sun);
    }
    case 6u: {
      // Left articulated fist & hand wraps (glows on Left Jab / Roar)
      let a = auraState.x;
      let glow = vec3f(1.8, 2.5, 3.4) * (a * 1.45 + a * auraState.w * 2.2);
      col = shadeHero(n, V, i.pos, vec3f(.085, .016, .016), vec3f(.05), .62, ao, sun) + glow;
    }
    default: {
      // Right articulated fist & hand wraps (glows intensely on Right Cross / Charge / Heavy Punch / Roar)
      let a = auraState.y;
      let ch = auraState.z;
      let glow = vec3f(1.9, 2.6, 3.6) * (a * 1.85 + ch * 1.60 + a * auraState.w * 2.8);
      col = shadeHero(n, V, i.pos, vec3f(.085, .016, .016), vec3f(.05), .62, ao, sun) + glow;
    }
  }
  return vec4f(col, 1.);
}

// ---- ANCHORED BILLOWING CRIMSON CLOAK (5 strands x 5 points at caps[57..81]) ----
struct Cloth { @builtin(position) clip: vec4f, @location(0) pos: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f }

fn strand(s: i32, k: i32) -> vec3f {
  let cs = u32(clamp(s, 0, 4));
  let ck = u32(clamp(k, 0, 4));
  return caps[57u + cs * 5u + ck].xyz;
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
  let r = normalize(caps[82].xyz + vec3f(1e-6));
  let front = normalize(caps[83].xyz + vec3f(1e-6));
  let t = F.view.z;
  let across = s - .5;
  // Clean shoulder drape at yoke (u near 0), dynamic wind pleats further down
  let pleat = s * 22. + u * 3.4 * sin(s * 5. + 1.) + sin(t * 2.1 + u * 3.2) * .85;
  let fold = .052 * sin(pleat) * (1. - .30 * u)
           + .026 * sin(s * 45. - u * 6.5 + t * 3.4)
           + .016 * sin(s * 79. + u * 11. - t * 4.4) * u
           + .058 * sin(u * 6.2 - t * 7.8 + s * 3.2) * u;
  p -= front * (fold * smoothstep(0., .28, u));
  p += r * across * (.04 + .22 * u);
  p.y = max(p.y, .04 + .02 * sin(s * 31.));
  return p;
}

@vertex fn cloakVertex(@builtin(vertex_index) id: u32) -> Cloth {
  let uv = vec2f(vec2u(id % 73u, id / 73u)) / vec2f(72., 56.);
  let p = cloak(uv.x, uv.y); let e = .006;
  let n = cross(
    cloak(min(uv.x + e, 1.), uv.y) - cloak(max(uv.x - e, 0.), uv.y),
    cloak(uv.x, min(uv.y + e, 1.)) - cloak(uv.x, max(uv.y - e, 0.))
  );
  let P = F.hero.xyz + toWorld(p);
  return Cloth(project(P), P, toWorld(normalize(n + vec3f(1e-6))), uv);
}

@fragment fn cloakFragment(i: Cloth) -> @location(0) vec4f {
  let torn = textureSample(foamTex, wrap, i.uv * vec2f(1.1, .34)).a;
  let frayed = textureSample(foamTex, wrap, i.uv * vec2f(3.1, .8) + .3).b;
  if (i.uv.y > 1.02 - .16 * torn - .05 * frayed || min(i.uv.x, 1. - i.uv.x) < .016 * frayed) { discard; }
  let V = normalize(F.eye.xyz - i.pos); var n = normalize(i.n);
  if (dot(n, V) < 0.) { n = -n; }
  let weave = textureSample(rockTex, wrap, i.uv * vec2f(2.6, 3.6));
  n = normalize(n + F.right.xyz * (weave.y - .5) * .28 + F.up.xyz * (weave.z - .5) * .28);
  let dirt = smoothstep(.48, 1., i.uv.y + (weave.a - .5) * .45);
  let dye = mix(vec3f(.072, .0085, .0090), vec3f(.022, .010, .0095), dirt * .80) * (.72 + .52 * weave.a);
  let sun = max(sunThrough(i.pos), .48);
  let s = F.sun.xyz;
  let nv = saturate(dot(n, V));
  let sheen = pow(1. - nv, 3.) * .11;
  let cavity = .48 + .52 * smoothstep(-.9, .7, sin(i.uv.x * 22. + i.uv.y * 3.4 * sin(i.uv.x * 5. + 1.) + sin(F.view.z * 2.1 + i.uv.y * 3.2) * .85) * select(1., -1., dot(i.n, V) < 0.));
  var c = dye * cavity * (ambient(n) * 1.08 + SUN_LIGHT * sun * (saturate(dot(n, s)) * .32 + saturate(dot(-n, s)) * .14));
  c += (dye * 1.5 + .016) * SUN_LIGHT * sheen * sun * saturate(dot(-V, s) * .5 + .5);
  c += envSky(vec3f(n.x, abs(n.y) + .2, n.z), 5.) * (.020 + sheen * .22);
  return vec4f(c, 1.);
}
