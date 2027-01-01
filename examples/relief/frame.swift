// Run from the checkout. Pipe the display-encoded RGBA8 frame to a film encoder.
import Foundation
import Metal

let width = 1080, height = 1440
let device = MTLCreateSystemDefaultDevice()!
let dir = URL(fileURLWithPath: "dist/relief")
let weights = try Data(contentsOf: dir.appendingPathComponent("weights.int8.bin"))
let source = try String(contentsOf: dir.appendingPathComponent("pulse.metal"), encoding: .utf8)
let wgsl = try String(contentsOfFile: "examples/relief/glaze.wgsl", encoding: .utf8)

// Share the two straight-line functions with the browser. Only their signatures,
// vector constructors and immutable locals differ in this subset of Metal.
func body(_ name: String) throws -> String {
    guard let start = wgsl.range(of: "fn \(name)("),
          let open = wgsl[start.upperBound...].firstIndex(of: "{"),
          let end = wgsl[open...].firstIndex(of: "}") else { throw CocoaError(.fileReadCorruptFile) }
    return wgsl[open...end].replacingOccurrences(of: "let ", with: "const auto ")
        .replacingOccurrences(of: "vec3f", with: "float3")
        .replacingOccurrences(of: "vec2f", with: "float2")
}
let shader = try source + """

float3 normal(float4 p) \(body("normal"))
float3 glaze(float4 p, float2 uv, float4 light) \(body("glaze"))
// Match the eight-texel periodic border in glaze.wgsl.
float4 predict(float2 uv, device const float4 *weights) {
    auto p = neural(Patch{uv}, weights);
    return float4(p.tilt,p.height,p.roughness);
}
float4 wrapU(float2 uv, float w, device const float4 *weights) {
    auto p = predict(uv,weights);
    if (w == 0.f) return p;
    return p + w*(predict(float2(1,uv.y),weights)-predict(float2(0,uv.y),weights));
}
kernel void tile(device const float4 *weights, texture2d<float, access::write> atlas,
                 uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id)+0.5f)/256.f;
    float2 w = 0.5f*sign(0.5f-uv)*(1.f-smoothstep(float2(0),float2(0.03125f),min(uv,1.f-uv)));
    auto p = wrapU(uv,w.x,weights);
    if (w.y != 0.f)
        p += w.y*(wrapU(float2(uv.x,1),w.x,weights)-wrapU(float2(uv.x,0),w.x,weights));
    atlas.write(p,id);
}
struct Vertex { float4 pos [[position]]; float2 uv; };
vertex Vertex screen(uint i [[vertex_id]]) {
    float2 uv = float2(i==1 ? 2 : 0, i==2 ? 2 : 0);
    return {float4(2.0*uv-1.0,0,1),uv};
}
fragment float4 frame(Vertex v [[stage_in]], texture2d<float> atlas, constant float4 &light) {
    constexpr sampler lin(address::repeat, filter::linear);
    float2 pixel = fwidth(v.uv);
    float2 coord = (v.uv-0.5)*float2(1.0,pixel.x/pixel.y)*light.w+0.5;
    return float4(glaze(atlas.sample(lin,coord),v.uv,light),1);
}
"""
let options = MTLCompileOptions()
options.mathMode = .relaxed
let library = try device.makeLibrary(source: shader, options: options)
let decoded = weights.map { (Float($0)-128)/160 }
guard source.contains("points=inputs+\(decoded.count);") else { throw CocoaError(.fileReadCorruptFile) }
let input = device.makeBuffer(bytes: decoded, length: decoded.count*4)!
let target = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: width, height: height, mipmapped: false)
target.usage = .renderTarget
target.storageMode = .shared
let output = device.makeTexture(descriptor: target)!
let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: 256, height: 256, mipmapped: false)
desc.usage = [.shaderWrite,.shaderRead]
let atlas = device.makeTexture(descriptor: desc)!
let queue = device.makeCommandQueue()!
let command = queue.makeCommandBuffer()!
let a = 118.0*Double.pi/180, b = 14.0*Double.pi/180
var light = SIMD4<Float>(Float(cos(a)*cos(b)),Float(sin(a)*cos(b)),Float(sin(b)),5)
let bake = command.makeComputeCommandEncoder()!
bake.setComputePipelineState(try device.makeComputePipelineState(function: library.makeFunction(name: "tile")!))
bake.setTexture(atlas,index: 0)
bake.setBuffer(input,offset: 0,index: 0)
bake.dispatchThreads(MTLSize(width: 256,height: 256,depth: 1),
                     threadsPerThreadgroup: MTLSize(width: 8,height: 8,depth: 1))
bake.endEncoding()
let pipeline = MTLRenderPipelineDescriptor()
pipeline.vertexFunction = library.makeFunction(name: "screen")
pipeline.fragmentFunction = library.makeFunction(name: "frame")
pipeline.colorAttachments[0].pixelFormat = output.pixelFormat
let scene = MTLRenderPassDescriptor()
scene.colorAttachments[0].texture = output
scene.colorAttachments[0].storeAction = .store
let pass = command.makeRenderCommandEncoder(descriptor: scene)!
pass.setRenderPipelineState(try device.makeRenderPipelineState(descriptor: pipeline))
pass.setFragmentBytes(&light,length: 16,index: 0)
pass.setFragmentTexture(atlas,index: 0)
pass.drawPrimitives(type: .triangle,vertexStart: 0,vertexCount: 3)
pass.endEncoding()
command.commit()
command.waitUntilCompleted()
if let error = command.error { throw error }
var bytes = Data(count: width*height*4)
bytes.withUnsafeMutableBytes {
    output.getBytes($0.baseAddress!,bytesPerRow: width*4,from: MTLRegionMake2D(0,0,width,height),mipmapLevel: 0)
}
FileHandle.standardOutput.write(bytes)
