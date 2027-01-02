@group(0) @binding(33) var<storage,read> clayWeights:array<u32>;
fn clayDelta(height:f32,side:f32,travel:f32)->f32{
  let edge=abs(side);
  let core=1.-smoothstep(.08,.105,edge);
  let phase=TAU*(travel/.087+edge*3.2+select(0.,.5,side>0.));
  let h=height/.01;
  let a=vec4f(h,core,core*cos(phase),core*sin(phase));
  let b=vec4f(core*edge/.1,smoothstep(.095,.125,edge)*(1.-smoothstep(.14,.23,edge)),core*h,h*h);
  let c=vec3f(slip-.3,moisture-.65,1.);
  var total=0.;
  for(var i=1u;i+2u<arrayLength(&clayWeights);i+=3u){
    let u=vec4f(unpack4xI8(clayWeights[i]));
    let v=vec4f(unpack4xI8(clayWeights[i+1u]));
    let w=vec4f(unpack4xI8(clayWeights[i+2u]));
    total+=w.w*max(0.,dot(a,u)+dot(b,v)+dot(c,w.xyz));
  }
  return clamp(total*bitcast<f32>(clayWeights[0])/127.,-.016,.016);
}
