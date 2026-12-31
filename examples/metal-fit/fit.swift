import Foundation
import MetalPerformanceShaders
import CoreML

enum FitError: Error { case invalid(String) }
func require(_ ok: Bool, _ message: String) throws {
    if !ok { throw FitError.invalid(message) }
}
func read(_ path: String) throws -> Data { try Data(contentsOf: URL(fileURLWithPath: path)) }
func floats(_ path: String, count: Int) throws -> [Float] {
    let data = try read(path)
    try require(data.count == 4*count, "Invalid byte count in \(path)")
    let a = data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
    try require(a.allSatisfy { (0...1).contains($0) }, "Expected finite values in [0,1]")
    return a
}

func update(_ model: String, rows: UnsafePointer<Float>, count: Int) throws -> [Float] {
    let compiled = try MLModel.compileModel(at: URL(fileURLWithPath:model))
    defer { try? FileManager.default.removeItem(at: compiled) }
    let items = try (0..<count).map { i -> MLFeatureProvider in
        let x = try MLMultiArray(shape:[80], dataType:.float32)
        let y = try MLMultiArray(shape:[1], dataType:.float32)
        x.dataPointer.copyMemory(from: rows+i*84, byteCount:320)
        y[0] = NSNumber(value:rows[i*84+80])
        return try MLDictionaryFeatureProvider(dictionary:["features":x, "delta_true":y])
    }
    let done = DispatchSemaphore(value:0)
    var result: Result<[Float],Error>?
    let config = MLModelConfiguration()
    config.computeUnits = .all
    let task = try MLUpdateTask(forModelAt:compiled, trainingData:MLArrayBatchProvider(array:items),
                                configuration:config) { context in
        result = Result {
            if let error = context.task.error { throw error }
            let key = MLParameterKey.weights.scoped(to:"coating")
            guard let a = try context.model.parameterValue(for:key) as? MLMultiArray,
                  a.count == 80 else { throw FitError.invalid("Missing trained head") }
            return (0..<80).map { a[$0].floatValue }
        }
        done.signal()
    }
    task.resume()
    guard done.wait(timeout:.now()+60) == .success, let result else {
        task.cancel()
        throw FitError.invalid("Core ML update timed out")
    }
    return try result.get()
}

func run() throws {
    let src = "dist/relief/", out = ".scratch/metal-fit/"
    let summary = URL(fileURLWithPath:out+"result.json")
    let packed = try read(src+"weights.int8.bin")
    let pixels = 256*256, train = 4096
    let original = packed.map { (Float($0)-128)/160 }
    try require(original.count == 8160, "Bake the width-80 relief example first")
    let grid = try floats(src+"reference.bin", count:pixels*4)
    let target: [Float]
    if CommandLine.arguments.count == 2 {
        target = try floats(CommandLine.arguments[1], count:pixels)
    } else {
        try require(CommandLine.arguments.count == 1, "Usage: fit [roughness.f32]")
        // A satin finish on the slopes, smooth at the crest.
        target = (0..<pixels).map { i in
            let h = grid[i*4+2]
            return 0.18 + 0.58*(1-h*h)
        }
    }

    guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else {
        throw FitError.invalid("Metal required")
    }
    print(device.name)
    let kernel = try String(contentsOfFile:src+"pulse.metal", encoding:.utf8)
    let start = "Relief neural(Patch p,device const float4 *W){"
    guard let a = kernel.range(of:start), let b = kernel.range(of:"float4 outv[1];"),
          a.upperBound < b.lowerBound, kernel.contains("float4 c[20];") else {
        throw FitError.invalid("Expected generated Tidal Glaze Metal code")
    }
    // Expose the last hidden layer without reimplementing the network.
    let tap = "void hidden(Patch p, device const float4 *W, device float *row){" +
        kernel[a.upperBound..<b.lowerBound] +
        "for (uint j=0;j<80;j++) row[j]=c[j/4][j%4]; }\n"
    let source = try String(contentsOfFile:"examples/metal-fit/fit.metal",encoding:.utf8)
    let library = try device.makeLibrary(source:kernel+"\n"+tap+source,options:nil)
    func pipeline(_ name:String) throws -> MTLComputePipelineState {
        guard let fn = library.makeFunction(name:name) else { throw FitError.invalid(name) }
        return try device.makeComputePipelineState(function:fn)
    }
    let sample = try pipeline("samples"), solve = try pipeline("fit"), render = try pipeline("pulseField")
    func buffer<T>(_ values:[T]) throws -> MTLBuffer {
        try values.withUnsafeBufferPointer { ptr in
            guard let b = device.makeBuffer(bytes:ptr.baseAddress!,length:ptr.count*MemoryLayout<T>.stride,options:.storageModeShared)
            else { throw FitError.invalid("Allocation failed") }
            return b
        }
    }
    func dispatch(_ cb: MTLCommandBuffer,_ p: MTLComputePipelineState,_ buffers:[MTLBuffer],_ n:Int,_ size:Int=64) throws {
        guard let e = cb.makeComputeCommandEncoder() else { throw FitError.invalid("Metal encoder") }
        e.setComputePipelineState(p)
        for (i,b) in buffers.enumerated() { e.setBuffer(b,offset:0,index:i) }
        e.dispatchThreads(.init(width:n,height:1,depth:1),threadsPerThreadgroup:.init(width:size,height:1,depth:1))
        e.endEncoding()
    }
    func submit(_ encode:(MTLCommandBuffer)throws->Void) throws -> Double {
        guard let cb = queue.makeCommandBuffer() else { throw FitError.invalid("Metal command buffer") }
        try encode(cb)
        cb.commit()
        cb.waitUntilCompleted()
        if let error = cb.error { throw error }
        return 1000*(cb.gpuEndTime-cb.gpuStartTime)
    }
    let rows = try buffer([Float](repeating:0,count:train*84))
    let gram = try buffer([Float](repeating:0,count:84*84))
    func matrix(_ buf:MTLBuffer,_ n:Int) -> MPSMatrix {
        MPSMatrix(buffer:buf, descriptor:MPSMatrixDescriptor(rows:n,columns:84,rowBytes:336,dataType:.float32))
    }
    let op = MPSMatrixMultiplication(device:device,transposeLeft:true,transposeRight:false,
        resultRows:84,resultColumns:84,interiorColumns:train,alpha:1,beta:0)
    // Permutation of all 16-bit texel indices. Never fit on the held-out suffix.
    let order = (0..<pixels).map { ($0*40503+73) % pixels }
    let features = try buffer(original), labels = try buffer(target)
    let indices = try buffer(order.prefix(train).map { UInt32($0) })
    let head = try buffer((0..<80).map { original[7843+4*$0] })
    let gpuMS = try submit { cb in
        try dispatch(cb,sample,[features,indices,labels,rows],train)
        let x = matrix(rows,train)
        op.encode(commandBuffer:cb,leftMatrix:x,rightMatrix:x,resultMatrix:matrix(gram,84))
        try dispatch(cb,solve,[gram,head],80,80)
    }
    print("Metal fit incl. features, GPU ms",gpuMS)

    func repack(_ values:[Float]) throws -> [Float] {
        try require(values.allSatisfy(\.isFinite),"Nonfinite fit")
        var w = original
        for j in 0..<80 { w[7843+4*j] = max(-112,min(112,(values[j]*160).rounded()))/160 }
        return w
    }
    let learned = Array(UnsafeBufferPointer(start:head.contents().assumingMemoryBound(to:Float.self),count:80))
    var candidates = [("original",original),("metal",try repack(learned))]
    if let model = ProcessInfo.processInfo.environment["UPDATE_MODEL"] {
        let start = Date()
        let values = try update(model,rows:rows.contents().assumingMemoryBound(to:Float.self),count:train)
        print("Core ML update incl. compile and data, wall ms",1000*Date().timeIntervalSince(start))
        candidates.append(("coreml",try repack(values)))
    }
    let uv = (0..<pixels).flatMap { i in [(Float(i%256)+0.5)/256,(Float(i/256)+0.5)/256] }
    let result = try buffer([Float](repeating:0,count:pixels*4))
    if FileManager.default.fileExists(atPath:summary.path) { try FileManager.default.removeItem(at:summary) }
    let stale = ["coreml","metal"].map { URL(fileURLWithPath:out+$0+".int8.bin") }
    for file in stale where FileManager.default.fileExists(atPath:file.path) {
        try FileManager.default.removeItem(at:file)
    }
    var errors = [String:Double]()
    var baseline = 0.0
    for (name,w) in candidates {
        let data = try buffer(w+uv)
        _ = try submit { cb in try dispatch(cb,render,[data,result],pixels) }
        let rgba = result.contents().assumingMemoryBound(to:Float.self)
        var sum = 0.0
        for i in order.dropFirst(train) {
            let d = Double(rgba[4*i+3]-target[i])
            sum += d*d
        }
        let error = sqrt(sum/Double(pixels-train))
        try require(error.isFinite,"Nonfinite validation error")
        print(name,"held-out roughness RMSE",error)
        if name == "original" { baseline = error; errors[name] = error; continue }
        guard error < baseline else { print("Keeping original for",name); continue }
        let bytes = Data(w.map { UInt8(($0*160).rounded()+128) })
        try bytes.write(to:URL(fileURLWithPath:out+name+".int8.bin"), options:.atomic)
        errors[name] = error
    }
    try target.withUnsafeBytes { try Data($0).write(to:URL(fileURLWithPath:out+"target.f32"),options:.atomic) }
    try JSONEncoder().encode(errors).write(to:summary,options:.atomic)
}

do { try run() } catch { fputs("fit: \(error)\n",stderr); exit(1) }
