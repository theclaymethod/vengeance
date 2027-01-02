// Clean-room 4-scale hierarchical building destruction & Mode 2 dust/occlusion WGSL.
// Appended to Slop City's main shader module (reuses Camera `c`, `project`, `pixelRay`, `sunDir`, `airlight`, `sceneDepth`).

struct CollapseUniform {
  origin: vec4f,  // xyz = tower base center, w = active (0 or 1)
  extents: vec4f, // x = halfW, y = height, z = halfD, w = elapsed time
  surge: vec4f,   // x = surgeRadius, y = surgeHeight, z = dustDensity, w = stressEnergy
  core: vec4f,    // x = coreHeight, y = coreTiltX, z = coreTiltZ, w = towerSeed
}

@group(0) @binding(46) var<uniform> collapseInfo: CollapseUniform;
@group(0) @binding(47) var occLut: texture_3d<f32>;
@group(0) @binding(48) var<storage, read> talusMap: array<f32, 1024>;
@group(0) @binding(49) var dustLut: texture_3d<f32>;
@group(0) @binding(50) var dustTex: texture_2d<f32>;
@group(0) @binding(51) var dustNoise: texture_3d<f32>;
@group(0) @binding(52) var dustWrap: sampler;

// Evaluate baked 1,104 B Relic Mode 2 dynamic canyon occlusion & stress darkening LUT
fn sampleCollapseOcclusion(worldPos: vec3f, normal: vec3f) -> vec4f {
  if (collapseInfo.origin.w < 0.5) { return vec4f(0.0); }
  let toTower = collapseInfo.origin.xz - worldPos.xz;
  let dist = length(toTower);
  if (dist > 64.0) { return vec4f(0.0); }
  let rad = clamp(dist / 58.0, 0.0, 1.0);
  let h = clamp((worldPos.y - collapseInfo.origin.y) / max(18.0, collapseInfo.extents.y), 0.0, 1.0);
  let dir = toTower / max(dist, 0.001);
  let facing = clamp(dot(normal.xz, dir) * 0.5 + 0.5, 0.0, 1.0);
  let prog = clamp(collapseInfo.surge.z, 0.0, 1.0);
  let x = (0.5 + rad * 15.0) / 16.0;
  let y = (0.5 + h * 15.0) / 16.0;
  let pScaled = prog * 3.0;
  let k0 = floor(pScaled);
  let k1 = min(3.0, k0 + 1.0);
  let f = pScaled - k0;
  let fScaled = facing * 7.0;
  let s0 = textureSampleLevel(occLut, linearSampler, vec3f(x, y, (k0 * 8.0 + 0.5 + fScaled) / 32.0), 0.0);
  let s1 = textureSampleLevel(occLut, linearSampler, vec3f(x, y, (k1 * 8.0 + 0.5 + fScaled) / 32.0), 0.0);
  return mix(s0, s1, f);
}

fn rotEuler(v: vec3f, r: vec3f) -> vec3f {
  let cx = cos(r.x); let sx = sin(r.x);
  let cy = cos(r.y); let sy = sin(r.y);
  let cz = cos(r.z); let sz = sin(r.z);
  let p1 = vec3f(v.x, v.y * cx - v.z * sx, v.y * sx + v.z * cx);
  let p2 = vec3f(p1.x * cy + p1.z * sy, p1.y, -p1.x * sy + p1.z * cy);
  return vec3f(p2.x * cz - p2.y * sz, p2.x * sz + p2.y * cz, p2.z);
}

fn collapseKeyLight() -> vec3f {
  let w = c.params.z;
  if (w == 5.0) { return vec3f(0.62, 0.64, 0.72); }     // Neon dusk moon & skylight
  if (w == 6.0) { return vec3f(0.54, 0.62, 0.76); }     // Noir silver moon
  if (w == 3.0) { return vec3f(0.88, 0.60, 0.34); }     // Night rain sodium
  if (w == 1.0) { return vec3f(0.82, 0.76, 0.68); }     // Rain overcast + sodium
  return vec3f(1.38, 1.24, 1.05);                       // Clear/daylight sun
}

fn collapseStreetBleed(p: vec3f) -> vec3f {
  let w = c.params.z;
  if (w == 5.0) {
    let side = smoothstep(-0.3, 0.3, sin(p.z * 0.14 + p.x * 0.09));
    // Subtle gritty Neon signage bounce (warm amber-red / cool teal) into concrete dust
    return mix(vec3f(0.72, 0.38, 0.28), vec3f(0.24, 0.52, 0.62), side);
  }
  if (w == 6.0) { return vec3f(0.26, 0.31, 0.40); }
  if (w == 1.0 || w == 3.0) { return vec3f(0.95, 0.56, 0.24); }
  return vec3f(0.34, 0.32, 0.29);
}

struct DebrisOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) @interpolate(flat) info: vec4f, // x=kind(0=slab,1=core,2=voronoi,3=rebar,4=glass,5=talus), y=seed, z=stress/face, w=extra
}

// ============================================================================
// Scale 1: Tilting Floor Slabs + Central Elevator Core
// Irregular fractured slab decks (non-uniform spalled edges, zero cubes)
// ============================================================================
@vertex fn collapseSlab(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32,
  @location(0) posYield: vec4f,   // xyz = pos, w = yieldState
  @location(1) rotStress: vec4f,  // xyz = rot, w = hingeStress
  @location(2) dims: vec4f        // x = halfW, y = halfThick, z = halfD, w = kind (0=slab, 1=core)
) -> DebrisOut {
  var o: DebrisOut;
  // 36-vertex box expanded with irregular fractured edge jaggedness on slabs
  let face = vid / 6u;
  let tri = array<u32, 6>(0u, 1u, 2u, 2u, 1u, 3u)[vid % 6u];
  let k = face * 4u + tri;
  let q = vec3f(f32(k & 1u), f32((k >> 1u) & 1u), f32((k >> 2u) & 1u)) - 0.5;
  let local = select(select(q, q.yzx, k < 16u), q.zxy, k < 8u);
  let nLocal = select(select(vec3f(0., 0., 1.), vec3f(0., 1., 0.), k < 16u), vec3f(1., 0., 0.), k < 8u) * sign(q.z);

  var shape = local * dims.xyz * 2.0;
  // Fracture-jagged concrete perimeter on floor slabs (eliminates crisp box silhouette)
  if (dims.w < 0.5) {
    let cornerHash = hash(vec2f(f32(iid) * 3.7 + sign(local.x) * 1.9, sign(local.z) * 5.3 + sign(local.y) * 2.1));
    let jag = 0.84 + 0.24 * cornerHash;
    shape.x *= jag;
    shape.z *= 0.86 + 0.22 * fract(cornerHash * 7.31);
    shape.y += (cornerHash - 0.5) * 0.22 * (1.0 - abs(nLocal.y));
  }
  let world = posYield.xyz + rotEuler(shape, rotStress.xyz);
  let normal = normalize(rotEuler(nLocal, rotStress.xyz));
  o.pos = project(world);
  o.world = world;
  o.normal = normal;
  o.uv = vec2f(local.x + local.z, local.y + 0.5);
  o.info = vec4f(dims.w, f32(iid) + collapseInfo.core.w * 0.01, rotStress.w, posYield.w);
  return o;
}

// ============================================================================
// Scale 2: Dual-Face Voronoi Cladding Panels (7-sided irregular polygonal prisms)
// Exterior face: facade/window POM; Interior fracture cut: raw aggregate concrete
// ============================================================================
fn voronoiPolyVert(idx: u32, seed: f32) -> vec2f {
  let a = (f32(idx % 7u) / 7.0) * 6.2831853 + hash(vec2f(seed, f32(idx % 7u))) * 0.36;
  let r = 0.42 + 0.22 * hash(vec2f(seed * 1.73 + 11.0, f32(idx % 7u) * 3.1));
  return vec2f(cos(a), sin(a)) * r;
}

@vertex fn collapseVoronoi(
  @builtin(vertex_index) vid: u32,
  @location(0) posActive: vec4f, // xyz = pos, w = active
  @location(1) rotSeed: vec4f,   // xyz = rot, w = polySeed
  @location(2) scale: vec4f      // x = scaleX, y = scaleY, z = thick, w = unused
) -> DebrisOut {
  var o: DebrisOut;
  if (posActive.w < 0.5) {
    o.pos = vec4f(2.0, 2.0, 2.0, 1.0);
    return o;
  }
  // 7-sided prism: 7 front tris (21 v) + 7 back tris (21 v) + 7 side quads (42 v) = 84 verts
  let seed = rotSeed.w;
  var pLocal = vec3f(0.0);
  var nLocal = vec3f(0.0, 0.0, 1.0);
  var faceKind: f32 = 0.0; // 1.0 = exterior facade, 0.0 = interior fracture concrete, 0.5 = bevel edge
  let halfT = scale.z * 0.5;
  if (vid < 21u) {
    // Exterior facade face (+Z)
    let seg = vid / 3u;
    let cIdx = vid % 3u;
    let xy = select(select(voronoiPolyVert(seg, seed), voronoiPolyVert(seg + 1u, seed), cIdx == 2u), vec2f(0.0), cIdx == 0u);
    pLocal = vec3f(xy.x * scale.x, xy.y * scale.y, halfT);
    nLocal = vec3f(0.0, 0.0, 1.0);
    faceKind = 1.0;
  } else if (vid < 42u) {
    // Interior fracture cut (-Z): raw aggregate concrete
    let v2 = vid - 21u;
    let seg = v2 / 3u;
    let cIdx = v2 % 3u;
    let xy = select(select(voronoiPolyVert(seg + 1u, seed), voronoiPolyVert(seg, seed), cIdx == 2u), vec2f(0.0), cIdx == 0u);
    pLocal = vec3f(xy.x * scale.x, xy.y * scale.y, -halfT);
    nLocal = vec3f(0.0, 0.0, -1.0);
    faceKind = 0.0;
  } else {
    // Jagged fracture rim
    let v2 = vid - 42u;
    let seg = v2 / 6u;
    let tri = v2 % 6u;
    let p0 = voronoiPolyVert(seg, seed) * scale.xy;
    let p1 = voronoiPolyVert(seg + 1u, seed) * scale.xy;
    let isP1 = tri == 1u || tri == 4u || tri == 5u;
    let isBack = tri == 2u || tri == 3u || tri == 5u;
    let xy = select(p0, p1, isP1);
    pLocal = vec3f(xy.x, xy.y, select(halfT, -halfT, isBack));
    let edge = p1 - p0;
    nLocal = normalize(vec3f(edge.y, -edge.x, 0.0));
    faceKind = 0.5;
  }
  let world = posActive.xyz + rotEuler(pLocal, rotSeed.xyz);
  let normal = normalize(rotEuler(nLocal, rotSeed.xyz));
  o.pos = project(world);
  o.world = world;
  o.normal = normal;
  o.uv = pLocal.xy * 0.35 + 0.5;
  o.info = vec4f(2.0, seed, faceKind, posActive.w);
  return o;
}

// ============================================================================
// Scale 3: Steel Rebar & Glass Splinters (elongated rods & razor-sharp shards)
// ============================================================================
@vertex fn collapseSplinter(
  @builtin(vertex_index) vid: u32,
  @location(0) posLen: vec4f,   // xyz = pos, w = length
  @location(1) rotKind: vec4f   // xyz = rot, w = kind (0=rebar, 1=glass)
) -> DebrisOut {
  var o: DebrisOut;
  if (posLen.w < 0.05) {
    o.pos = vec4f(2.0, 2.0, 2.0, 1.0);
    return o;
  }
  // 12-vertex elongated triangular/diamond wedge (4 faces x 3 verts, zero cubes!)
  let isGlass = rotKind.w > 0.5;
  let L = posLen.w;
  let W = select(0.055, 0.19, isGlass);
  let T = select(0.055, 0.025, isGlass);
  let v0 = vec3f(0.0, L * 0.55, 0.0);
  let v1 = vec3f(-W, -L * 0.45, T);
  let v2 = vec3f(W, -L * 0.38, T * 0.4);
  let v3 = vec3f(0.0, -L * 0.48, -T);
  let idx = array<u32, 12>(0u, 1u, 2u, 0u, 2u, 3u, 0u, 3u, 1u, 1u, 3u, 2u)[vid];
  var pLocal = v0;
  if (idx == 1u) { pLocal = v1; }
  else if (idx == 2u) { pLocal = v2; }
  else if (idx == 3u) { pLocal = v3; }
  // Slight plastic bend on steel rebar
  if (!isGlass) { pLocal.x += pLocal.y * pLocal.y * 0.08; }
  let nLocal = normalize(select(vec3f(0.2, 0.3, 0.9), vec3f(-0.4, 0.2, -0.85), vid >= 6u));
  let world = posLen.xyz + rotEuler(pLocal, rotKind.xyz);
  let normal = normalize(rotEuler(nLocal, rotKind.xyz));
  o.pos = project(world);
  o.world = world;
  o.normal = normal;
  o.uv = pLocal.xy;
  o.info = vec4f(select(3.0, 4.0, isGlass), L, rotKind.w, 1.0);
  return o;
}

// ============================================================================
// Scale 4: Local 32x32 Rubble Talus Heightmap (angle-of-repose concrete mound)
// ============================================================================
fn talusAt(gx: i32, gz: i32) -> f32 {
  let cx = clamp(gx, 0, 31);
  let cz = clamp(gz, 0, 31);
  return talusMap[u32(cz * 32 + cx)];
}

@vertex fn collapseTalus(@builtin(vertex_index) vid: u32) -> DebrisOut {
  var o: DebrisOut;
  if (collapseInfo.origin.w < 0.5) {
    o.pos = vec4f(2.0, 2.0, 2.0, 1.0);
    return o;
  }
  let cell = vid / 6u;
  let tri = vid % 6u;
  let gx0 = i32(cell % 31u);
  let gz0 = i32(cell / 31u);
  let dx = array<i32, 6>(0, 1, 0, 0, 1, 1)[tri];
  let dz = array<i32, 6>(0, 0, 1, 1, 0, 1)[tri];
  let gx = gx0 + dx;
  let gz = gz0 + dz;

  let h00 = talusAt(gx0, gz0);
  let h10 = talusAt(gx0 + 1, gz0);
  let h01 = talusAt(gx0, gz0 + 1);
  let h11 = talusAt(gx0 + 1, gz0 + 1);
  if (max(max(h00, h10), max(h01, h11)) < 0.04) {
    o.pos = vec4f(2.0, 2.0, 2.0, 1.0);
    return o;
  }

  let spanX = collapseInfo.extents.x * 2.0 + 18.0;
  let spanZ = collapseInfo.extents.z * 2.0 + 18.0;
  let u = f32(gx) / 31.0;
  let v = f32(gz) / 31.0;
  let wx = collapseInfo.origin.x + (u - 0.5) * spanX;
  let wz = collapseInfo.origin.z + (v - 0.5) * spanZ;
  let h = talusAt(gx, gz);
  let rocky = (hash(vec2f(f32(gx) * 1.37, f32(gz) * 2.13)) - 0.35) * min(0.65, h * 0.32);
  let wy = collapseInfo.origin.y + h + rocky;

  let dHx = (talusAt(gx + 1, gz) - talusAt(gx - 1, gz)) / (2.0 * spanX / 31.0);
  let dHz = (talusAt(gx, gz + 1) - talusAt(gx, gz - 1)) / (2.0 * spanZ / 31.0);
  let normal = normalize(vec3f(-dHx, 1.0, -dHz));

  o.pos = project(vec3f(wx, wy, wz));
  o.world = vec3f(wx, wy, wz);
  o.normal = normal;
  o.uv = vec2f(u, v) * 14.0;
  o.info = vec4f(5.0, h, rocky, 1.0);
  return o;
}

// Unified PBR + POM-inspired debris fragment shader for all 4 scales
@fragment fn collapseDebrisFrag(o: DebrisOut) -> @location(0) vec4f {
  let kind = o.info.x;
  let n = normalize(o.normal);
  let view = normalize(c.eye.xyz - o.world);
  let lightDir = sunDir();
  let keyCol = collapseKeyLight();
  let bleed = collapseStreetBleed(o.world);
  let ndl = max(dot(n, lightDir), 0.0);
  let night = c.params.z >= 3.0;
  let amb = select(vec3f(0.32, 0.36, 0.42), vec3f(0.10, 0.13, 0.18), night);

  // Aggregate concrete grain
  let grain = hash(floor(o.world.xz * 7.5 + o.world.y * 5.3));
  let fine = hash(floor(o.world.xy * 19.0 + o.world.z * 11.0));
  var albedo = vec3f(0.36, 0.35, 0.34) * (0.78 + 0.38 * grain);
  var spec = 0.08;
  var emit = vec3f(0.0);

  if (kind < 0.5) {
    // Scale 1: Floor slab (cracked reinforced concrete + glowing broken office ceiling strips)
    let edgeDark = smoothstep(0.0, 0.25, abs(n.y));
    albedo = mix(vec3f(0.24, 0.23, 0.22), vec3f(0.42, 0.40, 0.38), edgeDark) * (0.8 + 0.35 * grain);
    // Subtle warm interior ceiling light on upper yielding slabs
    if (n.y < -0.35 && o.info.w < 1.8) {
      let strip = step(0.72, fract(o.world.x * 0.45 + o.world.z * 0.45));
      emit = vec3f(0.95, 0.72, 0.38) * strip * (1.0 - clamp(o.info.w * 0.5, 0.0, 0.85)) * 0.75;
    }
  } else if (kind < 1.5) {
    // Scale 1b: Central elevator core (dark ribbed reinforced concrete shaft)
    let rib = 0.78 + 0.22 * smoothstep(0.1, 0.25, fract(o.world.y * 0.55));
    albedo = vec3f(0.22, 0.22, 0.24) * rib * (0.82 + 0.32 * grain);
  } else if (kind < 2.5) {
    // Scale 2: Dual-face Voronoi cladding panel
    if (o.info.z > 0.75) {
      // Exterior face: retain building facade & window POM recess shading!
      let bay = fract(o.uv * vec2f(2.4, 1.8));
      let inWin = bay.x > 0.16 && bay.x < 0.84 && bay.y > 0.18 && bay.y < 0.82;
      if (inWin) {
        let lit = step(0.58, hash(vec2f(o.info.y, floor(o.uv.x * 2.4))));
        albedo = vec3f(0.08, 0.12, 0.16);
        spec = 0.72;
        if (lit > 0.5) {
          emit = mix(vec3f(1.0, 0.68, 0.34), bleed, select(0.15, 0.55, c.params.z == 5.0)) * 0.85;
        }
      } else {
        // Masonry / spandrel exterior
        albedo = vec3f(0.46, 0.43, 0.39) * (0.84 + 0.28 * fine);
        spec = 0.12;
      }
    } else {
      // Interior fracture cut & jagged rim: raw crushed aggregate concrete + dark fractures
      let gravel = step(0.62, fine) * 0.18 - step(0.85, grain) * 0.14;
      albedo = (vec3f(0.52, 0.50, 0.47) + gravel) * select(0.76, 0.92, o.info.z < 0.25);
      spec = 0.04;
    }
  } else if (kind < 3.5) {
    // Scale 3a: Steel rebar rod (dark oxidized steel)
    albedo = vec3f(0.16, 0.12, 0.10);
    spec = 0.55;
  } else if (kind < 4.5) {
    // Scale 3b: Shattered window glass splinter (bright glinting specular shard)
    albedo = vec3f(0.45, 0.68, 0.82);
    spec = 0.95;
    let glint = pow(max(dot(reflect(-view, n), lightDir), 0.0), 18.0);
    emit = (keyCol + bleed * 0.8) * (0.28 + 1.6 * glint);
  } else {
    // Scale 4: 32x32 rubble talus heightmap (dust-coated pulverized concrete chunks)
    let chunk = hash(floor(o.uv * 4.5));
    let dustCoat = smoothstep(0.35, 0.92, n.y);
    albedo = mix(vec3f(0.24, 0.23, 0.22), vec3f(0.56, 0.54, 0.51), dustCoat * 0.68 + chunk * 0.32);
    spec = 0.05;
  }

  let halfV = normalize(lightDir + view);
  let specTerm = pow(max(dot(n, halfV), 0.0), select(24.0, 64.0, spec > 0.5)) * spec;
  let streetGlow = bleed * exp(-max(0.0, o.world.y) * 0.055) * 0.36;
  // Self-apply Mode 2 canyon occlusion slightly for deep rubble crevices
  let occ = sampleCollapseOcclusion(o.world, n);
  let ao = 1.0 - occ.x * 0.38 - occ.z * 0.22;
  let lit = albedo * (amb + keyCol * ndl * 0.95 + streetGlow) * ao + (keyCol + bleed * 0.4) * specTerm + emit;
  return vec4f(aerial(lit, o.world), 1.0);
}

// ============================================================================
// Mode 2 Multi-Scatter Collapse Dust Plume (Quarter-Res Raymarch + 4-Tap Tent)
// Matches cloud-bank.wgsl 2x2 ordered step jitter + 4-tap bilinear tent recon!
// ============================================================================
fn dustDensity(p: vec3f) -> vec2f {
  // Returns vec2f(density, heightNorm)
  let base = collapseInfo.origin.xyz;
  let surgeR = max(8.0, collapseInfo.surge.x);
  let surgeH = max(6.0, collapseInfo.surge.y);
  let densScale = collapseInfo.surge.z;
  if (densScale < 0.01) { return vec2f(0.0); }

  let rel = p - base;
  let rXZ = length(rel.xz);
  let y = rel.y;
  if (y < -1.5 || y > surgeH * 1.25 || rXZ > surgeR * 1.25) { return vec2f(0.0); }

  // Swirling pyroclastic noise animated outward & upward
  let t = collapseInfo.extents.w;
  let q1 = p * 0.042 - vec3f(0.0, t * 0.22, 0.0);
  let q2 = p * 0.095 - vec3f(rel.x * 0.02, t * 0.38, rel.z * 0.02);
  let n1 = textureSampleLevel(dustNoise, dustWrap, q1, 0.0).r;
  let n2 = textureSampleLevel(dustNoise, dustWrap, q2, 0.0).r;
  let fbm = n1 * 0.65 + n2 * 0.35;

  // 1) Ground-hugging pyroclastic base-surge torus billowing down the avenue
  let baseH = 9.5 + surgeR * 0.16;
  let rNorm = rXZ / surgeR;
  let surgeShape = (1.0 - smoothstep(0.45, 1.08, rNorm)) * (1.0 - smoothstep(0.0, baseH, max(0.0, y))) * smoothstep(-1.2, 1.2, y);
  // Billowing rolling front rim near rNorm ~ 0.65..0.95
  let rimBoost = exp(-pow((rNorm - 0.72) * 3.6, 2.0)) * 0.55;

  // 2) Rising central collapse column around the falling tower
  let colR = max(collapseInfo.extents.x, collapseInfo.extents.z) * (0.95 + 0.32 * clamp(y / surgeH, 0.0, 1.0));
  let hNorm = clamp(y / surgeH, 0.0, 1.0);
  let colShape = (1.0 - smoothstep(0.35, 1.15, rXZ / colR)) * (1.0 - smoothstep(0.68, 1.05, hNorm)) * smoothstep(-0.5, 2.0, y);

  let raw = max(surgeShape * (1.0 + rimBoost), colShape * 0.92);
  let sculpted = saturate((raw + (fbm - 0.42) * 0.78) * 2.4) * raw;
  return vec2f(sculpted * densScale, hNorm);
}

fn evalMode2DustLight(tau: f32, mu: f32, h: f32, age: f32, p: vec3f) -> vec3f {
  let tauS = clamp(1.0 - 1.0 / (1.0 + 0.32 * tau), 0.0, 1.0);
  let x = (0.5 + tauS * 31.0) / 32.0;
  let y = (0.5 + clamp(mu * 0.5 + 0.5, 0.0, 1.0) * 15.0) / 16.0;
  let aCl = clamp(age, 0.0, 1.0) * 7.0;
  let hCl = clamp(h, 0.0, 1.0) * 7.0;
  let k0 = floor(aCl);
  let k1 = min(7.0, k0 + 1.0);
  let s0 = textureSampleLevel(dustLut, linearSampler, vec3f(x, y, (k0 * 8.0 + 0.5 + hCl) / 64.0), 0.0);
  let s1 = textureSampleLevel(dustLut, linearSampler, vec3f(x, y, (k1 * 8.0 + 0.5 + hCl) / 64.0), 0.0);
  let pred = mix(s0, s1, aCl - k0);

  let keyCol = collapseKeyLight();
  let bleedCol = collapseStreetBleed(p);
  let night = c.params.z >= 3.0;
  let skyCol = select(vec3f(0.55, 0.68, 0.86), vec3f(0.16, 0.20, 0.26), night);
  let dustTint = vec3f(0.64, 0.61, 0.58);

  let lit = dustTint * (
    keyCol * (pred.r * 1.15 + pred.a * 0.35) +
    skyCol * (pred.g * 0.90) +
    bleedCol * (pred.b * select(0.25, 0.72, night))
  );
  return lit;
}

@fragment fn dustMarch(@builtin(position) pix: vec4f) -> @location(0) vec4f {
  if (collapseInfo.origin.w < 0.5 || collapseInfo.surge.z < 0.01) { return vec4f(0.0); }
  let qSize = ceil(c.screen.xy / 4.0);
  let uv = pix.xy / qSize;
  let r = pixelRay(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0));
  let eye = c.eye.xyz;

  // Ray-sphere bound around the dust plume for fast early-out
  let center = collapseInfo.origin.xyz + vec3f(0.0, collapseInfo.surge.y * 0.42, 0.0);
  let boundR = max(collapseInfo.surge.x * 1.25, collapseInfo.surge.y * 0.78);
  let oc = eye - center;
  let b = dot(oc, r);
  let disc = b * b - (dot(oc, oc) - boundR * boundR);
  if (disc <= 0.0) { return vec4f(0.0); }
  let sq = sqrt(disc);
  let tStart = max(0.5, -b - sq);
  let tEnd = min(260.0, -b + sq);
  if (tStart >= tEnd) { return vec4f(0.0); }

  // Sample scene depth at matching full-res pixel so dust occludes cleanly behind foreground cars/buildings
  let fullPix = clamp(vec2i(uv * c.screen.xy), vec2i(0), vec2i(c.screen.xy) - vec2i(1));
  let rawDepth = textureLoad(sceneDepth, fullPix, 0);
  let sceneDist = 0.12 / max(0.000001, (1.0 - rawDepth) * dot(r, pixelRay(vec2f(0.0))));
  let marchEnd = min(tEnd, sceneDist);
  if (tStart >= marchEnd) { return vec4f(0.0); }

  let lDir = sunDir();
  let mu = dot(r, lDir);
  let age = clamp(collapseInfo.extents.w / 6.0, 0.0, 1.0);
  let span = marchEnd - tStart;
  let stepLen = max(1.6, span / 24.0);

  // 2x2 ordered step offset cancelled exactly by dustOver's 4-tap tent filter (matches cloud-bank.wgsl)
  let cell = vec2u(pix.xy) & vec2u(1u);
  let dither = (f32((2u * cell.x + 3u * cell.y) & 3u) + 0.5) * 0.25;
  var t = tStart + dither * stepLen;

  var col = vec3f(0.0);
  var trans = 1.0;
  for (var i = 0; i < 26; i++) {
    if (t >= marchEnd || trans < 0.03) { break; }
    let p = eye + r * t;
    let dh = dustDensity(p);
    if (dh.x > 0.01) {
      // 2-tap directional shadow optical depth toward key light
      let tau = (dustDensity(p + lDir * 6.5).x * 1.4 + dustDensity(p + lDir * 18.0).x * 2.2) * 3.2;
      let lit = evalMode2DustLight(tau, mu, dh.y, age, p);
      let softDepth = saturate((sceneDist - t) * 0.22);
      let a = (1.0 - exp(-dh.x * stepLen * 0.155)) * softDepth;
      let rad = mix(lit, airlight(r), smoothstep(140.0, 420.0, t));
      col += trans * a * rad;
      trans *= 1.0 - a;
    }
    t += stepLen;
  }
  return vec4f(col, 1.0 - trans);
}

@fragment fn dustOver(@builtin(position) pix: vec4f) -> @location(0) vec4f {
  if (collapseInfo.origin.w < 0.5 || collapseInfo.surge.z < 0.01) { return vec4f(0.0); }
  let uv = pix.xy / c.screen.xy;
  // Exact 4-tap bilinear tent reconstruction from cloud-bank.wgsl (removes 2x2 jitter with zero motion ripples)
  let size = vec2f(textureDimensions(dustTex));
  let q = uv * size - 0.5;
  let base = floor(q);
  let f = q - base;
  var wx = array<f32, 4>((1.0 - f.x) * 0.25, 0.5 - f.x * 0.25, 0.25 + f.x * 0.25, f.x * 0.25);
  var wy = array<f32, 4>((1.0 - f.y) * 0.25, 0.5 - f.y * 0.25, 0.25 + f.y * 0.25, f.y * 0.25);
  let low = vec2f(wx[0] + wx[1], wy[0] + wy[1]);
  let a = base - 1.0 + vec2f(wx[1], wy[1]) / low;
  let b = base + 1.0 + vec2f(wx[3], wy[3]) / (1.0 - low);
  var layer = vec4f(0.0);
  for (var k = 0; k < 4; k++) {
    let right = (k & 1) == 1;
    let down = k > 1;
    let tap = (vec2f(select(a.x, b.x, right), select(a.y, b.y, down)) + 0.5) / size;
    let w = select(low.x, 1.0 - low.x, right) * select(low.y, 1.0 - low.y, down);
    layer += textureSampleLevel(dustTex, linearSampler, tap, 0.0) * w;
  }
  return layer;
}
