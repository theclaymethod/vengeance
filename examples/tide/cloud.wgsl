@group(0) @binding(0) var noise:texture_3d<f32>;
@group(0) @binding(1) var periodic:sampler;
@group(0) @binding(2) var density:texture_storage_3d<rgba16float,write>;
@group(0) @binding(3) var<uniform> frame:vec4f;
@group(0) @binding(4) var light:texture_3d<f32>;
@group(0) @binding(5) var lin:sampler;
@group(0) @binding(6) var gas:texture_3d<f32>;
fn n(p:vec3f)->f32{return textureSampleLevel(noise,periodic,p/128.,0).x-.5;}
@compute @workgroup_size(4,4,4)
fn fill(@builtin(global_invocation_id) id:vec3u){
 let p=(vec3f(id)+.5)/64.-.5;
 let t=frame.z;
 let q=p*5.+vec3f(t*.28,t*.13,0.);
 let cloud=n(q)+.52*n(q*2.3)+.28*n(q*5.)+.12*n(q*11.);
 let shape=length(p*vec3f(1.8,2.7,2.2));
 let edge=max(max(abs(p.x),abs(p.y)),abs(p.z));
 let d=smoothstep(.09,.46,.82-shape+cloud*.89)*(1.-smoothstep(.39,.49,edge));
 textureStore(density,id,vec4f(d));
}
@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
 return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.,1,1);
}
@fragment fn cloud(@builtin(position) pixel:vec4f)->@location(0) vec4f {
 let uv=(pixel.xy/frame.xy-.5)*vec2f(frame.x,-frame.y)/min(frame.x,frame.y)*mix(.88,1.08,step(frame.x,frame.y))+.5;
 var rgb=vec3f(0.);
 var trans=1.;
 for(var i=0;i<48;i++){
    let p=vec3f(uv,(f32(i)+.5)/48.);
    let d=textureSampleLevel(gas,lin,p,0.).r;
    if(d<.001){continue;}
    let v=textureSampleLevel(light,lin,p,0.);
    let q=p*88.+vec3f(frame.z*3.,frame.z,0.);
    let wisps=max(0.,d+(n(q)+.45*n(q*2.2))*.68*sqrt(d));
    let absorb=1.-exp(-wisps*.14);
    rgb+=trans*absorb*v.rgb;
    trans*=1.-absorb;
 }
 rgb+=trans*vec3f(.004,.012,.032);
 return vec4f(pow(rgb/(1.+rgb),vec3f(.4545)),1);
}
