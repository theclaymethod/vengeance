// Relic Single-Pass 4-Mip WGSL Compute Downsampler.
// Uses a 16x16 workgroup + 1 KiB `var<workgroup> tile: array<vec4f, 64>` to
// generate mip+1, mip+2, mip+3, and mip+4 in a single dispatch—eliminating 3x
// TBDR tile load/store round-trips on Apple mobile GPUs.
//
// Dispatch: ceil(mip0Width / 32), ceil(mip0Height / 32), 1.

struct DownsampleParams {
  mipCount: u32, // Number of output mips to write in this dispatch (1..4)
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
};

@group(0) @binding(0) var srcMip0: texture_2d<f32>;
@group(0) @binding(1) var dstMip1: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var dstMip2: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var dstMip3: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var dstMip4: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var<uniform> params: DownsampleParams;

var<workgroup> tile: array<vec4f, 64>;

fn loadClamped(coord: vec2u, maxCoord: vec2u) -> vec4f {
  return textureLoad(srcMip0, vec2i(min(coord, maxCoord)), 0);
}

@compute @workgroup_size(16, 16, 1)
fn downsample4Mips(
  @builtin(workgroup_id) wid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
) {
  let srcDims = textureDimensions(srcMip0, 0);
  let maxSrc = max(srcDims, vec2u(1u)) - vec2u(1u);

  // Mip+1: 16x16 outputs per workgroup (each thread averages a 2x2 block of srcMip0).
  let dst1Coord = wid.xy * 16u + lid.xy;
  let srcBase = dst1Coord * 2u;
  let c00 = loadClamped(srcBase + vec2u(0u, 0u), maxSrc);
  let c10 = loadClamped(srcBase + vec2u(1u, 0u), maxSrc);
  let c01 = loadClamped(srcBase + vec2u(0u, 1u), maxSrc);
  let c11 = loadClamped(srcBase + vec2u(1u, 1u), maxSrc);
  let v1 = (c00 + c10 + c01 + c11) * 0.25;

  if (params.mipCount >= 1u) {
    let d1 = textureDimensions(dstMip1);
    if (dst1Coord.x < d1.x && dst1Coord.y < d1.y) {
      textureStore(dstMip1, vec2i(dst1Coord), v1);
    }
  }

  // Reduce 16x16 -> 8x8 into `tile[0..63]` using 4 race-free sub-quad phases
  // (all workgroupBarrier() calls stay in uniform control flow).
  let qIdx = (lid.y >> 1u) * 8u + (lid.x >> 1u);
  let sub = (lid.x & 1u) | ((lid.y & 1u) << 1u);

  if (sub == 0u) { tile[qIdx] = v1; }
  workgroupBarrier();
  if (sub == 1u) { tile[qIdx] = tile[qIdx] + v1; }
  workgroupBarrier();
  if (sub == 2u) { tile[qIdx] = tile[qIdx] + v1; }
  workgroupBarrier();
  if (sub == 3u) { tile[qIdx] = (tile[qIdx] + v1) * 0.25; }
  workgroupBarrier();

  // Mip+2: 8x8 outputs per workgroup.
  if (params.mipCount >= 2u && sub == 0u) {
    let q2 = vec2u(lid.x >> 1u, lid.y >> 1u);
    let dst2Coord = wid.xy * 8u + q2;
    let d2 = textureDimensions(dstMip2);
    if (dst2Coord.x < d2.x && dst2Coord.y < d2.y) {
      textureStore(dstMip2, vec2i(dst2Coord), tile[qIdx]);
    }
  }

  // Mip+3: 4x4 outputs per workgroup.
  var v3 = vec4f(0.0);
  let isMip3Thread = (lid.x & 3u) == 0u && (lid.y & 3u) == 0u;
  if (isMip3Thread) {
    let q3 = vec2u(lid.x >> 2u, lid.y >> 2u);
    let b = q3 * 2u;
    let i00 = b.y * 8u + b.x;
    v3 = (tile[i00] + tile[i00 + 1u] + tile[i00 + 8u] + tile[i00 + 9u]) * 0.25;
    if (params.mipCount >= 3u) {
      let dst3Coord = wid.xy * 4u + q3;
      let d3 = textureDimensions(dstMip3);
      if (dst3Coord.x < d3.x && dst3Coord.y < d3.y) {
        textureStore(dstMip3, vec2i(dst3Coord), v3);
      }
    }
  }
  // Barrier before compacting mip+3 into tile[0..15] so all mip+3 reads finish first.
  workgroupBarrier();
  if (isMip3Thread) {
    let q3 = vec2u(lid.x >> 2u, lid.y >> 2u);
    tile[q3.y * 4u + q3.x] = v3;
  }
  workgroupBarrier();

  // Mip+4: 2x2 outputs per workgroup.
  if (params.mipCount >= 4u && (lid.x & 7u) == 0u && (lid.y & 7u) == 0u) {
    let q4 = vec2u(lid.x >> 3u, lid.y >> 3u);
    let b = q4 * 2u;
    let i00 = b.y * 4u + b.x;
    let v4 = (tile[i00] + tile[i00 + 1u] + tile[i00 + 4u] + tile[i00 + 5u]) * 0.25;
    let dst4Coord = wid.xy * 2u + q4;
    let d4 = textureDimensions(dstMip4);
    if (dst4Coord.x < d4.x && dst4Coord.y < d4.y) {
      textureStore(dstMip4, vec2i(dst4Coord), v4);
    }
  }
}
