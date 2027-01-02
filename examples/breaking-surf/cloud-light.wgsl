fn cloudLabForwardPhase(mu: f32, g: f32) -> f32 {
  let d = 1.0 + g * g - 2.0 * g * mu;
  return (1.0 - g * g) / (d * sqrt(d));
}

fn cloudLabPhase(mu: f32) -> f32 {
  return 0.22
       + 0.335 * cloudLabForwardPhase(mu, 0.64)
       + 0.043 * cloudLabForwardPhase(mu, 0.89)
       + 0.130 * cloudLabForwardPhase(mu, -0.28);
}

fn evalCloudLabLighting(
  lut: texture_3d<f32>,
  linClamp: sampler,
  tau: f32,
  mu: f32,
  h: f32,
  openSky: f32,
  directCol: vec3f,
  skyCol: vec3f,
  bounceCol: vec3f,
  scattering: f32
) -> vec3f {
  let s = clamp(1.0 - 1.0 / (1.0 + 0.24 * tau), 0.0, 1.0);
  let x = (0.5 + s * 31.0) / 32.0;
  let y = (0.5 + clamp(mu * 0.5 + 0.5, 0.0, 1.0) * 15.0) / 16.0;
  let hCl = clamp(h, 0.0, 1.0) * 7.0;
  let skyCl = clamp(openSky, 0.0, 1.0) * 7.0;
  let k0 = floor(skyCl);
  let k1 = min(7.0, k0 + 1.0);
  let c0 = textureSampleLevel(lut, linClamp, vec3f(x, y, (k0 * 8.0 + 0.5 + hCl) / 64.0), 0.0).rgb;
  let c1 = textureSampleLevel(lut, linClamp, vec3f(x, y, (k1 * 8.0 + 0.5 + hCl) / 64.0), 0.0).rgb;
  let pred = mix(c0, c1, skyCl - k0);

  let back = smoothstep(0.03, 0.91, -mu);
  let relief = mix(0.42, 1.0, openSky);
  let shoulder = mix(1.0, 0.49 * relief + 0.06, back);
  let directBeam = directCol * (cloudLabPhase(mu) * exp(-tau)) * shoulder;
  let multiAndFill = directCol * pred.r + skyCol * pred.g + bounceCol * (pred.b * 0.5);
  return directBeam + scattering * multiAndFill;
}
