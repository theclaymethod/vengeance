// World box is [-1,1] in each axis. Y points up.
struct Frame { eye:vec4f, aim:vec4f, lamp:vec4f, size:vec4f, control:vec4f }
@group(0) @binding(1) var<uniform> u:Frame;
@group(0) @binding(2) var linear:sampler;
@group(0) @binding(3) var gas:texture_3d<f32>;
@group(0) @binding(4) var nextGas:texture_storage_3d<rgba16float,write>;
@group(0) @binding(5) var history:texture_3d<f32>;
@group(0) @binding(6) var cache:texture_storage_3d<rgba16float,write>;
@group(0) @binding(7) var learned:texture_3d<f32>;
@group(0) @binding(8) var reference:texture_3d<f32>;
fn hash(p:vec3f)->f32{
 var q=fract(p*.1031);
 q+=dot(q,q.yzx+33.33);
 return fract((q.x+q.y)*q.z);
}
fn noise(p:vec3f)->f32{
 let i=floor(p);let a=fract(p);let f=a*a*(3.-2.*a);
 let x=vec3f(1,0,0);let y=x.zxy;let z=x.yzx;
 return mix(mix(mix(hash(i),hash(i+x),f.x),mix(hash(i+y),hash(i+y+x),f.x),f.y),
 mix(mix(hash(i+z),hash(i+z+x),f.x),mix(hash(i+y+z),hash(i+y+x+z),f.x),f.y),f.z);
}
fn sampleGas(p:vec3f)->vec4f{return textureSampleLevel(gas,linear,p*.5+.5,0);}
@group(0) @binding(9) var turbulence:texture_3d<f32>;
@group(0) @binding(10) var repeatNoise:sampler;
fn eddies(p:vec3f)->vec3f{
 return textureSampleLevel(turbulence,repeatNoise,p/64.,0).xyz-.5;
}
// A rising pair of counter-rotating rolls pulls air in at the base.
fn drift(p:vec3f,t:f32)->vec3f{
 let h=p.y+.92;
 let q=p*vec3f(3.5,2.2,3.5)-vec3f(0,2.88*t,0);
 let curl=eddies(q)+.44*eddies(q*2.2+eddies(q.yzx));
 let roll=sin(h*7.-t*6.+p.z*5.);
 return curl*1.47+vec3f(roll*.23+u.control.x,-.46*cos(p.x*6.)*roll,.16*sin(p.x*7.+t*4.));
}
@compute @workgroup_size(4,4,4)
fn advect(@builtin(global_invocation_id) id:vec3u){
 let p=(vec3f(id)+.5)/vec3f(textureDimensions(gas))*2.-1.;
 let t=u.eye.w;let dt=u.aim.w;
 let old=textureLoad(gas,id,0);
 let velocity=vec3f(-p.x*.66,.42+old.y*1.12,-p.z*.66)+drift(p,t);
 let s=sampleGas(p-dt*velocity);
 var source=0.;
 if(p.y < -.43){
  var gap=1.;
  for(var j=0;j<6;j++){
   let b=timber(j);let q=p-b.center;
   let r=q-clamp(dot(q,b.axis),-b.halfLen,b.halfLen)*b.axis;
   gap=min(gap,length(r)-b.radius);
  }
  source=(1.-smoothstep(.005,.085,gap))*smoothstep(-.024,.006,gap)*(1.-smoothstep(.24,.64,length(p.xz)));
  if(gap < -.025){textureStore(nextGas,id,vec4f(0));return;}
 }
 let jet=smoothstep(.18,.84,noise(p*10.-vec3f(0,t*3.,0)));
 let fuel=min(1.,s.x+source*(.15+jet)*dt*19.);
 let burn=min(fuel,dt*(1.55+jet*1.4)*smoothstep(.04,.36,s.y+source));
 let edge=(1.-smoothstep(.89,1.,max(abs(p.x),abs(p.z))))*(1.-smoothstep(.84,1.,p.y));
 let heat=min(1.52,s.y*exp(-dt*1.92)+burn*1.69+source*dt*3.);
 let soot=min(1.,s.z*exp(-dt*.74)+burn*.55);
 textureStore(nextGas,id,vec4f(fuel-burn,heat,soot,burn)*edge);
}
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
// Stacked charred wood. The same finite cylinders occlude the area samples.
struct Log { center:vec3f, axis:vec3f, halfLen:f32, radius:f32 }
fn timber(i:i32)->Log{
 let k=f32(i);
 let a=array<f32,6>(.18,-.29,1.36,1.87,-.38,.38)[i];
 let axis=normalize(vec3f(cos(a),.115*sin(2.3*k),sin(a)));
 let perp=vec3f(-sin(a),0,cos(a));
 let center=perp*array<f32,6>(-.22,.21,-.16,.19,.10,-.08)[i]+vec3f(.065*sin(k),-.914+.126*floor(k*.5),0);
 return Log(center,axis,.53+.16*cos(k*1.74),.079+.018*cos(5.*k));
}
fn hit(p:vec3f,d:vec3f,b:Log)->f32{
 let v=p-b.center;
 let z=dot(v,b.axis);let r=dot(d,b.axis);
 let a=max(.000001,1.-r*r);let h=dot(v,d)-z*r;
 let det=h*h-a*(dot(v,v)-z*z-b.radius*b.radius);
 if(det<0.){return 100.;}
 let near=(-h-sqrt(det))/a;
 let far=(-h+sqrt(det))/a;
 let ends=(vec2f(-b.halfLen,b.halfLen)-z)/r;
 let t=max(near,min(ends.x,ends.y));
 return select(100.,t,t<min(far,max(ends.x,ends.y)));
}
fn bark(p:vec3f,b:Log)->vec3f{
 let q=p-b.center;let z=dot(q,b.axis);let radial=q-z*b.axis;
 let theta=atan2(radial.y,dot(radial,cross(b.axis,vec3f(0,1,0))));
 let grain=vec3f(z*5.,theta*3.,b.center.y*31.);
 let edge=abs(noise(grain+noise(p*20.)*.62)-.5);
 let end=abs(z)>b.halfLen-.002;
 let rings=.5+.5*sin(length(radial)*530.+noise(p*66.)*6.);
 let fracture=1.-smoothstep(.008,.07,edge);
 let heart=1.-smoothstep(.1,.68,length(p.xz));
 let glow=smoothstep(.34,.85,noise(p*9.+u.eye.w*.23)+.35*heart);
 let coal=glow*(.009+fracture*.88+select(0.,rings*.035,end));
 return vec3f(1.8,.089,.002)*coal*(.15+.85*smoothstep(.28,.72,noise(p*48.)))+vec3f(.015,.009,.007)*noise(p*126.);
}
// Thin reaction sheets form where hot, fuel-rich gas entrains cooler air.
fn flame(p:vec3f,s:vec4f)->vec3f{
 let h=max(0.,p.y+.78);
 let t=u.eye.w;
 let rise=p-vec3f(.37*u.control.x,1.45,0)*t;
 let q=rise*vec3f(4.3,2.3,4.3);
 let roll=eddies(q);
 let fold=eddies(2.13*q+1.43*roll);
 let ribbon=eddies(4.75*q+2.4*fold+roll);
 let detail=eddies(q*10.5+2.4*ribbon);
 let crease=roll.x+.57*fold.y+.26*ribbon.z+.11*detail.x;
 let swept=p+(.046+.15*h)*(roll+.48*fold+.21*ribbon);
 let gasHere=sampleGas(swept);
 let mixRatio=gasHere.y*.71+gasHere.x*.12+crease*.75-.80-h*.105;
 let fade=smoothstep(.22,.72,s.y)*(1.-smoothstep(1.23,1.76,h));
 let front=exp(-abs(mixRatio)*20.)*fade;
 let core=smoothstep(-.065,.22,mixRatio)*fade;
 let temp=clamp(.53*s.y+.52-.37*h+.27*fold.z,.25,1.29);
 let amber=vec3f(1.,.255*temp*temp,.032*pow(temp,5.));
 let blue=vec3f(.05,.18,.87)*.32*s.x*(1.-smoothstep(.02,.18,h));
 return amber*(front*35.+core*2.1)+blue;
}
// Four quadrature points on a rectangular emitter. Visibility is never learned.
fn areaProbe(p:vec3f,center:vec3f,right:vec3f,up:vec3f)->f32{
 var visible=0.;
 for(var i=0;i<4;i++){
  let v=center+select(-right,right,i%2==1)+select(-up,up,i>=2)-p;
  let d=normalize(v);var nearest=100.;
  for(var j=0;j<6;j++){
   let t=hit(p,d,timber(j));
   if(t>.001){nearest=min(nearest,t);}
  }
  visible+=select(0.,.25,nearest>=length(v));
 }
 return visible;
}
fn optical(p:vec3f,v:vec3f)->f32{
 var tau=0.;
 for(var i=0;i<8;i++){
  let q=p+v*((f32(i)+.5)/8.);
  if(any(abs(q)>vec3f(1))){break;}
  tau+=sampleGas(q).z;
 }
 return tau*length(v)*.6;
}
@compute @workgroup_size(4,4,4)
fn illuminate(@builtin(global_invocation_id) id:vec3u){
 let p=(vec3f(id)+.5)/vec3f(textureDimensions(history))*2.-1.;
 let density=sampleGas(p).z;
 let sun=normalize(vec3f(-.7,.56,-.5));
 let v=u.lamp.xyz-p;
 let s=SmokeSample(min(1.,optical(p,sun*2.)/6.),min(1.,length(v)/2.5),
 min(1.,optical(p,v)/5.),.5+.5*dot(normalize(p-u.eye.xyz),sun),density,p.y*.5+.5);
 var color=vec3f(0);
 if(u.lamp.w==1.){
  let c=clamp(neural(s).scatter,vec3f(0),vec3f(.985));
  color=c/(1.-c);
 }else{color=numerical(s);}
 let prev=textureLoad(history,id,0);
 let reuse=u.control.y>0. && abs(prev.a-density)<.024 && length(prev.rgb-color)<.085;
 textureStore(cache,id,vec4f(mix(color,prev.rgb,select(0.,.55,reuse)),density));
}
fn basis()->mat3x3f{
 let f=normalize(u.aim.xyz-u.eye.xyz);
 let side=normalize(cross(f,vec3f(0,1,0)));
 return mat3x3f(side,cross(side,f),f);
}
@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 return vec4f(f32(i&1u)*4.-1.,f32(i>>1u)*4.-1.,0,1);
}
fn scattering(coord:vec3f,useNet:bool)->vec3f{
 if(useNet){return textureSampleLevel(learned,linear,coord,0).rgb;}
 return textureSampleLevel(reference,linear,coord,0).rgb;
}
@fragment fn view(@builtin(position) frag:vec4f)->@location(0) vec4f{
 let res=u.size.xy;
 let uv=(frag.xy-.5*res)*vec2f(1,-1)/res.y;
 let ray=basis()*normalize(vec3f(uv,u.size.z));
 let origin=u.eye.xyz;
 let a=(-1.-origin)/ray;let b=(1.-origin)/ray;
 let low=min(a,b);let high=max(a,b);
 var t=max(0.,max(max(low.x,low.y),low.z));
 var end=min(min(high.x,high.y),high.z);
 let mode=u.size.w;
 let diff=mode==3.;
 let useNet=mode==0. || (mode==2. && frag.x<res.x*.5);
 var back=vec3f(.001,.002,.005)*(1.2+ray.y);
 var ground=select(100.,(-1.-origin.y)/ray.y,ray.y<0.);
 var normal=vec3f(0,1,0);
 var logId=-1;
 for(var i=0;i<6;i++){
  let rock=timber(i);let dist=hit(origin,ray,rock);
  if(dist>0. && dist<ground){ground=dist;logId=i;
   let q=origin+ray*dist-rock.center;
   let z=dot(q,rock.axis);
   normal=select(normalize(q-z*rock.axis),sign(z)*rock.axis,abs(z)>rock.halfLen-.001);}
 }
 if(ground<12.){
  let p=origin+ray*ground;let d=u.lamp.xyz-p;
  let visible=areaProbe(p+normal*.002,u.lamp.xyz,vec3f(.09,0,0),vec3f(0,0,.09));
  let grain=.03+.45*noise(p*26.)+.43*noise(p*106.);
  let light=visible*max(0.,dot(normal,normalize(d)))/(.22+dot(d,d));
  // Gather diffuse smoke radiance just above the receiver. Keep direct
  // visibility separate so the moving source still casts timber shadows.
  let probe=(p+.09*normal)*.5+.5;
  var bounce=vec3f(0);
  if(all(abs(p.xz)<vec2f(1))){
   bounce=scattering(probe,useNet)*(1.-smoothstep(.78,1.,max(abs(p.x),abs(p.z))));
  }
  back=grain*(vec3f(.011,.015,.022)+light*vec3f(.31,.06,.014)+bounce*vec3f(.034,.019,.009));
  if(logId>=0){
   back=back*.18+bark(p,timber(logId));
  }else{
   let bed=1.-smoothstep(.26,.72,length(p.xz)+.17*noise(p*19.));
   let emberMask=smoothstep(.49,.68,grain+.16*noise(p*47.));
   let flecks=smoothstep(.887,.965,noise(p*78.))*(1.-smoothstep(.55,1.25,length(p.xz)));
   back+=vec3f(5.,.48,.012)*(emberMask*bed+.28*flecks);
  }
  back=mix(vec3f(.001,.002,.005),back,exp(-.32*dot(p.xz,p.xz)));
  end=min(end,ground);
 }
 let stepSize=mix(.022,.015,smoothstep(.45,1.6,length(origin)));
 t+=stepSize*(.1+.8*hash(vec3f(frag.xy,1)));
 var light=vec3f(0);var tr=1.;
 for(var i=0;i<233;i++){
  if(t>=end || tr<.008){break;}
  let p=origin+t*ray;t+=stepSize;
  let coord=p*.5+.5;
  let s=sampleGas(p);
  if(s.z+s.y<.006){continue;}
  let alpha=1.-exp(-s.z*stepSize*mix(3.4,.86,smoothstep(.24,.95,s.y)));
  if(diff){
   let err=dot(scattering(coord,true)-scattering(coord,false),vec3f(.333));
   light+=tr*alpha*abs(err)*6.*select(vec3f(.05,.45,1),vec3f(1,.22,.015),err>0.);
  }else{
   let emission=flame(p,s);
   light+=tr*(alpha*scattering(coord,useNet)*vec3f(.093,.073,.063)+emission*stepSize);
  }
  tr*=1.-alpha;
 }
 if(!diff){light+=tr*back;}
 return vec4f(light,1);
}
struct Spark { @builtin(position) pos:vec4f, @location(0) local:vec2f, @location(1) glow:f32 }
fn ember(seed:vec3f,t:f32)->vec3f{
 let r=.43*sqrt(seed.x);let a=seed.y*6.283;
 return vec3f(r*cos(a)+.12*sin(t*7.+a)+.13*t*sin(a*5.+t*2.)+u.control.x*t,-.68+t*(1.1+seed.z*.96)-.43*t*t,r*sin(a)+.1*sin(4.*t+a));
}
fn project(p:vec3f)->vec2f{
 let c=transpose(basis())*(p-u.eye.xyz);
 return c.xy*u.size.z*u.size.y/max(.05,c.z);
}
@vertex fn sparks(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Spark{
 let k=f32(i);let seed=vec3f(hash(vec3f(k,2,5)),hash(vec3f(2,k,7)),hash(vec3f(7,3,k)));
 let age=fract(u.eye.w*(.42+.43*seed.x)+hash(vec3f(k,8,9)));
 let t=age*1.58;
 let base=ember(seed,t);
 let heat=sampleGas(base).y;
 let p=base+vec3f(0,.11*heat,0);
 let center=project(p);
 let delta=center-project(ember(seed,t-.012)+vec3f(0,.11*heat,0));
 let axis=normalize(delta+vec2f(.0001));
 let corner=array<vec2f,6>(vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),vec2f(-1,1),vec2f(1,-1),vec2f(1,1))[v];
 let pixel=center+axis*corner.x*(3.+length(delta))+vec2f(-axis.y,axis.x)*corner.y*(1.+seed.x*1.6);
 let dir=normalize(p-u.eye.xyz);
 var front=dot(p-u.eye.xyz,basis()[2])>.1;
 for(var j=0;j<6;j++){
  let depth=hit(u.eye.xyz,dir,timber(j));
  if(depth>0. && depth<distance(p,u.eye.xyz)){front=false;}
 }
 return Spark(vec4f(pixel*2./u.size.xy,0,1),corner,select(0.,(1.-age)*seed.z*(.64+.5*heat),front));
}
@fragment fn coal(s:Spark)->@location(0) vec4f{
 let r=dot(s.local,s.local);
 return vec4f((vec3f(1,.24,.025)*exp(-r*4.)+vec3f(2,1,.4)*exp(-r*32.))*s.glow,1);
}

// Camera optics. Filter scene radiance before exposure, including hot sparks.
@group(0) @binding(11) var image:texture_2d<f32>;
@group(0) @binding(12) var haze:texture_2d<f32>;
@fragment fn shrink(@builtin(position) pixel:vec4f)->@location(0) vec4f{
 let dims=vec2f(textureDimensions(image));
 let uv=pixel.xy/max(vec2f(1),floor(dims*.5));
 let d=.82/dims;
 let c=textureSampleLevel(image,linear,uv+d,0)+textureSampleLevel(image,linear,uv-d,0)
      +textureSampleLevel(image,linear,uv+vec2f(d.x,-d.y),0)+textureSampleLevel(image,linear,uv+vec2f(-d.x,d.y),0);
 return c*.25;
}
@fragment fn film(@builtin(position) pixel:vec4f)->@location(0) vec4f{
 let uv=pixel.xy/u.size.xy;
 let raw=textureLoad(image,vec2i(pixel.xy),0).rgb;
 var rgb=raw;
 if(u.size.w!=3.){
  let soft=textureSampleLevel(haze,linear,uv,1.).rgb*.035+
    textureSampleLevel(haze,linear,uv,3.).rgb*.052+
    textureSampleLevel(haze,linear,uv,5.).rgb*.071;
  rgb+=soft*vec3f(1.,.74,.46);
 }
 let v=uv-.5;
 rgb*=max(.35,1.-1.34*dot(v,v));
 let mapped=rgb*(2.51*rgb+.03)/(rgb*(2.43*rgb+.59)+.14);
 if(u.size.w==2. && abs(pixel.x-u.size.x*.5)<.8){return vec4f(.95,.9,.8,1);}
 return vec4f(pow(clamp(mapped,vec3f(0),vec3f(1)),vec3f(.4545)),1);
}
