// Drape a velvet gown and a silk sash over an unseen figure with an XPBD solver on Metal.
// swift drape.swift OUT_DIR [seconds]
import Foundation
import Metal
import simd

struct World { var dt: Float, damping: Float, gust: Float, time: Float; var count: UInt32, hashSize: UInt32; var cell: Float, plinthRadius: Float, plinthHeight: Float; var apart: UInt32 }
struct Link { var offset: UInt32, cols: UInt32, rows: UInt32, wrap: UInt32; var du: Int32, dv: Int32; var axis: UInt32, parity: UInt32, span: UInt32; var restU: Float, restV: Float, compliance: Float, squash: Float }
struct Sheet { var offset: UInt32, count: UInt32; var gap: Float, friction: Float }
typealias V3 = SIMD3<Float>
typealias V4 = SIMD4<Float>

let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let out = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let seconds = CommandLine.arguments.count > 2 ? Float(CommandLine.arguments[2])! : 4
let device = MTLCreateSystemDefaultDevice()!
let library = try device.makeLibrary(source: String(contentsOf: here.appendingPathComponent("drape.metal"), encoding: .utf8), options: nil)
let queue = device.makeCommandQueue()!
func pipeline(_ name: String) throws -> MTLComputePipelineState { try device.makeComputePipelineState(function: library.makeFunction(name: name)!) }
func buffer<T>(_ values: [T]) -> MTLBuffer { values.withUnsafeBytes { device.makeBuffer(bytes: $0.baseAddress!, length: $0.count, options: .storageModeShared)! } }
func smooth(_ a: Float, _ b: Float, _ x: Float) -> Float { let t = min(max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t) }
func ramp(_ x: Float, _ xs: [Float], _ ys: [Float]) -> Float {
    for i in 1..<xs.count where x <= xs[i] { let t = smooth(xs[i - 1], xs[i], x); return ys[i - 1] + (ys[i] - ys[i - 1]) * t }
    return ys.last!
}

// The gown: a fitted bodice opening below the hip into a wide hem.
let gownCols = 448, gownRows = 224, fitted = 84
let neck: Float = 1.60, hip: Float = 1.02
var probe = [V4](repeating: .zero, count: fitted * gownCols)
for r in 0..<fitted { for c in 0..<gownCols {
    probe[r * gownCols + c] = V4(2 * .pi * Float(c) / Float(gownCols), 0, neck + (hip - neck) * Float(r) / Float(fitted - 1), 0)
} }
func measure(_ name: String, _ points: [V4]) throws -> [V4] {
    let data = buffer(points), command = queue.makeCommandBuffer()!, pass = command.makeComputeCommandEncoder()!
    pass.setComputePipelineState(try pipeline(name)); pass.setBuffer(data, offset: 0, index: 0)
    pass.dispatchThreads(MTLSize(width: points.count, height: 1, depth: 1), threadsPerThreadgroup: MTLSize(width: 64, height: 1, depth: 1))
    pass.endEncoding(); command.commit(); command.waitUntilCompleted()
    return Array(UnsafeBufferPointer(start: data.contents().bindMemory(to: V4.self, capacity: points.count), count: points.count))
}
let outline = try measure("outline", probe)
var gown = [V3](repeating: .zero, count: gownCols * gownRows), cone = gown
for r in 0..<gownRows { for c in 0..<gownCols {
    let a = 2 * Float.pi * Float(c) / Float(gownCols), d = V3(cos(a), sin(a), 0)
    if r < fitted {
        var sum: Float = 0
        for k in -5...5 { sum += outline[r * gownCols + (c + k + gownCols) % gownCols].w }
        let z = probe[r * gownCols].z
        gown[r * gownCols + c] = d * (sum / 11 + 0.010 + 0.012 * smooth(1.52, 1.2, z)) + V3(0, 0, z)
    } else {
        let t = Float(r - fitted + 1) / Float(gownRows - fitted)
        let fold = (0.007 * smooth(0, 0.08, t) + 0.055 * t) * (cos(22 * a + 1.5 * sin(2 * a) + 0.8 * sin(3 * a)) + 0.35 * cos(33 * a + 2))
        let reach = 0.78 * pow(t, 1.06) + 0.10 * t * t * cos(a - 1.5)
        cone[r * gownCols + c] = cone[(fitted - 1) * gownCols + c] + d * reach - V3(0, 0, 0.985 * t)
        gown[r * gownCols + c] = cone[r * gownCols + c] + d * fold
        continue
    }
    cone[r * gownCols + c] = gown[r * gownCols + c]
} }
// Rest lengths come from the plain cone. The fold seed adds no cloth, so the hip stays smooth.
var rowRest = [SIMD2<Float>](repeating: .zero, count: gownRows)
for r in 0..<gownRows {
    var around: Float = 0, down: Float = 0
    for c in 0..<gownCols {
        around += distance(cone[r * gownCols + c], cone[r * gownCols + (c + 1) % gownCols])
        let s = min(r, gownRows - 2)
        down += distance(cone[s * gownCols + c], cone[(s + 1) * gownCols + c])
    }
    let gather = 1 + 0.24 * smooth(Float(fitted) - 16, Float(fitted) + 22, Float(r))
    rowRest[r] = SIMD2(around * gather, down) / Float(gownCols)
}

// The sash: down the back, over a shoulder, across to the hip, off the plinth.
let sashCols = 104, sashRows = 600
let width: Float = 0.86
let way: [V3] = [V3(-0.40, 0.74, 0.03), V3(-0.33, 0.56, 0.42), V3(-0.22, 0.30, 1.02), V3(-0.150, 0.13, 1.42), V3(-0.125, 0.015, 1.535),
                 V3(-0.110, -0.12, 1.445), V3(-0.06, -0.205, 1.32), V3(0.05, -0.185, 1.17), V3(0.15, -0.175, 1.06), V3(0.245, -0.17, 0.95),
                 V3(0.34, -0.32, 0.72), V3(0.42, -0.54, 0.42), V3(0.47, -0.72, 0.17), V3(0.49, -0.90, 0.09), V3(0.50, -0.99, 0.20), V3(0.54, -1.05, 0.02),
                 V3(0.62, -1.08, 0.20), V3(0.72, -1.17, 0.02), V3(0.86, -1.20, 0.10), V3(1.02, -1.28, -0.06)]
func catmull(_ x: Float) -> V3 {
    let i = min(Int(x), way.count - 2), t = x - Float(i)
    let a = way[max(i - 1, 0)], b = way[i], c = way[i + 1], d = way[min(i + 2, way.count - 1)]
    return 0.5 * (2 * b + t * ((c - a) + t * ((2 * a - 5 * b + 4 * c - d) + t * (3 * b - a - 3 * c + d))))
}
var dense = (0...6000).map { catmull(Float($0) / 6000 * Float(way.count - 1)) }
var arc: [Float] = [0]
for i in 1..<dense.count { arc.append(arc[i - 1] + distance(dense[i], dense[i - 1])) }
let total = arc.last!
var path = [V3](), cursor = 0
for r in 0..<sashRows {
    let s = total * Float(r) / Float(sashRows - 1)
    while cursor < arc.count - 2 && arc[cursor + 1] < s { cursor += 1 }
    path.append(mix(dense[cursor], dense[cursor + 1], t: (s - arc[cursor]) / max(arc[cursor + 1] - arc[cursor], 1e-6)))
}
var tangents = path.indices.map { normalize(path[min($0 + 1, sashRows - 1)] - path[max($0 - 1, 0)]) }
var normals = path.indices.map { i -> V3 in
    let p = path[i]
    let up = max(smooth(1.40, 1.53, p.z), smooth(0.4, 0.04, p.z))
    let n = normalize(V3(p.x, p.y, 0)) * (1 - up) + V3(0, 0, 1) * up
    return normalize(n - tangents[i] * dot(n, tangents[i]))
}
for _ in 0..<60 { let old = normals; for i in 1..<sashRows - 1 { normals[i] = normalize(old[i - 1] + 2 * old[i] + old[i + 1]) } }
var sash = [V3](repeating: .zero, count: sashCols * sashRows)
let crest = Float(path.indices.max { path[$0].z < path[$1].z }!) / Float(sashRows - 1)
let hold = Float(path.indices.min { distance(path[$0], way[9]) < distance(path[$1], way[9]) }!) / Float(sashRows - 1)
let marks: [Float] = [0, crest * 0.6, crest, (crest + hold) / 2, hold, hold + 0.1, hold + 0.28, 1]
for r in 0..<sashRows {
    let t = Float(r) / Float(sashRows - 1), side = cross(tangents[r], normals[r])
    let gather = ramp(t, marks, [0.46, 0.26, 0.135, 0.20, 0.150, 0.25, 0.44, 0.56])
    let depth = ramp(t, marks, [0.030, 0.034, 0.017, 0.028, 0.018, 0.036, 0.034, 0.026])
    for c in 0..<sashCols {
        let u = Float(c) / Float(sashCols - 1) - 0.5
        let phase = 2 * Float.pi * (6.5 * u + 0.5 * u * sin(5 * t)) + 1.1 * sin(4 * t) + 0.5 * sin(9 * u)
        let lift = 0.040 + depth * (1 + cos(phase)) - 0.5 * u * u * gather
        sash[r * sashCols + c] = path[r] + side * (u * gather + 0.006 * sin(2 * phase)) + normals[r] * lift
    }
}
// Lay the middle of the sash against the body so its pinned pleats hug the shoulder and hip.
var laid = sash.indices.map { i -> V4 in
    let r = i / sashCols, u = Float(i % sashCols) / Float(sashCols - 1) - 0.5, t = Float(r) / Float(sashRows - 1)
    let phase = 2 * Float.pi * (6.5 * u + 0.5 * u * sin(5 * t)) + 1.1 * sin(4 * t) + 0.5 * sin(9 * u)
    return V4(sash[i], 0.024 + ramp(t, marks, [0.03, 0.03, 0.014, 0.024, 0.016, 0.03, 0.03, 0.03]) * (1 + cos(phase)))
}
laid = try measure("seat", laid)
for i in sash.indices {
    let t = Float(i / sashCols) / Float(sashRows - 1)
    let near = smooth(crest - 0.07, crest - 0.01, t) * (1 - smooth(hold + 0.005, hold + 0.05, t))
    sash[i] = mix(sash[i], V3(laid[i].x, laid[i].y, laid[i].z), t: near)
}

var start = [V4]()
for (i, p) in gown.enumerated() { start.append(V4(p, i < gownCols * 3 ? 0 : 1)) }
let shoulder = Int(crest * Float(sashRows - 1)), clasp = Int(hold * Float(sashRows - 1))
var sashWeight = [Float]()
for (i, p) in sash.enumerated() {
    let r = i / sashCols
    sashWeight.append(abs(r - shoulder) < 5 || abs(r - clasp) < 4 ? 0 : 1.8)
    start.append(V4(p, 0))
}
let count = start.count, split = gown.count
let hashSize = 262_139
let pos = buffer(start), prev = buffer(start), vel = buffer([V4](repeating: .zero, count: count)), shift = buffer([V4](repeating: .zero, count: count))
var flat = cone.map { V4($0, 0) }
for r in 0..<sashRows { for c in 0..<sashCols { flat.append(V4(Float(c) * width / Float(sashCols - 1), total * Float(r) / Float(sashRows - 1), 0, 0)) } }
let rest = buffer(flat), rows = buffer(rowRest)
let cells = device.makeBuffer(length: hashSize * 4, options: .storageModePrivate)!
let slots = device.makeBuffer(length: hashSize * 48, options: .storageModePrivate)!
let sheets = [Sheet(offset: 0, count: UInt32(split), gap: 0.0095, friction: 0.45), Sheet(offset: UInt32(split), count: UInt32(count - split), gap: 0.0075, friction: 0.5)]

var links = [(Link, Bool)]()
func add(_ du: Int32, _ dv: Int32, _ soft: (Float, Float)) {
    for parity in 0..<2 {
        let axis: UInt32 = du == 0 ? 1 : 0, span = UInt32(max(abs(du), du == 0 ? dv : 0))
        links.append((Link(offset: 0, cols: UInt32(gownCols), rows: UInt32(gownRows), wrap: 1, du: du, dv: dv, axis: axis, parity: UInt32(parity), span: span, restU: 0, restV: 0, compliance: soft.0, squash: 1), true))
        links.append((Link(offset: UInt32(split), cols: UInt32(sashCols), rows: UInt32(sashRows), wrap: 0, du: du, dv: dv, axis: axis, parity: UInt32(parity), span: span,
                           restU: width / Float(sashCols - 1), restV: total * 1.01 / Float(sashRows - 1), compliance: soft.1, squash: 1), false))
    }
}
add(1, 0, (1e-9, 1e-9)); add(0, 1, (1e-9, 1e-9))
add(1, 1, (4e-6, 1e-5)); add(-1, 1, (4e-6, 1e-5))
add(2, 0, (2e-5, 5e-5)); add(0, 2, (2e-5, 4e-5))
add(4, 0, (2e-4, 6e-4)); add(0, 4, (1e-4, 4e-4))

let predict = try pipeline("predict"), stretch = try pipeline("stretch"), stretchRow = try pipeline("stretchRow"), clear = try pipeline("clearCells")
let fill = try pipeline("fill"), contact = try pipeline("contact"), settle = try pipeline("settle")
let dt: Float = 1 / 2400
let steps = Int(seconds / dt), batch = 40
// The gown falls alone first, so the sash lands on it instead of starting tangled inside it.
let alone = seconds * 0.4
let began = Date()
var released = false, last: MTLCommandBuffer?
func idle() throws { last?.waitUntilCompleted(); if let error = last?.error { throw error } }
for base in stride(from: 0, to: steps, by: batch) {
    if !released && Float(base) * dt >= alone {
        try idle()
        let live = pos.contents().bindMemory(to: V4.self, capacity: count)
        for i in sash.indices { live[split + i].w = sashWeight[i] }
        released = true
    }
    let command = queue.makeCommandBuffer()!, pass = command.makeComputeCommandEncoder()!
    func run(_ state: MTLComputePipelineState, _ buffers: [MTLBuffer], _ size: MTLSize) {
        pass.setComputePipelineState(state)
        for (i, b) in buffers.enumerated() { pass.setBuffer(b, offset: 0, index: i) }
        pass.dispatchThreads(size, threadsPerThreadgroup: size.height > 1 ? MTLSize(width: 32, height: 8, depth: 1) : MTLSize(width: 128, height: 1, depth: 1))
    }
    for k in base..<min(base + batch, steps) {
        let t = Float(k) * dt, late = smooth(seconds * 0.55, seconds * 0.95, t)
        var world = World(dt: dt, damping: 1.2 + 9 * late, gust: 0.8 * (1 - smooth(0.2, alone, t)), time: t, count: UInt32(count), hashSize: UInt32(hashSize),
                          cell: 0.0108, plinthRadius: 0.86, plinthHeight: 0.16, apart: t < alone ? 1 : 0)
        let worldSize = MemoryLayout<World>.stride
        let all = MTLSize(width: count, height: 1, depth: 1)
        pass.setBytes(&world, length: worldSize, index: 3)
        run(predict, [pos, prev, vel], all)
        pass.setBytes(&world, length: worldSize, index: 2)
        for (link, flared) in links {
            var l = link
            pass.setComputePipelineState(flared ? stretchRow : stretch)
            pass.setBuffer(pos, offset: 0, index: 0)
            pass.setBytes(&l, length: MemoryLayout<Link>.stride, index: 1)
            if flared { pass.setBuffer(rows, offset: 0, index: 3) }
            pass.dispatchThreads(MTLSize(width: Int(l.cols), height: Int(l.rows), depth: 1), threadsPerThreadgroup: MTLSize(width: 32, height: 8, depth: 1))
        }
        run(clear, [cells], MTLSize(width: hashSize, height: 1, depth: 1))
        pass.setBytes(&world, length: worldSize, index: 3)
        run(fill, [pos, cells, slots], all)
        pass.setBuffer(rest, offset: 0, index: 4); pass.setBuffer(shift, offset: 0, index: 5)
        pass.setBytes(sheets, length: MemoryLayout<Sheet>.stride * 2, index: 6); pass.setBuffer(prev, offset: 0, index: 7)
        run(contact, [pos, cells, slots], all)
        pass.setBuffer(shift, offset: 0, index: 4)
        pass.setBytes(sheets, length: MemoryLayout<Sheet>.stride * 2, index: 5)
        run(settle, [pos, prev, vel], all)
    }
    pass.endEncoding(); command.commit()
    last = command
    if base / batch % 8 == 7 { try idle() }
}
try idle()
let result = UnsafeBufferPointer(start: pos.contents().assumingMemoryBound(to: V4.self), count: count)
precondition(result.allSatisfy { $0.x.isFinite && abs($0.x) < 4 }, "The drape diverged")
let velocity = UnsafeBufferPointer(start: vel.contents().assumingMemoryBound(to: V4.self), count: count)
let speed = velocity.reduce(Float(0)) { $0 + length(V3($1.x, $1.y, $1.z)) } / Float(count)
try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
for (name, range) in [("gown", 0..<split), ("sash", split..<count)] {
    let values = range.flatMap { [result[$0].x, result[$0].y, result[$0].z] }
    try values.withUnsafeBytes { Data($0) }.write(to: out.appendingPathComponent(name + ".f32"))
}
print("gown \(gownCols)x\(gownRows), sash \(sashCols)x\(sashRows), \(steps) steps in \(String(format: "%.1f", Date().timeIntervalSince(began))) s, mean speed \(speed) m/s")
