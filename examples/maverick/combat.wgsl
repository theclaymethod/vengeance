struct Contact {
 @builtin(position) pos:vec4f,
 @location(0) color:vec3f,
 @location(1) uv:vec3f,
}
@vertex fn contact(@location(0) p:vec3f,@location(1) color:vec3f,@location(2) uv:vec3f)->Contact{
 return Contact(project(p),color,uv);
}
fn ripple(p:vec2f)->f32{
 let c=floor(p);let f=fract(p);let t=f*f*(3.-2.*f);
 let h=fract(sin(vec4f(dot(c,vec2f(12.99,78.23)))+vec4f(0.,12.99,78.23,91.22))*43758.5453);
 return mix(mix(h.x,h.y,t.x),mix(h.z,h.w,t.x),t.y);
}
@fragment fn hull(i:Contact)->@location(0) vec4f{return vec4f(i.color,1.);}
// A negative alpha marks a flat foil strip. Everything else is a soft puff.
@fragment fn plume(i:Contact)->@location(0) vec4f{
 if(i.uv.z<0.){return vec4f(i.color,1.)*-i.uv.z;}
 let shell=saturate(1.-dot(i.uv.xy,i.uv.xy));
 // Burning smoke packs a seed above its alpha and is lit as a ragged ball.
 if(i.uv.z>=2.){
  let seed=floor(i.uv.z*.5);let alpha=i.uv.z-seed*2.;
  let q=i.uv.xy*1.7+seed*vec2f(3.7,9.1);
  let torn=ripple(q)*.6+ripple(q*2.3+5.)*.4;
  let n=vec3f(i.uv.xy,sqrt(shell));
  let sun=vec3f(dot(SUN,u.camRight.xyz),dot(SUN,u.camUp.xyz),-dot(SUN,u.camFwd.xyz));
  let lit=.3+.95*saturate(dot(n,sun)*.7+.3)*(.6+.8*torn);
  let shade=mix(lit,1.,saturate(max(i.color.r-.3,0.)*2.));
  let body=smoothstep(0.,.95,shell*1.2-(1.-torn)*.42)*alpha;
  return vec4f(i.color*shade*body,body);
 }
 let a=shell*shell*i.uv.z;
 return vec4f(i.color*a,a);
}
