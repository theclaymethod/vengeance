// Packed rows: FP32 scale, FP32 biases and signed bytes, four columns per word.
function mlp(dims, offset, buffer) {
  let code = ''
  for (let l = 1; l < dims.length; l++) {
    const cols = dims[l - 1] / 4,
      rows = dims[l]
    code += `
    var h${l}:array<vec4f,${Math.ceil(rows / 4)}>;
    let gain${l}=127.*bitcast<f32>(${buffer}[${offset}]);
    for(var j=0u;j<${rows}u;j++){
      let sum=${Array.from(
        { length: cols },
        (_, i) =>
          `dot(h${l - 1}[${i}],unpack4x8snorm(${buffer}[${offset + 1 + rows + i}u+j*${cols}u]))`,
      ).join('+')};
      h${l}[j/4][j%4]=max(0.,sum*gain${l}+bitcast<f32>(${buffer}[${offset + 1}u+j]));
    }`
    offset += 1 + rows * (1 + cols)
  }
  return code + 'return h3[0].xyz;'
}
export const decode = `
@group(0) @binding(0) var<storage,read> weights:array<u32>;
@group(0) @binding(1) var volume:texture_storage_3d<rgba16float,write>;
fn light(p:vec3f)->vec3f{
  var h0:array<vec4f,10>;
  h0[0]=vec4f(p,1);
  for(var k=0u;k<6;k++){
    let a=p*(3.14159265*f32(k+1));
    for(var j=0u;j<6;j++){
      let idx=k*6+j+4;
      h0[idx/4][idx%4]=select(cos(a[j%3]),sin(a[j%3]),j<3);
    }
  }
  ${mlp([40, 36, 36, 3], 0, 'weights')}
}
@compute @workgroup_size(4,4,4)
fn main(@builtin(global_invocation_id) id:vec3u){
  let v=light((vec3f(id)+.5)/vec3f(6,2,8)-1.);
  textureStore(volume,id,vec4f(v*v,1));
}`
// One fitted entrance field. Hardware filters four features
// before the nonlinear 4 → 8 → 3 decoder, including at sub-texel offsets.
export const lens = `
struct Decoder {
  a:mat4x4f, b:mat4x4f, biasA:vec4f, biasB:vec4f,
  red:array<vec4f,2>, green:array<vec4f,2>, blue:array<vec4f,2>, pad:array<vec4f,2>,
  rgbBias:vec4f,
}
@group(0) @binding(3) var<uniform> net:Decoder;
@group(0) @binding(11) var features:texture_2d<f32>;
fn silu(x:vec4f)->vec4f{return x/(1.+exp(-x));}
fn radiance(disk:vec2f)->vec3f{
  let grid=textureSampleLevel(features,linearFilter,.5+.5*disk,0.);
  let a=silu(grid*net.a+net.biasA);
  let b=silu(grid*net.b+net.biasB);
  return net.rgbBias.rgb+vec3f(dot(a,net.red[0])+dot(b,net.red[1]),
      dot(a,net.green[0])+dot(b,net.green[1]),dot(a,net.blue[0])+dot(b,net.blue[1]));
}`
