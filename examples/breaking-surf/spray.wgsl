// Stateless ballistic spray: every droplet cloud is a pure function of time, so any frame can be seeked.
@group(2) @binding(0) var sceneDepth: texture_depth_2d;
struct Puff { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) tone: vec4f, @location(2) pos: vec3f, @location(3) @interpolate(flat) seed: vec2f }
fn rnd(i: u32, k: f32) -> f32 { return hash2(vec2f(f32(i) * .731 + k * 17.3, k * 3.1 + f32(i & 1023u) * 1.37)).x; }

@vertex fn sprayVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Puff {
  var out = Puff(vec4f(0., 0., 0., 0.), vec2f(0.), vec4f(0.), vec3f(0.), vec2f(0.));
  let t = F.view.z; let act = F.grid.w;
  let d = punchDir(); let side = punchSide();
  let kind = i % 8u;
  var life = 1.2 + rnd(i, 1.) * 1.6; var birth = vec3f(0.); var vel = vec3f(0.); var size = .5; var fade = 1.; var fall = 9.8;
  let clock = t / life + rnd(i, 2.); let age = fract(clock) * life; let turn = floor(clock);
  let r1 = hash2(vec2f(turn + f32(i) * .37, 3.)); let r2 = hash2(vec2f(f32(i) * .91, turn + 7.));
  if (F.flags.x > .5 && act < 2.2) {
    let z = mix(-2., 46., r1.x); let c = tubeX(z);
    if (kind < 5u) {
      birth = vec3f(c - 4.6 - r1.y * .9, .15, z); vel = vec3f(-1.6 + r2.x * 3.4, 1.6 + r2.y * 4.6, 2.5 * r2.x);
      size = .12 + .42 * r2.y; fade = .15 * (1. - smoothstep(F.flags.y, F.flags.y + 14., z)) * smoothstep(3., 8., distance(birth, F.eye.xyz));
    } else {
      let z2 = F.flags.y + mix(5., 30., r1.x);
      birth = vec3f(tubeX(z2) - .6 + 1.8 * r1.y, 8.9 - 5. * smoothstep(F.flags.y, F.flags.y + 18., z2), z2); vel = vec3f(3. + r2.x * 4., 2.4 + 2.6 * r2.y, -1.);
      size = .16 + .5 * r2.y; fade = .09; fall = 1.8;
    }
  } else if (kind < 3u || F.shock.z <= 0.) {
    let swellBeat = floor(t / 3.1 + rnd(i % 7u, 9.)); let since = fract(t / 3.1 + rnd(i % 7u, 9.)) * 3.1;
    let along = (r1.x - .5) * 2.; let back = pow(abs(along), 1.5) * 62.;
    let w = mix(6.2, 34., smoothstep(4., 110., back));
    birth = vec3f(F.hero.x, .5, F.hero.z); let at = F.hero.xz - d * (back - 1.) + side * sign(along) * (w * sqrt(saturate(abs(along) * 4.)) + 3.5);
    birth = vec3f(at.x, .5, at.y);
    life = 3.1; let up = 8. + 13. * r2.x * hash1(swellBeat + f32(i % 7u));
    vel = vec3f((side * sign(along) * (1.5 - r2.y * 3.)).x, up, (side * sign(along)).y * (1.5 - r2.y * 3.) - 1.5);
    size = 1.1 + 2.3 * r2.y; fade = .20;
    let p = birth + vel * since - vec3f(0., 4.9, 0.) * since * since * .8;
    return emit(v, i, p, size * (1. + since * .9), fade * smoothstep(0., .15, since) * (1. - smoothstep(1.2, 3.1, since)), r1);
  } else {
    var s = 0.; var at: vec2f; var n: vec2f; var h = 0.;
    if (F.shock.y > .5) {
      let a = r1.x * 2. * PI; n = vec2f(sin(a), cos(a)); at = F.hero.xz + n * F.shock.x; h = crestHeight(F.shock.x, dot(n * F.shock.x, side), F.shock.z); s = F.shock.x;
      vel = vec3f(n.x * -2.5, 5. + 9. * r2.x, n.y * -2.5);
    } else {
      s = 12. + (exp(r1.x * 4.) - 1.) / 53.6 * min(F.shock.x, 900.); let sg = select(-1., 1., (i & 8u) == 0u);
      n = side * sg; at = F.hero.xz + d * s + n * trenchWidth(s); h = crestHeight(s, n.x, trenchPower(s)); fade = smoothstep(0., .4, trenchPower(s));
      vel = vec3f(-n.x * (3. + 6. * r2.y) + d.x * 3., 3. + 9. * r2.x, -n.y * (3. + 6. * r2.y) + d.y * 3.);
    }
    if (kind == 7u) {
      birth = vec3f(at.x - n.x * 3.5, seabed(at) + 1., at.y - n.y * 3.5); vel *= vec3f(1., .55, 1.);
    } else { birth = vec3f(at.x, h * .96, at.y); }
    size = (.5 + 1.7 * r2.y) * (1. + s * .0045); fade *= .075; fall = 7.;
    if (kind == 6u && F.shock.y < .5) {
      let tip = F.shock.x * mix(.78, 1., r1.x);
      birth = vec3f(F.hero.x + d.x * tip, 4., F.hero.z + d.y * tip) + vec3f(side.x, 0., side.y) * (r1.y - .5) * 90.;
      vel = vec3f(0., 12. + 26. * r2.x, 0.) + vec3f(side.x, 0., side.y) * (r2.y - .5) * 24.; let far = smoothstep(150., 800., F.shock.x); size = (4. + 6. * r2.y) * (1. + 1.4 * far); fade = mix(.05, .30, far) * F.shock.z; fall = 8.;
    }
  }
  let p = birth + vel * age - vec3f(0., fall * .5, 0.) * age * age;
  return emit(v, i, p, size * (.7 + age * 1.1), fade * smoothstep(0., .12, age) * (1. - smoothstep(life * .35, life, age)), r1);
}
fn tubeX(z: f32) -> f32 { return .9 + .030 * z + .30 * sin(z * .11 - F.view.z * .5); }
fn emit(v: u32, i: u32, p: vec3f, size: f32, alpha: f32, r: vec2f) -> Puff {
  let corner = vec2f(f32(v & 1u), f32(v >> 1u)) * 2. - 1.;
  let a = r.y * 6.28 + F.view.z * (r.x - .5); let c = cos(a); let s = sin(a);
  let q = vec2f(corner.x * c - corner.y * s, corner.x * s + corner.y * c);
  let world = p + (F.right.xyz * q.x + F.up.xyz * q.y) * size;
  let ahead = dot(p - F.eye.xyz, F.fwd.xyz);
  let near = smoothstep(size * .6, size * 2.4, ahead) * mix(1., smoothstep(14., 34., ahead), step(2.3, F.grid.w));
  let V = normalize(p - F.eye.xyz);
  let forward = pow(saturate(dot(V, F.sun.xyz)), 5.);
  let sun = sunThrough(p);
  let tone = ambient(vec3f(0., 1., 0.)) * .70 + vec3f(.84, 1., 1.22) * SUN_LIGHT * sun * (.030 + .15 * forward);
  let clip = select(project(world), vec4f(0.), alpha * near < .003);
  return Puff(clip, corner, vec4f(tone, alpha * near), world, vec2f(f32(i & 3u), f32((i >> 2u) & 3u)) * .25 + r * .1);
}
@fragment fn sprayFragment(i: Puff) -> @location(0) vec4f {
  let r = length(i.uv); if (r > 1.) { discard; }
  let a = textureSample(foamTex, wrap, i.uv * .11 + i.seed); let b = textureSample(foamTex, wrap, i.uv * .34 + i.seed.yx);
  let body = smoothstep(.34, .84, a.b * .62 + b.b * .48 - r * r * .34);
  let scene = NEAR / max(textureLoad(sceneDepth, vec2i(i.clip.xy), 0), 1e-7);
  let soft = saturate((scene - dot(i.pos - F.eye.xyz, F.fwd.xyz)) / 1.2);
  let alpha = i.tone.a * body * (1. - r * r) * soft * 1.6;
  return vec4f(i.tone.rgb * (.75 + .5 * b.g) * alpha, alpha);
}
