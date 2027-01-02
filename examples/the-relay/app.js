import { float32ToFloat16 } from "../../web/f16-weights.js";

// Pure WebGPU cinema renderer driving THE RELAY directly from Blood 0.0.30 WASM (0 imports, 0 WebGL contexts).
// Pipeline:
//   - RLYA v1 bounds-checked Blood WASM evaluator (12.1 KB, 0 imports)
//   - RLYG v2 20-byte quantized vertices + 16-bit octahedral normals + uint16 indices (3.43 MB)
//   - Contiguous per-frame object storage buffer + single instanced draw call for all 6 wheels
//   - Relic INT8 (3,848 B) Mars dust-bounce / crevice AO residual baked into 16x24x16 3D LUT
//   - relay_world.bin.gz: the film's own valley clipmap, road, stones, rover nose and driver (decoded on load)
//   - 4096 sun shadow map + 1024 top-down sky-occlusion map
//   - 4x MSAA rgba16float HDR scene + velocity -> ray-marched wheel dust -> shutter blur
//   - pre-tonemap bloom/halation/anamorphic streak -> AgX + AnamorphicHero composite

const RIG_R04 = 0;
const RIG_L1 = 1;
const RIG_C01 = 7;
const RIG_C02 = 8;
const RIG_TOWER = 10;

const RLYA_MAGIC = 0x41594C52;
const RLYG_MAGIC = 0x47594C52;
const RIG_L3 = 3;
const RIG_R1 = 4;
const RLYW_MAGIC = 0x57594C52;
const OBJ_STRIDE_FLOATS = 48; // mat4 (16) + bmin (4) + bsize (4) + tint_emit (4) + extra (4) + prev mat4 (16)
const DYNAMIC_OBJECTS = 320;
const MAX_RENDER_WIDTH = 1920;
const FILM_ASPECT = 804 / 1920;
const DETAIL_MAPS = ["dry_ground_rocks", "rocky_trail", "cliff_side", "scuffs", "granules"];
const DETAIL_SIZE = 1024;

const WASM_ERR_MSG = {
  1: "RLYA buffer too small (<64 B)",
  2: "WASM output buffer too small",
  3: "Invalid RLYA magic header",
  4: "Invalid RLYA counts (frames/cuts/rigs/wheels/knots)",
  5: "Unsupported RLYA version",
  6: "Invalid camera gate/aspect",
  7: "RLYA cuts section out of bounds",
  8: "RLYA camera section out of bounds",
  9: "RLYA rig section out of bounds",
  10: "RLYA odometry knots out of bounds",
  11: "RLYA odometry coeffs out of bounds",
  12: "RLYA odometry meta out of bounds",
  13: "RLYA cut range invalid or out of bounds",
};

const SHOWCASE_SEGMENTS = [
  { slug: "D04", start: 1680, end: 1716 }, // 1.50s - macro wheel contact patch
  { slug: "D05", start: 1726, end: 1762 }, // 1.50s - broadside rover tracking Mars
  { slug: "D06", start: 1776, end: 1812 }, // 1.50s - grazing sunlight hero 3/4
  { slug: "D07", start: 1816, end: 1852 }, // 1.50s - rear afterglow toward Starships
];
const SHOWCASE_TOTAL_FRAMES = SHOWCASE_SEGMENTS.reduce((s, x) => s + (x.end - x.start), 0);
// The film's anamorphic flare turns the glare around the sun blue when it sits just outside a hard edge.
const LENS_COOLING = { D06: 1, D07: 0.25 };
// Printer lights and toe per cut, matched against the finished film.
const GRADE = {
  D04: { rgb: [1.27, 1.22, 1.18], toe: 0.016 },
  D05: { rgb: [1.02, 1.0, 1.02], toe: 0.006 },
  D06: { rgb: [1.28, 1.34, 1.49], toe: 0.005 },
  D07: { rgb: [1.10, 1.13, 1.23], toe: 0.006 },
};
const NEUTRAL_GRADE = { rgb: [1, 1, 1], toe: 0.010 };
const QUICK_CUTS = ["A01", "A03", "B02", "C01", "D04", "D05", "D06", "D07", "D09", "D10", "E03", "E05"];

const params = new URLSearchParams(location.search);
const captureMode = params.get("capture") === "1";
const debugMode = params.has("debug");
const isMobile =
  !captureMode &&
  !params.has("measure") &&
  !params.has("replay") &&
  !params.has("cinema") &&
  (innerWidth <= 768 || matchMedia("(pointer: coarse)").matches);

const canvas = document.getElementById("gpu");
const frameEl = canvas.closest(".frame");
if (!captureMode && frameEl) {
  frameEl.style.width = "100%";
  frameEl.style.height = "100%";
  frameEl.style.aspectRatio = "auto";
}
const elShot = document.getElementById("shot");
const elMessage = document.getElementById("message");
const elDebug = document.getElementById("debug");
const elTitleOverlay = document.getElementById("title-overlay");
const elEndOverlay = document.getElementById("end-overlay");
const elScrub = document.getElementById("scrub");
const elPlay = document.getElementById("btn-play");
const elMode = document.getElementById("btn-mode");
const elCuts = document.getElementById("cuts");
const CUT_E03 = 34;
const CUT_D09 = 30;

let state = {
  ready: false,
  deviceLost: false,
  playing: !params.has("frame"),
  dirty: true,
  rendered: 0,
  mode: params.get("mode") === "full" ? "full" : "showcase",
  showcasePos: 0,
  frameT: params.has("frame") ? Number(params.get("frame")) : 1680,
  wasmBytes: 0,
  animBytes: 0,
  geoBytes: 0,
  relicBytes: 0,
  lastTime: performance.now(),
  fpsSmooth: 60,
  gpuMsSmooth: 0,
  gpuSamples: [],
  wasmUsSmooth: 0,
  webgpuAdapter: "",
  webglContexts: 0,
  lastRelicSunAz: -999,
};

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.floor((s.length - 1) * p)));
  return s[idx];
}

function showcasePosToFrame(pos) {
  let rem = ((pos % SHOWCASE_TOTAL_FRAMES) + SHOWCASE_TOTAL_FRAMES) % SHOWCASE_TOTAL_FRAMES;
  for (const seg of SHOWCASE_SEGMENTS) {
    const len = seg.end - seg.start;
    if (rem < len) return seg.start + rem;
    rem -= len;
  }
  return SHOWCASE_SEGMENTS[0].start;
}

function makeMat4Identity() {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

// Build tight orthographic light View-Projection matrix aligned with sunDir around center (WebGPU z in [0,1]).
function buildLightVP(cx, cy, cz, sunX, sunY, sunZ, halfExtent, depthSpan) {
  const sl = Math.hypot(sunX, sunY, sunZ) || 1;
  const fx = sunX / sl, fy = sunY / sl, fz = sunZ / sl; // toward sun
  const eyeX = cx + fx * (depthSpan * 0.5);
  const eyeY = cy + fy * (depthSpan * 0.5);
  const eyeZ = cz + fz * (depthSpan * 0.5);

  // Pick stable up vector
  let ux = 0, uy = 0, uz = 1;
  if (Math.abs(fz) > 0.95) { ux = 0; uy = 1; uz = 0; }
  // right = up x fwd (since camera looks along -fwd)
  let rx = uy * fz - uz * fy;
  let ry = uz * fx - ux * fz;
  let rz = ux * fy - uy * fx;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;
  // ortho up = fwd x right
  const tux = fy * rz - fz * ry;
  const tuy = fz * rx - fx * rz;
  const tuz = fx * ry - fy * rx;

  // View matrix (column-major): rows are r, tu, f
  const v0 = rx, v4 = ry, v8 = rz, v12 = -(rx * eyeX + ry * eyeY + rz * eyeZ);
  const v1 = tux, v5 = tuy, v9 = tuz, v13 = -(tux * eyeX + tuy * eyeY + tuz * eyeZ);
  const v2 = fx, v6 = fy, v10 = fz, v14 = -(fx * eyeX + fy * eyeY + fz * eyeZ);

  // Ortho projection: x,y in [-halfExtent, halfExtent], z in [0, depthSpan] -> [0, 1]
  const sx = 1 / halfExtent;
  const sy = 1 / halfExtent;
  const sz = -1 / depthSpan;

  const out = new Float32Array(16);
  out[0] = sx * v0;  out[4] = sx * v4;  out[8]  = sx * v8;  out[12] = sx * v12;
  out[1] = sy * v1;  out[5] = sy * v5;  out[9]  = sy * v9;  out[13] = sy * v13;
  out[2] = sz * v2;  out[6] = sz * v6;  out[10] = sz * v10; out[14] = sz * v14;
  out[3] = 0;        out[7] = 0;        out[11] = 0;        out[15] = 1;
  return out;
}

function buildTerrainGrid(nx, ny) {
  const verts = new Float32Array(nx * ny * 2);
  let vi = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      verts[vi++] = i / (nx - 1);
      verts[vi++] = j / (ny - 1);
    }
  }
  const indices = new Uint32Array((nx - 1) * (ny - 1) * 6);
  let ii = 0;
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices[ii++] = a; indices[ii++] = b; indices[ii++] = d;
      indices[ii++] = a; indices[ii++] = d; indices[ii++] = c;
    }
  }
  return { verts, indices };
}

// Draw razor-sharp SpaceX wordmark (with iconic sweeping X arc) in pure Canvas 2D vector paths.
function drawSpaceXLogo(ctx, x, y, width, height) {
  ctx.save();
  ctx.translate(x, y);
  const s = height / 100;
  ctx.fillStyle = "#08090c";

  // Clean geometric extended sans letters matching THE RELAY's door stencil
  const stroke = Math.max(2, 13 * s);
  ctx.lineWidth = stroke;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.strokeStyle = "#08090c";

  const drawBoxLetter = (fn, lx, lw) => {
    ctx.save();
    ctx.translate(lx, 0);
    fn(lw, height);
    ctx.restore();
  };

  const gap = width * 0.025;
  const lw = (width * 0.72 - gap * 4) / 5;

  // S
  drawBoxLetter((w, h) => {
    const r = Math.min(w * 0.22, h * 0.24);
    ctx.beginPath();
    ctx.moveTo(w, h * 0.22);
    ctx.lineTo(r + stroke * 0.3, h * 0.22);
    ctx.quadraticCurveTo(stroke * 0.5, h * 0.22, stroke * 0.5, h * 0.36);
    ctx.quadraticCurveTo(stroke * 0.5, h * 0.50, r + stroke * 0.3, h * 0.50);
    ctx.lineTo(w - r - stroke * 0.3, h * 0.50);
    ctx.quadraticCurveTo(w - stroke * 0.5, h * 0.50, w - stroke * 0.5, h * 0.65);
    ctx.quadraticCurveTo(w - stroke * 0.5, h * 0.80, w - r - stroke * 0.3, h * 0.80);
    ctx.lineTo(0, h * 0.80);
    ctx.stroke();
  }, 0, lw);

  // P
  drawBoxLetter((w, h) => {
    ctx.beginPath();
    ctx.moveTo(stroke * 0.5, h * 0.86);
    ctx.lineTo(stroke * 0.5, h * 0.22);
    ctx.lineTo(w * 0.74, h * 0.22);
    ctx.quadraticCurveTo(w - stroke * 0.4, h * 0.22, w - stroke * 0.4, h * 0.39);
    ctx.quadraticCurveTo(w - stroke * 0.4, h * 0.56, w * 0.74, h * 0.56);
    ctx.lineTo(stroke * 0.5, h * 0.56);
    ctx.stroke();
  }, (lw + gap) * 1, lw);

  // A (stylized crossbarless SpaceX A)
  drawBoxLetter((w, h) => {
    ctx.beginPath();
    ctx.moveTo(stroke * 0.5, h * 0.86);
    ctx.lineTo(w * 0.46, h * 0.22);
    ctx.lineTo(w * 0.54, h * 0.22);
    ctx.lineTo(w - stroke * 0.5, h * 0.86);
    ctx.stroke();
  }, (lw + gap) * 2, lw);

  // C
  drawBoxLetter((w, h) => {
    const r = h * 0.26;
    ctx.beginPath();
    ctx.moveTo(w, h * 0.22);
    ctx.lineTo(r, h * 0.22);
    ctx.quadraticCurveTo(stroke * 0.5, h * 0.22, stroke * 0.5, h * 0.51);
    ctx.quadraticCurveTo(stroke * 0.5, h * 0.80, r, h * 0.80);
    ctx.lineTo(w, h * 0.80);
    ctx.stroke();
  }, (lw + gap) * 3, lw);

  // E (3 crisp horizontal bars, SpaceX style)
  drawBoxLetter((w, h) => {
    ctx.beginPath();
    ctx.moveTo(0, h * 0.22); ctx.lineTo(w, h * 0.22);
    ctx.moveTo(0, h * 0.51); ctx.lineTo(w * 0.88, h * 0.51);
    ctx.moveTo(0, h * 0.80); ctx.lineTo(w, h * 0.80);
    ctx.stroke();
  }, (lw + gap) * 4, lw);

  // X with iconic sweeping curved blade extending upper-right
  const xx = (lw + gap) * 5;
  const xw = width - xx;
  // Short descending leg (top-left -> bottom-right)
  ctx.beginPath();
  ctx.moveTo(xx + xw * 0.02, height * 0.16);
  ctx.lineTo(xx + xw * 0.19, height * 0.16);
  ctx.lineTo(xx + xw * 0.50, height * 0.86);
  ctx.lineTo(xx + xw * 0.34, height * 0.86);
  ctx.closePath();
  ctx.fill();

  // Iconic sweeping upward arc (bottom-left -> far upper-right tip)
  ctx.beginPath();
  ctx.moveTo(xx + xw * 0.01, height * 0.86);
  ctx.quadraticCurveTo(xx + xw * 0.36, height * 0.30, xx + xw * 1.00, height * -0.18);
  ctx.quadraticCurveTo(xx + xw * 0.44, height * 0.38, xx + xw * 0.18, height * 0.86);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function createDecalAtlas(device) {
  const W = 1024, H = 512;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  // Top half (v: 0..0.5): Door decal — SPACEX + KESTREL / 04
  drawSpaceXLogo(ctx, 56, 36, 912, 118);
  ctx.fillStyle = "#08090c";
  ctx.font = "700 28px 'SF Pro Display', 'Helvetica Neue', Arial, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText("KESTREL  /  04", 60, 206);

  // Bottom-left quadrant (u: 0..0.5, v: 0.5..1): Rear quarter — || R 04
  ctx.fillStyle = "#08090c";
  ctx.fillRect(36, 336, 12, 92);
  ctx.fillRect(58, 336, 12, 92);
  ctx.fillRect(80, 336, 10, 92);
  ctx.font = "800 104px 'SF Pro Display', 'Helvetica Neue', Arial, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText("R  04", 112, 386);

  // Bottom-right quadrant (u: 0.5..1, v: 0.5..1): Tailgate — SPACEX + MARS / 04
  drawSpaceXLogo(ctx, 548, 294, 440, 82);
  ctx.fillStyle = "#08090c";
  ctx.font = "700 30px 'SF Pro Display', 'Helvetica Neue', Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("MARS  /  04", 768, 424);
  ctx.textAlign = "left";

  const tex = device.createTexture({
    size: [W, H],
    format: "rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  device.queue.copyExternalImageToTexture({ source: c }, { texture: tex }, [W, H]);
  return tex;
}

// Top-down orthographic view-projection: x right, y up, depth increasing downward.
function buildSkyVP(cx, cy, cz, half, above, span) {
  const out = new Float32Array(16);
  out[0] = 1 / half; out[5] = 1 / half; out[10] = -1 / span;
  out[12] = -cx / half; out[13] = -cy / half; out[14] = (cz + above) / span; out[15] = 1;
  return out;
}

function frustumPlanes(m) {
  const row = (i) => [m[i], m[4 + i], m[8 + i], m[12 + i]];
  const [x, y, z, w] = [row(0), row(1), row(2), row(3)];
  const add = (a, b, s) => a.map((v, i) => v + s * b[i]);
  return [add(w, x, 1), add(w, x, -1), add(w, y, 1), add(w, y, -1), z];
}

function boxVisible(planes, lo, size) {
  for (const p of planes) {
    const d = p[0] * (p[0] > 0 ? lo[0] + size[0] : lo[0]) + p[1] * (p[1] > 0 ? lo[1] + size[1] : lo[1])
      + p[2] * (p[2] > 0 ? lo[2] + size[2] : lo[2]) + p[3];
    if (d < 0) return false;
  }
  return true;
}

async function gunzipIfNeeded(buf) {
  const head = new Uint8Array(buf, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

// Undo the 2D delta coding, weld each level's rim to its coarser neighbour, and derive normals.
function decodeHeightLevel(bytes, aoBytes, n, half, zMin, zRange, isOutermost) {
  const count = n * n;
  const q = new Uint16Array(count);
  for (let i = 0; i < count; i++) q[i] = bytes[i] | (bytes[count + i] << 8);
  for (let j = 1; j < n; j++) for (let i = 0; i < n; i++) q[j * n + i] += q[(j - 1) * n + i];
  for (let j = 0; j < n; j++) for (let i = 1; i < n; i++) q[j * n + i] += q[j * n + i - 1];
  const z = new Float32Array(count);
  for (let i = 0; i < count; i++) z[i] = zMin + (q[i] / 65535) * zRange;
  const step = (2 * half) / (n - 1);
  const verts = new ArrayBuffer(count * 8);
  const f = new Float32Array(verts), b = new Int8Array(verts);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x0 = Math.max(i - 1, 0), x1 = Math.min(i + 1, n - 1), y0 = Math.max(j - 1, 0), y1 = Math.min(j + 1, n - 1);
      const gx = (z[j * n + x1] - z[j * n + x0]) / ((x1 - x0) * step);
      const gy = (z[y1 * n + i] - z[y0 * n + i]) / ((y1 - y0) * step);
      const l = 127 / Math.hypot(gx, gy, 1);
      b[k * 8 + 4] = -gx * l; b[k * 8 + 5] = -gy * l; b[k * 8 + 6] = l;
      b[k * 8 + 7] = (aoBytes[k] / 255) * 254 - 127;
      f[k * 2] = z[k];
    }
  }
  if (!isOutermost) {
    const rim = (k, a, c) => { f[k * 2] = (z[a] + z[c]) * 0.5; };
    for (let i = 1; i < n; i += 2) {
      rim(i, i - 1, i + 1);
      rim((n - 1) * n + i, (n - 1) * n + i - 1, (n - 1) * n + i + 1);
      rim(i * n, (i - 1) * n, (i + 1) * n);
      rim(i * n + n - 1, (i - 1) * n + n - 1, (i + 1) * n + n - 1);
    }
  }
  return { verts, z };
}

function buildTileIndices(n, step = 1) {
  const cells = 64 / step;
  const idx = new Uint16Array(cells * cells * 6);
  let o = 0;
  for (let j = 0; j < 64; j += step) for (let i = 0; i < 64; i += step) {
    const a = j * n + i, b = a + step, c = a + step * n, d = c + step;
    idx[o++] = a; idx[o++] = b; idx[o++] = d; idx[o++] = a; idx[o++] = d; idx[o++] = c;
  }
  return idx;
}

// Each sheet carries reflectance on the left and relief on the right. Pack reflectance, relief and slope with a mip chain.
async function loadDetailMaps(device) {
  const S = DETAIL_SIZE, levels = Math.log2(S) + 1;
  const tex = device.createTexture({
    size: [S, S, DETAIL_MAPS.length], format: "rgba8unorm", mipLevelCount: levels,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  await Promise.all(DETAIL_MAPS.map(async (name, layer) => {
    const bmp = await createImageBitmap(await (await fetchChecked(`./detail_${name}.webp`)).blob());
    const c = new OffscreenCanvas(S * 2, S).getContext("2d", { willReadFrequently: true });
    c.drawImage(bmp, 0, 0);
    const src = c.getImageData(0, 0, S * 2, S).data;
    const relief = (x, y) => src[(((y + S) % S) * S * 2 + S + ((x + S) % S)) * 4];
    let data = new Uint8Array(S * S * 4), size = S;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const o = (y * S + x) * 4;
      data[o] = src[(y * S * 2 + x) * 4];
      data[o + 1] = relief(x, y);
      data[o + 2] = Math.max(0, Math.min(255, 127.5 + (relief(x + 1, y) - relief(x - 1, y)) * 2.2));
      data[o + 3] = Math.max(0, Math.min(255, 127.5 + (relief(x, y + 1) - relief(x, y - 1)) * 2.2));
    }
    for (let m = 0; m < levels; m++) {
      device.queue.writeTexture({ texture: tex, mipLevel: m, origin: [0, 0, layer] }, data, { bytesPerRow: size * 4 }, [size, size]);
      const half = size >> 1;
      if (!half) break;
      const next = new Uint8Array(half * half * 4);
      for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) for (let k = 0; k < 4; k++) {
        const a = (y * 2 * size + x * 2) * 4 + k;
        next[(y * half + x) * 4 + k] = (data[a] + data[a + 4] + data[a + size * 4] + data[a + size * 4 + 4] + 2) >> 2;
      }
      data = next; size = half;
    }
  }));
  return tex;
}

// Tileable value noise, three octaves, for the dust plume.
function createDustNoise(device) {
  const N = 48, data = new Uint8Array(N ** 3);
  let seed = 1977;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const field = new Float32Array(N ** 3);
  for (const [cells, amp] of [[6, 0.55], [12, 0.3], [24, 0.15]]) {
    const g = Float32Array.from({ length: cells ** 3 }, rand);
    const at = (x, y, z) => g[((z % cells) * cells + (y % cells)) * cells + (x % cells)];
    const ease = (t) => t * t * (3 - 2 * t), mix = (a, b, t) => a + (b - a) * t;
    for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const p = [x, y, z].map((v) => (v * cells) / N), i = p.map(Math.floor), f = p.map((v, k) => ease(v - i[k]));
      const row = (dy, dz) => mix(at(i[0], i[1] + dy, i[2] + dz), at(i[0] + 1, i[1] + dy, i[2] + dz), f[0]);
      field[(z * N + y) * N + x] += amp * mix(mix(row(0, 0), row(1, 0), f[1]), mix(row(0, 1), row(1, 1), f[1]), f[2]);
    }
  }
  for (let i = 0; i < field.length; i++) data[i] = Math.max(0, Math.min(255, (field[i] - 0.15) * 364));
  const tex = device.createTexture({ size: [N, N, N], dimension: "3d", format: "r8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: tex }, data, { bytesPerRow: N, rowsPerImage: N }, [N, N, N]);
  return tex;
}

// Column-major model matrix from a 3x4 pose track, interpolated inside one cut.
function trackMatrix(track, t, lastInCut) {
  const end = track.first + track.count - 1;
  const at = Math.min(Math.max(t, track.first), end, lastInCut);
  const i = Math.floor(at), j = Math.min(i + 1, end, lastInCut), f = at - i;
  const m = new Float32Array(16);
  for (let k = 0; k < 12; k++) {
    const a = track.poses[(i - track.first) * 12 + k];
    m[k + Math.floor(k / 3)] = a + (track.poses[(j - track.first) * 12 + k] - a) * f;
  }
  m[15] = 1;
  return m;
}

// Wide level camera at the visor, looking back past the viewer, for its gold reflection.
function reflectionCamera(eye, [tx, ty]) {
  const l = Math.hypot(tx, ty) || 1, fx = tx / l, fy = ty / l;
  const right = [fy, -fx, 0], back = [-fx, -fy, 0];
  const sx = 1 / Math.tan((65 * Math.PI) / 180), sy = sx * 2, near = 0.4, far = 18000, k = far / (near - far);
  const proj = new Float32Array([sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, k, -1, 0, 0, near * k, 0]);
  const dot = (v) => v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2];
  const view = [right[0], 0, back[0], 0, right[1], 0, back[1], 0, 0, 1, 0, 0, -dot(right), -eye[2], -dot(back), 1];
  const viewProj = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    for (let i = 0; i < 4; i++) viewProj[c * 4 + r] += proj[i * 4 + r] * view[c * 4 + i];
  }
  return { proj, viewProj, right, back };
}

// The dash display, which the film draws in its own renderer.
function createNavScreen(device) {
  const W = 1024, H = 320;
  const canvas = new OffscreenCanvas(W, H), c = canvas.getContext("2d");
  const texture = device.createTexture({ size: [W, H], format: "rgba8unorm-srgb", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  let shown = "";
  const text = (value, x, y, size, color) => {
    c.fillStyle = color;
    c.font = `600 ${size}px "Helvetica Neue", Arial, sans-serif`;
    c.fillText(value, x, y);
  };
  return {
    view: texture.createView(),
    update(speed, metres) {
      const key = `${Math.round(speed)} ${Math.round(metres)}`;
      if (key === shown) return;
      shown = key;
      c.fillStyle = "#020304";
      c.fillRect(0, 0, W, H);
      text("Ground speed", 44, 62, 34, "#cfd6dc");
      text(String(Math.round(speed)), 44, 210, 150, "#eef4f8");
      text("km/h", 232, 210, 38, "#eef4f8");
      text("HAB 01", 372, 128, 62, "#f2f4f5");
      text(String(Math.round(metres)).padStart(3, "0"), 372, 258, 124, "#ffb45a");
      text("m", 596, 258, 48, "#ffb45a");
      c.fillStyle = "#33414a";
      c.fillRect(336, 40, 3, 240);
      c.fillRect(664, 40, 3, 240);
      c.strokeStyle = "#dfe8ee";
      c.lineWidth = 11;
      c.beginPath();
      c.moveTo(800, 292);
      c.lineTo(860, 110);
      c.lineTo(760, 84);
      c.stroke();
      c.strokeStyle = "#48e0a0";
      c.beginPath();
      c.arc(742, 80, 20, 0, Math.PI * 2);
      c.stroke();
      device.queue.copyExternalImageToTexture({ source: canvas }, { texture }, [W, H]);
    },
  };
}

async function fetchChecked(url) {
  const res = await fetch(url);
  if (!res.ok && url.endsWith("relay_world.bin.gz")) throw new Error("Scenery is missing. Run examples/the-relay/fetch_world.py, then reload.");
  if (!res.ok) throw new Error(`Failed to fetch ${url} (HTTP ${res.status})`);
  return res;
}

function validateRLYAHeader(animBuf) {
  if (animBuf.byteLength < 64) throw new Error("RLYA anim file truncated (<64 B)");
  const dv = new DataView(animBuf);
  const magic = dv.getUint32(0, true);
  if (magic !== RLYA_MAGIC) throw new Error(`Invalid RLYA magic: 0x${magic.toString(16)}`);
  const ver = dv.getUint32(4, true);
  if (ver !== 1) throw new Error(`Unsupported RLYA version: ${ver}`);
  const numFrames = dv.getUint32(8, true);
  const numCuts = dv.getUint32(12, true);
  const numRigs = dv.getUint32(16, true);
  const numKnots = dv.getUint32(20, true);
  const numWheels = dv.getUint32(24, true);
  if (numFrames === 0 || numCuts === 0 || numRigs !== 16 || numWheels !== 6 || numKnots < 2) {
    throw new Error("Invalid RLYA header counts");
  }
  const len = animBuf.byteLength;
  const cutsOff = dv.getUint32(40, true);
  const camOff = dv.getUint32(44, true);
  const rigOff = dv.getUint32(48, true);
  const odoXOff = dv.getUint32(52, true);
  const odoCOff = dv.getUint32(56, true);
  const odoMOff = dv.getUint32(60, true);
  const checks = [
    ["cuts", cutsOff, numCuts * 16],
    ["cam", camOff, numFrames * 96],
    ["rig", rigOff, numFrames * 512],
    ["odo_x", odoXOff, numKnots * 4],
    ["odo_c", odoCOff, (numKnots - 1) * 96],
    ["odo_meta", odoMOff, 26 * 4],
  ];
  for (const [name, off, span] of checks) {
    if (off + span > len) throw new Error(`RLYA ${name} section out of bounds (${off}+${span} > ${len})`);
  }
}

async function loadRelicINT8(device, hasF16) {
  const [metaRes, wasmRes, binRes] = await Promise.all([
    fetchChecked("./relic/relic.json"),
    fetchChecked("./relic/runtime.wasm"),
    fetchChecked("./relic/weights.int8.bin"),
  ]);
  const [rmeta, rwasmBuf, rbinBuf] = await Promise.all([
    metaRes.json(),
    wasmRes.arrayBuffer(),
    binRes.arrayBuffer(),
  ]);
  const rbin = new Uint8Array(rbinBuf);
  if (rmeta.count !== rbin.length) throw new Error(`Relic weight size mismatch: ${rbin.length} != ${rmeta.count}`);

  const mod = await WebAssembly.compile(rwasmBuf);
  if (WebAssembly.Module.imports(mod).length !== 0) throw new Error("Unexpected import in Relic runtime.wasm");
  const inst = await WebAssembly.instantiate(mod, {});
  const e = inst.exports;
  if (e.__wasm_call_ctors) e.__wasm_call_ctors();

  const count = rmeta.count;
  const fBytes = count * 4;
  const src = e.blood_alloc(count, 16) >>> 0;
  const dst = e.blood_alloc(fBytes, 16) >>> 0;
  if (!src || !dst) throw new Error("Relic WASM alloc failed");
  new Uint8Array(e.memory.buffer, src, count).set(rbin);
  const crc = e.checksum(src, count) >>> 0;
  if (crc !== rmeta.crc32) throw new Error(`Relic CRC mismatch: ${crc} != ${rmeta.crc32}`);
  if (e.decode(src, count, dst, count) !== 1) throw new Error("Relic INT8 decode failed");

  const decoded = new Float32Array(e.memory.buffer, dst, count);
  const weightData = hasF16 ? Uint16Array.from(decoded, float32ToFloat16) : new Float32Array(decoded);
  const wBuf = device.createBuffer({
    size: Math.ceil(weightData.byteLength / 16) * 16,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(wBuf, 0, weightData);
  e.blood_free(dst, fBytes);
  e.blood_free(src, count);
  return { wBuf, packedBytes: rbin.length, wasmBytes: rwasmBuf.byteLength, isF16: hasF16 };
}

async function main() {
  elDebug.hidden = !debugMode;
  if (!navigator.gpu) {
    elMessage.textContent = "WebGPU required";
    return;
  }

  // Strictly pure WebGPU — zero WebGL contexts created anywhere
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) {
    elMessage.textContent = "WebGPU required";
    return;
  }
  state.webgpuAdapter = adapter.info?.description || adapter.info?.architecture || "WebGPU GPU";

  const hasTimestamps = adapter.features.has("timestamp-query");
  const hasF16 = adapter.features.has("shader-f16");
  const requiredFeatures = [];
  if (hasTimestamps) requiredFeatures.push("timestamp-query");
  if (hasF16) requiredFeatures.push("shader-f16");
  const device = await adapter.requestDevice({ requiredFeatures });
  device.lost.then((info) => {
    state.deviceLost = true;
    elMessage.textContent = `The graphics device stopped: ${info.message || info.reason}. Reload the page.`;
  });
  device.addEventListener("uncapturederror", (ev) => {
    console.error("WebGPU uncaptured error:", ev.error.message);
  });

  const ctx = canvas.getContext("webgpu");
  const format = navigator.gpu.getPreferredCanvasFormat();

  let W = 0, H = 0;
  ctx.configure({ device, format, alphaMode: "opaque" });

  // Fetch local assets in parallel (0 external network requests at runtime)
  const [wasmRes, animRes, geoRes, metaRes, wgslRes, postWgslRes, relic, worldRes, marsRes, detailTex] = await Promise.all([
    fetchChecked("./relay_player.wasm"),
    fetchChecked("./relay_anim.bin"),
    fetchChecked("./relay_geo.bin"),
    fetchChecked("./relay_meta.json"),
    fetchChecked("./scene.wgsl"),
    fetchChecked("./post.wgsl"),
    loadRelicINT8(device, hasF16),
    fetchChecked("./relay_world.bin.gz"),
    fetchChecked("./mars.wgsl"),
    loadDetailMaps(device),
  ]);
  const [wasmBuf, animBuf, geoBuf, meta, wgsl, postWgsl, worldPacked, marsWgsl] = await Promise.all([
    wasmRes.arrayBuffer(),
    animRes.arrayBuffer(),
    geoRes.arrayBuffer(),
    metaRes.json(),
    wgslRes.text(),
    postWgslRes.text(),
    worldRes.arrayBuffer(),
    marsRes.text(),
  ]);
  const worldBuf = await gunzipIfNeeded(worldPacked);

  validateRLYAHeader(animBuf);
  const animBytes = new Uint8Array(animBuf);
  state.wasmBytes = wasmBuf.byteLength;
  state.animBytes = animBuf.byteLength;
  state.geoBytes = geoBuf.byteLength;
  state.relicBytes = relic.packedBytes;
  state.worldBytes = worldPacked.byteLength;

  // Instantiate zero-import Blood 0.0.30 WASM module
  const mod = await WebAssembly.compile(wasmBuf);
  const importCount = WebAssembly.Module.imports(mod).length;
  if (importCount !== 0) throw new Error(`Expected 0 WASM imports, got ${importCount}`);
  const instance = await WebAssembly.instantiate(mod, {});
  const wasm = instance.exports;
  if (wasm.__wasm_call_ctors) wasm.__wasm_call_ctors();

  const outFloats = wasm.relay_out_floats();
  const animPtr = wasm.blood_alloc(animBytes.length, 16) >>> 0;
  const outPtr = wasm.blood_alloc(outFloats * 4, 16) >>> 0;
  if (!animPtr || !outPtr) throw new Error("Blood WASM allocation failed");
  new Uint8Array(wasm.memory.buffer, animPtr, animBytes.length).set(animBytes);

  // Populate quick-jump cut buttons
  for (const slug of QUICK_CUTS) {
    const cut = meta.cuts.find((c) => c.slug === slug);
    if (!cut) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = cut.label;
    btn.dataset.slug = slug;
    btn.addEventListener("click", () => {
      state.mode = "full";
      state.frameT = cut.start + Math.floor(cut.frames / 2);
      updateModeBtn();
      state.dirty = true;
    });
    elCuts.appendChild(btn);
  }
  function updateModeBtn() {
    elMode.textContent = state.mode === "showcase" ? "Play full film" : "Play highlights";
    state.dirty = true;
  }
  updateModeBtn();

  elPlay.addEventListener("click", () => {
    state.playing = !state.playing;
    state.dirty = true;
    elPlay.textContent = state.playing ? "Pause" : "Play";
  });
  elPlay.textContent = state.playing ? "Pause" : "Play";
  elMode.addEventListener("click", () => {
    state.playing = true;
    elPlay.textContent = "Pause";
    if (state.mode === "showcase") {
      state.mode = "full";
    } else {
      state.mode = "showcase";
      state.showcasePos = 0;
      state.frameT = showcasePosToFrame(0);
    }
    updateModeBtn();
  });
  elScrub.addEventListener("input", () => {
    state.mode = "full";
    state.frameT = Number(elScrub.value);
    state.dirty = true;
    updateModeBtn();
  });

  // Upload RLYG v2 meshes (20-byte quantized verts + oct normals + uint16 indices)
  if (geoBuf.byteLength < 16) throw new Error("RLYG geo file truncated (<16 B)");
  const gView = new DataView(geoBuf);
  const gMagic = gView.getUint32(0, true);
  const gVer = gView.getUint32(4, true);
  const gCount = gView.getUint32(8, true);
  if (gMagic !== RLYG_MAGIC || gVer !== 2) {
    throw new Error(`Expected RLYG v2, got magic=0x${gMagic.toString(16)} ver=${gVer}`);
  }
  if (16 + gCount * 40 > geoBuf.byteLength) throw new Error("RLYG v2 mesh table out of bounds");

  const meshes = [];
  for (let i = 0; i < gCount; i++) {
    const off = 16 + i * 40;
    const voff = gView.getUint32(off + 0, true);
    const vcount = gView.getUint32(off + 4, true);
    const ioff = gView.getUint32(off + 8, true);
    const icount = gView.getUint32(off + 12, true);
    const bmin = [gView.getFloat32(off + 16, true), gView.getFloat32(off + 20, true), gView.getFloat32(off + 24, true)];
    const bsize = [gView.getFloat32(off + 28, true), gView.getFloat32(off + 32, true), gView.getFloat32(off + 36, true)];
    const vBytes = vcount * 20;
    const iBytes = icount * 2;
    const iPadBytes = (iBytes + 3) & ~3;
    if (voff + vBytes > geoBuf.byteLength || ioff + iBytes > geoBuf.byteLength) {
      throw new Error(`RLYG v2 mesh ${i} buffer out of bounds`);
    }
    const vbuf = device.createBuffer({
      size: vBytes,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(vbuf, 0, new Uint8Array(geoBuf, voff, vBytes));
    const ibuf = device.createBuffer({
      size: iPadBytes,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    });
    const iData = new Uint8Array(iPadBytes);
    iData.set(new Uint8Array(geoBuf, ioff, iBytes));
    device.queue.writeBuffer(ibuf, 0, iData);
    meshes.push({ vbuf, ibuf, icount, bmin, bsize, name: meta.meshes[i].name });
  }
  const [mRover, mWheel, mStarship, mHabitat, mTower] = meshes;

  const makeBuffer = (bytes, usage) => {
    const b = device.createBuffer({ size: (bytes.byteLength + 3) & ~3, usage: usage | GPUBufferUsage.COPY_DST, mappedAtCreation: true });
    new Uint8Array(b.getMappedRange()).set(new Uint8Array(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, bytes.byteLength));
    b.unmap();
    return b;
  };

  // RLYW: rig-mounted parts first, then road and markers, stone tiles, and the valley clipmap
  const wView = new DataView(worldBuf);
  if (wView.getUint32(0, true) !== RLYW_MAGIC || wView.getUint32(4, true) !== 1) throw new Error("Expected RLYW v1 world file");
  const sectionCount = wView.getUint32(8, true);
  const worldBase = 16 + sectionCount * 48;
  const castParts = [], tracks = [], bodyMeshes = [], wheelMeshes = [], shipMeshes = [], farWheelMeshes = [], roadMeshes = [], markerMeshes = [], stoneTiles = [], valley = [];
  for (let i = 0; i < sectionCount; i++) {
    const o = 16 + i * 48;
    const u = (k) => wView.getUint32(o + k * 4, true), fl = (k) => wView.getFloat32(o + 24 + k * 4, true);
    const [kind, off, a, b, c] = [u(0), u(1), u(2), u(3), u(4)];
    const role = kind === 1 ? u(5) & 255 : u(5), bit = kind === 1 ? (u(5) >>> 8) - 1 : -1;
    if (kind === 4) {
      tracks.push({ count: a, first: b, lo: c, hi: role, poses: new Float32Array(worldBuf, worldBase + off, a * 12) });
      continue;
    }
    if (kind === 3) {
      const level = decodeHeightLevel(new Uint8Array(worldBuf, worldBase + off, a * a * 2), new Uint8Array(worldBuf, worldBase + b, a * a), a, fl(0), fl(1), fl(2), i === sectionCount - 1);
      valley.push({ n: a, half: fl(0), z: level.z, vbuf: makeBuffer(level.verts, GPUBufferUsage.VERTEX) });
      continue;
    }
    const stride = kind === 1 ? 20 : 12;
    const part = {
      vbuf: makeBuffer(new Uint8Array(worldBuf, worldBase + off, a * stride), GPUBufferUsage.VERTEX),
      ibuf: makeBuffer(new Uint8Array(worldBuf, worldBase + b, c * 2), GPUBufferUsage.INDEX),
      icount: c, bmin: [fl(0), fl(1), fl(2)], bsize: [fl(3), fl(4), fl(5)],
    };
    if (kind === 1) {
      const verts = new Uint8Array(worldBuf, worldBase + off, a * 20);
      for (let v = 17; v < verts.length; v += 20) {
        if (role === 1 && verts[v] === 4) part.hasGlass = true;
        if (verts[v] === 12) part.hasVisor = true;
      }
    }
    const isRoad = kind === 1 && new Uint8Array(worldBuf, worldBase + off, 20)[17] === 10;
    if (bit >= 0) (castParts[bit] ??= []).push(part);
    if (role < 10) (kind === 2 ? stoneTiles : [isRoad ? roadMeshes : markerMeshes, bodyMeshes, wheelMeshes, shipMeshes, farWheelMeshes][role]).push(part);
  }

  if (!tracks.length) throw new Error("Scenery is out of date. Run examples/the-relay/fetch_world.py, then reload.");

  const tileStep = isMobile ? 4 : 1;
  const tileIndexCount = (64 / tileStep) * (64 / tileStep) * 6;
  const tileIndex = new Map();
  const valleyTiles = [];
  valley.forEach((level, li) => {
    const { n, half, z } = level;
    if (!tileIndex.has(n)) tileIndex.set(n, makeBuffer(buildTileIndices(n, tileStep), GPUBufferUsage.INDEX));
    const tiles = (n - 1) / 64, step = (2 * half) / (n - 1);
    for (let ty = 0; ty < tiles; ty++) for (let tx = 0; tx < tiles; tx++) {
      const inner = (t) => t >= tiles / 4 && t < (3 * tiles) / 4;
      if (li > 0 && inner(tx) && inner(ty)) continue;
      let lo = Infinity, hi = -Infinity;
      for (let j = 0; j <= 64; j++) for (let i = 0; i <= 64; i++) {
        const v = z[(ty * 64 + j) * n + tx * 64 + i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      valleyTiles.push({ level: li, base: ty * 64 * n + tx * 64, bmin: [tx * 64 * step - half, ty * 64 * step - half, lo], bsize: [64 * step, 64 * step, hi - lo + 0.01] });
    }
  });

  // Coastal water grid for the Earth cuts
  const grid = buildTerrainGrid(192, 192);
  const terrainVB = device.createBuffer({ size: grid.verts.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(terrainVB, 0, grid.verts);
  const terrainIB = device.createBuffer({ size: grid.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(terrainIB, 0, grid.indices);

  // Render targets: shadow map, HDR main target, half/quarter bloom & streak targets, Relic 3D LUT
  const SHADOW_RES = isMobile ? 1024 : 4096;
  const SKY_RES = isMobile ? 256 : 1024;
  const SAMPLES = isMobile ? 1 : 4;
  const shadowTex = device.createTexture({
    size: [SHADOW_RES, SHADOW_RES],
    format: "depth32float",
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const shadowView = shadowTex.createView();
  const skyTex = device.createTexture({ size: [SKY_RES, SKY_RES], format: "depth32float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const skyView = skyTex.createView();
  const anisoSamp = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", maxAnisotropy: 8 });
  const wrapSamp = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat" });
  const noiseView = createDustNoise(device).createView();
  const shadowSamp = device.createSampler({ compare: "less", magFilter: "linear", minFilter: "linear" });
  const linearSamp = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge", addressModeW: "clamp-to-edge" });

  const decalTex = createDecalAtlas(device);
  const decalView = decalTex.createView();

  const relicLutTex = device.createTexture({
    size: [16, 24, 16],
    dimension: "3d",
    format: "rgba16float",
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const relicLutView = relicLutTex.createView();

  // GPU timestamp queries
  let tsQuerySet = null, tsResolve = null, tsRead = null, tsPending = false;
  if (hasTimestamps) {
    tsQuerySet = device.createQuerySet({ type: "timestamp", count: 2 });
    tsResolve = device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    tsRead = device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  }

  // Compile shader modules
  const marsSrc = isMobile
    ? marsWgsl
        .replaceAll("texture_depth_multisampled_2d", "texture_depth_2d")
        .replace("for (var i = 0; i < 12; i++) {", "for (var i = 0; i < 4; i++) {")
        .replace("sqrt((f32(i) + 0.5) / 12.0) * 2.3 / 4096.0", "sqrt((f32(i) + 0.5) / 4.0) * 2.3 / 1024.0")
        .replace("return mix(s / 12.0,", "return mix(s / 4.0,")
        .replace("let steps = 16;", "let steps = 6;")
        .replace("for (var i = 0; i < 13; i++) {", "for (var i = 0; i < 5; i++) {")
        .replace("/ 13.0 - 0.5;", "/ 5.0 - 0.5;")
        .replace("sum / 13.0", "sum / 5.0")
    : marsWgsl;
  const sceneMod = device.createShaderModule({ code: `${wgsl}\n${marsSrc}` });
  const postHeader = hasF16
    ? "enable f16;\nalias RelicScalar = f16;\nalias RelicVec4 = vec4<f16>;\n"
    : "alias RelicScalar = f32;\nalias RelicVec4 = vec4<f32>;\n";
  const postMod = device.createShaderModule({ code: `${postHeader}${postWgsl}` });

  // ---------- Buffers ----------
  const frameData = new Float32Array(192); // matches FrameUniforms
  const frameBuf = device.createBuffer({ size: frameData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

  // World parts never move, so their object slots are written once after the dynamic ones.
  const staticParts = [...roadMeshes, ...markerMeshes, ...stoneTiles];
  const MAX_OBJECTS = DYNAMIC_OBJECTS + staticParts.length;
  const objData = new Float32Array(MAX_OBJECTS * OBJ_STRIDE_FLOATS);
  staticParts.forEach((part, i) => {
    part.slot = DYNAMIC_OBJECTS + i;
    const f = part.slot * OBJ_STRIDE_FLOATS;
    for (const m of [f, f + 32]) for (let k = 0; k < 4; k++) objData[m + k * 5] = 1;
    objData.set(part.bmin, f + 16); objData.set(part.bsize, f + 20); objData.fill(1, f + 24, f + 27);
  });
  const objBuf = device.createBuffer({ size: objData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });

  device.queue.writeBuffer(objBuf, 0, objData);

  // Tiny draw-base uniform slots (selected by draw_idx.base inside storage buffer)
  const drawBaseBGL = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } }],
  });
  const drawBaseSlots = Array.from({ length: MAX_OBJECTS }, (_, i) => {
    const b = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, new Uint32Array([i, 0, 0, 0]));
    return { buf: b, bg: device.createBindGroup({ layout: drawBaseBGL, entries: [{ binding: 0, resource: { buffer: b } }] }) };
  });
  for (const level of valley) {
    const b = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const d = new DataView(new ArrayBuffer(16));
    d.setUint32(0, level.n, true); d.setFloat32(4, level.half, true);
    device.queue.writeBuffer(b, 0, d.buffer);
    level.bg = device.createBindGroup({ layout: drawBaseBGL, entries: [{ binding: 0, resource: { buffer: b } }] });
  }

  // Main scene bind group layout (frame + contiguous storage buffer + shadow + decal + relic LUT)
  const sceneBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "comparison" } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
      { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float", viewDimension: "3d" } },
      { binding: 7, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
      { binding: 8, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float", viewDimension: "2d-array" } },
      { binding: 9, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
      { binding: 10, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 11, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 12, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 13, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
    ],
  });
  const TRACK_N = isMobile ? 64 : 128;
  const TRACK_SPAN = 24.0;
  const TRACK_CELL = TRACK_SPAN / TRACK_N;
  const trackTexs = [0, 1].map(() => device.createTexture({
    size: [TRACK_N, TRACK_N],
    format: "rgba16float",
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  }));
  const trackViews = trackTexs.map((t) => t.createView());
  const trackInfoBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const trackParamBuf = device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const trackParamData = new Float32Array(32);
  let trackIdx = 0, prevTrackCX = null, prevTrackCY = null;
  const REFL_W = isMobile ? 512 : 1024, REFL_H = isMobile ? 256 : 512;
  const attachment = (format, sampleCount, usage = 0) => device.createTexture({ size: [REFL_W, REFL_H], format, sampleCount, usage: GPUTextureUsage.RENDER_ATTACHMENT | usage }).createView();
  const reflView = attachment("rgba16float", 1, GPUTextureUsage.TEXTURE_BINDING);
  const reflMs = SAMPLES > 1 ? attachment("rgba16float", SAMPLES) : null, reflVelMs = attachment("rg16float", SAMPLES), reflDepth = attachment("depth32float", SAMPLES);
  const noRefl = device.createTexture({ size: [1, 1], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
  const reflFrameBuf = device.createBuffer({ size: frameData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const screen = createNavScreen(device);
  let mirrored = null;
  const sceneGroup = (uniform, refl, trackView) => device.createBindGroup({
    layout: sceneBGL,
    entries: [
      { binding: 0, resource: { buffer: uniform } },
      { binding: 1, resource: { buffer: objBuf } },
      { binding: 2, resource: shadowView },
      { binding: 3, resource: shadowSamp },
      { binding: 4, resource: decalView },
      { binding: 5, resource: linearSamp },
      { binding: 6, resource: relicLutView },
      { binding: 7, resource: skyView },
      { binding: 8, resource: detailTex.createView({ dimension: "2d-array" }) },
      { binding: 9, resource: anisoSamp },
      { binding: 10, resource: refl },
      { binding: 11, resource: screen.view },
      { binding: 12, resource: trackView },
      { binding: 13, resource: { buffer: trackInfoBuf } },
    ],
  });
  const sceneBGs = trackViews.map((tv) => sceneGroup(frameBuf, reflView, tv));
  const reflBGs = trackViews.map((tv) => sceneGroup(reflFrameBuf, noRefl, tv));

  // Shadow pass layout (needs only frame uniform + contiguous storage buffer)
  const shadowBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
    ],
  });
  const shadowBG = device.createBindGroup({
    layout: shadowBGL,
    entries: [
      { binding: 0, resource: { buffer: frameBuf } },
      { binding: 1, resource: { buffer: objBuf } },
    ],
  });

  const meshVertexLayout = {
    arrayStride: 20,
    attributes: [
      { shaderLocation: 0, offset: 0, format: "unorm16x4" },
      { shaderLocation: 1, offset: 8, format: "snorm16x2" },
      { shaderLocation: 2, offset: 12, format: "unorm8x4" },
      { shaderLocation: 3, offset: 16, format: "uint8x4" },
    ],
  };

  // Pipelines
  const stoneVertexLayout = { arrayStride: 12, attributes: [
    { shaderLocation: 0, offset: 0, format: "unorm16x4" },
    { shaderLocation: 1, offset: 8, format: "snorm16x2" },
  ] };
  const valleyVertexLayout = { arrayStride: 8, attributes: [
    { shaderLocation: 0, offset: 0, format: "float32" },
    { shaderLocation: 1, offset: 4, format: "snorm8x4" },
  ] };
  const depthOnly = (entryPoint, layout) => device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [shadowBGL, drawBaseBGL] }),
    vertex: { module: sceneMod, entryPoint, buffers: [layout] },
    primitive: { topology: "triangle-list", cullMode: "none" },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less" },
  });
  const shadowPipe = depthOnly("vs_shadow", meshVertexLayout);
  const stoneShadowPipe = depthOnly("vs_stone_shadow", stoneVertexLayout);
  const skyDepthPipe = depthOnly("vs_sky_depth", meshVertexLayout);

  // Earth and orbit shaders write colour only; Mars shaders also write velocity.
  const scenePipe = ({ vs, fs, buffers = [], perDraw = false, mars = false, sky = false, blend }) => device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: perDraw ? [sceneBGL, drawBaseBGL] : [sceneBGL] }),
    vertex: { module: sceneMod, entryPoint: vs, buffers },
    fragment: { module: sceneMod, entryPoint: fs, targets: [{ format: "rgba16float", blend }, { format: "rg16float", writeMask: mars && !blend ? GPUColorWrite.ALL : 0 }] },
    primitive: { topology: "triangle-list", cullMode: "none" },
    depthStencil: { format: "depth32float", depthWriteEnabled: !sky && !blend, depthCompare: sky ? "less-equal" : "less" },
    multisample: { count: SAMPLES },
  });
  const over = { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" };
  const skyPipe = scenePipe({ vs: "vs_sky", fs: "fs_sky", sky: true });
  const waterPipe = scenePipe({ vs: "vs_terrain", fs: "fs_terrain", buffers: [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x2" }] }] });
  const meshPipe = scenePipe({ vs: "vs_mesh", fs: "fs_mesh", buffers: [meshVertexLayout], perDraw: true });
  const marsSkyPipe = scenePipe({ vs: "vs_sky", fs: "fs_mars_sky", sky: true, mars: true });
  const valleyPipe = scenePipe({ vs: "vs_valley", fs: "fs_valley", buffers: [valleyVertexLayout], perDraw: true, mars: true });
  const roadPipe = scenePipe({ vs: "vs_road", fs: "fs_road", buffers: [meshVertexLayout], perDraw: true, mars: true });
  const stonePipe = scenePipe({ vs: "vs_stone", fs: "fs_stone", buffers: [stoneVertexLayout], perDraw: true, mars: true });
  const heroPipe = scenePipe({ vs: "vs_mesh", fs: "fs_mars_hero", buffers: [meshVertexLayout], perDraw: true, mars: true });
  const windowedPipe = scenePipe({ vs: "vs_mesh", fs: "fs_mars_hero_windowed", buffers: [meshVertexLayout], perDraw: true, mars: true });
  const glassPipe = scenePipe({ vs: "vs_mesh", fs: "fs_mars_glass", buffers: [meshVertexLayout], perDraw: true, mars: true, blend: { color: over, alpha: over } });

  const visorPipe = scenePipe({ vs: "vs_mesh", fs: "fs_visor", buffers: [meshVertexLayout], perDraw: true, mars: true, blend: { color: over, alpha: over } });
  const screenPipe = scenePipe({ vs: "vs_screen", fs: "fs_screen", perDraw: true, mars: true });

  // Full-screen dust and shutter passes share one layout
  const airBGL = device.createBindGroupLayout({
    entries: [
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth", multisampled: SAMPLES > 1 } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float", viewDimension: "3d" } },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
    ],
  });
  const airPass = (entryPoint) => device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [sceneBGL, airBGL] }),
    vertex: { module: sceneMod, entryPoint: "vs_sky" },
    fragment: { module: sceneMod, entryPoint, targets: [{ format: "rgba16float" }] },
    primitive: { topology: "triangle-list" },
  });
  const airBind = (src) => device.createBindGroup({
    layout: airBGL,
    entries: [
      { binding: 1, resource: src }, { binding: 2, resource: depthView }, { binding: 3, resource: velView },
      { binding: 4, resource: noiseView }, { binding: 5, resource: wrapSamp },
    ],
  });
  const dustPipe = airPass("fs_air"), shutterPipe = airPass("fs_shutter");

  // Relic INT8 compute LUT bake pipeline
  const relicParamBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const relicPipe = device.createComputePipeline({
    layout: "auto",
    compute: { module: postMod, entryPoint: "cs_relic_lut" },
  });
  const relicBG = device.createBindGroup({
    layout: relicPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: relic.wBuf } },
      { binding: 1, resource: { buffer: relicParamBuf } },
      { binding: 2, resource: relicLutView },
    ],
  });

  // Conservative antisymmetric-flux Mars wheel tracks & dust compute pipeline
  const trackPipe = device.createComputePipeline({
    layout: "auto",
    compute: { module: postMod, entryPoint: "cs_regolith_flux" },
  });
  const trackBGs = [0, 1].map((i) => device.createBindGroup({
    layout: trackPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: trackParamBuf } },
      { binding: 1, resource: trackViews[i] },
      { binding: 2, resource: trackViews[1 - i] },
    ],
  }));

  // Bright extract + separable blur pipelines
  const brightBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
    ],
  });
  const brightPipe = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [brightBGL] }),
    vertex: { module: postMod, entryPoint: "vs_full" },
    fragment: { module: postMod, entryPoint: "fs_bright", targets: [{ format: "rgba16float" }] },
    primitive: { topology: "triangle-list" },
  });
  const blurBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
    ],
  });
  const blurPipe = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [blurBGL] }),
    vertex: { module: postMod, entryPoint: "vs_full" },
    fragment: { module: postMod, entryPoint: "fs_blur", targets: [{ format: "rgba16float" }] },
    primitive: { topology: "triangle-list" },
  });
  function makeBlurStep(srcView, dx, dy, spread) {
    const b = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    blurUniforms.push(b);
    device.queue.writeBuffer(b, 0, new Float32Array([dx, dy, spread, 0]));
    return device.createBindGroup({
      layout: blurBGL,
      entries: [
        { binding: 0, resource: srcView },
        { binding: 1, resource: linearSamp },
        { binding: 2, resource: { buffer: b } },
      ],
    });
  }
  // Final AgX + AnamorphicHero composite pipeline
  const postData = new Float32Array(24);
  const postBuf = device.createBuffer({ size: postData.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const compBGL = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
    ],
  });
  const compPipe = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [compBGL] }),
    vertex: { module: postMod, entryPoint: "vs_full" },
    fragment: { module: postMod, entryPoint: "fs_composite", targets: [{ format }] },
    primitive: { topology: "triangle-list" },
  });
  let T = null;
  const blurUniforms = [];
  function buildTargets() {
    let width, height;
    if (captureMode) {
      width = MAX_RENDER_WIDTH;
      height = Math.round(width * FILM_ASPECT);
    } else {
      const cw = Math.max(1, canvas.clientWidth);
      const ch = Math.max(1, canvas.clientHeight);
      const dpr = isMobile ? Math.min(devicePixelRatio || 1, 0.75) : Math.min(devicePixelRatio || 1, 2);
      const scale = Math.min(dpr, MAX_RENDER_WIDTH / Math.max(cw, ch));
      width = Math.max(240, Math.round(cw * scale) & ~3);
      height = Math.max(180, Math.round(ch * scale) & ~3);
    }
    if (width === W && height === H) return;
    T?.textures.forEach((t) => t.destroy());
    blurUniforms.splice(0).forEach((b) => b.destroy());
    W = width;
    H = height;
    canvas.width = W;
    canvas.height = H;
    const textures = [];
    const tex = (format, w = W, h = H, sampleCount = 1, usage = GPUTextureUsage.TEXTURE_BINDING) => {
      const t = device.createTexture({ size: [w, h], format, sampleCount, usage: GPUTextureUsage.RENDER_ATTACHMENT | usage });
      textures.push(t);
      return t.createView();
    };
    const hdrView = tex("rgba16float"), hdrMsView = SAMPLES > 1 ? tex("rgba16float", W, H, SAMPLES, 0) : null;
    const velMsView = SAMPLES > 1 ? tex("rg16float", W, H, SAMPLES, 0) : null, velView = tex("rg16float"), airView = tex("rgba16float");
    const depthView = tex("depth32float", W, H, SAMPLES);
    const BW = W >> 1, BH = H >> 1, QW = W >> 2, QH = H >> 2;
    const bright = tex("rgba16float", BW, BH), bloomA = tex("rgba16float", QW, QH), bloomB = tex("rgba16float", QW, QH);
    const streakA = tex("rgba16float", BW, BH), streakB = tex("rgba16float", BW, BH);
    const airBind = (src) => device.createBindGroup({
      layout: airBGL,
      entries: [
        { binding: 1, resource: src }, { binding: 2, resource: depthView }, { binding: 3, resource: velView },
        { binding: 4, resource: noiseView }, { binding: 5, resource: wrapSamp },
      ],
    });
    const brightBG = device.createBindGroup({ layout: brightBGL, entries: [{ binding: 0, resource: isMobile ? airView : hdrView }, { binding: 1, resource: linearSamp }] });
    const compBG = device.createBindGroup({
      layout: compBGL,
      entries: [
        { binding: 0, resource: isMobile ? airView : hdrView }, { binding: 1, resource: bloomB }, { binding: 2, resource: isMobile ? bloomB : streakB },
        { binding: 3, resource: linearSamp }, { binding: 4, resource: { buffer: postBuf } },
      ],
    });
    T = {
      textures, hdrView, hdrMsView, velMsView, velView, airView, depthView, compBG, dustBG: airBind(hdrView), shutterBG: airBind(airView),
      post: isMobile
        ? [
            [bright, brightPipe, brightBG],
            [bloomA, blurPipe, makeBlurStep(bright, 1 / QW, 0, 2.4)], [bloomB, blurPipe, makeBlurStep(bloomA, 0, 1 / QH, 2.4)],
          ]
        : [
            [bright, brightPipe, brightBG],
            [bloomA, blurPipe, makeBlurStep(bright, 1 / QW, 0, 1.8)], [bloomB, blurPipe, makeBlurStep(bloomA, 0, 1 / QH, 1.8)],
            [bloomA, blurPipe, makeBlurStep(bloomB, 1 / QW, 0, 3.4)], [bloomB, blurPipe, makeBlurStep(bloomA, 0, 1 / QH, 3.4)],
            ...[1.5, 4, 10, 24].map((spread, i) => [i % 2 ? streakB : streakA, blurPipe,
              makeBlurStep(i === 0 ? bright : i % 2 ? streakA : streakB, 1 / BW, 0, spread)]),
          ],
    };
  }
  buildTargets();
  new ResizeObserver(() => { state.dirty = true; }).observe(canvas);

  const identityMat = makeMat4Identity();

  function evalPose(t) {
    const rc = wasm.relay_eval(t, animPtr, animBytes.length, outPtr, outFloats);
    if (rc !== 0) {
      const msg = WASM_ERR_MSG[rc] || `Unknown WASM error code ${rc}`;
      elMessage.textContent = `The animation failed to load: ${msg}`;
      throw new Error(`relay_eval failed: rc=${rc} (${msg})`);
    }
  }

  function transformPoint(m, off, x, y, z) {
    return [0, 1, 2].map((r) => m[off + r] * x + m[off + 4 + r] * y + m[off + 8 + r] * z + m[off + 12 + r]);
  }

  const otherPose = new Float32Array(outFloats);

  function renderFrame(ft, dtSec) {
    if (state.deviceLost) return;
    buildTargets();
    state.rendered++;

    // The second pose sits one shutter interval away, on the same side of the cut, and drives motion blur.
    const active = meta.cuts.find((c) => ft < c.end) ?? meta.cuts[meta.cuts.length - 1];
    const shutter = active.shutter / 360;
    const tWasm0 = performance.now();
    const otherT = ft - shutter >= active.start ? ft - shutter : Math.min(ft + shutter, active.end - 0.001);
    evalPose(otherT);
    otherPose.set(new Float32Array(wasm.memory.buffer, outPtr, outFloats));
    evalPose(ft);
    const tWasm1 = performance.now();
    const out = new Float32Array(wasm.memory.buffer, outPtr, outFloats);
    state.wasmUsSmooth = state.wasmUsSmooth * 0.85 + (tWasm1 - tWasm0) * 1000 * 0.15;

    const cutId = Math.round(out[60]);
    const cut = meta.cuts[Math.max(0, Math.min(meta.cuts.length - 1, cutId - 1))];
    const seq = cut.seq;
    const worldMode = seq === "A" ? 1.0 : (seq === "B" || seq === "C") ? 2.0 : 0.0;

    // Wheel centroid / rover center
    const r04Vis = out[68 + RIG_R04];
    const wVis = out[68 + RIG_L1];
    let rcx = 0, rcy = 0, rcz = 0;
    if (wVis > 0.5) {
      for (let w = 0; w < 6; w++) {
        const mOff = 128 + (RIG_L1 + w) * 16;
        rcx += out[mOff + 12];
        rcy += out[mOff + 13];
        rcz += out[mOff + 14];
      }
      rcx /= 6; rcy /= 6; rcz /= 6;
    }

    // Tight orthographic light-space shadow frustum centered on active rover
    const sunX = out[52], sunY = out[53], sunZ = out[54];
    const hasRoverShadow = worldMode < 0.5 && wVis > 0.5;
    const lightVP = hasRoverShadow
      ? buildLightVP(rcx, rcy, rcz, sunX, sunY, sunZ, 17.0, 90.0)
      : identityMat;

    const sunAzNorm = (Math.atan2(sunY, sunX) / (Math.PI * 2)) + 0.5;

    // Pack FrameUniforms (136 floats = 544 bytes)
    frameData.set(out.subarray(0, 16), 0);    // view
    frameData.set(out.subarray(16, 32), 16);  // proj
    frameData.set(out.subarray(32, 48), 32);  // view_proj
    frameData.set(lightVP, 48);               // light_vp
    frameData.set(out.subarray(48, 52), 64);  // cam_pos_focal
    frameData.set(out.subarray(52, 56), 68);  // sun_dir_night
    frameData.set(out.subarray(56, 60), 72);  // env_params
    frameData.set(out.subarray(60, 64), 76);  // cut_info
    frameData.set(out.subarray(64, 68), 80);  // lens_info
    for (let w = 0; w < 6; w++) {
      const mOff = 128 + (RIG_L1 + w) * 16;
      const dst = 84 + w * 4;
      frameData[dst + 0] = out[mOff + 12];
      frameData[dst + 1] = out[mOff + 13];
      frameData[dst + 2] = out[mOff + 14];
      frameData[dst + 3] = out[90 + w];
    }
    frameData[108] = rcx; frameData[109] = rcy; frameData[110] = rcz; frameData[111] = out[103];
    frameData[112] = worldMode; frameData[113] = r04Vis; frameData[114] = ft / 24.0; frameData[115] = out[102];
    frameData.set(out.subarray(104, 116), 116); // cam_right, cam_up, cam_back
    frameData[128] = hasRoverShadow ? 1.0 : 0.0;
    frameData[129] = worldMode < 0.5 ? 1.0 : 0.0; // relic enabled
    frameData[130] = sunAzNorm;
    frameData[131] = W / H;
    const r04Off = 128 + RIG_R04 * 16;
    frameData[132] = out[r04Off + 12]; frameData[133] = out[r04Off + 13]; frameData[134] = out[r04Off + 14]; frameData[135] = r04Vis;
    frameData.set(otherPose.subarray(32, 48), 136);
    // Adapt projection aspect to fill the viewport cleanly without stretching (captureMode stays exact 1920/804).
    const filmAspect = 1 / FILM_ASPECT;
    const viewAspect = W / H;
    if (Math.abs(viewAspect - filmAspect) > 1e-3) {
      if (viewAspect < filmAspect) {
        const sy = viewAspect / filmAspect;
        for (const base of [16, 32, 136]) {
          for (const k of [1, 5, 9, 13]) frameData[base + k] *= sy;
        }
      } else {
        const sx = filmAspect / viewAspect;
        for (const base of [16, 32, 136]) {
          for (const k of [0, 4, 8, 12]) frameData[base + k] *= sx;
        }
      }
    }
    frameData.set(hasRoverShadow ? buildSkyVP(rcx, rcy, rcz, 6.5, 4.0, 8.0) : identityMat, 152);
    const lamps = r04Vis > 0.5 ? 1 : 0;
    frameData.set([...transformPoint(out, r04Off, 8.75, -13.70, 1.60), lamps], 168);
    frameData.set([...transformPoint(out, r04Off, 11.25, -13.70, 1.60), lamps], 172);
        // Pack ALL drawable objects into ONE contiguous storage buffer (single writeBuffer per frame!)
    let objCursor = 0;
    const drawList = [];
    function pushObj(mesh, matOffset, tint, emit, isRover, isHab, isWheel, mirrorX = false) {
      const idx = objCursor++;
      const f = idx * OBJ_STRIDE_FLOATS;
      if (idx >= DYNAMIC_OBJECTS) throw new Error("Too many moving parts in one frame");
      const own = typeof matOffset !== "number";
      objData.set(own ? matOffset[0] : matOffset >= 0 ? out.subarray(matOffset, matOffset + 16) : identityMat, f);
      objData.set(own ? matOffset[1] : matOffset >= 0 ? otherPose.subarray(matOffset, matOffset + 16) : identityMat, f + 32);
      if (mirrorX) for (const c of [0, 1, 2, 32, 33, 34]) objData[f + c] *= -1;
      objData[f + 16] = mesh.bmin[0]; objData[f + 17] = mesh.bmin[1]; objData[f + 18] = mesh.bmin[2]; objData[f + 19] = 0;
      objData[f + 20] = mesh.bsize[0]; objData[f + 21] = mesh.bsize[1]; objData[f + 22] = mesh.bsize[2]; objData[f + 23] = 0;
      objData[f + 24] = tint[0]; objData[f + 25] = tint[1]; objData[f + 26] = tint[2]; objData[f + 27] = emit;
      objData[f + 28] = 1.0; objData[f + 29] = isRover ? 1 : 0; objData[f + 30] = isHab ? 1 : 0; objData[f + 31] = isWheel ? 1 : 0;
      return idx;
    }

    if (out[68 + RIG_R04] > 0.5) {
      for (const part of worldMode < 0.5 && !isMobile ? bodyMeshes : [mRover]) {
        const idx = pushObj(part, 128 + RIG_R04 * 16, [1, 1, 1], 0, true, false, false);
        drawList.push({ mesh: part, base: idx, instances: 1, castShadow: true });
      }
    }
    // One instanced draw for all visible wheels. The mesh is left-handed, so the right side mirrors it to face its hub outboard.
    const wheels = [0, 1, 2, 3, 4, 5].filter((w) => out[68 + RIG_L1 + w] > 0.5);
    const addWheels = (parts, set, flags) => {
      for (const part of set.length === 0 ? [] : parts) {
        const slots = set.map((w) => pushObj(part, 128 + (RIG_L1 + w) * 16, [1, 1, 1], 0, false, false, true, w >= RIG_R1 - RIG_L1));
        drawList.push({ mesh: part, base: slots[0], instances: slots.length, ...flags });
      }
    };
    if (worldMode < 0.5) {
      const viewPlanes = frustumPlanes(out.subarray(32, 48));
      const centre = (w) => out.subarray(128 + (RIG_L1 + w) * 16 + 12, 128 + (RIG_L1 + w) * 16 + 15);
      const seen = wheels.filter((w) => boxVisible(viewPlanes, [...centre(w)].map((v) => v - 0.75), [1.5, 1.5, 1.5]));
      const pixelsPerMetre = (w) => {
        const [x, y, z] = centre(w);
        return (out[16] * W * 0.5) / Math.max(0.3, out[35] * x + out[39] * y + out[43] * z + out[47] - 0.65);
      };
      if (isMobile) {
        addWheels([mWheel], seen, { castShadow: false });
        addWheels([mWheel], wheels, { castShadow: true, shadowOnly: true });
      } else {
        addWheels(wheelMeshes, seen.filter((w) => pixelsPerMetre(w) > 260), { castShadow: false });
        addWheels(farWheelMeshes, seen.filter((w) => pixelsPerMetre(w) <= 260), { castShadow: false });
        addWheels(farWheelMeshes, wheels, { castShadow: true, shadowOnly: true });
      }
    } else {
      addWheels([mWheel], wheels, { castShadow: true });
    }
    if (out[68 + RIG_C01] > 0.5 && worldMode < 0.5) {
      for (const part of isMobile ? [mStarship] : shipMeshes) {
        const idx = pushObj(part, 128 + RIG_C01 * 16, [1, 1, 1], 0, false, false, false);
        drawList.push({ mesh: part, base: idx, instances: 1, castShadow: false });
      }
    }
    if (out[68 + RIG_C02] > 0.5 && worldMode < 0.5) {
      for (const part of isMobile ? [mStarship] : shipMeshes) {
        const idx = pushObj(part, 128 + RIG_C02 * 16, [0.99, 0.99, 1], 0, false, false, false);
        drawList.push({ mesh: part, base: idx, instances: 1, castShadow: false });
      }
    }
    if (worldMode < 0.5) {
      const idx = pushObj(mHabitat, -1, [1, 0.99, 0.97], 0, false, true, false);
      drawList.push({ mesh: mHabitat, base: idx, instances: 1, castShadow: false });
    }
    if (out[68 + RIG_TOWER] > 0.5 && worldMode > 0.5 && worldMode < 1.5) {
      const idx = pushObj(mTower, 128 + RIG_TOWER * 16, [0.96, 0.96, 0.98], 0, false, false, false);
      drawList.push({ mesh: mTower, base: idx, instances: 1, castShadow: false });
    }
    let visorAt = null;
    const frame0 = Math.floor(ft), lastInCut = active.end - 1;
    for (const track of tracks) {
      if (frame0 < track.first || frame0 >= track.first + track.count) continue;
      const matrices = [ft, otherT].map((t) => trackMatrix(track, t, lastInCut));
      for (let word = 0; word < 2; word++) {
        for (let bits = word ? track.hi : track.lo; bits; bits &= bits - 1) {
          for (const part of castParts[word * 32 + 31 - Math.clz32(bits & -bits)] ?? []) {
            const idx = pushObj(part, matrices, [1, 1, 1], 0, false, false, false);
            drawList.push({ mesh: part, base: idx, instances: 1, castShadow: false });
            if (part.hasVisor) visorAt = matrices[0];
          }
        }
      }
    }
    let screenSlot = -1;
    if (cutId === CUT_D09 && r04Vis > 0.5) {
      screen.update(out[103], Math.max(0, out[58]));
      screenSlot = pushObj(mRover, 128 + RIG_R04 * 16, [1, 1, 1], 0, true, false, false);
    }

    if (objCursor > 0) {
      device.queue.writeBuffer(objBuf, 0, objData, 0, objCursor * OBJ_STRIDE_FLOATS);
    }

    // The valley and ships are still during E03, so the mirror view is redrawn only when the viewer moves around it.
    let reflect = false;
    if (cutId === CUT_E03 && visorAt !== null) {
      const eye = transformPoint(visorAt, 0, 0, 0, 1.72);
      const refl = reflectionCamera(eye, [frameData[64] - eye[0], frameData[65] - eye[1]]);
      reflect = !mirrored || mirrored.some((v, i) => Math.abs(v - refl.viewProj[i]) > 0.004);
      if (reflect) mirrored = refl.viewProj;
      frameData.set(mirrored, 176);
      if (reflect) {
        const other = frameData.slice();
        other.set(refl.viewProj, 32);
        other.set(refl.proj, 16);
        other.set([...eye, frameData[67]], 64);
        other.set([...refl.right, 0, 0, 0, 1, 0, ...refl.back, 0], 116);
        other.set(refl.viewProj, 136);
        other[128] = 0;
        device.queue.writeBuffer(reflFrameBuf, 0, other);
      }
    }
    device.queue.writeBuffer(frameBuf, 0, frameData);

    // Update AnamorphicHero post-process params (from shot_profiles.blood)
    postData[0] = W; postData[1] = H;
    postData[2] = ft;
    postData[3] = out[63]; // is_end_card
    const mars = worldMode < 0.5;
    postData[4] = mars ? 0.62 * Math.pow(out[57] / 1.05, 0.43) : 1.08; // exposure, following the film's per-cut gain
    postData[5] = 0.28;    // bloom_gain (pre-tonemap AnamorphicHero bloom 22)
    postData[6] = 0.16;    // streak_gain (horizontal anamorphic streak 62)
    postData[7] = 0.20;    // halation_gain (red emulsion halation 14)
    postData[8] = 0.95;    // ca_px (AnamorphicHero ca 14)
    postData[9] = 0.18;    // vignette (20 * 0.007 + subtle cinema frame falloff)
    postData[10] = mars ? 0.010 : 0.017;  // grain (24 -> subtle 35mm dye-cloud grain)
    postData[11] = -0.010; // distortion_k1 (barrel with overscan)
    postData[12] = 1.07;   // log_contrast
    const grade = GRADE[cut.slug] ?? NEUTRAL_GRADE;
    postData[13] = grade.toe;
    postData.set(grade.rgb, 20);
    postData[14] = 0.20;   // toe_warmth
    postData[15] = 0.20;   // subtractive_sat
    postData[16] = 0.12;   // print_warmth
    postData[17] = 0.04;   // veil
    postData[18] = mars ? LENS_COOLING[cut.slug] ?? 0 : 0;
    device.queue.writeBuffer(postBuf, 0, postData);

    const enc = device.createCommandEncoder();

    // Pass 0: Rebake Relic INT8 Mars dust-bounce / crevice AO 3D LUT when sun azimuth changes
    if (Math.abs(sunAzNorm - state.lastRelicSunAz) > 0.01) {
      device.queue.writeBuffer(relicParamBuf, 0, new Float32Array([sunAzNorm, 0, 0, 0]));
      const cp = enc.beginComputePass();
      cp.setPipeline(relicPipe);
      cp.setBindGroup(0, relicBG);
      cp.dispatchWorkgroups(4, 6, 4); // 16x24x16
      cp.end();
      state.lastRelicSunAz = sunAzNorm;
    }

    // Pass 0b: Conservative antisymmetric-flux Mars wheel tracks & dust transport
    const updateTracks = mars && (!isMobile || state.rendered <= 2 || state.rendered % 4 === 0);
    if (updateTracks) {
      const cx = Math.round(rcx / TRACK_CELL);
      const cy = Math.round(rcy / TRACK_CELL);
      let shiftX = 0, shiftY = 0, resetTrack = 0;
      if (prevTrackCX === null || Math.abs(cx - prevTrackCX) >= TRACK_N / 2 || Math.abs(cy - prevTrackCY) >= TRACK_N / 2) {
        resetTrack = 1;
      } else {
        shiftX = cx - prevTrackCX;
        shiftY = cy - prevTrackCY;
      }
      prevTrackCX = cx;
      prevTrackCY = cy;
      const originX = cx * TRACK_CELL - TRACK_SPAN * 0.5;
      const originY = cy * TRACK_CELL - TRACK_SPAN * 0.5;
      const roverSpeed = Math.min(Math.max(frameData[111] / 24.0, 0.0), 1.0);
      const wheelVis = frameData[113] > 0.5 ? 1.0 : 0.0;
      trackParamData[0] = originX;
      trackParamData[1] = originY;
      trackParamData[2] = TRACK_SPAN;
      trackParamData[3] = TRACK_CELL;
      trackParamData[4] = shiftX;
      trackParamData[5] = shiftY;
      trackParamData[6] = roverSpeed;
      trackParamData[7] = resetTrack;
      for (let w = 0; w < 6; w++) {
        const base = 8 + w * 4;
        trackParamData[base] = frameData[84 + w * 4];
        trackParamData[base + 1] = frameData[85 + w * 4];
        trackParamData[base + 2] = wheelVis;
        trackParamData[base + 3] = 0.44;
      }
      device.queue.writeBuffer(trackParamBuf, 0, trackParamData);
      device.queue.writeBuffer(trackInfoBuf, 0, new Float32Array([originX, originY, 1.0 / TRACK_SPAN, TRACK_CELL]));
      const tp = enc.beginComputePass();
      tp.setPipeline(trackPipe);
      tp.setBindGroup(0, trackBGs[trackIdx]);
      tp.dispatchWorkgroups(TRACK_N / 8, TRACK_N / 8);
      tp.end();
      trackIdx = 1 - trackIdx;
    }

    const planes = frustumPlanes(out.subarray(32, 48));
    const inView = (part) => boxVisible(planes, part.bmin, part.bsize);
    const drawPart = (pass, part, slot, instances = 1) => {
      pass.setBindGroup(1, drawBaseSlots[slot].bg);
      pass.setVertexBuffer(0, part.vbuf);
      pass.setIndexBuffer(part.ibuf, "uint16");
      pass.drawIndexed(part.icount, instances);
    };
    const timing = hasTimestamps && !tsPending;

    // Pass 1: sun shadow map, and a top-down map of the vehicle for sky occlusion
    const updateShadow = hasRoverShadow && (!isMobile || state.rendered <= 2 || state.rendered % 4 === 0);
    if (updateShadow) {
      const depthPass = (view, stamps) => enc.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: { view, depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "store" },
        timestampWrites: stamps,
      });
      const sp = depthPass(shadowView, timing ? { querySet: tsQuerySet, beginningOfPassWriteIndex: 0 } : undefined);
      sp.setBindGroup(0, shadowBG);
      sp.setPipeline(shadowPipe);
      for (const d of drawList) if (d.castShadow) drawPart(sp, d.mesh, d.base, d.instances);
      if (!isMobile) {
        sp.setPipeline(stoneShadowPipe);
        for (const t of stoneTiles) {
          const reach = (k, c) => Math.max(t.bmin[k] - c, c - t.bmin[k] - t.bsize[k], 0);
          if (Math.hypot(reach(0, rcx), reach(1, rcy)) < 24) drawPart(sp, t, t.slot);
        }
      }
      sp.end();
      if (!isMobile || state.rendered <= 2 || state.rendered % 2 === 0) {
        const op = depthPass(skyView);
        op.setBindGroup(0, shadowBG);
        op.setPipeline(skyDepthPipe);
        for (const d of drawList) if (d.castShadow) drawPart(op, d.mesh, d.base, d.instances);
        op.end();
      }
    }

    if (reflect) {
      const seenBy = frustumPlanes(frameData.subarray(176, 192));
      const seen = (part) => boxVisible(seenBy, part.bmin, part.bsize);
      const rp = enc.beginRenderPass({
        colorAttachments: [
          SAMPLES > 1
            ? { view: reflMs, resolveTarget: reflView, loadOp: "clear", storeOp: "discard", clearValue: { r: 0, g: 0, b: 0, a: 1 } }
            : { view: reflView, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } },
          { view: reflVelMs, loadOp: "clear", storeOp: "discard", clearValue: { r: 0, g: 0, b: 0, a: 0 } },
        ],
        depthStencilAttachment: { view: reflDepth, depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "discard" },
      });
      rp.setBindGroup(0, reflBGs[trackIdx]);
      rp.setPipeline(heroPipe);
      for (const part of shipMeshes) for (const d of drawList) if (d.mesh === part) drawPart(rp, part, d.base);
      for (const part of [mHabitat]) for (const d of drawList) if (d.mesh === part) drawPart(rp, part, d.base);
      rp.setPipeline(stonePipe);
      for (const part of stoneTiles) if (seen(part)) drawPart(rp, part, part.slot);
      rp.setPipeline(valleyPipe);
      for (const t of valleyTiles) {
        if (!seen(t)) continue;
        const level = valley[t.level];
        rp.setBindGroup(1, level.bg);
        rp.setVertexBuffer(0, level.vbuf);
        rp.setIndexBuffer(tileIndex.get(level.n), "uint16");
        rp.drawIndexed(tileIndexCount, 1, 0, t.base);
      }
      rp.setPipeline(marsSkyPipe);
      rp.draw(3);
      rp.end();
    }

    // Pass 2: HDR scene with velocity (4x MSAA desktop / 1x mobile)
    const mp = enc.beginRenderPass({
      colorAttachments: [
        SAMPLES > 1
          ? { view: T.hdrMsView, resolveTarget: T.hdrView, clearValue: { r: 0.012, g: 0.012, b: 0.015, a: 1 }, loadOp: "clear", storeOp: "discard" }
          : { view: T.hdrView, clearValue: { r: 0.012, g: 0.012, b: 0.015, a: 1 }, loadOp: "clear", storeOp: "store" },
        SAMPLES > 1
          ? { view: T.velMsView, resolveTarget: T.velView, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: "clear", storeOp: "discard" }
          : { view: T.velView, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: "clear", storeOp: "store" },
      ],
      depthStencilAttachment: { view: T.depthView, depthClearValue: 1.0, depthLoadOp: "clear", depthStoreOp: "store" },
      timestampWrites: timing && !updateShadow ? { querySet: tsQuerySet, beginningOfPassWriteIndex: 0 } : undefined,
    });
    mp.setBindGroup(0, sceneBGs[trackIdx]);
    let triangles = 0;
    const drawCounted = (part, slot, instances = 1) => { drawPart(mp, part, slot, instances); triangles += (part.icount / 3) * instances; };
    if (mars && out[63] < 0.5) {
      mp.setPipeline(heroPipe);
      for (const d of drawList) if (!d.shadowOnly && !d.mesh.hasGlass && !d.mesh.hasVisor) drawCounted(d.mesh, d.base, d.instances);
      for (const part of markerMeshes) if (inView(part)) drawCounted(part, part.slot);
      mp.setPipeline(windowedPipe);
      for (const d of drawList) if (d.mesh.hasGlass || d.mesh.hasVisor) drawCounted(d.mesh, d.base, d.instances);
      if (!isMobile) {
        mp.setPipeline(roadPipe);
        for (const part of roadMeshes) if (inView(part)) drawCounted(part, part.slot);
        mp.setPipeline(stonePipe);
        for (const part of stoneTiles) if (inView(part)) drawCounted(part, part.slot);
      }
      mp.setPipeline(valleyPipe);
      for (const t of valleyTiles) {
        if (!inView(t)) continue;
        const level = valley[t.level];
        mp.setBindGroup(1, level.bg);
        mp.setVertexBuffer(0, level.vbuf);
        mp.setIndexBuffer(tileIndex.get(level.n), "uint16");
        mp.drawIndexed(tileIndexCount, 1, 0, t.base);
        triangles += tileIndexCount / 3;
      }
      mp.setPipeline(marsSkyPipe);
      mp.draw(3);
      if (r04Vis > 0.5) {
        mp.setPipeline(glassPipe);
        for (const d of drawList) if (d.mesh.hasGlass) drawCounted(d.mesh, d.base);
      }
      mp.setPipeline(visorPipe);
      for (const d of drawList) if (d.mesh.hasVisor) drawCounted(d.mesh, d.base);
      if (screenSlot >= 0) {
        mp.setPipeline(screenPipe);
        mp.setBindGroup(1, drawBaseSlots[screenSlot].bg);
        mp.draw(6);
      }
    } else {
      mp.setPipeline(skyPipe);
      mp.draw(3);
      if (worldMode < 1.5 && !mars) {
        mp.setPipeline(waterPipe);
        mp.setVertexBuffer(0, terrainVB);
        mp.setIndexBuffer(terrainIB, "uint32");
        mp.drawIndexed(grid.indices.length);
      }
      mp.setPipeline(meshPipe);
      for (const d of drawList) drawCounted(d.mesh, d.base, d.instances);
    }
    mp.end();

    const fullScreen = (view, pipe, group, bg) => {
      const rp = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
      rp.setPipeline(pipe);
      rp.setBindGroup(0, sceneBGs[trackIdx]);
      rp.setBindGroup(group, bg);
      rp.draw(3);
      rp.end();
    };
    if (mars && out[63] < 0.5) {
      fullScreen(T.airView, dustPipe, 1, T.dustBG);
      if (!isMobile) fullScreen(T.hdrView, shutterPipe, 1, T.shutterBG);
    } else if (isMobile) {
      fullScreen(T.airView, dustPipe, 1, T.dustBG);
    }

    // Pass 3: Bright extract + dual Gaussian bloom + horizontal anamorphic streak
    for (const [view, pipe, bg] of T.post) {
      const rp = enc.beginRenderPass({
        colorAttachments: [{ view, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
      });
      rp.setPipeline(pipe);
      rp.setBindGroup(0, bg);
      rp.draw(3);
      rp.end();
    }

    // Pass 4: Final AgX + AnamorphicHero composite to swapchain
    const cp = enc.beginRenderPass({
      colorAttachments: [{
        view: ctx.getCurrentTexture().createView(),
        clearValue: { r: 0.01, g: 0.01, b: 0.012, a: 1 },
        loadOp: "clear",
        storeOp: "store",
      }],
      timestampWrites: timing ? { querySet: tsQuerySet, endOfPassWriteIndex: 1 } : undefined,
    });
    cp.setPipeline(compPipe);
    cp.setBindGroup(0, T.compBG);
    cp.draw(3);
    cp.end();

    if (hasTimestamps && !tsPending) {
      enc.resolveQuerySet(tsQuerySet, 0, 2, tsResolve, 0);
      enc.copyBufferToBuffer(tsResolve, 0, tsRead, 0, 16);
      tsPending = true;
    }

    device.queue.submit([enc.finish()]);

    if (hasTimestamps && tsPending && tsRead.mapState === "unmapped") {
      tsRead.mapAsync(GPUMapMode.READ).then(() => {
        const vals = new BigUint64Array(tsRead.getMappedRange());
        const ns = Number(vals[1] - vals[0]);
        tsRead.unmap();
        tsPending = false;
        if (ns > 0 && ns < 1e9) {
          const ms = ns / 1e6;
          state.gpuMsSmooth = state.gpuMsSmooth === 0 ? ms : state.gpuMsSmooth * 0.85 + ms * 0.15;
          state.gpuSamples.push(ms);
          if (state.gpuSamples.length > 180) state.gpuSamples.shift();
        }
      }).catch(() => { tsPending = false; });
    }

    const shotName = cut.slug === "END" ? "Home" : cut.label;
    if (elShot.textContent !== shotName) elShot.textContent = shotName;
    const fpsNow = dtSec > 0.0001 ? Math.min(240, 1 / dtSec) : 60;
    state.fpsSmooth = state.fpsSmooth * 0.9 + fpsNow * 0.1;
    if (debugMode) {
      elDebug.textContent = `${cut.slug} · frame ${Math.floor(ft) + 1}/${meta.frames} · ${out[51].toFixed(1)} mm f/${out[65].toFixed(1)} · ${W}×${H} · `
        + `${state.fpsSmooth.toFixed(0)} fps · GPU ${state.gpuMsSmooth.toFixed(2)} ms · WASM ${state.wasmUsSmooth.toFixed(1)} µs · L1 ${out[84].toFixed(2)} rad · ${out[103].toFixed(0)} km/h`;
    }
    elScrub.value = String(Math.floor(ft));

    for (const btn of elCuts.children) {
      btn.setAttribute("aria-current", String(btn.dataset.slug === cut.slug));
    }
    const activeTitle = meta.titles.find((t) => ft >= t.start && ft < t.end);
    if (activeTitle) {
      elTitleOverlay.textContent = activeTitle.text;
      elTitleOverlay.style.opacity = Math.min(1, (ft - activeTitle.start) / 8, (activeTitle.end - ft) / 8).toFixed(3);
    } else {
      elTitleOverlay.style.opacity = "0";
    }
    elEndOverlay.style.opacity = out[63] > 0.5 ? "1" : "0";

    window.__RELAY_STATS__ = {
      frame: ft,
      cut: cut.slug,
      label: cut.label,
      focalMm: out[51],
      odoL1Rad: out[84],
      speedKmh: out[103],
      wasmBytes: state.wasmBytes,
      animBytes: state.animBytes,
      geoBytes: state.geoBytes,
      relicBytes: state.relicBytes,
      wasmImports: importCount,
      drawCalls: drawList.length,
      triangles,
      worldBytes: state.worldBytes,
      fps: state.fpsSmooth,
      gpuMs: state.gpuMsSmooth,
      gpuP50Ms: percentile(state.gpuSamples, 0.5),
      gpuP95Ms: percentile(state.gpuSamples, 0.95),
      wasmUs: state.wasmUsSmooth,
      adapter: state.webgpuAdapter,
      webglContexts: state.webglContexts,
      width: W,
      rendered: state.rendered,
    };
  }

  window.__RELAY_CONTROL__ = {
    setMode(m) { state.mode = m; updateModeBtn(); },
    setPlaying(p) { state.playing = p; state.dirty = true; elPlay.textContent = p ? "Pause" : "Play"; },
    stepTo(ft) { state.frameT = ft; renderFrame(ft, 1 / 60); },
    stepShowcase(pos) {
      state.mode = "showcase";
      state.showcasePos = pos;
      state.frameT = showcasePosToFrame(pos);
      renderFrame(state.frameT, 1 / 60);
    },
    showcaseTotalFrames: SHOWCASE_TOTAL_FRAMES,
  };

  state.ready = true;
  elMessage.textContent = "";
  renderFrame(state.frameT, 1 / 60);

  if (!captureMode) {
    function tick(now) {
      const dt = Math.min(0.1, (now - state.lastTime) / 1000);
      state.lastTime = now;
      if (state.playing && !state.deviceLost) {
        if (state.mode === "showcase") {
          state.showcasePos = (state.showcasePos + dt * 24.0) % SHOWCASE_TOTAL_FRAMES;
          state.frameT = showcasePosToFrame(state.showcasePos);
        } else {
          state.frameT = (state.frameT + dt * 24.0) % meta.frames;
        }
      }
      if (state.playing || state.dirty) {
        state.dirty = false;
        renderFrame(state.frameT, dt);
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
}

main().catch((err) => {
  console.error(err);
  elMessage.textContent = err.message;
});
