// Surf and cliff splashes are pure functions of time. Everything torn off the live basin is integrated in sim.wgsl.
@group(2) @binding(0) var sceneDepth: texture_depth_2d;
struct Drop { pos: vec3f, life: f32, vel: vec3f, size: f32 }
@group(2) @binding(1) var<storage, read> drops: array<Drop>;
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
  } else {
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
@vertex fn dropVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Puff {
  let d = drops[i];
  if (d.life <= 0.) { return Puff(vec4f(0., 0., 2., 1.), vec2f(0.), vec4f(0.), vec3f(0.), vec2f(0.)); }
  let r = hash2(vec2f(f32(i) * .37, 5.)); let corner = vec2f(f32(v & 1u), f32(v >> 1u)) * 2. - 1.;
  let size = d.size * (1. + 1.1 * smoothstep(3., .5, d.life));
  let drawn = vec2f(dot(d.vel, F.right.xyz), dot(d.vel, F.up.xyz)); let fast = length(drawn);
  let y = select(vec2f(0., 1.), drawn / max(fast, .01), fast > .5); let x = vec2f(y.y, -y.x);
  let q = x * corner.x * size + y * corner.y * size * (1. + min(fast * .055, 1.6));
  let world = d.pos + F.right.xyz * q.x + F.up.xyz * q.y;
  let ahead = dot(d.pos - F.eye.xyz, F.fwd.xyz);
  let forward = pow(saturate(dot(normalize(d.pos - F.eye.xyz), F.sun.xyz)), 5.);
  let tone = ambient(vec3f(0., 1., 0.)) * .8 + vec3f(.9, 1., 1.14) * SUN_LIGHT * sunThrough(d.pos) * (.035 + .15 * forward);
  let alpha = mix(.55, .16, smoothstep(.06, .32, d.size)) * smoothstep(0., .7, d.life) * smoothstep(6., 22., ahead);
  return Puff(project(world), corner, vec4f(tone, alpha), world, r);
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
