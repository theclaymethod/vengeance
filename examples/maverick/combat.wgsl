struct Contact {
 @builtin(position) pos:vec4f,
 @location(0) color:vec3f,
 @location(1) uv:vec3f,
}
@vertex fn contact(@location(0) p:vec3f,@location(1) color:vec3f,@location(2) uv:vec3f)->Contact{
 return Contact(project(p),color,uv);
}
@fragment fn hull(i:Contact)->@location(0) vec4f{return vec4f(i.color,1.);}
@fragment fn plume(i:Contact)->@location(0) vec4f{
 let shell=saturate(1.-dot(i.uv.xy,i.uv.xy));
 let a=shell*shell*i.uv.z;
 return vec4f(i.color*a,a);
}
