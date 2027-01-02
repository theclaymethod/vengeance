// Relic Mode 2 4,920 B INT8 Breaking-Surf Neural Field (examples/breaking-surf/)
//
// Weights: Relic FiLM-Looped INT8 (w=60, 4,920 B packed, offset-128, /160.0).
// Trained on a 3D-slice FLIP plunging-barrel & wake lip-curl + foam-birth teacher
// across breaking stages, predicting:
//   r = crest lip-curl overhang & inner-wall concavity profile [0, 1]
//   g = subsurface barrel thickness glow (backlit emerald-teal transmission) [0, 1]
//   b = whitewater foam-birth density (impact boil, lip shear & foam lace) [0, 1]
//
// Usage:
//   Dispatch `bakeSurfLut` once at startup (workgroups 8, 4, 16) into a 32x16x64
//   rgba16float 3D texture, then sample via hardware trilinear interpolation +
//   manual slice lerp on curlPhase in scene.wgsl.

@group(0) @binding(0) var<uniform> W: array<vec4f, 1230>;
@group(0) @binding(1) var surfLutOut: texture_storage_3d<rgba16float, write>;

fn surfFieldBase(p: vec4f) -> vec3f {
  let u = p.x;
  let zSun = p.z;
  let curlPhase = p.w;
  let lip = clamp(0.5 + 0.15 * sin(u * 3.14159265) * (0.6 + 0.4 * curlPhase), 0.0, 1.0);
  let du = (u - 0.5) / 0.30;
  let sss = clamp(0.18 + 0.45 * exp(-du * du) * (0.4 + 0.6 * zSun), 0.0, 1.0);
  let foam = clamp(0.10 + 0.65 * smoothstep(0.72, 0.98, u), 0.0, 1.0);
  return vec3f(lip, sss, foam);
}

// Inputs p = (u_arc, v_barrel, z_sun, curl_phase) in [0, 1]^4:
//   u_arc      = barrel cross-section angle (0=trough floor, 0.5=crown, 0.75=lip, 1=impact boil)
//   v_barrel   = longitudinal coordinate (0=deep closing pocket, 1=sunlit exit shoulder)
//   z_sun      = solar backlighting alignment / incidence [0, 1]
//   curl_phase = breaking stage / swell steepness [0, 1]
fn relicSurfField(p: vec4f) -> vec3f {
  var x: array<vec4f, 4>;
  let r = p * 2.0 - 1.0;
  x[0] = r;
  x[1] = sin(r * 2.0);
  x[2] = cos(r * 2.0);
  x[3] = vec4f(1.0, r.x * r.y, r.z * r.w, r.x * r.w);

  var a: array<vec4f, 15>;
  for (var j = 0u; j < 15u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = i * 60u + j;
      z += v[0] * W[k + 0u];
      z += v[1] * W[k + 15u];
      z += v[2] * W[k + 30u];
      z += v[3] * W[k + 45u];
    }
    a[j] = max(z, vec4f(0.0));
  }

  var b: array<vec4f, 15>;
  for (var j = 0u; j < 15u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 15u; i++) {
      let v = a[i];
      let k = 240u + i * 60u + j;
      z += v[0] * W[k + 0u];
      z += v[1] * W[k + 15u];
      z += v[2] * W[k + 30u];
      z += v[3] * W[k + 45u];
    }
    let t = r.w;
    z = z * (1.0 + t * W[1140u + j]) + t * W[1155u + j];
    b[j] = max(z, vec4f(0.0));
  }

  var c: array<vec4f, 15>;
  for (var j = 0u; j < 15u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 15u; i++) {
      let v = b[i];
      let k = 240u + i * 60u + j;
      z += v[0] * W[k + 0u];
      z += v[1] * W[k + 15u];
      z += v[2] * W[k + 30u];
      z += v[3] * W[k + 45u];
    }
    let t = -r.w;
    z = z * (1.0 + t * W[1140u + j]) + t * W[1155u + j];
    c[j] = max(z, vec4f(0.0));
  }

  var z = vec4f(0.0);
  for (var i = 0u; i < 15u; i++) {
    let v = c[i];
    let k = 1170u + i * 4u;
    z += v[0] * W[k + 0u];
    z += v[1] * W[k + 1u];
    z += v[2] * W[k + 2u];
    z += v[3] * W[k + 3u];
  }
  return clamp(z.xyz + surfFieldBase(p), vec3f(0.0), vec3f(1.0));
}

// Dispatch workgroups (8, 4, 16) once at startup into a 32x16x64 rgba16float 3D texture.
@compute @workgroup_size(4, 4, 4)
fn bakeSurfLut(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 32u || id.y >= 16u || id.z >= 64u) { return; }
  let uArc = f32(id.x) / 31.0;
  let vBarrel = f32(id.y) / 15.0;
  let zSun = f32(id.z % 8u) / 7.0;
  let curlPhase = f32(id.z / 8u) / 7.0;
  let pred = relicSurfField(vec4f(uArc, vBarrel, zSun, curlPhase));
  textureStore(surfLutOut, vec3i(id), vec4f(pred, 1.0));
}
