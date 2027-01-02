// Building collapse geometry and the pyroclastic plume, appended to Slop City's main module.
// drive.wgsl owns the lighting: collapseDebrisFrag, collapseShellFrag and collapseBurstFrag.

struct CollapseUniform {
  origin: vec4f,  // tower base centre, w = staged (0 or 1)
  extents: vec4f, // half width, height, half depth, seconds since the first charge
  surge: vec4f,   // ground-surge radius, column height, dust density, stress energy
  core: vec4f,    // elevator core height, tilt x, tilt z, seed
  tower: vec4f,   // storeys, storey height, roof height now, lights still on (0..1)
  facade: vec4u,  // material code, elevation seed
  flashes: array<vec4f, 4>, // arc position, intensity
}
// One storey: live floor and ceiling poses, then the pose at the moment its cladding let go.
struct Storey {
  low: vec4f,      // floor position, seconds since the cladding broke (-1 while intact)
  high: vec4f,     // ceiling position, seconds since the columns yielded (-1 while standing)
  lowTurn: vec4f,  // floor rotation, half width
  highTurn: vec4f, // ceiling rotation, half depth
  brokenLow: vec4f,
  brokenHigh: vec4f,
  brokenTurn: vec4f,
  fling: vec4f,    // block velocity when it broke
  yieldLow: vec4f, // the same pair of poses when the columns went
  yieldHigh: vec4f,
}

@group(0) @binding(46) var<uniform> collapseInfo: CollapseUniform;
@group(0) @binding(47) var occLut: texture_3d<f32>;
@group(0) @binding(48) var<storage, read> talusMap: array<f32, 1024>;
@group(0) @binding(49) var dustLut: texture_3d<f32>;
@group(0) @binding(50) var dustTex: texture_2d<f32>;
@group(0) @binding(51) var billows: texture_3d<f32>;
@group(0) @binding(52) var dustWrap: sampler;
@group(0) @binding(53) var<storage, read> storeys: array<Storey, 16>;
@group(0) @binding(54) var billowsOut: texture_storage_3d<rgba8snorm, write>;
override stepScale: f32 = 1.0;

// ============================================================================
// 64^3 tiling volume: rgb = curl of a Perlin vector potential, a = Worley billow fbm
// ============================================================================
fn scramble(p: vec3i, period: i32) -> vec3u {
  let q = vec3u((p % period + period) % period);
  var v = q * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
fn lattice(p: vec3i, period: i32) -> vec3f {
  return vec3f(scramble(p, period) & vec3u(0xffffu)) / 65535.0;
}
fn worley(p: vec3f, period: i32) -> f32 {
  let cell = vec3i(floor(p));
  var near = 9.0;
  for (var k = 0; k < 27; k++) {
    let o = vec3i(k % 3, (k / 3) % 3, k / 9) - 1;
    let d = vec3f(cell + o) + lattice(cell + o, period) - p;
    near = min(near, dot(d, d));
  }
  return 1.0 - sqrt(near);
}
fn potential(p: vec3f, period: i32) -> vec3f {
  let cell = vec3i(floor(p));
  let f = p - floor(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  var sum = vec3f(0.0);
  for (var k = 0; k < 8; k++) {
    let o = vec3i(k & 1, (k >> 1) & 1, k >> 2);
    let w = mix(1.0 - u, u, vec3f(o));
    let d = f - vec3f(o);
    let g = lattice(cell + o, period) * 2.0 - 1.0;
    sum += w.x * w.y * w.z * vec3f(dot(g, d), dot(g.yzx, d), dot(g.zxy, d));
  }
  return sum;
}
@compute @workgroup_size(4, 4, 4)
fn bakeBillows(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec3f(id) + 0.5) / 64.0;
  let e = 1.0 / 64.0;
  let dx = potential((p + vec3f(e, 0.0, 0.0)) * 4.0, 4) - potential((p - vec3f(e, 0.0, 0.0)) * 4.0, 4);
  let dy = potential((p + vec3f(0.0, e, 0.0)) * 4.0, 4) - potential((p - vec3f(0.0, e, 0.0)) * 4.0, 4);
  let dz = potential((p + vec3f(0.0, 0.0, e)) * 4.0, 4) - potential((p - vec3f(0.0, 0.0, e)) * 4.0, 4);
  let curl = vec3f(dy.z - dz.y, dz.x - dx.z, dx.y - dy.x) / (8.0 * e);
  let puff = worley(p * 4.0, 4) * 0.56 + worley(p * 8.0, 8) * 0.29 + worley(p * 16.0, 16) * 0.15;
  textureStore(billowsOut, vec3i(id), vec4f(clamp(curl, vec3f(-1.0), vec3f(1.0)), saturate(puff) * 2.0 - 1.0));
}

// Baked 1,104 B Relic Mode 2 canyon occlusion and stress darkening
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
  let fScaled = facing * 7.0;
  let s0 = textureSampleLevel(occLut, linearSampler, vec3f(x, y, (k0 * 8.0 + 0.5 + fScaled) / 32.0), 0.0);
  let s1 = textureSampleLevel(occLut, linearSampler, vec3f(x, y, (k1 * 8.0 + 0.5 + fScaled) / 32.0), 0.0);
  return mix(s0, s1, pScaled - k0) * smoothstep(0.0, 0.1, prog);
}

fn rotEuler(v: vec3f, r: vec3f) -> vec3f {
  let cx = cos(r.x); let sx = sin(r.x);
  let cy = cos(r.y); let sy = sin(r.y);
  let cz = cos(r.z); let sz = sin(r.z);
  let p1 = vec3f(v.x, v.y * cx - v.z * sx, v.y * sx + v.z * cx);
  let p2 = vec3f(p1.x * cy + p1.z * sy, p1.y, -p1.x * sy + p1.z * cy);
  return vec3f(p2.x * cz - p2.y * sz, p2.x * sz + p2.y * cz, p2.z);
}

const SLAB: f32 = 0.0;
const CORE: f32 = 1.0;
const CLADDING: f32 = 2.0;
const REBAR: f32 = 3.0;
const GLASS: f32 = 4.0;
const TALUS: f32 = 5.0;
const STEEL: f32 = 6.0;
const OFFSCREEN: vec4f = vec4f(2.0, 2.0, 2.0, 1.0);

struct DebrisOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) local: vec3f, // metres in the piece's own frame, so grain tumbles with it
  @location(3) @interpolate(flat) info: vec4f, // kind, seed, stress or face, yield state
}

fn cubeCorner(vid: u32) -> vec3f {
  let k = (vid / 6u) * 4u + array<u32, 6>(0u, 1u, 2u, 2u, 1u, 3u)[vid % 6u];
  let q = vec3f(f32(k & 1u), f32((k >> 1u) & 1u), f32((k >> 2u) & 1u)) - 0.5;
  return select(select(q, q.yzx, k < 16u), q.zxy, k < 8u);
}
fn cubeNormal(vid: u32) -> vec3f {
  let k = (vid / 6u) * 4u;
  return select(select(vec3f(0.0, 0.0, 1.0), vec3f(0.0, 1.0, 0.0), k < 16u), vec3f(1.0, 0.0, 0.0), k < 8u) *
    select(-1.0, 1.0, ((k >> 2u) & 1u) == 1u);
}

// ============================================================================
// Floor slabs, roof, penthouse and elevator core
// ============================================================================
@vertex fn collapseSlab(
  @builtin(vertex_index) vid: u32,
  @builtin(instance_index) iid: u32,
  @location(0) posYield: vec4f,
  @location(1) rotStress: vec4f,
  @location(2) dims: vec4f, // half extents, w = kind (0 slab, 1 core)
) -> DebrisOut {
  var o: DebrisOut;
  let local = cubeCorner(vid);
  let nLocal = cubeNormal(vid);
  var shape = local * dims.xyz * 2.0;
  if (dims.w < 0.5 && posYield.w > 0.5) {
    let chip = hash(vec2f(f32(iid) * 3.7 + sign(local.x) * 1.9, sign(local.z) * 5.3));
    shape.x *= 0.82 + 0.16 * chip;
    shape.z *= 0.84 + 0.14 * fract(chip * 7.31);
    shape.y += (chip - 0.5) * 0.3 * (1.0 - abs(nLocal.y));
  }
  o.world = posYield.xyz + rotEuler(shape, rotStress.xyz);
  o.normal = rotEuler(nLocal, rotStress.xyz);
  o.pos = project(o.world);
  o.local = shape;
  o.info = vec4f(dims.w, f32(iid) + collapseInfo.core.w * 0.01, rotStress.w, posYield.w);
  return o;
}

// ============================================================================
// Facade shell. Each storey carries 80 tiles on a jittered lattice: seamless while it stands,
// then every tile tears off along the lattice and falls on its own arc.
// ============================================================================
const TILES: u32 = 80u;
struct ShellOut {
  @builtin(position) pos: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) at: vec2f,    // across the elevation and up the tower, each -0.5..0.5
  @location(3) local: vec3f, // metres in the tile's own frame
  @location(4) @interpolate(flat) info: vec4f, // face (1 outside, 0 inside, 0.5 torn edge), broken age, yield age, tile seed
  @location(5) @interpolate(flat) wall: u32,   // +x, -x, +z, -z
}
fn wallNormal(wall: u32) -> vec3f {
  return array<vec3f, 4>(vec3f(1.0, 0.0, 0.0), vec3f(-1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), vec3f(0.0, 0.0, -1.0))[wall];
}
fn wallTangent(wall: u32) -> vec3f {
  return select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), wall < 2u);
}
fn wallPoint(wall: u32, across: f32, inset: f32, half: vec2f) -> vec3f {
  let out = select(half.y, half.x, wall < 2u) - inset;
  let along = select(half.x, half.y, wall < 2u) - inset * 0.98;
  return wallNormal(wall) * out + wallTangent(wall) * across * along;
}
@vertex fn collapseShell(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> ShellOut {
  var o: ShellOut;
  let level = iid / TILES;
  let piece = iid % TILES;
  let wall = piece / 20u;
  let column = (piece % 20u) % 10u;
  let row = (piece % 20u) / 10u;
  let s = storeys[level];
  let count = collapseInfo.tower.x;
  let storeyH = collapseInfo.tower.y;
  let q = cubeCorner(vid) + 0.5; // x across, y up, z outward
  let nTile = cubeNormal(vid);
  let gx = column + select(0u, 1u, q.x > 0.5);
  let gy = row + select(0u, 1u, q.y > 0.5);
  let salt = f32(level * 4u + wall) * 7.13;
  let jitter = vec2f(hash(vec2f(f32(gx) * 1.7 + salt, f32(gy) * 3.1)), hash(vec2f(f32(gy) * 2.3 + salt, f32(gx) * 5.9))) - 0.5;
  let u = (f32(gx) + jitter.x * 0.62 * f32(gx > 0u && gx < 10u)) / 10.0;
  let v = (f32(gy) + jitter.y * 0.62 * f32(gy == 1u)) / 2.0;
  let depth = select(0.0, 0.34, q.z < 0.5);
  let half = vec2f(s.lowTurn.w, s.highTurn.w);
  let off = wallPoint(wall, u * 2.0 - 1.0, depth, half);
  let seed = hash(vec2f(f32(iid) * 0.37, 4.1));
  let seed2 = hash(vec2f(f32(iid) * 0.71, 9.7));
  let n = wallNormal(wall);
  let tangent = wallTangent(wall);
  let restNormal = tangent * nTile.x + vec3f(0.0, nTile.y, 0.0) + n * nTile.z;

  o.at = vec2f(u - 0.5, (f32(level) + v) / count - 0.5);
  o.info = vec4f(select(select(0.5, 0.0, nTile.z < -0.5), 1.0, nTile.z > 0.5), s.low.w, s.high.w, seed);
  o.wall = wall;
  o.local = vec3f((u - 0.5) * 2.0 * select(half.x, half.y, wall < 2u), (f32(level) + v) * storeyH, depth);

  // The first shock strips ragged bays and bares the steel. The rest holds until the storey is crushed.
  let ragged = hash(vec2f(f32(level) * 3.1 + f32(wall) * 11.7, f32(column / 2u) * 1.9)) * 0.72 + seed2 * 0.28;
  let stripped = ragged > 0.68 && s.high.w >= 0.0;
  let since = select(s.low.w, s.high.w, stripped) - seed2 * 0.12;
  if (since < 0.0) {
    var foot = s.low.xyz + rotEuler(off, s.lowTurn.xyz);
    if (level == 0u && v == 0.0) { foot.y -= 2.4; }
    let parapet = select(0.0, 1.0, f32(level) + 1.5 > count);
    let head = s.high.xyz + rotEuler(off, s.highTurn.xyz) + vec3f(0.0, parapet, 0.0);
    o.world = mix(foot, head, v);
    o.normal = rotEuler(restNormal, mix(s.lowTurn.xyz, s.highTurn.xyz, v));
    o.pos = project(o.world);
    return o;
  }

  // Ballistic tile: blown out by the air it traps, tumbling until it meets the street.
  let at = vec2f((f32(column) + 0.5) / 10.0, (f32(row) + 0.5) / 2.0);
  let hub = wallPoint(wall, at.x * 2.0 - 1.0, 0.17, half);
  let fromLow = select(s.brokenLow.xyz, s.yieldLow.xyz, stripped);
  let fromHigh = select(s.brokenHigh.xyz, s.yieldHigh.xyz, stripped);
  let fromTurn = select(s.brokenTurn.xyz, vec3f(0.0), stripped);
  let start = mix(fromLow, fromHigh, at.y) + rotEuler(hub, fromTurn);
  let velocity = select(s.fling.xyz, vec3f(0.0), stripped) + n * (1.6 + 6.4 * seed * seed) + tangent * (seed2 - 0.5) * 3.2 + vec3f(0.0, (seed2 - 0.35) * 3.0, 0.0);
  let drop = max(0.0, start.y - surfaceAt(start.x, start.z) - 0.2);
  let gravity = 9.2;
  let landing = (velocity.y + sqrt(velocity.y * velocity.y + 2.0 * gravity * drop)) / gravity;
  let t = min(since, landing);
  var hubNow = start + velocity * t - vec3f(0.0, 0.5 * gravity * t * t, 0.0);
  hubNow.y = max(hubNow.y, surfaceAt(hubNow.x, hubNow.z) + 0.12 + 0.35 * seed);
  let spin = (vec3f(seed, seed2, fract(seed * 17.3)) - 0.5) * vec3f(5.2, 3.4, 5.2) * t;
  let shard = rotEuler(off - hub, fromTurn) + vec3f(0.0, (v - at.y) * distance(fromLow, fromHigh), 0.0);
  o.world = hubNow + rotEuler(shard, spin);
  o.normal = rotEuler(restNormal, spin);
  o.pos = project(o.world);
  return o;
}

// ============================================================================
// Perimeter steel: twenty H-columns a storey, bowing out as the gap above them closes
// ============================================================================
const COLUMNS: u32 = 20u;
@vertex fn collapseColumn(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> DebrisOut {
  var o: DebrisOut;
  let level = iid / COLUMNS;
  let column = iid % COLUMNS;
  let wall = column / 5u;
  let s = storeys[level];
  let half = vec2f(s.lowTurn.w, s.highTurn.w);
  let n = wallNormal(wall);
  let tangent = wallTangent(wall);
  let across = (f32(column % 5u) + 0.5) / 5.0 * 2.0 - 1.0;
  let off = wallPoint(wall, across, 0.62, half);
  let foot = s.low.xyz + rotEuler(off, s.lowTurn.xyz);
  let head = s.high.xyz + rotEuler(off, s.highTurn.xyz);
  let seed = hash(vec2f(f32(iid) * 1.31, 2.7));

  let plate = vid / 12u; // two flanges, then the web
  let segment = (vid % 12u) / 6u;
  let k = array<u32, 6>(0u, 1u, 2u, 2u, 1u, 3u)[vid % 6u];
  let side = f32(k & 1u) - 0.5;
  let v = (f32(segment) + f32(k >> 1u)) * 0.5;
  let storeyH = collapseInfo.tower.y;
  let gap = distance(foot, head);
  let slack = sqrt(max(0.0, storeyH * storeyH - gap * gap));
  let bow = (n * (0.35 + 0.65 * seed) + tangent * (seed - 0.5) * 0.9) * min(2.1, slack * 0.5) * (1.0 - abs(v * 2.0 - 1.0));
  let flange = plate < 2u;
  let section = select(n * side * 0.44, tangent * side * 0.42 + n * (f32(plate) - 0.5) * 0.44, flange);
  o.world = mix(foot, head, v) + bow + section;
  o.normal = select(tangent, n, flange);
  o.pos = project(o.world);
  o.local = vec3f(side, v * storeyH, f32(plate));
  o.info = vec4f(STEEL, seed, s.high.w, slack / storeyH);
  return o;
}

// ============================================================================
// Torn cladding: seven-sided chunks, spalled narrower at the torn back and domed over it
// ============================================================================
const SPALL: f32 = 0.74;
fn voronoiPolyVert(idx: u32, seed: f32) -> vec2f {
  let a = (f32(idx % 7u) / 7.0) * 6.2831853 + hash(vec2f(seed, f32(idx % 7u))) * 0.5;
  let r = 0.3 + 0.24 * hash(vec2f(seed * 1.73 + 11.0, f32(idx % 7u) * 3.1));
  return vec2f(cos(a), sin(a)) * r;
}
@vertex fn collapseVoronoi(
  @builtin(vertex_index) vid: u32,
  @location(0) posActive: vec4f,
  @location(1) rotSeed: vec4f,
  @location(2) scale: vec4f,
) -> DebrisOut {
  var o: DebrisOut;
  if (posActive.w < 0.5) {
    o.pos = OFFSCREEN;
    return o;
  }
  let seed = rotSeed.w;
  var p = vec3f(0.0);
  var n = vec3f(0.0, 0.0, 1.0);
  var face = 0.5;
  let halfT = scale.z * 0.5;
  if (vid < 42u) {
    let back = vid >= 21u;
    let corner = vid % 3u;
    let seg = (vid % 21u) / 3u + select(0u, 1u, (corner == 2u) != (back && corner > 0u));
    let rim = voronoiPolyVert(seg, seed);
    p = vec3f(select(rim * select(1.0, SPALL, back), vec2f(0.0), corner == 0u) * scale.xy, select(halfT, -halfT, back));
    if (back && corner == 0u) { p.z -= halfT * (0.8 + 1.4 * fract(seed * 0.137)); }
    n = select(vec3f(0.0, 0.0, 1.0), normalize(vec3f(rim * 0.9, -1.0)), back && corner > 0u);
    if (back && corner == 0u) { n = vec3f(0.0, 0.0, -1.0); }
    face = select(1.0, 0.0, back);
  } else {
    let v = vid - 42u;
    let corner = v % 6u;
    let p0 = voronoiPolyVert(v / 6u, seed) * scale.xy;
    let p1 = voronoiPolyVert(v / 6u + 1u, seed) * scale.xy;
    let ahead = corner == 1u || corner == 4u || corner == 5u;
    let behind = corner == 2u || corner == 3u || corner == 5u;
    p = vec3f(select(p0, p1, ahead) * select(1.0, SPALL, behind), select(halfT, -halfT, behind));
    n = normalize(vec3f(normalize(vec2f(p1.y - p0.y, p0.x - p1.x)), -0.45));
  }
  o.world = posActive.xyz + rotEuler(p, rotSeed.xyz);
  o.normal = rotEuler(n, rotSeed.xyz);
  o.pos = project(o.world);
  o.local = p;
  o.info = vec4f(CLADDING, seed, face, posActive.w);
  return o;
}

// ============================================================================
// Rebar and window glass
// ============================================================================
@vertex fn collapseSplinter(
  @builtin(vertex_index) vid: u32,
  @location(0) posLen: vec4f,
  @location(1) rotKind: vec4f,
) -> DebrisOut {
  var o: DebrisOut;
  if (posLen.w < 0.05) {
    o.pos = OFFSCREEN;
    return o;
  }
  let glass = rotKind.w > 0.5;
  let len = posLen.w * select(0.9, 0.52, glass);
  let w = select(0.028, 0.16, glass);
  let t = select(0.028, 0.008, glass);
  let corners = array<vec3f, 4>(vec3f(0.0, len * 0.55, 0.0), vec3f(-w, -len * 0.45, t), vec3f(w, -len * 0.3, t * 0.4), vec3f(0.0, -len * 0.48, -t));
  let order = array<u32, 12>(0u, 1u, 2u, 0u, 2u, 3u, 0u, 3u, 1u, 1u, 3u, 2u);
  let first = vid / 3u * 3u;
  let a = corners[order[first]];
  var p = corners[order[vid]];
  let n = normalize(cross(corners[order[first + 1u]] - a, corners[order[first + 2u]] - a) + vec3f(0.0, 0.0, 1e-6));
  if (!glass) { p.x += p.y * p.y * 0.1; }
  o.world = posLen.xyz + rotEuler(p, rotKind.xyz);
  o.normal = rotEuler(n, rotKind.xyz);
  o.pos = project(o.world);
  o.local = p;
  o.info = vec4f(select(REBAR, GLASS, glass), len, 0.0, 1.0);
  return o;
}

// ============================================================================
// Rubble mound on the 32x32 talus heightmap, draped over the hill
// ============================================================================
fn talusAt(gx: i32, gz: i32) -> f32 {
  return talusMap[u32(clamp(gz, 0, 31) * 32 + clamp(gx, 0, 31))];
}
fn talusPoint(gx: i32, gz: i32) -> vec3f {
  let span = collapseInfo.extents.xz * 2.0 + 18.0;
  let chip = vec2f(hash(vec2f(f32(gx) * 1.37, f32(gz) * 2.13)), hash(vec2f(f32(gz) * 1.91, f32(gx) * 2.57))) - 0.5;
  let xz = collapseInfo.origin.xz + ((vec2f(f32(gx), f32(gz)) + chip * 0.7) / 31.0 - 0.5) * span;
  // The mound sinks under the street before the heightmap's edge, so it never ends in a straight line.
  let rim = min(min(gx, 31 - gx), min(gz, 31 - gz));
  let h = talusAt(gx, gz) * smoothstep(0.0, 6.0, f32(rim) + chip.x * 2.0 - 0.6);
  let hill = surfaceAt(xz.x, xz.y) - surfaceAt(collapseInfo.origin.x, collapseInfo.origin.z);
  return vec3f(xz.x, collapseInfo.origin.y + hill + h * (0.82 + 0.5 * chip.x) - 0.3 - 0.5 * (1.0 - smoothstep(0.0, 0.3, h)), xz.y);
}
@vertex fn collapseTalus(@builtin(vertex_index) vid: u32) -> DebrisOut {
  var o: DebrisOut;
  let cell = vid / 6u;
  let gx = i32(cell % 31u);
  let gz = i32(cell / 31u);
  let tallest = max(max(talusAt(gx, gz), talusAt(gx + 1, gz)), max(talusAt(gx, gz + 1), talusAt(gx + 1, gz + 1)));
  if (collapseInfo.origin.w < 0.5 || tallest < 0.05) {
    o.pos = OFFSCREEN;
    return o;
  }
  // Flat-shaded facets read as broken blocks. A smooth normal reads as sand.
  let second = vid % 6u > 2u;
  let corner = vid % 3u;
  let near = select(0, 1, second);
  let a = talusPoint(gx + near, gz + near);
  let b = talusPoint(gx + 1 - near, gz + near);
  let d = talusPoint(gx + near, gz + 1 - near);
  o.world = select(select(a, b, corner == 1u), d, corner == 2u);
  let n = normalize(cross(d - a, b - a));
  o.normal = n * select(-1.0, 1.0, n.y > 0.0);
  o.pos = project(o.world);
  o.local = o.world - collapseInfo.origin.xyz;
  o.info = vec4f(TALUS, hash(vec2f(f32(cell), f32(near))), 0.0, 1.0);
  return o;
}

// ============================================================================
// Pneumatic squibs and 0.18 s transformer arcs, one burst per storey event
// ============================================================================
const BURSTS: u32 = 64u;
const ARC_LIFE: f32 = 0.18;
struct BurstOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) world: vec3f,
  @location(2) @interpolate(flat) info: vec4f, // age, seed, arc (1) or dust (0), life left
}
@vertex fn collapseBurst(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> BurstOut {
  var o: BurstOut;
  let level = iid / BURSTS;
  let slot = iid % BURSTS;
  let s = storeys[level];
  let arc = slot >= 60u;
  let jet = slot / 6u;
  let puff = f32(slot % 6u);
  let crush = jet >= 5u;
  let broken = s.low.w >= 0.0;
  let age = select(s.high.w, s.low.w, select(crush, broken, arc));
  let life = select(select(1.15, 1.9, crush), ARC_LIFE, arc);
  if (age < 0.0 || age > life || slot == 63u) {
    o.pos = OFFSCREEN;
    return o;
  }
  let seed = hash(vec2f(f32(iid) * 0.713, 5.3));
  let jetSeed = hash(vec2f(f32(level * 10u + jet) * 1.17, 8.9));
  // Most vents face the avenue and the approaching camera.
  let avenue = select(0u, 1u, collapseInfo.origin.x > 0.0);
  let wall = select(select(3u, avenue, jetSeed > 0.55), 2u, jetSeed > 0.94);
  let half = vec2f(s.lowTurn.w, s.highTurn.w);
  let n = wallNormal(wall);
  let across = fract(jetSeed * 29.7 + select(0.0, seed * 3.0, arc)) * 1.7 - 0.85;
  let low = select(s.low.xyz, s.brokenLow.xyz, broken);
  let high = select(s.high.xyz, s.brokenHigh.xyz, broken);
  let vent = mix(low, high, select(0.55, 0.05 + 0.95 * fract(seed * 13.0), arc)) + rotEuler(wallPoint(wall, across, 0.0, half), s.lowTurn.xyz);
  let index = array<u32, 6>(0u, 1u, 2u, 2u, 1u, 3u)[vid];
  let k = vec2f(f32(index & 1u), f32(index >> 1u)) * 2.0 - 1.0;
  var at = vent;
  var size = 1.3 + 3.4 * seed * seed;
  if (!arc) {
    let thrust = select(7.5, 9.5, crush) * (0.7 + 0.6 * jetSeed);
    let reach = (1.0 - exp(-age * 3.4)) * thrust * (0.3 + puff * 0.14);
    at += n * reach + vec3f((seed - 0.5) * reach * 0.2, age * age * 0.5 - age * 0.3, (fract(seed * 7.0) - 0.5) * reach * 0.2);
    size = (0.42 + puff * 0.16 + (1.0 - exp(-age * 2.6)) * (0.9 + puff * 0.34)) * select(1.0, 1.7, crush);
  }
  let forward = normalize(at - c.eye.xyz);
  let right = normalize(cross(vec3f(0.0, 1.0, 0.0), forward));
  let up = cross(forward, right);
  // Each sprite stretches along its jet while the air still drives it, then relaxes into a billow.
  let flow = vec2f(dot(n, right), dot(n, up));
  let axis = select(normalize(flow + vec2f(1e-4, 0.0)), vec2f(1.0, 0.0), arc);
  let pull = select(1.0 + length(flow) * 2.1 * exp(-age * 2.0), 1.0, arc);
  let corner = axis * k.x * pull + vec2f(-axis.y, axis.x) * k.y;
  o.world = at + (right * corner.x + up * corner.y) * size - forward * select(0.0, 0.6, arc);
  o.pos = project(o.world);
  o.uv = k;
  o.info = vec4f(age, seed, f32(arc), 1.0 - age / life);
  return o;
}

// ============================================================================
// Pyroclastic plume. A metric distance to the cloud's hull is pushed in and out by the
// curl-advected Worley billow, so the surface folds like cauliflower instead of fading like fog.
// ============================================================================
struct Cloud { base: vec3f, radius: f32, top: f32, density: f32, head: f32, ground: f32 }
fn cloudNow() -> Cloud {
  let s = collapseInfo.surge;
  return Cloud(collapseInfo.origin.xyz, s.x, s.y, s.z, 3.0 + s.x * 0.2, 0.0);
}
// The avenue's own rise and fall, without the side streets' terraces.
fn hillAt(z: f32) -> f32 {
  let p = z + 468.0;
  return 8.6 * sin(p * 0.0165) + 4.2 * sin(p * 0.029 - 0.75) + 3.0 * cos(p * 0.0092 + 0.35) + 14.0;
}
// Metres inside the undisturbed hull. Negative outside.
fn hull(p: vec3f, k: Cloud) -> f32 {
  let rel = p - k.base;
  // The street channels the surge, so it runs further along the avenue than across it.
  let r = length(rel.xz * vec2f(1.0, 0.86));
  let y = p.y - k.ground;
  let lip = (r / max(6.0, k.radius) - 0.76) * 3.4;
  let crest = k.head * (0.62 + 0.72 * exp(-lip * lip));
  let skirt = min(k.radius - r, crest - y);
  let climb = saturate(rel.y / max(8.0, k.top));
  let girth = max(collapseInfo.extents.x, collapseInfo.extents.z) * (1.12 + 0.5 * sin(climb * 2.6)) + 0.1 * k.radius;
  let stalk = min(girth - length(rel.xz), k.top - rel.y);
  let blend = saturate(0.5 + (stalk - skirt) / 9.0);
  return mix(skirt, stalk, blend) + 4.5 * blend * (1.0 - blend);
}
fn cloudSpace(p: vec3f, k: Cloud) -> vec3f {
  // Folds grow with the front, as a real density current's do, and roll upward behind it.
  return (p - k.base) * (21.0 / (13.0 + 0.42 * k.radius)) - vec3f(0.0, 1.7 * collapseInfo.extents.w, 0.0);
}
fn foldDepth(k: Cloud) -> f32 { return 3.2 + 0.085 * k.radius; }
// Density, and how far this point stands proud of the creases between folds.
fn plumeDensity(p: vec3f, k: Cloud) -> vec2f {
  let fold = foldDepth(k);
  let inside = hull(p, k);
  if (inside < -fold) { return vec2f(0.0); }
  let q = cloudSpace(p, k);
  let broad = textureSampleLevel(billows, dustWrap, q / 31.0, 0.0);
  let drift = vec3f(0.0, -0.05 * collapseInfo.extents.w, 0.0);
  let fine = textureSampleLevel(billows, dustWrap, q / 9.7 + broad.rgb * 0.16 + drift, 0.0);
  let d = inside + (broad.a * 0.7 + fine.a * 0.46 + 0.02) * fold * 1.7 - 0.5;
  let y = p.y - k.ground;
  let settle = mix(1.0, 0.42, saturate(y / max(10.0, k.top)));
  let proud = saturate(0.42 + broad.a * 0.75 + fine.a * 0.95);
  // Creases run thin all the way in, so from inside the cloud opens into chambers instead of one flat wall.
  let chamber = mix(0.22, 1.0, smoothstep(0.12, 0.62, proud + 0.25 * broad.a));
  return vec2f(saturate(d * 0.85) * chamber * settle * smoothstep(-2.5, 0.2, y), proud);
}
// The light rays skip the fine folds.
fn plumeShade(p: vec3f, k: Cloud) -> f32 {
  let fold = foldDepth(k);
  let inside = hull(p, k);
  if (inside < -fold) { return 0.0; }
  let puff = textureSampleLevel(billows, dustWrap, cloudSpace(p, k) / 31.0, 0.0).a;
  return saturate((inside + puff * fold * 1.7 - 0.5) * 0.45);
}
fn dustScatter(tau: f32, mu: f32, h: f32, age: f32) -> vec4f {
  let tauS = clamp(1.0 - 1.0 / (1.0 + 0.32 * tau), 0.0, 1.0);
  let x = (0.5 + tauS * 31.0) / 32.0;
  let y = (0.5 + clamp(mu * 0.5 + 0.5, 0.0, 1.0) * 15.0) / 16.0;
  let a = clamp(age, 0.0, 1.0) * 7.0;
  let layer = clamp(h, 0.0, 1.0) * 7.0;
  let k0 = floor(a);
  let s0 = textureSampleLevel(dustLut, linearSampler, vec3f(x, y, (k0 * 8.0 + 0.5 + layer) / 64.0), 0.0);
  let s1 = textureSampleLevel(dustLut, linearSampler, vec3f(x, y, (min(7.0, k0 + 1.0) * 8.0 + 0.5 + layer) / 64.0), 0.0);
  return mix(s0, s1, a - k0);
}
fn arcGlow(p: vec3f) -> vec3f {
  var sum = 0.0;
  for (var i = 0; i < 4; i++) {
    let f = collapseInfo.flashes[i];
    let d = p - f.xyz;
    sum += f.w / (1.0 + dot(d, d) * 0.055);
  }
  return vec3f(0.62, 0.9, 1.15) * sum;
}
fn viewDistance(pixel: vec2i, ray: vec3f) -> f32 {
  let raw = textureLoad(sceneDepth, clamp(pixel, vec2i(0), vec2i(c.screen.xy) - 1), 0);
  return 0.12 / max(0.000001, (1.0 - raw) * dot(ray, pixelRay(vec2f(0.0))));
}
fn marchPixel(texel: vec2i, size: vec2f) -> vec2i {
  return vec2i((vec2f(texel) + 0.5) / size * c.screen.xy);
}

@fragment fn dustMarch(@builtin(position) pix: vec4f) -> @location(0) vec4f {
  let size = ceil(c.screen.xy * 0.5);
  let uv = pix.xy / size;
  let ray = pixelRay(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0));
  let eye = c.eye.xyz;
  var cloud = cloudNow();
  let margin = 9.0;
  let roof = max(cloud.top, cloud.head + 6.0) + margin;
  let reach = vec2f(cloud.radius + margin, (cloud.radius + margin) / 0.86);
  let lo = (cloud.base - vec3f(reach.x, 16.0, reach.y) - eye) / ray;
  let hi = (cloud.base + vec3f(reach.x, roof, reach.y) - eye) / ray;
  let near = min(lo, hi);
  let far = max(lo, hi);
  let start = max(0.4, max(near.x, max(near.y, near.z)));
  let sceneDist = viewDistance(marchPixel(vec2i(pix.xy), size), ray);
  let end = min(sceneDist, min(far.x, min(far.y, far.z)));
  if (start >= end) { return vec4f(0.0); }

  let key = sunDir();
  let district = c.params.z >= 5.0;
  let night = nightScene();
  let mu = dot(ray, key);
  let age = clamp(collapseInfo.extents.w / 6.0, 0.0, 1.0);
  let sun = select(select(vec3f(0.34, 0.36, 0.38), vec3f(1.5, 1.08, 0.66), clearSky()), moonlight(), district);
  let sky = select(vec3f(0.42, 0.5, 0.6), select(vec3f(0.112, 0.156, 0.223), vec3f(0.135, 0.172, 0.188), district), night);
  let behind = airlight(normalize(vec3f(ray.x * 0.6, 0.06, max(0.2, ray.z))));
  let forward = 0.35 + 1.25 * pow(max(0.0, mu), 7.0);
  let soot = vec3f(0.66, 0.6, 0.53);

  let cell = vec2u(pix.xy) & vec2u(1u);
  let dither = (f32((2u * cell.x + 3u * cell.y) & 3u) + 0.5) * 0.25;
  // Steps lengthen with distance. Inside the cloud the near ones stay short enough to fold past the lens.
  let pace = max(log((end + 9.0) / (start + 9.0)) / (30.0 * stepScale), 0.045);
  var col = vec3f(0.0);
  var trans = 1.0;
  for (var i = 0; i < 34; i++) {
    let t = (start + 9.0) * exp(pace * (f32(i) + dither)) - 9.0;
    if (t >= end || trans < 0.025) { break; }
    let stride = (t + 9.0) * pace;
    let p = eye + ray * t;
    cloud.ground = hillAt(p.z);
    let body = plumeDensity(p, cloud);
    let d = body.x * cloud.density;
    if (d <= 0.012) { continue; }
    let y = p.y - cloud.ground;
    let h = saturate(y / max(12.0, cloud.top));
    let tau = (plumeShade(p + key * 2.2, cloud) * 1.5 + plumeShade(p + key * 6.5, cloud) * 2.6 +
      plumeShade(p + key * 15.0, cloud) * 3.4) * cloud.density * 0.52;
    let learned = dustScatter(tau, mu, h, age);
    // Beer-powder: dark at the very skin, bright just behind it, black in the heart.
    let depth = tau + d * 0.35;
    let rim = (1.0 - exp(-2.0 * depth)) * exp(-depth) * 2.0;
    let open = mix(0.32, 1.0, exp(-tau * 0.8)) * (0.25 + 1.1 * body.y);
    // The pixel jitter softens the shafts, and light bounced between folds fills what the buildings shade.
    let reached = 0.16 + 0.84 * keyReaches(p + vec3f(0.0, (dither - 0.5) * 5.0, 0.0));
    var light = sun * (rim * forward + learned.r * 0.34 + learned.a * 0.1) * reached * (0.5 + 0.75 * body.y);
    light += behind * (0.2 + 0.8 * exp(-tau * 0.62)) * (0.3 + 1.05 * body.y);
    light += sky * (0.7 + 0.8 * h + learned.g * 0.6) * open;
    if (night) {
      let lamp = lampOffset(p, district);
      let across = smoothstep(-8.0, 8.0, p.x);
      light += lampBlend(p.x) * 18.0 / (18.0 + dot(lamp, lamp)) * 0.62 * open;
      let low = exp(-max(0.0, y - 1.0) * 0.1) * exp(-max(0.0, abs(p.x) - 13.0) * 0.16);
      let side = vec3f(max(1.0, abs(p.x)), p.yz);
      var shops = shopLight(side * vec3f(select(-1.0, 1.0, p.x > 0.0), 1.0, 1.0));
      if (abs(p.x) < 8.0) { shops = mix(shopLight(side * vec3f(-1.0, 1.0, 1.0)), shopLight(side), across); }
      light += shops * low * (0.35 + learned.b * 0.8);
    }
    light += arcGlow(p) * open * 1.5;
    light /= 1.0 + 0.3 * dot(light, vec3f(0.3, 0.59, 0.11));
    // Keep the first metres clear so the car and the flier stay readable inside it.
    let a = 1.0 - exp(-d * stride * 0.34 * smoothstep(0.5, 11.0, t) * saturate((sceneDist - t) * 0.5));
    col += trans * a * mix(light * soot, behind, smoothstep(90.0, 420.0, t) * 0.7);
    trans *= 1.0 - a;
  }
  // Cap extinction straight down the avenue so the street keeps its depth behind the cloud.
  let vanishing = vec2f(ray.x + eye.x / 110.0, ray.y) * vec2f(6.5, 3.2);
  let cap = mix(0.985, 0.8, exp(-dot(vanishing, vanishing)));
  return vec4f(select(develop(col, ray), col, district), 1.0 - trans) * cap;
}

// Half-res tent reconstruction. The bilinear path cancels the 2x2 step jitter. Where the sixteen
// march rays straddle a silhouette, each is weighted by how well its depth matches this pixel.
@fragment fn dustOver(@builtin(position) pix: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(dustTex));
  let q = pix.xy / c.screen.xy * size - 0.5;
  let base = floor(q);
  let f = q - base;
  let wx = vec4f((1.0 - f.x) * 0.25, 0.5 - f.x * 0.25, 0.25 + f.x * 0.25, f.x * 0.25);
  let wy = vec4f((1.0 - f.y) * 0.25, 0.5 - f.y * 0.25, 0.25 + f.y * 0.25, f.y * 0.25);
  let edge = vec2i(size) - 1;
  let here = linearDepth(vec2i(pix.xy));
  var spread = 0.0;
  for (var k = 0; k < 4; k++) {
    let o = vec2i(k & 1, k >> 1) * 3 - 1;
    spread = max(spread, abs(linearDepth(marchPixel(clamp(vec2i(base) + o, vec2i(0), edge), size)) - here));
  }
  if (spread < here * 0.06) {
    let low = vec2f(wx.x + wx.y, wy.x + wy.y);
    let a = base - 1.0 + vec2f(wx.y, wy.y) / low;
    let b = base + 1.0 + vec2f(wx.w, wy.w) / (1.0 - low);
    var layer = vec4f(0.0);
    for (var k = 0; k < 4; k++) {
      let right = (k & 1) == 1;
      let down = k > 1;
      let tap = (vec2f(select(a.x, b.x, right), select(a.y, b.y, down)) + 0.5) / size;
      layer += textureSampleLevel(dustTex, linearSampler, tap, 0.0) * select(low.x, 1.0 - low.x, right) * select(low.y, 1.0 - low.y, down);
    }
    return layer;
  }
  var sum = vec4f(0.0);
  var total = 0.0;
  for (var j = 0; j < 4; j++) {
    for (var i = 0; i < 4; i++) {
      let at = clamp(vec2i(base) + vec2i(i, j) - 1, vec2i(0), edge);
      let off = abs(linearDepth(marchPixel(at, size)) - here) / (0.25 + here * 0.035);
      let w = wx[i] * wy[j] * (exp(-off * off) + 1e-5);
      sum += textureLoad(dustTex, at, 0) * w;
      total += w;
    }
  }
  return sum / total;
}
