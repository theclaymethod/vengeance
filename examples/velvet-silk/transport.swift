// Bake soft sky visibility and silk-to-cloth bounce light, then pack the drape for the web.
// swift transport.swift DRAPE_DIR MODEL_DIR
import Foundation
import Metal
import simd

typealias V3 = SIMD3<Float>
let source = """
#include <metal_stdlib>
#include <metal_raytracing>
using namespace metal;
using namespace raytracing;
struct Out { float4 sky; float sh[9]; };
struct Args { uint split, rays, suns, offset; };
float next(thread uint &s) {
  s = s * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return float((w >> 22u) ^ w) * 2.3283064e-10;
}
kernel void bake(device const packed_float3 *at [[buffer(0)]], device const packed_float3 *normal [[buffer(1)]], device Out *out [[buffer(2)]],
                 constant Args &a [[buffer(3)]], device const packed_float3 *points [[buffer(4)]], device const uint *index [[buffer(5)]],
                 primitive_acceleration_structure scene [[buffer(6)]], uint thread_id [[thread_position_in_grid]]) {
  uint id = thread_id + a.offset;
  float3 p = at[id], n = normal[id];
  uint seed = id * 7919u + 17u;
  float3 k = normalize(abs(n.z) < 0.9 ? cross(n, float3(0, 0, 1)) : cross(n, float3(1, 0, 0))), j = cross(n, k);
  intersector<triangle_data> trace;
  trace.assume_geometry_type(geometry_type::triangle);
  intersector<triangle_data> shadow;
  shadow.assume_geometry_type(geometry_type::triangle);
  shadow.accept_any_intersection(true);
  float3 bent = 0;
  float open = 0, sh[9] = {0};
  for (uint r = 0; r < a.rays; r++) {
    float u = (float(r) + next(seed)) / a.rays, f = 2 * M_PI_F * fract(float(r) * 0.61803398875 + next(seed) * 0.02);
    float3 d = normalize((k * cos(f) + j * sin(f)) * sqrt(u) + n * sqrt(1 - u));
    auto hit = trace.intersect(ray(p + n * 0.006, d, 0.0, 6.0), scene);
    if (hit.type == intersection_type::none) { bent += d; open += 1; continue; }
    float far = smoothstep(0.25, 1.6, hit.distance);
    open += far; bent += d * far;
    if (hit.primitive_id < a.split) continue;
    uint t = hit.primitive_id * 3;
    float3 v0 = points[index[t]], v1 = points[index[t + 1]], v2 = points[index[t + 2]];
    float3 m = normalize(cross(v1 - v0, v2 - v0));
    if (dot(m, d) > 0) m = -m;
    float3 y = p + n * 0.006 + d * hit.distance + m * 0.006;
    for (uint s = 0; s < a.suns; s++) {
      float z = 1 - 2 * next(seed), q = 2 * M_PI_F * next(seed), rr = sqrt(1 - z * z);
      float3 l = float3(rr * cos(q), rr * sin(q), z);
      float c = dot(m, l);
      if (c <= 0 || l.z < -0.2) continue;
      if (shadow.intersect(ray(y, l, 0.0, 6.0), scene).type != intersection_type::none) continue;
      float w = c * 4 * M_PI_F / (float(a.rays) * a.suns);
      sh[0] += w * 0.282095;
      sh[1] += w * 0.488603 * l.y; sh[2] += w * 0.488603 * l.z; sh[3] += w * 0.488603 * l.x;
      sh[4] += w * 1.092548 * l.x * l.y; sh[5] += w * 1.092548 * l.y * l.z; sh[6] += w * 0.315392 * (3 * l.z * l.z - 1);
      sh[7] += w * 1.092548 * l.x * l.z; sh[8] += w * 0.546274 * (l.x * l.x - l.y * l.y);
    }
  }
  out[thread_id].sky = float4(length(bent) > 1e-4 ? normalize(bent) : n, open / a.rays);
  for (int i = 0; i < 9; i++) out[thread_id].sh[i] = sh[i];
}
"""
struct Args { var split: UInt32, rays: UInt32, suns: UInt32, offset: UInt32 }

struct Grid {
    let cols: Int, rows: Int, wrap: Bool
    var points: [V3]
    init(_ name: String, _ cols: Int, _ rows: Int, _ wrap: Bool) throws {
        (self.cols, self.rows, self.wrap) = (cols, rows, wrap)
        let raw = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent(name + ".f32"))
        points = raw.withUnsafeBytes { bytes in
            let f = bytes.bindMemory(to: Float.self)
            return (0..<cols * rows).map { V3(f[$0 * 3], f[$0 * 3 + 1], f[$0 * 3 + 2]) }
        }
    }
    func at(_ c: Int, _ r: Int) -> V3 {
        points[min(max(r, 0), rows - 1) * cols + (wrap ? (c + cols) % cols : min(max(c, 0), cols - 1))]
    }
    func normal(_ c: Int, _ r: Int) -> V3 {
        let n = cross(at(c, r + 2) - at(c, r - 2), at(c + 2, r) - at(c - 2, r))
        return length(n) > 1e-9 ? normalize(n) : V3(0, 0, 1)
    }
    mutating func relax(_ times: Int) {
        for _ in 0..<times {
            let old = self
            for r in 0..<rows { for c in 0..<cols {
                points[r * cols + c] = 0.6 * old.at(c, r) + 0.1 * (old.at(c - 1, r) + old.at(c + 1, r) + old.at(c, r - 1) + old.at(c, r + 1))
            } }
        }
    }
    func faces(_ base: Int) -> [UInt32] {
        var list = [UInt32]()
        for r in 0..<rows - 1 { for c in 0..<(wrap ? cols : cols - 1) {
            let d = (c + 1) % cols
            let a = UInt32(base + r * cols + c), b = UInt32(base + r * cols + d), e = UInt32(base + (r + 1) * cols + d), f = UInt32(base + (r + 1) * cols + c)
            list += [a, b, e, a, e, f]
        } }
        return list
    }
}

var gown = try Grid("gown", 448, 224, true), sash = try Grid("sash", 104, 600, false)
gown.relax(3); sash.relax(2)
var stone = [V3](), stoneFaces = [UInt32]()
let radius: Float = 0.86, drop: Float = -0.16, n = 128
stone = [V3(0, 0, 0)] + (0..<n).map { V3(cos(Float($0) / Float(n) * 2 * .pi), sin(Float($0) / Float(n) * 2 * .pi), 0) * radius }
stone += stone[1...].map { $0 + V3(0, 0, drop) } + [V3(-5, -5, drop), V3(5, -5, drop), V3(5, 5, drop), V3(-5, 5, drop)]
for i in 0..<n {
    let a = UInt32(1 + i), b = UInt32(1 + (i + 1) % n), m = UInt32(n)
    stoneFaces += [0, a, b, a, a + m, b + m, a, b + m, b]
}
let q = UInt32(1 + 2 * n)
stoneFaces += [q, q + 1, q + 2, q, q + 2, q + 3]

let points = stone + gown.points + sash.points
let solid = stoneFaces.map { $0 } + gown.faces(stone.count)
let faces = solid + sash.faces(stone.count + gown.points.count)
var at = [V3](), normals = [V3]()
// The gown stores its outer face. The sash twists, so it stores both.
for (grid, sides) in [(gown, [Float(1)]), (sash, [1, -1])] {
    for side in sides { for r in stride(from: 0, to: grid.rows, by: 2) { for c in stride(from: 0, to: grid.cols, by: 2) {
        at.append(grid.at(c, r)); normals.append(grid.normal(c, r) * side)
    } } }
}

// A plan-view tile of the plinth top and floor picks up contact shade and red bounce.
for y in 0..<96 { for x in 0..<96 {
    let p = V3(-1.7 + 3.4 * (Float(x) + 0.5) / 96, -2.0 + 3.4 * (Float(y) + 0.5) / 96, 0)
    at.append(length(p) < radius ? p : p + V3(0, 0, drop)); normals.append(V3(0, 0, 1))
} }

let device = MTLCreateSystemDefaultDevice()!, queue = device.makeCommandQueue()!
func packed(_ v: [V3]) -> MTLBuffer { let f = v.flatMap { [$0.x, $0.y, $0.z] }; return device.makeBuffer(bytes: f, length: f.count * 4, options: .storageModeShared)! }
let pointBuffer = packed(points), faceBuffer = device.makeBuffer(bytes: faces, length: faces.count * 4, options: .storageModeShared)!
let triangles = MTLAccelerationStructureTriangleGeometryDescriptor()
triangles.vertexBuffer = pointBuffer; triangles.vertexStride = 12; triangles.vertexFormat = .float3
triangles.indexBuffer = faceBuffer; triangles.indexType = .uint32; triangles.triangleCount = faces.count / 3
let descriptor = MTLPrimitiveAccelerationStructureDescriptor()
descriptor.geometryDescriptors = [triangles]
let sizes = device.accelerationStructureSizes(descriptor: descriptor)
let scene = device.makeAccelerationStructure(size: sizes.accelerationStructureSize)!
let build = queue.makeCommandBuffer()!, builder = build.makeAccelerationStructureCommandEncoder()!
builder.build(accelerationStructure: scene, descriptor: descriptor, scratchBuffer: device.makeBuffer(length: sizes.buildScratchBufferSize, options: .storageModePrivate)!, scratchBufferOffset: 0)
builder.endEncoding(); build.commit(); build.waitUntilCompleted()

let options = MTLCompileOptions()
let state = try device.makeComputePipelineState(function: device.makeLibrary(source: source, options: options).makeFunction(name: "bake")!)
let atBuffer = packed(at), normalBuffer = packed(normals), rowBytes = 64
var light = [[Float]]()
let chunk = 8192
for offset in stride(from: 0, to: at.count, by: chunk) {
    let size = min(chunk, at.count - offset)
    let result = device.makeBuffer(length: size * rowBytes, options: .storageModeShared)!
    var args = Args(split: UInt32(solid.count / 3), rays: 768, suns: 4, offset: UInt32(offset))
    let command = queue.makeCommandBuffer()!, pass = command.makeComputeCommandEncoder()!
    pass.setComputePipelineState(state)
    for (i, b) in [atBuffer, normalBuffer, result].enumerated() { pass.setBuffer(b, offset: 0, index: i) }
    pass.setBytes(&args, length: 16, index: 3)
    pass.setBuffer(pointBuffer, offset: 0, index: 4); pass.setBuffer(faceBuffer, offset: 0, index: 5)
    pass.setAccelerationStructure(scene, bufferIndex: 6)
    pass.dispatchThreads(MTLSize(width: size, height: 1, depth: 1), threadsPerThreadgroup: MTLSize(width: 32, height: 1, depth: 1))
    pass.endEncoding(); command.commit(); command.waitUntilCompleted()
    if let error = command.error { throw error }
    let f = result.contents().bindMemory(to: Float.self, capacity: size * 16)
    for i in 0..<size { light.append((0..<13).map { f[i * 16 + $0] }) }
}

// Store positions as 0.1 mm integers, each coded as the step from a planar guess.
func zigzag(_ v: Int) -> UInt16 { UInt16(truncatingIfNeeded: v >= 0 ? v * 2 : -v * 2 - 1) }
var low = [UInt8](), high = [UInt8]()
for grid in [gown, sash] {
    for axis in 0..<3 {
        let v = grid.points.map { Int(($0[axis] * 10000).rounded()) }
        for r in 0..<grid.rows { for c in 0..<grid.cols {
            func get(_ c: Int, _ r: Int) -> Int { c < 0 || r < 0 ? 0 : v[r * grid.cols + c] }
            let guess = c == 0 ? get(0, r - 1) : r == 0 ? get(c - 1, 0) : get(c - 1, r) + get(c, r - 1) - get(c - 1, r - 1)
            let z = zigzag(get(c, r) - guess)
            low.append(UInt8(z & 255)); high.append(UInt8(z >> 8))
        } }
    }
}
let peak = light.flatMap { $0[4...].map(abs) }.max()!
var planes = [UInt8]()
for k in 0..<13 {
    var before = 0
    for row in light {
        let v = k < 3 ? Int((row[k] * 127).rounded()) + 128 : k == 3 ? Int((row[3] * 255).rounded()) : Int((row[k] / peak * 127).rounded()) + 128
        planes.append(UInt8(truncatingIfNeeded: v - before)); before = v
    }
}
let raw = Data(low + high + planes)
let small = try (raw as NSData).compressed(using: .zlib) as Data
let model = URL(fileURLWithPath: CommandLine.arguments[2])
try small.write(to: model.appendingPathComponent("drape.bin"))
let meta: [String: Any] = ["unit": 0.0001, "bounce": peak, "gown": [448, 224], "sash": [104, 600], "raw": raw.count, "bytes": small.count]
try JSONSerialization.data(withJSONObject: meta, options: [.sortedKeys]).write(to: model.appendingPathComponent("drape.json"))
let skies = light.map { $0[3] }
print("\(at.count) light probes, sky \(skies.min()!)...\(skies.max()!), bounce peak \(peak), \(raw.count) -> \(small.count) bytes")
