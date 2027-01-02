// Relic Mode 2 — 2,400 B INT8 FiLM-Looped Granular Drucker-Prager Avalanche Field
// Unpacked into 600 vec4f uniform slots (exact 2,400 INT8 weights).

struct DuneField {
  dh_bed: f32,  // bed height residual (scarp excavation < 0, toe deposition > 0)
  h_flow: f32,  // active cascading avalanche lobe thickness (>= 0)
  v_flow: f32,  // down-slope granular slide speed (m/s >= 0)
  spray:  f32,  // saltating quartz grain-spray lift (>= 0)
}

@group(0) @binding(0) var<uniform> DUNE_W: array<vec4f, 600>;

fn dune_silu4(z: vec4f) -> vec4f {
  return z / (vec4f(1.0) + exp(-clamp(z, vec4f(-16.0), vec4f(16.0))));
}

fn eval_dune_field(u: f32, v: f32, tau: f32, strength: f32) -> DuneField {
  // Domain fade ensures zero residual outside the slip-face support
  if (u < 0.0 || u > 1.0 || abs(v) > 1.0 || tau <= 0.0 || strength <= 0.01) {
    return DuneField(0.0, 0.0, 0.0, 0.0);
  }

  let r = vec4f(u * 2.0 - 1.0, v, tau * 2.0 - 1.0, strength * 2.0 - 1.0);
  var x: array<vec4f, 3>;
  x[0] = r;
  x[1] = sin(2.0 * r);
  x[2] = cos(2.0 * r);

  // Layer 1: 12 -> 40 (10 vec4f)
  var a: array<vec4f, 10>;
  for (var j = 0u; j < 10u; j++) {
    var z = DUNE_W[120u + j];
    for (var i = 0u; i < 3u; i++) {
      let q = x[i];
      let k = i * 40u + j;
      z += q.x * DUNE_W[k + 0u];
      z += q.y * DUNE_W[k + 10u];
      z += q.z * DUNE_W[k + 20u];
      z += q.w * DUNE_W[k + 30u];
    }
    a[j] = dune_silu4(z);
  }

  // Shared Layer 2, pass 1 (FiLM +t)
  let t = r.z;
  var b: array<vec4f, 10>;
  for (var j = 0u; j < 10u; j++) {
    var z = DUNE_W[530u + j];
    for (var i = 0u; i < 10u; i++) {
      let q = a[i];
      let k = 130u + i * 40u + j;
      z += q.x * DUNE_W[k + 0u];
      z += q.y * DUNE_W[k + 10u];
      z += q.z * DUNE_W[k + 20u];
      z += q.w * DUNE_W[k + 30u];
    }
    z = z * (vec4f(1.0) + t * DUNE_W[540u + j]) + t * DUNE_W[550u + j];
    b[j] = dune_silu4(z);
  }

  // Shared Layer 2, pass 2 (FiLM -t)
  var c: array<vec4f, 10>;
  for (var j = 0u; j < 10u; j++) {
    var z = DUNE_W[530u + j];
    for (var i = 0u; i < 10u; i++) {
      let q = b[i];
      let k = 130u + i * 40u + j;
      z += q.x * DUNE_W[k + 0u];
      z += q.y * DUNE_W[k + 10u];
      z += q.z * DUNE_W[k + 20u];
      z += q.w * DUNE_W[k + 30u];
    }
    z = z * (vec4f(1.0) - t * DUNE_W[540u + j]) - t * DUNE_W[550u + j];
    c[j] = dune_silu4(z);
  }

  // Output projection: 40 -> 4
  var y = vec4f(0.0);
  for (var i = 0u; i < 10u; i++) {
    let q = c[i];
    let k = 560u + i * 4u;
    y += q.x * DUNE_W[k + 0u];
    y += q.y * DUNE_W[k + 1u];
    y += q.z * DUNE_W[k + 2u];
    y += q.w * DUNE_W[k + 3u];
  }

  // Smooth lateral & toe taper so residual joins analytic dune seamlessly
  let edge_v = 1.0 - smoothstep(0.78, 1.0, abs(v));
  let edge_u = (1.0 - smoothstep(0.88, 1.0, u)) * smoothstep(0.0, 0.025, u);
  let fade = edge_v * edge_u * smoothstep(0.0, 0.04, tau);

  return DuneField(
    y.x * 0.231469 * fade,
    max(y.y * 0.325651, 0.0) * fade,
    max(y.z * 1.772449, 0.0) * fade,
    max(y.w * 1.163682, 0.0) * fade,
  );
}
