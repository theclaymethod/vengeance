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
// Cohesive wake behind the actual flight path: no pre-clearing ahead of the nose,
// soft wing-scale thinning that gradually refills, with local curling wingtip wisps.
fn wake(p:vec3f)->f32{
 let age=dot(u.jetPos.xyz-p,u.jetFwd.xyz);
 if(age<-3.||age>190.){return 1.;}
 let a=max(age,0.);
 let reach=smoothstep(-3.,9.,age)*(1.-smoothstep(45.,175.,a));
 if(reach<=.001){return 1.;}
 var track=u.jetPos.xyz-u.jetFwd.xyz*age;
 var fwd=u.jetFwd.xyz;
 if(age>4.){
  let slot=u.wake[0].w-age*.25;
  let k=i32(floor(slot));
  let p0=u.wake[u32(k&63)].xyz;
  let p1=u.wake[u32((k+1)&63)].xyz;
  track=mix(p0,p1,fract(slot));
  let seg=p1-p0;
  let segLen=length(seg);
  if(segLen>.5){fwd=seg/segLen;}
 }
 let rawRight=u.jetRight.xyz-fwd*dot(u.jetRight.xyz,fwd);
 let wRight=normalize(select(cross(vec3f(0.,1.,0.),fwd),rawRight,dot(rawRight,rawRight)>.01));
 let wUp=cross(fwd,wRight);
 let offset=p-track;
 let lx=dot(offset,wRight);
 let ly=dot(offset,wUp)+min(a*.045,5.5);
 let rx=8.0+a*.065;
 let ry=4.2+a*.055;
 let turb=(noise(p*.14+vec3f(0.,0.,-u.camPos.w*.18))-.5)*(3.4+a*.045);
 let ell=length(vec2f(lx/rx,ly/ry))+turb/rx;
 let clear=mix(.22,1.,smoothstep(.48,1.38,ell));
 let span=6.4+a*.038;
 let sx=abs(lx)-span;
 let vr=length(vec2f(sx,ly));
 let vRad=2.8+a*.042;
 let side=select(-1.,1.,lx>=0.);
 let ang=atan2(ly,sx*side+1e-4)+a*.09-u.camPos.w*.85;
 let wispN=noise(vec3f(cos(ang)*vr,sin(ang)*vr,a*.35)*.15+p*.065);
 let wisp=exp(-pow((vr-vRad*.85)/max(vRad*.78,1.5),2.))*smoothstep(.26,.76,wispN);
 return mix(1.,clear*(1.+.50*wisp),reach);
}
// Sweep a cohesive cloud arch/tunnel along the route with gentle ambient drift.
fn gateField(p:vec3f,smoothNear:bool,step:f32)->f32{
 let index=select(select(0u,1u,p.z>u.gates[0].center.z+130.),2u,p.z>u.gates[1].center.z+155.);
 let gate=u.gates[index];
 let v=p-gate.center.xyz;
 if(dot(v,v)>14400.){return 0.;}
 let axis=gate.axis.xyz;
 let xy=vec2f(dot(v,gate.right.xyz),dot(v,cross(axis,gate.right.xyz)));
 let z=dot(v,axis);
 let lengthZ=select(0.,65.,index==1u);
 if(abs(z)>lengthZ+36.){return 0.;}
 let drift=vec3f(u.camPos.w*.06,0.,0.);
 let curl=noiseS(vec3f(xy*.055,z*.045)+drift,smoothNear);
 let radius=42.+12.*(curl-.5);
 let edgeDist=length(vec2f(length(xy)-radius,max(0.,abs(z)-lengthZ)));
 let arch=select(1.,smoothstep(-25.,-4.,xy.y),index==0u);
 let fineW=smoothstep(3.2,1.4,step);
 let hi=select(.075,mix(.075,noiseS(p*.42+drift*1.8,smoothNear)*.15,fineW),fineW>.01);
 let billow=curl*.55+noiseS(vec3f(xy,z)*.14+drift*1.4,smoothNear)*.3+hi;
 return arch*saturate((20.-edgeDist+(billow-.5)*35.)*.105)*wake(p);
}
// cover.js repeats this field on the CPU. Change both together.
fn density(p:vec3f,fine:bool,smoothNear:bool,step:f32)->f32{
 let b=bank(p.z);
 if(b<=0.){return 0.;}
 let h=(p.y-FLOOR)/(CEILING-FLOOR);
 if(h<=0.||h>=1.){return 0.;}
 let q=p*.03+vec3f(u.camPos.w*.06,0.,0.);
 var field=noiseS(q,smoothNear)*.55+noiseS(q*2.17+7.,smoothNear)*.28;
 if(fine){
  let w3=smoothstep(5.5,2.2,step);
  let w4=smoothstep(2.8,1.2,step);
  field+=select(.06,mix(.06,noiseS(q*5.3,smoothNear)*.12,w3),w3>.01);
  field+=select(.035,mix(.035,noiseS(q*12.7,smoothNear)*.07,w4),w4>.01);
 }else{field+=.095;}
 let profile=smoothstep(0.,.18,h)*(1.-smoothstep(.45,1.,h));
 let clump=noiseS(vec3f(p.x,0.,p.z)*.0085+vec3f(17.,9.,3.),smoothNear);
 return saturate((field-.625+profile*.2+(clump-.5)*.95)*5.)*profile*b*wake(p);
}

fn marchStep(t:f32)->f32{
 return mix(2.,3.2,smoothstep(8.,48.,t))+max(t-60.,0.)*.026;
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

 // A 2x2 ordered offset matched to the local step, which the composite's tent filter cancels.
 let cell=vec2u(i.p.xy)&vec2u(1u);
 let dither=(f32((2u*cell.x+3u*cell.y)&3u)+.5)*.25;
 begin=max(.6,begin);
 var t=begin+dither*marchStep(begin);
 for(var j=0;j<88;j++){
  if(t>=end||trans<.015){break;}
  let step=marchStep(t);
  let effStep=min(step,end-t);
  if(!reached&&t>=split){near=vec4f(col,1.-trans);reached=true;}
  let p=origin+r*t;
  let smoothNear=t<300.;
  let gate=gateField(p,smoothNear,step);
  var d=gate;
  if(p.y>FLOOR&&p.y<CEILING){
   d=max(d,density(p,t<600.,smoothNear,step)*mix(.06,1.,max(smoothstep(20.,110.,abs(p.x-center(p.z))),u.air.y)));
  }
  if(d>.002){
   let a=1.-exp(-d*effStep*.058);
   var shade=0.;
   if(gate>.01){shade=gateField(p+SUN*15.,false,15.)*3.1+d*.7;}
   else{shade=density(p+SUN*13.,false,false,13.)*1.5+density(p+SUN*34.,false,false,34.);}
   let h=saturate((p.y-FLOOR)/(CEILING-FLOOR));
   let light=evalCloudLabLighting(lighting,edge,shade,dot(r,SUN),h,saturate(1.-shade*.3),
     vec3f(1.95,1.63,1.31),vec3f(.65,.95,1.7),vec3f(.36,.29,.25),1.);
   var lit=light*exp(-shade*.29);
   for(var k=0;k<i32(u.wreck.y);k++){
    let b=u.blasts[k];let v=b.core.xyz-p;let R=b.body.w;
    lit+=b.glow.rgb*.62*R*R/(R*R+dot(v,v))*exp(-d*1.4);
   }
   let contrib=aerial(lit,p);
   if(!reached&&t+effStep>split){
    let aNear=1.-exp(-d*max(split-t,0.)*.058);
    near=vec4f(col+trans*aNear*contrib,1.-trans*(1.-aNear));
    reached=true;
   }
   col+=trans*a*contrib;
   trans*=1.-a;
  }else if(!reached&&t+effStep>split){
   near=vec4f(col,1.-trans);
   reached=true;
  }
  t+=step;
 }
 let total=vec4f(col,1.-trans);
 if(!reached){near=total;}
 return Layers(total,near);
}
