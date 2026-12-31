// Fireflight scattering, without temporal history. Both paths use the same optical depths.
struct Light { eye:vec3f, learned:f32, lamp:vec3f, pad:f32, sun:vec3f }
@group(0) @binding(1) var<uniform> u:Light;
@group(0) @binding(2) var linear:sampler;
@group(0) @binding(3) var gas:texture_3d<f32>;
@group(0) @binding(4) var cache:texture_storage_3d<rgba16float,write>;
fn densityAt(p:vec3f)->f32{return clamp(textureSampleLevel(gas,linear,p*.5+.5,0).r,0.,1.);}
fn phase(c:f32,g:f32)->f32{
 let d=max(.001,1.+g*g-2.*g*c);
 return (1.-g*g)/(12.56637*d*sqrt(d));
}
// Numerical counterpart of smoke_scatter.blood
fn numerical(s:SmokeSample)->vec3f{
 var sun=vec3f(0);var a=1.;var b=1.;var g=1.;
 let c=s.cos_sun*2.-1.;
 for(var i=0;i<6;i++){
  let h=.75*phase(c,.72*g)+.25*phase(c,-.25*g);
  sun+=2.4*a*h*vec3f(1.05,.96,.86)*exp(-6.*s.sun_depth*b*vec3f(.92,1.02,1.18));
  a*=.56;b*=.52;g*=.72;
 }
 var light=sun*(1.-.65*exp(-s.density*2.6-.15));
 let r=s.flare_dist*2.5+.08;
 a=1.;b=1.;
 for(var i=0;i<5;i++){
  light+=a*.28/(r*r+.04)*vec3f(1.45,.72,.26)*exp(-5.*s.flare_depth*b*vec3f(.68,1.15,1.85));
  a*=.62;b*=.48;
 }
 return light+(vec3f(.06,.07,.1)+vec3f(.08,.1,.15)*s.height)*(.45+.55*exp(-1.5*s.sun_depth));
}
fn optical(p:vec3f,v:vec3f)->f32{
 var tau=0.;
 for(var i=0;i<8;i++){
  let q=p+v*((f32(i)+.5)/8.);
  if(any(abs(q)>vec3f(1))){break;}
  tau+=densityAt(q);
 }
 return tau*length(v)*.6;
}
@compute @workgroup_size(4,4,4)
fn illuminate(@builtin(global_invocation_id) id:vec3u){
 let p=(vec3f(id)+.5)/vec3f(textureDimensions(cache))*2.-1.;
 let density=densityAt(p);
 let sun=normalize(u.sun);
 let v=u.lamp.xyz-p;
 let s=SmokeSample(min(1.,optical(p,sun*2.)/6.),min(1.,length(v)/2.5),
 min(1.,optical(p,v)/5.),.5+.5*dot(normalize(p-u.eye.xyz),sun),density,p.y*.5+.5);
 var color=vec3f(0);
 if(u.learned==1.){
  let c=clamp(neural(s).scatter,vec3f(0),vec3f(.985));
  color=c/(1.-c);
 }else{color=numerical(s);}
 textureStore(cache,id,vec4f(color,density));
}
