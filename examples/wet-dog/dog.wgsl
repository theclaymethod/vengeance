// Relic Mode 2 INT8 Neural Field: Wet Dog Shake (Curly Cosserat Fur + Capillary Clumping + Centrifugal Shedding)
//
// Weights: Relic FiLM-Looped INT8 (w = 52, 3,848 B packed, offset-128, scale 1/160.0 -> 962 vec4f).
// Inputs p = (spine_u, radial_ang, shake_phase, wetness) in [0, 1]^4:
//   p.x = spine_u      (0 = nose/muzzle, 0.18 = floppy ears, 0.34 = neck/bandana, 0.54 = shoulders, 0.78 = hips, 1 = plumed tail)
//   p.y = radial_ang   (azimuth around spine [0, 1), 0/1 = dorsal ridge, 0.5 = ventral)
//   p.z = shake_phase  (normalized shake cycle progress [0, 1])
//   p.w = wetness      (local coat saturation: 0 = fluffy dry curls, 1 = rain-soaked matted ringlets)
//
// Outputs vec4f in [0, 1]^4:
//   x = clump        (capillary ringlet clumping: 0 = fluffy dry curls, 1 = matted wet ringlets)
//   y = twist_lag    (Cosserat torsional whip deflection, 0.5 = neutral)
//   z = radial_splay (centrifugal radial loft / curl bloom)
//   w = shed_flux    (tangential water-sheet breakup & droplet launch intensity)

const DOG_TWO_PI: f32 = 6.28318530718;

fn dogFurBase(p: vec4f) -> vec4f {
  let u = p.x;
  let ang = p.y;
  let ph = clamp(p.z, 0.0, 1.0);
  let wet = p.w;

  let s = sin(3.14159265359 * ph);
  let env = pow(max(s, 0.0), 1.30);
  let waveArg = DOG_TWO_PI * (4.60 * ph - 0.82 * u);

  let twist = 0.5 + 0.34 * env * sin(waveArg) * (0.65 + 0.35 * wet);
  let dorsal = 0.5 + 0.5 * cos(DOG_TWO_PI * ang);
  let clump = wet * (0.80 + 0.14 * (1.0 - dorsal)) * (1.0 - 0.44 * env);
  let splay = 0.28 * (1.0 - wet) + 0.54 * env * (0.52 + 0.48 * abs(cos(waveArg)));
  let shed = wet * env * (0.35 + 0.65 * abs(sin(waveArg)));

  return clamp(vec4f(clump, twist, splay, shed), vec4f(0.0), vec4f(1.0));
}

fn relicDogFur(p: vec4f) -> vec4f {
  var x: array<vec4f, 4>;
  let r = p * 2.0 - 1.0;
  x[0] = r;
  x[1] = sin(2.0 * r);
  x[2] = cos(2.0 * r);
  x[3] = vec4f(1.0, r.x * r.y, r.z * r.w, r.x * r.w);

  var a: array<vec4f, 13>;
  for (var j = 0u; j < 13u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = i * 52u + j;
      z += v[0] * W[k + 0u];
      z += v[1] * W[k + 13u];
      z += v[2] * W[k + 26u];
      z += v[3] * W[k + 39u];
    }
    a[j] = max(z, vec4f(0.0));
  }

  var b: array<vec4f, 13>;
  for (var j = 0u; j < 13u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 13u; i++) {
      let v = a[i];
      let k = 208u + i * 52u + j;
      z += v[0] * W[k + 0u];
      z += v[1] * W[k + 13u];
      z += v[2] * W[k + 26u];
      z += v[3] * W[k + 39u];
    }
    let t = r.w;
    z = z * (1.0 + t * W[884u + j]) + t * W[897u + j];
    b[j] = max(z, vec4f(0.0));
  }

  var c: array<vec4f, 13>;
  for (var j = 0u; j < 13u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 13u; i++) {
      let v = b[i];
      let k = 208u + i * 52u + j;
      z += v[0] * W[k + 0u];
      z += v[1] * W[k + 13u];
      z += v[2] * W[k + 26u];
      z += v[3] * W[k + 39u];
    }
    let t = -r.w;
    z = z * (1.0 + t * W[884u + j]) + t * W[897u + j];
    c[j] = max(z, vec4f(0.0));
  }

  var z = vec4f(0.0);
  for (var i = 0u; i < 13u; i++) {
    let v = c[i];
    let k = 910u + i * 4u;
    z += v[0] * W[k + 0u];
    z += v[1] * W[k + 1u];
    z += v[2] * W[k + 2u];
    z += v[3] * W[k + 3u];
  }
  return clamp(z + dogFurBase(p), vec4f(0.0), vec4f(1.0));
}
