// WGSL teacher adapter: lowers Relic WGSL shaders to Metal Shading Language
// (matching pkg/src/teacher.blood) and evaluates them on Apple Silicon Metal.
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {
  AdapterError,
  assignDisjointSplits,
  computeResidualImportance,
  encodePPM,
  generateLowDiscrepancySamples,
  sha256Buffer,
  writeRspPack,
} from './rspv1.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const MARK = '// --- teacher ---'
const RESIDUAL_MARK = '// --- residual ---'

const METAL_RUNNER_SRC = String.raw`
#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#include <cstdio>
#include <cstdlib>
#include <vector>

static bool readAll(const char* path, std::vector<uint8_t>& out) {
  FILE* f = fopen(path, "rb");
  if (!f) return false;
  fseek(f, 0, SEEK_END);
  long sz = ftell(f);
  fseek(f, 0, SEEK_SET);
  if (sz < 0) { fclose(f); return false; }
  out.resize((size_t)sz);
  size_t n = sz > 0 ? fread(out.data(), 1, (size_t)sz, f) : 0;
  fclose(f);
  return n == (size_t)sz;
}

static bool writeAll(const char* path, const void* data, size_t len) {
  FILE* f = fopen(path, "wb");
  if (!f) return false;
  size_t n = len > 0 ? fwrite(data, 1, len, f) : 0;
  fclose(f);
  return n == len;
}

int main(int argc, char** argv) {
  @autoreleasepool {
    if (argc != 5) {
      fprintf(stderr, "usage: wgsl-metal-runner <shader.metal> <in.f32> <out_base.f32> <out_target.f32>\n");
      return 2;
    }
    id<MTLDevice> device = MTLCreateSystemDefaultDevice();
    if (!device) {
      fprintf(stderr, "No Metal device available\n");
      return 3;
    }
    NSError* err = nil;
    NSString* srcPath = [NSString stringWithUTF8String:argv[1]];
    NSString* src = [NSString stringWithContentsOfFile:srcPath encoding:NSUTF8StringEncoding error:&err];
    if (!src) {
      fprintf(stderr, "Failed to read MSL source: %s\n", err.localizedDescription.UTF8String);
      return 4;
    }
    id<MTLLibrary> lib = [device newLibraryWithSource:src options:nil error:&err];
    if (!lib) {
      fprintf(stderr, "MSL compile error: %s\n", err.localizedDescription.UTF8String);
      return 5;
    }
    id<MTLFunction> fn = [lib newFunctionWithName:@"evaluate_rsp"];
    if (!fn) {
      fprintf(stderr, "Missing kernel evaluate_rsp\n");
      return 6;
    }
    id<MTLComputePipelineState> pso = [device newComputePipelineStateWithFunction:fn error:&err];
    if (!pso) {
      fprintf(stderr, "Pipeline error: %s\n", err.localizedDescription.UTF8String);
      return 7;
    }

    std::vector<uint8_t> inBytes;
    if (!readAll(argv[2], inBytes) || inBytes.size() % 16 != 0 || inBytes.empty()) {
      fprintf(stderr, "Invalid input float4 buffer\n");
      return 8;
    }
    size_t count = inBytes.size() / 16;
    size_t outBytes = count * 12; // float3 packed tightly (3 floats per sample)

    id<MTLBuffer> inBuf = [device newBufferWithBytes:inBytes.data() length:inBytes.size() options:MTLResourceStorageModeShared];
    id<MTLBuffer> baseBuf = [device newBufferWithLength:outBytes options:MTLResourceStorageModeShared];
    id<MTLBuffer> targetBuf = [device newBufferWithLength:outBytes options:MTLResourceStorageModeShared];

    id<MTLCommandQueue> queue = [device newCommandQueue];
    id<MTLCommandBuffer> cmd = [queue commandBuffer];
    id<MTLComputeCommandEncoder> enc = [cmd computeCommandEncoder];
    [enc setComputePipelineState:pso];
    [enc setBuffer:inBuf offset:0 atIndex:0];
    [enc setBuffer:baseBuf offset:0 atIndex:1];
    [enc setBuffer:targetBuf offset:0 atIndex:2];
    uint32_t countU32 = (uint32_t)count;
    [enc setBytes:&countU32 length:sizeof(uint32_t) atIndex:3];

    NSUInteger w = pso.threadExecutionWidth;
    if (w > 64) w = 64;
    MTLSize grid = MTLSizeMake(count, 1, 1);
    MTLSize group = MTLSizeMake(w, 1, 1);
    [enc dispatchThreads:grid threadsPerThreadgroup:group];
    [enc endEncoding];
    [cmd commit];
    [cmd waitUntilCompleted];
    if (cmd.status != MTLCommandBufferStatusCompleted) {
      fprintf(stderr, "Metal execution failed: %s\n", cmd.error.localizedDescription.UTF8String);
      return 9;
    }
    if (!writeAll(argv[3], baseBuf.contents, outBytes) ||
        !writeAll(argv[4], targetBuf.contents, outBytes)) {
      fprintf(stderr, "Failed to write output buffers\n");
      return 10;
    }
    return 0;
  }
}
`

function hasCommand(cmd) {
  try {
    execFileSync('which', [cmd], {stdio: 'ignore'})
    return true
  } catch {
    return false
  }
}

function isHdr(code) {
  for (const line of code.split('\n')) {
    const t = line.trim()
    if (t === MARK || t === RESIDUAL_MARK) break
    if (t === '// relic: hdr') return true
  }
  return false
}

// Mirrors pkg/src/relic.blood composition and pkg/src/teacher.blood msl() lowering.
export function composeAndLowerWgslToMsl(wgslCode, {gain = 1.0, useResidualBase = false} = {}) {
  const parts = wgslCode.split(MARK)
  if (parts.length !== 2) {
    throw new AdapterError('INVALID_WGSL', 'wgsl', `Expected exactly one "${MARK}" delimiter in WGSL teacher`)
  }
  const prefixes = parts[0].split(RESIDUAL_MARK)
  if (prefixes.length > 2) {
    throw new AdapterError('INVALID_WGSL', 'wgsl', `Expected at most one "${RESIDUAL_MARK}" delimiter in WGSL teacher`)
  }
  let baseSrc = prefixes[0].replace('fn base(', 'fn originalBase(')
  let baseline = 'originalBase'
  if (useResidualBase && prefixes.length === 2) {
    baseSrc += prefixes[1]
    baseline = 'residualBase'
  }
  const teacherSrc = parts[1].replaceAll('base(', 'originalBase(').replace('fn teacher(', 'fn originalTeacher(')
  const gainStr = Number(gain).toFixed(6)
  const outExpr = isHdr(wgslCode)
    ? `originalTeacher(p)*f32(${gainStr})`
    : `clamp(originalTeacher(p)*f32(${gainStr}),vec3f(0.0),vec3f(1.0))`

  const composed = `${baseSrc}\nfn base(p:vec4f)->vec3f {\nreturn ${baseline}(p)*f32(${gainStr});\n}\n${MARK}\n${teacherSrc}\nfn teacher(p:vec4f)->vec3f {\nreturn ${outExpr};\n}\n`

  let lowered = ''
  for (const line of composed.split('\n')) {
    if (line.startsWith('fn ')) {
      const fnParts = line.split('->')
      if (fnParts.length !== 2) throw new AdapterError('INVALID_WGSL', 'wgsl', `Malformed fn signature: ${line}`)
      const sig = fnParts[0].replace('fn ', '').replace(')', '')
      const pair = sig.split('(')
      if (pair.length !== 2) throw new AdapterError('INVALID_WGSL', 'wgsl', `Malformed fn args: ${line}`)
      const retType = fnParts[1].replace('{', '').trim()
      const args = pair[1]
        .split(',')
        .filter(a => a.trim().length > 0)
        .map(a => {
          const [name, ty] = a.split(':')
          return `${ty.trim()} ${name.trim()}`
        })
        .join(', ')
      lowered += `${retType} ${pair[0].trim()}(${args}){\n`
    } else {
      lowered += `${line}\n`
    }
  }

  const mslBody = lowered
    .replaceAll('vec4f', 'float4')
    .replaceAll('vec3f', 'float3')
    .replaceAll('vec2f', 'float2')
    .replaceAll('u32', 'uint')
    .replaceAll('f32', 'float')
    .replaceAll('let ', 'const auto ')
    .replaceAll('var ', 'auto ')

  const kernel = `
#include <metal_stdlib>
using namespace metal;

${mslBody}

kernel void evaluate_rsp(
    device const float4* inputs [[buffer(0)]],
    device float* out_base [[buffer(1)]],
    device float* out_target [[buffer(2)]],
    constant uint& count [[buffer(3)]],
    uint i [[thread_position_in_grid]]) {
  if (i >= count) return;
  float4 p = inputs[i];
  float3 b = base(p);
  float3 t = teacher(p);
  out_base[3 * i + 0] = b.x;
  out_base[3 * i + 1] = b.y;
  out_base[3 * i + 2] = b.z;
  out_target[3 * i + 0] = t.x;
  out_target[3 * i + 1] = t.y;
  out_target[3 * i + 2] = t.z;
}
`
  return {msl: kernel, baseSrc, baseline}
}

async function ensureMetalRunner(scratchDir) {
  await mkdir(scratchDir, {recursive: true})
  const binPath = join(scratchDir, 'wgsl-metal-runner')
  const srcPath = join(scratchDir, 'wgsl-metal-runner.mm')
  const expectedHash = sha256Buffer(Buffer.from(METAL_RUNNER_SRC))
  const stampPath = join(scratchDir, 'wgsl-metal-runner.sha256')
  if (existsSync(binPath) && existsSync(stampPath)) {
    const current = (await readFile(stampPath, 'utf8')).trim()
    if (current === expectedHash) return binPath
  }
  await writeFile(srcPath, METAL_RUNNER_SRC)
  execFileSync('clang++', [
    '-x', 'objective-c++', '-O2', '-std=c++17',
    '-framework', 'Metal', '-framework', 'Foundation',
    srcPath, '-o', binPath,
  ], {stdio: 'pipe'})
  await writeFile(stampPath, expectedHash + '\n')
  return binPath
}

async function evaluateMslPoints(mslSource, pointsF32, scratchDir) {
  const runner = await ensureMetalRunner(scratchDir)
  const tag = sha256Buffer(Buffer.from(mslSource)).slice(0, 12) + '-' + process.pid + '-' + Date.now()
  const mslPath = join(scratchDir, `shader-${tag}.metal`)
  const inPath = join(scratchDir, `in-${tag}.f32`)
  const basePath = join(scratchDir, `base-${tag}.f32`)
  const targetPath = join(scratchDir, `target-${tag}.f32`)

  await writeFile(mslPath, mslSource)
  await writeFile(inPath, Buffer.from(pointsF32.buffer, pointsF32.byteOffset, pointsF32.byteLength))

  try {
    execFileSync(runner, [mslPath, inPath, basePath, targetPath], {stdio: 'pipe'})
    const baseBuf = await readFile(basePath)
    const targetBuf = await readFile(targetPath)
    return {
      base: new Float32Array(baseBuf.buffer, baseBuf.byteOffset, baseBuf.byteLength / 4),
      target: new Float32Array(targetBuf.buffer, targetBuf.byteOffset, targetBuf.byteLength / 4),
    }
  } catch (err) {
    throw new AdapterError('METAL_EVAL_FAILED', 'wgsl', `Metal WGSL evaluation failed: ${err.stderr?.toString() || err.message}`)
  } finally {
    await Promise.all([
      rm(mslPath, {force: true}),
      rm(inPath, {force: true}),
      rm(basePath, {force: true}),
      rm(targetPath, {force: true}),
    ])
  }
}

export const wgslAdapter = {
  name: 'wgsl',
  label: 'Relic WGSL (Metal Compute)',
  host: 'local-metal',
  capabilities: ['bake', 'pack', 'ref_hi', 'analytic_base'],

  async probe() {
    const isMac = process.platform === 'darwin'
    const hasClang = hasCommand('clang++')
    const available = isMac && hasClang
    return {
      name: this.name,
      label: this.label,
      available,
      host: this.host,
      capabilities: this.capabilities,
      details: available
        ? {backend: 'Metal', compiler: 'clang++'}
        : {reason: isMac ? 'clang++ not found' : 'Metal backend requires macOS'},
    }
  },

  async renderRefHi(spec, mslSource, scratchDir) {
    const width = spec.ref_hi?.width ?? 128
    const height = spec.ref_hi?.height ?? 72
    const views = spec.ref_hi?.views ?? [
      {name: 'plate_000', z: 0.43, w: 0.57},
      {name: 'plate_001', z: 0.72, w: 0.25},
    ]
    const plates = []
    for (const v of views) {
      const pts = new Float32Array(width * height * 4)
      let idx = 0
      for (let y = 0; y < height; y++) {
        const py = (y + 0.5) / height
        for (let x = 0; x < width; x++) {
          const px = (x + 0.5) / width
          pts[idx++] = px
          pts[idx++] = py
          pts[idx++] = v.z ?? 0.43
          pts[idx++] = v.w ?? 0.57
        }
      }
      const {target} = await evaluateMslPoints(mslSource, pts, scratchDir)
      const ppm = encodePPM(width, height, target)
      plates.push({name: `${v.name}.ppm`, data: ppm})
    }
    return plates
  },

  async bake(spec, outDir) {
    const status = await this.probe()
    if (!status.available) {
      throw new AdapterError('ADAPTER_UNAVAILABLE', 'wgsl', `WGSL Metal backend unavailable: ${status.details.reason}`, status.details)
    }
    const wgslPath = resolve(spec.shader ?? spec.teacher_path ?? join(ROOT, 'teachers/light.wgsl'))
    const wgslCode = await readFile(wgslPath, 'utf8')
    const gain = spec.gain ?? 1.0
    const useResidualBase = Boolean(spec.use_residual_base ?? false)
    const {msl, baseSrc, baseline} = composeAndLowerWgslToMsl(wgslCode, {gain, useResidualBase})

    const numSamples = spec.num_samples ?? 4096
    const seed = spec.seed ?? 42
    const features = generateLowDiscrepancySamples(numSamples, 4, seed)
    const scratchDir = join(ROOT, '.scratch', 'wgsl-adapter')

    const {base, target} = await evaluateMslPoints(msl, features, scratchDir)
    const importance = computeResidualImportance(base, target, 3, spec.importance_floor ?? 0.05)
    const {splits, counts, keys} = assignDisjointSplits(numSamples, spec.splits)
    const plates = await this.renderRefHi(spec, msl, scratchDir)

    return writeRspPack(outDir, {
      teacher: 'wgsl',
      version: spec.version ?? '1.0.0',
      seed,
      units: spec.units ?? {length: 'normalized', radiance: isHdr(wgslCode) ? 'linear_hdr_rgb' : 'linear_sdr_rgb'},
      coord_frame: spec.coord_frame ?? 'normalized-xyzw',
      feature_spec: {
        dim: 4,
        names: ['x', 'y', 'z', 'w'],
        domain: [0, 1],
      },
      target_spec: {
        dim: 3,
        names: ['r', 'g', 'b'],
        hdr: isHdr(wgslCode),
      },
      analytic_base_id: `${wgslPath}#${baseline}`,
      analytic_base_sha256: sha256Buffer(Buffer.from(baseSrc)),
      byte_budget_hint: spec.byte_budget_hint ?? 3848,
      features,
      base,
      target,
      importance,
      splits,
      split_counts: counts,
      split_keys: keys,
      plates,
      provenance: {
        source_wgsl: wgslPath,
        source_sha256: sha256Buffer(Buffer.from(wgslCode)),
        gain,
        use_residual_base: useResidualBase,
        host: 'local-metal',
      },
    })
  },

  async pack(artifactPath, outDir, opts = {}) {
    const absPath = resolve(artifactPath)
    if (!existsSync(absPath)) {
      throw new AdapterError('ARTIFACT_NOT_FOUND', 'wgsl', `Artifact not found: ${absPath}`)
    }
    if (absPath.endsWith('.wgsl')) {
      return this.bake({
        shader: absPath,
        num_samples: opts.num_samples ?? 4096,
        seed: opts.seed ?? 42,
        gain: opts.gain ?? 1.0,
      }, outDir)
    }
    // Also support packing a raw .f32 table when given a WGSL base
    const info = await stat(absPath)
    throw new AdapterError('UNSUPPORTED_ARTIFACT', 'wgsl',
      `WGSL adapter packs .wgsl shaders directly; received ${absPath} (${info.size} bytes)`)
  },
}
