@group(0) @binding(1) var volume:texture_3d<f32>;
@group(0) @binding(2) var repeatSampler:sampler;
@group(0) @binding(3) var lighting:texture_3d<f32>;
@group(0) @binding(5) var edge:sampler;
@group(0) @binding(4) var depth:texture_depth_multisampled_2d;

const FLOOR=212.;
const CEILING=338.;
const BANK=360.;
const TILT=mat3x3f(.36,.48,-.8,-.8,.6,0.,.48,.64,.6);

fn noise(p:vec3f)->f32{return textureSampleLevel(volume,repeatSampler,(TILT*p)/128.,0.).r;}
fn noiseS(p:vec3f,smoothNear:bool)->f32{
 let tp=TILT*p;
 if(!smoothNear){return textureSampleLevel(volume,repeatSampler,tp/128.,0.).r;}
 let q=tp-.5;
 let i=floor(q);
 let f=q-i;
 let s=f*f*(3.-2.*f);
 return textureSampleLevel(volume,repeatSampler,(i+s+.5)/128.,0.).r;
}
fn bank(z:f32)->f32{
 let period=u.flow.z;
 let m=(z-u.flow.w)-floor((z-u.flow.w)/period)*period;
 let deck=smoothstep(560.,700.,m)*(1.-smoothstep(1560.,1700.,m));
 return max(smoothstep(0.,110.,m)*(1.-smoothstep(BANK-110.,BANK,m)),deck*u.air.y);
}
// The wake opens a widening tunnel and rolls the displaced vapour into a rim.
fn wake(p:vec3f)->f32{
 let age=dot(u.jetPos.xyz-p,u.jetFwd.xyz);
 if(age<-140.||age>252.){return 1.;}
 var track=u.jetPos.xyz-u.jetFwd.xyz*age;
 if(age>4.){
  let slot=u.wake[0].w-age*.25;
  let k=i32(floor(slot));
  track=mix(u.wake[u32(k&63)].xyz,u.wake[u32((k+1)&63)].xyz,fract(slot));
 }
 let offset=p-track;
 let radius=select(22.+.3*age,22.*(1.+age/140.),age<0.);
 let edge=length(offset)-radius+(noise(p*.16)-.5)*13.;
 let reach=smoothstep(-140.,-60.,age)*(1.-smoothstep(180.,260.,age));
 return mix(1.,smoothstep(-2.,4.,edge)*(1.+1.7*exp(-abs(edge-8.)*.15)),reach);
}
// Sweep a noisy torus along the route. The pull-up stretches the second
// aperture into a tunnel, with a rolling pressure front near the aircraft.
fn gateField(p:vec3f,smoothNear:bool)->f32{
 let index=select(select(0u,1u,p.z>u.gates[0].center.z+130.),2u,p.z>u.gates[1].center.z+155.);
 let gate=u.gates[index];
 let v=p-gate.center.xyz;
 if(dot(v,v)>14400.){return 0.;}
 let axis=gate.axis.xyz;
 let xy=vec2f(dot(v,gate.right.xyz),dot(v,cross(axis,gate.right.xyz)));
 let z=dot(v,axis);
 let lengthZ=select(0.,65.,index==1u);
 if(abs(z)>lengthZ+36.){return 0.;}
 let time=u.camPos.w;
 let blast=1.-smoothstep(15.,125.,distance(u.jetPos.xyz,p));
 let spin=time*.58+blast*2.9+z*.034;
 let q=mat2x2f(cos(spin),sin(spin),-sin(spin),cos(spin))*xy;
 let curl=noiseS(vec3f(q*.07,z*.06+time*.36),smoothNear);
 let radius=42.+blast*21.+6.*sin(time*1.6+gate.center.w)+12.*(curl-.5);
 let edgeDist=length(vec2f(length(xy)-radius,max(0.,abs(z)-lengthZ)));
 let arch=select(1.,smoothstep(-25.,-4.,xy.y),index==0u);
 let billow=curl*.55+noiseS(vec3f(q,z)*.17,smoothNear)*.3+noiseS(p*.48,smoothNear)*.15;
 return arch*saturate((20.-edgeDist+(billow-.5)*37.)*.105)*wake(p);
}
// cover.js repeats this field on the CPU. Change both together.
fn density(p:vec3f,fine:bool,smoothNear:bool)->f32{
 let b=bank(p.z);
 if(b<=0.){return 0.;}
 let h=(p.y-FLOOR)/(CEILING-FLOOR);
 if(h<=0.||h>=1.){return 0.;}
 let q=p*.03+vec3f(u.camPos.w*.06,0.,0.);
 var field=noiseS(q,smoothNear)*.55+noiseS(q*2.17+7.,smoothNear)*.28;
 if(fine){field+=noiseS(q*5.3,smoothNear)*.12+noiseS(q*12.7,smoothNear)*.07;}else{field+=.095;}
 let profile=smoothstep(0.,.18,h)*(1.-smoothstep(.45,1.,h));
 let clump=noiseS(vec3f(p.x,0.,p.z)*.0085+vec3f(17.,9.,3.),smoothNear);
 return saturate((field-.625+profile*.2+(clump-.5)*.95)*5.)*profile*b*wake(p);
}

struct Layers{@location(0) total:vec4f,@location(1) near:vec4f}
@fragment fn march(i:Screen)->Layers{
 let r=ray(i.uv);let origin=u.camPos.xyz;
 let pixel=vec2i(i.uv*u.size.xy);
 let raw=textureLoad(depth,pixel,0);
 let scene=select(NEAR/raw/max(.05,dot(r,u.camFwd.xyz)),1e5,raw<=0.);
 var enter=(FLOOR-origin.y)/r.y;var leave=(CEILING-origin.y)/r.y;
 if(abs(r.y)<1e-4){enter=select(1e5,0.,origin.y>FLOOR&&origin.y<CEILING);leave=1e5;}
 var begin=max(0.,min(enter,leave));
 var end=min(min(max(enter,leave),scene),1500.);
 if(begin>end){begin=1e5;end=0.;}
 for(var k=0u;k<3u;k++){
  let offset=u.gates[k].center.xyz-origin;
  let along=dot(offset,r);
  let det=14400.-dot(offset,offset)+along*along;
  if(det>0.&&along> -120.&&along<1050.){
   begin=min(begin,max(0.,along-sqrt(det)));
   end=max(end,min(scene,along+sqrt(det)));
  }
 }
 var col=vec3f(0);var trans=1.;
 let split=distance(u.jetPos.xyz,origin)-2.;
 var near=vec4f(0);var reached=false;

 // A 2x2 ordered offset, which the composite's reconstruction cancels exactly.
 let cell=vec2u(i.p.xy)&vec2u(1u);
 let dither=(f32((2u*cell.x+3u*cell.y)&3u)+.5)*.25;
 var t=max(.6,begin+dither*(3.+max(begin-60.,0.)*.024));
 for(var j=0;j<88;j++){
  if(t>=end||trans<.015){break;}
  if(!reached&&t>split){near=vec4f(col,1.-trans);reached=true;}
  let step=3.2+max(t-60.,0.)*.026;
  let p=origin+r*t;
  let smoothNear=t<300.;
  let gate=gateField(p,smoothNear);
  var d=gate;
  if(p.y>FLOOR&&p.y<CEILING){
   d=max(d,density(p,t<600.,smoothNear)*mix(.06,1.,max(smoothstep(20.,110.,abs(p.x-center(p.z))),u.air.y)));
  }
  if(d>.002){
   let a=1.-exp(-d*step*.058);
   var shade=0.;
   if(gate>.01){shade=gateField(p+SUN*15.,false)*3.1+d*.7;}
   else{shade=density(p+SUN*13.,false,false)*1.5+density(p+SUN*34.,false,false);}
   let h=saturate((p.y-FLOOR)/(CEILING-FLOOR));
   let light=evalCloudLabLighting(lighting,edge,shade,dot(r,SUN),h,saturate(1.-shade*.3),
     vec3f(1.95,1.63,1.31),vec3f(.65,.95,1.7),vec3f(.36,.29,.25),1.);
   var lit=light*exp(-shade*.29);
   for(var k=0;k<i32(u.wreck.y);k++){
    let b=u.blasts[k];let v=b.core.xyz-p;let R=b.body.w;
    lit+=b.glow.rgb*.62*R*R/(R*R+dot(v,v))*exp(-d*1.4);
   }
   col+=trans*a*aerial(lit,p);
   trans*=1.-a;
  }
  t+=step;
 }
 let total=vec4f(col,1.-trans);
 if(!reached){near=total;}
 return Layers(total,near);
}
