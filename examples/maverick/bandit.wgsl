@group(0) @binding(1) var detail:texture_2d<f32>;
@group(0) @binding(2) var repeatSampler:sampler;

struct Vertex{
 @location(0) p:vec3f,@location(1) n:vec3f,@location(2) info:vec4f,
 @location(3) origin:vec4f, // w: nozzle pitch
 @location(4) right:vec4f,  // w: nozzle yaw
 @location(5) up:vec4f,     // w: wingman index
 @location(6) fwd:vec4f,    // w: damage
}
struct Skin{
 @builtin(position) clip:vec4f,
 @location(0) p:vec3f,
 @location(1) n:vec3f,
 @location(2) model:vec3f,
 @location(3) modelN:vec3f,
 @location(4) uv:vec2f,
 @location(5) @interpolate(flat) mat:u32,
 @location(6) @interpolate(flat) sun:vec3f,
 @location(7) @interpolate(flat) livery:vec2f,
}
const HINGE=vec3f(1.72,-.16,-7.15);
fn steer(v:vec3f,pitch:f32,yaw:f32)->vec3f{
 let a=vec3f(v.x,v.y*cos(pitch)+v.z*sin(pitch),v.z*cos(pitch)-v.y*sin(pitch));
 return vec3f(a.x*cos(yaw)+a.z*sin(yaw),a.y,a.z*cos(yaw)-a.x*sin(yaw));
}
@vertex fn airframe(v:Vertex)->Skin{
 var p=v.p;var n=v.n;
 if(v.info.y>.5){
  let hinge=HINGE*vec3f(select(1.,-1.,v.info.y<1.5),1.,1.);
  // Sukhoi nozzles are toed apart, so the two plumes never lie parallel.
  let yaw=v.right.w-.05*sign(hinge.x);
  p=hinge+steer(p-hinge,v.origin.w,yaw);n=steer(n,v.origin.w,yaw);
 }
 let world=v.origin.xyz+v.right.xyz*p.x+v.up.xyz*p.y+v.fwd.xyz*p.z;
 let normal=v.right.xyz*n.x+v.up.xyz*n.y+v.fwd.xyz*n.z;
 let sun=vec3f(dot(SUN,v.right.xyz),dot(SUN,v.up.xyz),dot(SUN,v.fwd.xyz));
 return Skin(project(world),world,normal,v.p,v.n,v.info.zw,u32(v.info.x+.5),sun,vec2f(v.up.w,v.fwd.w));
}

fn hash2(p:vec2f)->vec2f{
 let q=vec2f(dot(p,vec2f(127.1,311.7)),dot(p,vec2f(269.5,183.3)));
 return fract(sin(q)*43758.5453);
}
// Straight-edged shards: xy is the nearest site's hash, z the distance to its border.
fn shard(p:vec2f)->vec3f{
 let cell=floor(p);var best=9.;var site=vec2f(0);var id=vec2f(0);
 for(var k=0;k<9;k++){
  let c=cell+vec2f(f32(k%3)-1.,f32(k/3)-1.);
  let s=c+.12+.76*hash2(c);let d=dot(s-p,s-p);
  if(d<best){best=d;site=s;id=c;}
 }
 var border=9.;
 for(var k=0;k<9;k++){
  let c=cell+vec2f(f32(k%3)-1.,f32(k/3)-1.);
  let s=c+.12+.76*hash2(c);let gap=s-site;
  if(dot(gap,gap)>1e-5){border=min(border,dot((s+site)*.5-p,normalize(gap)));}
 }
 return vec3f(hash2(id+31.),border);
}
fn seam(d:f32,width:f32)->f32{
 let aa=fwidth(d)*.9;
 return (1.-smoothstep(width,width+aa+.001,abs(d)))*saturate(width*2.4/(aa+1e-4));
}
// Stealth panels meet on sawtooth joints instead of straight butt seams.
fn sawtooth(across:f32,along:f32,pitch:f32)->f32{
 return across-(abs(fract(along/pitch)-.5)-.25)*pitch*.7;
}
fn ggx(n:vec3f,v:vec3f,l:vec3f,rough:f32,f0:vec3f)->vec3f{
 let h=normalize(v+l);
 let nl=max(dot(n,l),0.);let nv=max(dot(n,v),.001);let nh=max(dot(n,h),0.);
 let a=rough*rough;let d=nh*nh*(a*a-1.)+1.;let k=a*.5;
 let g=1./((nl*(1.-k)+k)*(nv*(1.-k)+k));
 return (f0+(1.-f0)*pow(1.-max(dot(v,h),0.),5.))*(a*a/(3.14159*d*d))*g*.25*nl;
}
fn surroundings(r:vec3f,rough:f32)->vec3f{
 let land=mix(vec3f(.36,.27,.21),vec3f(.14,.1,.08),saturate(-r.y*1.6));
 return mix(land,mix(sky(r),vec3f(.24,.34,.55),rough*.7),smoothstep(-.1-rough*.4,.06+rough*.4,r.y));
}
// Fins and spine cast analytic shadows, which stay sharp without a shadow map.
fn sunlit(p:vec3f,l:vec3f)->f32{
 var lit=1.;
 for(var k=0;k<2;k++){
  let s=f32(k*2-1);
  let root=vec3f(2.3*s,.1,0.);let up=vec3f(.453*s,.892,0.);let axis=vec3f(.892*s,-.453,0.);
  let t=dot(root-p,axis)/dot(l,axis);
  if(t>.16){
   let q=p+l*t;let h=dot(q-root,up);
   let inside=min(min(h,3.-h),min(mix(-4.3,-7.,h/3.)-q.z,q.z-mix(-7.75,-8.7,h/3.)));
   lit*=1.-smoothstep(-.02-t*.008,.02+t*.008,inside);
  }
 }
 let radii=vec3f(.62,.72,6.5);let o=(p-vec3f(0.,.35,1.5))/radii;let d=l/radii;
 let b=dot(o,d);let a=dot(d,d);
 if(b<0.&&dot(o,o)>1.15){
  let miss=dot(o,o)-b*b/a;
  lit*=smoothstep(.9,1.05,miss);
 }
 return lit;
}

@fragment fn lacquer(i:Skin)->@location(0) vec4f{
 let v=normalize(u.camPos.xyz-i.p);
 var n=normalize(i.n);
 if(dot(n,v)<-.12){n=-n;}
 let m=i.model;let mn=normalize(i.modelN);
 let wear=textureSample(detail,repeatSampler,m.xz*.16+m.y*.13+i.livery.x*.31);
 let streak=textureSample(detail,repeatSampler,vec2f((m.x+m.y)*.7,m.z*.05)).a;
 let speck=textureSample(detail,repeatSampler,m.xz*1.9+m.y*.8).r;
 var albedo=vec3f(.02);var rough=.5;var f0=vec3f(.04);var emit=vec3f(0);var occlusion=1.;
 var metal=false;
 let fin=abs(mn.x)>.7&&m.z<-4.;
 if(i.mat==0u||i.mat==5u){
  // Splinter scheme: charcoal and slate with arctic shards toward the edges.
  let plan=select(m.xz,vec2f(m.y*1.25+sign(m.x)*9.,m.z),fin);
  let shear=mat2x2f(.94,.34,-.5,.87)*plan;
  let s=shard(shear*vec2f(.46,.27)+i.livery.x*7.3+vec2f(2.7,5.1));
  let outer=smoothstep(1.5,6.6,abs(m.x))*.24+smoothstep(4.,9.,m.z)*.1+select(0.,.08,fin);
  let pick=s.x+outer;
  let charcoal=vec3f(.011,.014,.019);let slate=vec3f(.03,.04,.053);
  let steel=vec3f(.072,.093,.116);let arctic=vec3f(.25,.31,.355);
  var top=select(charcoal,slate,pick>.42);
  top=select(top,steel,pick>.74);
  top=select(top,arctic,pick>.95);
  top*=.9+s.y*.2;
  let ice=mix(vec3f(.085,.108,.132),vec3f(.13,.16,.185),step(.5,s.x));
  albedo=mix(ice,top,select(smoothstep(-.35,-.1,mn.y),1.,fin));
  rough=.42+(wear.r-.5)*.2;

  var line=0.;
  if(i.uv.x>0.||fin){
   line=max(seam(i.uv.x-.3,.0022),seam(i.uv.x-.735,.0035)*step(.5,i.uv.y));
   line=max(line,seam(sawtooth(i.uv.y-2.3,i.uv.x*6.,.5),.007));
   line=max(line,seam(sawtooth(i.uv.y-4.6,i.uv.x*6.,.5),.007)*step(i.uv.x,.735));
  }else{
   for(var k=0;k<7;k++){
    let z=array<f32,7>(8.3,6.9,2.2,.2,-1.9,-4.1,-6.2)[k];
    line=max(line,seam(sawtooth(m.z-z,m.x,.52),.008));
   }
   line=max(line,seam(abs(m.x)-.62-m.z*.01,.007)*step(-7.,m.z)*step(m.z,2.));
   // Belly weapon bays between the nacelles.
   let bay=max(abs(m.x)-.56,abs(abs(m.z+.8)-2.25)-2.1);
   line=max(line,seam(bay,.012)*step(mn.y,-.5));
  }
  let dust=smoothstep(.5,.8,streak)*(.16+.4*smoothstep(1.,-6.,m.z));
  albedo=mix(albedo,vec3f(.05,.05,.048),dust*.5);
  albedo*=.8+wear.a*.3+(speck-.5)*.28;
  // Paint lifts first along panel joints, baring pale primer.
  let chip=line*smoothstep(.52,.68,speck)+smoothstep(.72,.8,speck)*smoothstep(.55,.7,wear.r)*.5;
  albedo=mix(albedo*(1.-line*.72),vec3f(.2,.205,.195),saturate(chip)*.5);
  albedo*=mix(1.,.28,smoothstep(-5.2,-7.4,m.z)*(1.-smoothstep(.55,1.1,abs(abs(m.x)-1.72)))*(.5+wear.a*.7));
  if(i.mat==5u){albedo=mix(vec3f(.085,.1,.112),albedo,.3)*(.9+speck*.2);rough=.36;}
  if(fin&&i.uv.y>2.45&&i.uv.y<2.72){albedo=vec3f(.25,.011,.008)*(.75+speck*.4);}
  rough+=line*.2;
  // The tunnel between the engines and the chine undersides see little sky.
  occlusion=1.-.5*(1.-smoothstep(.5,1.15,abs(m.x)))*step(mn.y,0.)*smoothstep(3.,0.,m.z);
  occlusion*=mix(.55,1.,smoothstep(0.,.45,abs(abs(m.x)-2.3-max(m.y-.1,0.)*.5)+step(0.,-mn.y)+step(-4.2,m.z)));
 }else if(i.mat==1u){
  // Indium-tin gold: dense at grazing angles, smoked in the middle.
  let f=pow(1.-max(dot(n,v),0.),3.);let r=reflect(-v,n);
  var c=surroundings(r,0.)*mix(vec3f(1.,.56,.13),vec3f(1.,.82,.5),f)*(.5+f*.9);
  c+=ggx(n,v,SUN,.09,vec3f(.9,.6,.2))*SUN_LIGHT*1.5+vec3f(.085,.042,.004);
  let alpha=saturate(.66+f*.34);
  return vec4f(aerial(c,i.p),alpha);
 }else if(i.mat==2u){
  metal=true;
  let petal=abs(fract(i.uv.x)-.5);
  let heat=smoothstep(-7.5,-8.75,m.z);
  f0=mix(vec3f(.25,.235,.22),mix(vec3f(.3,.19,.11),vec3f(.14,.15,.24),smoothstep(.5,1.,heat)),heat);
  f0*=(.6+wear.a*.7)*(1.-seam(petal-.5,.035)*.8)*(1.-seam(m.z+7.68,.02)*.7);
  rough=.3+speck*.2;
  emit=vec3f(1.,.28,.05)*pow(heat,4.)*.5;
 }else if(i.mat==3u){
  albedo=vec3f(.012,.014,.017);rough=.7;occlusion=.5;
 }else if(i.mat==4u){
  let c=vec2f(abs(m.x)-HINGE.x,m.y-HINGE.y);let r=length(c);
  let spokes=.6+.4*smoothstep(-.3,.6,cos(atan2(c.y,c.x)*14.));
  let flicker=.92+.08*sin(u.camPos.w*97.+i.livery.x*3.);
  emit=(vec3f(8.,2.1,.32)*smoothstep(.52,.1,r)*spokes+vec3f(6.,5.4,7.)*exp(-r*r*40.)
    +vec3f(2.6,.5,.06)*(.4+.6*step(.5,fract(i.uv.x*2.))))*flicker;
  occlusion=.3;
 }else if(i.mat==6u){
  albedo=vec3f(.01);f0=vec3f(.34,.2,.09);rough=.1;
 }else{
  albedo=vec3f(.22,.23,.24);rough=.3;
  if(m.z>4.13&&m.y>.93){albedo=vec3f(.01);f0=vec3f(.3);rough=.08;}
 }
 let lit=sunlit(m,i.sun);
 let nl=max(dot(n,SUN),0.);let nv=max(dot(n,v),.001);
 let irradiance=mix(vec3f(.34,.3,.28),vec3f(.62,.8,1.12),n.y*.5+.5);
 var color=select(albedo*(SUN_LIGHT*nl*lit+irradiance*occlusion),vec3f(0),metal);
 color+=ggx(n,v,SUN,rough,f0)*SUN_LIGHT*lit;
 let grazing=f0+(max(vec3f(1.-rough),f0)-f0)*pow(1.-nv,5.);
 color+=surroundings(reflect(-v,n),rough)*grazing*occlusion*select(.5,.95,metal);
 // Exhaust light catches the inner fins, tailplanes and sting.
 for(var k=0;k<2;k++){
  let l=vec3f(HINGE.x*f32(k*2-1),HINGE.y,-9.6)-m;let d2=dot(l,l);
  color+=(albedo+.05)*vec3f(3.4,1.1,.25)/(1.+d2*1.3)*saturate(dot(mn,l*inverseSqrt(d2))+.2);
 }
 color+=(albedo*1.5+f0*.5)*blastLight(i.p,n);
 return vec4f(aerial(color,i.p)+emit,1.);
}

// Shock-cell plume, mostly additive. Its edge fades with the view angle, hiding the mesh.
@fragment fn exhaust(i:Skin)->@location(0) vec4f{
 let v=normalize(u.camPos.xyz-i.p);
 let life=i.uv.y;
 let facing=abs(dot(normalize(i.n),v));
 let turbulence=textureSample(detail,repeatSampler,vec2f(i.uv.x*.07,life*.9+u.camPos.w*5.)).a;
 let cells=pow(.5+.5*cos(life*44.),4.)*exp(-life*5.);
 let hue=mix(vec3f(1.3,.72,.5),mix(vec3f(1.25,.34,.06),vec3f(.5,.16,.75),smoothstep(.1,.5,life)),smoothstep(0.,.12,life));
 let body=pow(facing,2.2)*pow(1.-life,2.)*(.55+turbulence*.9);
 let lit=smoothstep(0.,.03,life);
 return vec4f((hue*body*1.7+vec3f(1.,.72,.6)*cells*pow(facing,5.)*2.2)*lit,saturate(body*.5)*lit);
}
