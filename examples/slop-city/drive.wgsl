// One reachable discard makes the GPU shade hidden pixels for the whole pipeline,
// so each pipeline compiles in only the ones it needs.
override mirrored=false;
override cutout=false;
struct Camera {
 eye:vec4f,
 params:vec4f,
 screen:vec4f,
 clock:vec4f,
 attitude:vec4f,
 skyTint:vec4f,
 atmo:vec4f,
}
@group(0) @binding(0) var<uniform> c:Camera;
@group(0) @binding(27) var reactions:texture_2d<f32>;
@group(0) @binding(1) var surface:texture_2d<f32>;
@group(0) @binding(2) var mirror:texture_2d<f32>;
@group(0) @binding(3) var linearSampler:sampler;
@group(0) @binding(4) var depthMap:texture_depth_2d;
@group(0) @binding(5) var compare:sampler_comparison;
@group(0) @binding(6) var probes:texture_3d<f32>;
@group(0) @binding(7) var<storage,read> weights:array<vec4f,35>;
@group(0) @binding(8) var wrap:sampler;
struct Vehicle {
 pose:vec4f, // x, z, cos(yaw), sin(yaw)
 body:vec4f, // half width, nose, tail, belt
 cabin:vec4f, // height, back glass, roof start and end
 info:vec4u, // paint seed, brakes, neighbor range
}
@group(0) @binding(9) var<storage,read> traffic:array<Vehicle>;
@group(0) @binding(10) var<storage,read> neighbors:array<u32>;
@group(0) @binding(36) var carProbe:texture_cube<f32>;
@group(0) @binding(37) var cubeSampler:sampler;
struct Hit {
 @builtin(position) pos:vec4f,
 @location(0) world:vec3f,
 @location(1) normal:vec3f,
 @location(2) local:vec3f,
 @location(3) @interpolate(flat) code:vec2u,
 @location(4) @interpolate(flat) motion:vec2f,
 @location(5) @interpolate(flat) vehicle:u32,
 @location(6) @interpolate(flat) size:vec3f,
}
fn hash(p:vec2f)->f32 {
 let a=fract(p.xyx*vec3f(.1031,.11369,.13787));
 let b=a+dot(a,a.yzx+19.19);
 return fract((b.x+b.y)*b.z);
}
fn turn(p:vec3f,a:f32)->vec3f {
 return vec3f(p.x*cos(a)+p.z*sin(a),p.y,p.z*cos(a)-p.x*sin(a));
}
// Shared San Francisco-style terrain elevation contract (matches surface.js).
const TILE_Z:f32=704.;
fn surfaceAt(x:f32,z:f32)->f32 {
 let p=z+468.;
 let longHill=8.6*sin(p*.0165)+4.2*sin(p*.029-.75)+3.*cos(p*.0092+.35)+14.;
 let ax=abs(x);
 let flank=smoothstep(11.5,28.,ax);
 let dist=max(0.,ax-11.5);
 let sx=select(-1.,1.,x>=0.);
 let ridge=.085*dist*min(1.,dist/60.+.55)*(.65+.35*sin(z*.011+sx*1.1))+2.4*sin(x*.024+z*.008);
 let rawSide=max(0.,ridge);
 let stepSize=3.2;
 let s=rawSide/stepSize;
 let fs=floor(s);
 let terraced=(fs+smoothstep(.18,.82,s-fs))*stepSize;
 let sideLift=flank*min(34.,terraced);
 return longHill+sideLift;
}
fn surfaceSlope(x:f32,z:f32)->vec2f {
 let eps=.5;
 let dx=(surfaceAt(x+eps,z)-surfaceAt(x-eps,z))/(2.*eps);
 let dz=(surfaceAt(x,z+eps)-surfaceAt(x,z-eps))/(2.*eps);
 return vec2f(dx,dz);
}
fn cityTileShift(z0:f32,refZ:f32)->f32 {
 return floor((refZ+220.-z0)/TILE_Z+.5)*TILE_Z;
}
fn wrapMod(v:f32,span:f32)->f32 {
 return v-span*floor(v/span);
}
fn mirrorEye()->vec3f {
 let refY=surfaceAt(c.screen.z,c.screen.w);
 return select(c.eye.xyz,vec3f(c.eye.x,2.*refY-c.eye.y,c.eye.z),c.params.w==1.);
}
fn clearSky()->bool{return c.params.z==0. || c.params.z==2.;}
// Clear weather is lit late in the day from beyond the park, so cars, leaves
// and the swinger carry a warm edge. Overcast modes keep the high sun.
fn sunDir()->vec3f {
 if(c.params.z>=5.){return moonDir;}
 return normalize(select(vec3f(.38,1,-.66),vec3f(.46,.66,.6),clearSky()));
}
fn sunlight(p:vec3f)->vec3f {
 let refY=surfaceAt(c.screen.z,c.screen.w);
 if(c.params.z>=5.){
  // The moon stands 16 degrees up, so a tower's shadow runs 3.4 times its height.
  let q=p-vec3f(0.,refY,c.eye.z+50.);
  return vec3f((q.xz-moonDir.xz/moonDir.y*q.y)/vec2f(46.,100.),.9-(p.y-refY)/460.);
 }
 let q=p-vec3f(0.,refY,c.eye.z+42.);
 let d=sunDir();
 let reach=select(vec2f(62.,74.),vec2f(80.,104.),clearSky());
 return vec3f((q.xz-d.xz/d.y*q.y)/reach,.9-(p.y-refY)/350.);
}
fn project(p:vec3f)->vec4f {
 if(c.params.w==2.){return vec4f(sunlight(p),1);}
 var q=p-c.eye.xyz;
 if(c.params.w==1.){
  let refY=surfaceAt(c.screen.z,c.screen.w);
  q.y=2.*refY-p.y-c.eye.y;
 }
 let r=turn(q,-c.params.x);
 if(c.clock.y==3.){return vec4f(r.x,r.z,-r.y-.12,-r.y);}
 if(c.clock.y==2.){return vec4f(r.x,-r.z,r.y-.12,r.y);}
 if(c.clock.y>0.){return vec4f(r.xy,r.z-.12,r.z);}
 if(c.clock.z!=0.){
  let z=r.z*cos(c.clock.z)-r.y*sin(c.clock.z);
  let xy=vec2f(r.x,r.y*cos(c.clock.z)+r.z*sin(c.clock.z));
  let bank=xy*cos(c.clock.w)+vec2f(-xy.y,xy.x)*sin(c.clock.w);
  return vec4f(bank*c.params.y/vec2f(c.eye.w,1.),z-.12,z);
 }
 let z=r.z*.996-r.y*.089;
 return vec4f(r.x*c.params.y/c.eye.w,(r.y*.996+r.z*.089)*c.params.y,z-.12,z);
}
fn crown(x:f32)->f32{return max(0.,8.5-abs(x))*.02;}
@vertex fn box(@builtin(vertex_index) id:u32,@location(0) center:vec3f,@location(1) size:vec3f,@location(2) code:vec2u)->Hit {
 let q=vec3f(f32(id&1),f32((id>>1)&1),f32((id>>2)&1))-.5;
 let turned=(code.x>=25 && code.x<=27) || code.x==36 || code.x==37 || (code.x>=54 && code.x<=72);
 let a=select(0.,f32((code.y>>24)&31)*.2617994,turned);
 var b:Hit;
 b.size=size;
 b.local=select(select(q,q.yzx,id<16),q.zxy,id<8);
 b.normal=turn(select(select(vec3f(0,0,1),vec3f(0,1,0),id<16),vec3f(1,0,0),id<8)*sign(q.z),a);
 var shape=b.local*size;
 if(code.x==35){
  shape*=vec3f(1.,1.,1.)-.37*(b.local.y+.5)*vec3f(1.,0.,1.);
  shape.x+=b.local.y*size.x*.32;
 }else if(code.x==40){
  // Battered megastructure. The avenue face stays plumb so a pair frames a slit.
  let taper=1.-.46*(b.local.y+.5);
  shape.z*=taper;
  shape.x=(shape.x-sign(center.x)*size.x*.5)*taper+sign(center.x)*size.x*.5;
  shape.x-=sign(center.x)*size.x*(1.-taper);
 }
 if(code.x==60 || code.x==71){
  // Hipped roofs, tank caps and parasols share one tapered box.
  shape*=vec3f(1.,1.,1.)-.96*(b.local.y+.5)*vec3f(1.,0.,1.);
  let pitch=.48*max(size.x,size.z)/size.y;
  b.normal=normalize(b.normal+vec3f(0.,1./max(.3,1./pitch),0.)*(1.-abs(b.normal.y)));
 }
 if(code.x==82 && ((code.y>>4)&3u)!=3u){
  // Awning cloth falls from the wall to a short valance on its outer edge.
  let toward=(code.y>>24)&3u;
  let side=select(1.,-1.,(toward&1u)!=0u);
  let crossways=toward>1u;
  let deep=select(size.x,size.z,crossways);
  if(deep>.1){
   if(select(b.local.x,b.local.z,crossways)*side>0. && b.local.y>0.){shape.y=-.5*size.y+.27;}
   if(b.normal.y>.5){b.normal=normalize(vec3f(select(side,0.,crossways),deep/(size.y-.27),select(0.,side,crossways)));}
  }
 }
 let tileShift=cityTileShift(center.z,c.screen.w);
 let wCenter=vec3f(center.x,center.y,center.z+tileShift);
 let isGround=code.x==12u || code.x==13u || code.x==14u || code.x==64u || code.x==66u;
 b.world=wCenter+turn(shape,a);
 var baseH=0.;
 if(isGround){
  b.world.y+=surfaceAt(b.world.x,b.world.z);
  if(code.x==12u && code.y!=0u){
   b.world.y+=crown(b.world.x)-select(0.,.006,code.y==3u);
  }
  if(b.normal.y>.5){
   let sl=surfaceSlope(b.world.x,b.world.z);
   let camber=select(0.,sign(center.x)*.02,code.x==12u && code.y!=0u);
   b.normal=normalize(vec3f(-sl.x+camber,1.,-sl.y));
  }
 }else{
  baseH=surfaceAt(wCenter.x,wCenter.z);
  b.world.y+=baseH;
  // Extend building foundation plinths downward into sloped hillsides so buildings never float.
  let isBuilding=(center.y-size.y*.5<1.5) && size.y>1.4 &&
    code.x!=10u && code.x!=11u && code.x!=33u && code.x!=39u &&
    code.x!=80u && code.x!=81u && code.x!=82u;
  if(isBuilding && b.local.y< -.4){
   let cornerH=surfaceAt(b.world.x,b.world.z);
   b.world.y=min(b.world.y,cornerH-1.8);
  }
 }
 b.pos=project(b.world);
 // Clear overhead lantern strings and their thin wires from the foreground
 // corridor between the elevated swing camera and the hero silhouette.
 let isOverheadLantern=(code.x==82u && ((code.y>>4)&3u)==3u) || (code.x==34u && size.y<.06);
 let liftedCenterY=wCenter.y+baseH;
 if(isOverheadLantern && c.params.w==0. && center.y>5. && c.eye.y>baseH+2.4 &&
    abs(liftedCenterY-c.eye.y)<4.5 && wCenter.z>c.eye.z-1. && wCenter.z<c.eye.z+10.){
  b.pos=vec4f(2.,2.,2.,1.);
 }
 // Collapse faces that point away. Passes that discard would shade them anyway.
 let warped=isGround || code.x==35u || code.x==40u || code.x==60u || code.x==71u || code.x==82u;
 let eye=mirrorEye();
 if(!warped && c.params.w!=2. && dot(b.normal,b.world-eye)>0.){b.pos=vec4f(2.,2.,2.,1.);}
 // The signal gantries and lantern strings between the lens and a staged tower would cross its silhouette.
 let isGantry=(code.x==8u || code.x==23u || code.x==24u) && abs(center.y-5.6)<1.3 && abs(center.x)<10. &&
   abs(wCenter.z-round(wCenter.z/88.)*88.)<11.;
 if(collapseInfo.origin.w>.5 && (isGantry || isOverheadLantern) && wCenter.z>c.eye.z && wCenter.z<collapseInfo.origin.z){
  b.pos=vec4f(2.,2.,2.,1.);
 }
 // The collapse draws this lot itself, so clear whatever stood here in every pass.
 if(collapseInfo.origin.w>.5 && code.x!=12u && code.x!=13u){
  let cd=abs(wCenter.xz-collapseInfo.origin.xz);
  if(cd.x<collapseInfo.extents.x+2.6 && cd.y<collapseInfo.extents.z+2.6 &&
     liftedCenterY>collapseInfo.origin.y+.4 && liftedCenterY<collapseInfo.origin.y+collapseInfo.extents.y+18.){
   b.pos=vec4f(2.,2.,2.,1.);
  }
 }
 b.code=code;
 return b;
}
fn proportions(seed:u32)->vec4f {
 return fract(vec4f(f32(seed & 65535u))*vec4f(.618034,.414214,.732051,.236068))-.5;
}
@vertex fn car(@builtin(instance_index) instance:u32,@location(0) center:vec3f,@location(1) dims:vec3f,@location(2) code:vec2u,
 @location(3) local:vec3f,@location(4) normal:vec3f,@location(5) mat:f32)->Hit {
 var b:Hit;
 // Independent dimensions per car. Keep tires and wheel openings on their axles.
 let variation=proportions(code.y);
 let roof=max(local.y-.97,0.);
 let overhang=max(abs(local.z)-1.83,0.);
 let scale=vec3f(1.+variation.x*.092,1.+variation.y*.32*step(.97,local.y),
                  1.+variation.z*.55*step(1.83,abs(local.z)));
 var shape=local;
 shape.x*=scale.x-roof*variation.w*.16;
 shape.y+=roof*(scale.y-1.);
 shape.z+=sign(local.z)*overhang*(scale.z-1.)+roof*variation.w*.66;
 let isHero=c.atmo.w>.5 && instance==u32(c.atmo.w-.5);
 let morph=select(0.,c.attitude.z,isHero);
 if(isHero && u32(mat)==19u && morph>.001){
  shape.x*=1.-.18*morph;
  shape.y+=.22*morph;
 }
 let h0=surfaceAt(center.x,center.z);
 let sl=surfaceSlope(center.x,center.z);
 let upGround=normalize(vec3f(-sl.x,1.,-sl.y));
 let upBase=normalize(mix(upGround,vec3f(0.,1.,0.),morph));
 let fwdFlat=vec3f(sin(dims.x),0.,cos(dims.x));
 let rightBase=normalize(cross(upBase,fwdFlat));
 let fwdBase=cross(rightBase,upBase);
 var rightS=rightBase;
 var upS=upBase;
 var fwdS=fwdBase;
 if(isHero && (abs(c.attitude.x)>.0005 || abs(c.attitude.y)>.0005)){
  let cp=cos(c.attitude.x);
  let sp=sin(c.attitude.x);
  let cr=cos(c.attitude.y);
  let sr=sin(c.attitude.y);
  let fwdP=fwdBase*cp+upBase*sp;
  let upP=upBase*cp-fwdBase*sp;
  rightS=rightBase*cr+upP*sr;
  upS=upP*cr-rightBase*sr;
  fwdS=fwdP;
 }
 if(isHero){
  let pivot=vec3f(0.,.72,0.);
  let rel=shape-pivot;
  b.world=vec3f(center.x,h0+center.y+pivot.y,center.z)+rightS*rel.x+upS*rel.y+fwdS*rel.z;
 }else{
  b.world=vec3f(center.x,h0+center.y,center.z)+rightS*shape.x+upS*shape.y+fwdS*shape.z;
 }
 b.world.y+=crown(b.world.x)*(1.-morph);
 b.pos=project(b.world);
 // Inverse-transpose of the roof taper and fore/aft rake. Reflections
 // stay attached to the glass when a seed changes the roof silhouette.
 let nx=normal.x/(scale.x-roof*variation.w*.16);
 let nz=normal.z/scale.z;
 let shear=variation.w*step(.97,local.y)*(.66*nz-.16*local.x*nx);
 let ln=vec3f(nx,(normal.y-shear)/scale.y,nz);
 b.normal=normalize(rightS*ln.x+upS*ln.y+fwdS*ln.z);
 b.local=local;
 b.code=vec2u(u32(mat),code.y);
 b.vehicle=instance;
 b.motion=vec2f(dims.z,f32(code.x));
 return b;
}
// Trucks, buses, trains and spinners expand from a table of boxes and wheels.
struct Part { at:vec3f, material:f32, size:vec3f, extra:f32 }
@group(0) @binding(28) var<storage,read> parts:array<Part>;
@vertex fn hauler(@builtin(vertex_index) id:u32,@builtin(instance_index) instance:u32,
 @location(0) center:vec3f,@location(1) dims:vec3f,@location(2) code:vec2u)->Hit {
 let head=parts[code.x>>8].at;
 let boxes=u32(head.y)*36u;
 let round=id>=boxes;
 let slot=u32(head.x)+select(id/36u,u32(head.y)+(id-boxes)/144u,round);
 let part=parts[slot];
 var local:vec3f;
 var normal:vec3f;
 var shape:vec3f;
 if(round){
  let v=(id-boxes)%144u;
  let side=sign(part.at.x);
  let corner=array<vec2f,9>(vec2f(0.,-1.),vec2f(1.,-1.),vec2f(0.,1.),vec2f(0.,1.),vec2f(1.,-1.),vec2f(1.,1.),vec2f(0.,2.),vec2f(1.,2.),vec2f(.5,3.))[v%9u];
  let a=(f32(v/9u)+corner.x)*.3926991;
  let face=corner.y>=2.;
  let r=select(part.size.y,0.,corner.y==3.);
  local=vec3f(select(corner.y*side,side,face),vec2f(cos(a),sin(a))*r/part.size.y);
  shape=vec3f(local.x*part.size.x*.5,local.yz*part.size.y);
  normal=select(vec3f(0.,cos(a),sin(a)),vec3f(side,0.,0.),face);
 }else{
  let v=id%36u;
  let k=(v/6u)*4u+array<u32,6>(0,1,2,2,1,3)[v%6u];
  let q=vec3f(f32(k&1u),f32((k>>1u)&1u),f32((k>>2u)&1u))-.5;
  local=select(select(q,q.yzx,k<16u),q.zxy,k<8u);
  normal=select(select(vec3f(0,0,1),vec3f(0,1,0),k<16u),vec3f(1,0,0),k<8u)*sign(q.z);
  shape=local*part.size;
  // Only the nose leans. A negative rake sets the top of the glass back.
  let rake=select(part.extra,0.,part.material==6.)*step(0.,local.z);
  shape.z+=rake*(local.y+.5);
  if(rake!=0. && normal.z>.5){normal=normalize(vec3f(0.,-rake,part.size.y));}
 }
 var b:Hit;
 b.local=local;
 b.size=part.size;
 let placed=shape+part.at;
 if(center.y==0.){
  let h0=surfaceAt(center.x,center.z);
  let sl=surfaceSlope(center.x,center.z);
  let upS=normalize(vec3f(-sl.x,1.,-sl.y));
  let fwdFlat=vec3f(sin(dims.x),0.,cos(dims.x));
  let rightS=normalize(cross(upS,fwdFlat));
  let fwdS=cross(rightS,upS);
  b.world=vec3f(center.x,h0,center.z)+rightS*placed.x+upS*placed.y+fwdS*placed.z;
  b.world.y+=crown(b.world.x);
  b.normal=normalize(rightS*normal.x+upS*normal.y+fwdS*normal.z);
 }else{
  b.world=center+turn(placed,dims.x);
  b.normal=turn(normal,dims.x);
 }
 b.pos=project(b.world);
 b.code=vec2u(u32(part.material),select(code.y,bitcast<u32>(part.extra),part.material==6.));
 b.motion=vec2f(select(dims.x,dims.z,round),f32(code.x&1u));
 b.vehicle=instance;
 return b;
}
@fragment fn livery(b:Hit)->@location(0) vec4f {
 if(mirrored && b.world.y<surfaceAt(b.world.x,b.world.z)-.35){discard;}
 let m=b.code.x;
 let paint=swatch(0,(b.code.y>>19)&15u);
 let trim=swatch(1,(b.code.y>>19)&15u);
 let eye=mirrorEye();
 let ray=normalize(b.world-eye);
 var n=normalize(b.normal);
 let night=nightScene();
 var made:Finish;
 if(m==20u){
  let r=length(b.local.yz);
  let angle=atan2(b.local.y,b.local.z)+b.motion.x;
  let hub=step(r,.56)*step(.5,abs(b.local.x));
  let bolts=step(abs(r-.34),.05)*step(.55,cos(angle*8.));
  made.color=mix(vec3f(.028),vec3f(.34)*(.7+.3*cos(angle*4.)),hub)+bolts*.25-hub*step(r,.16)*.14;
  return tagged(relight(made,b.world,n),b.vehicle);
 }
 // Roll the light over each edge as a pressed panel would.
 let yaw=b.motion.x;
 var ln=turn(n,-yaw);
 let gap=.5*b.size-abs(b.local*b.size);
 let bevel=min(vec3f(.09),b.size*.3);
 let bend=(1.-smoothstep(vec3f(0.),bevel,gap))*sign(b.local)*(1.-step(vec3f(.5),abs(ln)));
 ln=normalize(ln+bend*.85);
 n=turn(ln,yaw);
 let flank=abs(ln.x)>.6;
 let end=abs(ln.z)>.6;
 let at=vec2f(select(-b.local.x*b.size.x*sign(ln.z),b.local.z*b.size.z*sign(ln.x),flank),b.local.y*b.size.y);
 let bounce=reflect(ray,n);
 let fresnel=.04+.96*pow(1.-saturate(abs(dot(ray,n))),5.);
 var sheen=0.;
 let env=reflectStreet(bounce,b.world,select(.2,.03,m==1u || m==5u),.004+2.*max(bend.x*bend.x,max(bend.y*bend.y,bend.z*bend.z)),m<2u || m==5u || m==8u);
 switch(m){
  case 0u:{made.color=paint;sheen=1.;}
  case 1u:{made.color=vec3f(.012,.018,.024);sheen=1.8;
   made.emit=vec3f(.1,.16,.17)*smoothstep(-.3,-.5,b.local.y)*select(0.,1.,night);}
  case 3u:{made.color=vec3f(.9);made.emit=headlamp(vec3f(2.3,2.25,2.05));}
  case 4u:{made.color=vec3f(.4,.02,.02);made.emit=vec3f(1.,.05,.025)*(.62+1.3*b.motion.y);}
  case 5u:{
   // A lit saloon: posts, grab rails and riders at two depths.
   let sight=vec2f(dot(ray,turn(vec3f(select(-sign(ln.z),0.,flank),0.,select(0.,sign(ln.x),flank)),yaw)),ray.y)/max(.3,abs(dot(ray,n)));
   let post=abs(fract(at.x/1.52)-.5)*1.52;
   let rim=min(gap.y,select(gap.x,post-.05,flank));
   made.color=mix(vec3f(.03,.034,.038),paint*.5,.3);
   sheen=1.5;
   if((flank || end) && rim>.05){
    let deep=at+sight*.9;
    let y=deep.y/b.size.y+.5;
    var room=mix(vec3f(.15,.1,.065),vec3f(.66,.5,.32),smoothstep(.1,1.,y));
    room+=vec3f(.8,.68,.48)*smoothstep(.05,.02,abs(y-.94));
    room=mix(room,vec3f(.3,.05,.06),step(y,.34)*step(.14,fract(deep.x/.78))*.8);
    room+=vec3f(.3,.26,.16)*step(abs(fract(deep.x/1.56)-.5),.012);
    for(var k=0;k<2;k++){
     let m2=at+sight*(.35+.7*f32(k));
     let seat=m2.x/.78+f32(k)*.37;
     let who=hash(vec2f(floor(seat),f32(b.vehicle)+f32(k)*7.));
     let u=(fract(seat)-.5)*.78+(who-.5)*.2;
     let top=(.18+.22*who)*b.size.y*.5;
     let drop=top-m2.y;
     let shoulders=.07+.14*smoothstep(.1,.24,drop)+.02*drop;
     if(who>.5 && (length(vec2f(u*1.15,drop))<.1 || (drop>.07 && abs(u)<shoulders))){
      room=mix(vec3f(.05,.04,.045)+.13*swatch(3,5u+u32(who*4.9)),room,.12);
     }
    }
    made.emit=room*(.55+.45*smoothstep(0.,.2,rim))*select(.5,1.05,night);
   }
  }
  case 6u:{
   let cell=signCell(b.code.y);
   let uv=at/b.size.xy+.5;
   let ink=textureSampleLevel(lettering,linearSampler,(cell.xy+vec2f(uv.x,1.-uv.y)*cell.zw)/vec2f(32.,64.),0.).rgb;
   let pitch=fract(at*vec2f(34.))-.5;
   made.color=vec3f(.02);
   made.emit=vec3f(1.6,.72,.16)*max(ink.r,ink.g*.7)*mix(1.,step(length(pitch),.42),1.-smoothstep(8.,22.,distance(b.world,eye)));
  }
  case 7u:{
   // Box sides carry a backlit sponsor panel between ribbed edges.
   let rib=abs(fract(at.x/.3)-.5);
   made.color=mix(vec3f(.46,.47,.46),paint,.72)*(.8+.2*smoothstep(.06,.2,rib));
   sheen=.5;
   let face=vec2f(select(b.size.x,b.size.z,flank),b.size.y);
   let board=min(face*.5-vec2f(.35,.25),vec2f(99.,(face.x*.5-.35)*.3));
   let inset=board-abs(at);
   if(flank && min(inset.x,inset.y)>0.){
    let cell=signCell(b.code.y);
    let unit=min(2.*board.x/cell.z,2.*board.y/cell.w)*.9;
    let place=vec2f(at.x,-at.y)/unit+.5*cell.zw;
    var ink=vec3f(0.);
    if(all(place>vec2f(.03)) && all(place<cell.zw-.03)){
     ink=textureSampleLevel(lettering,linearSampler,(cell.xy+place)/vec2f(32.,64.),clamp(log2(distance(b.world,eye)*.05),0.,5.)).rgb;
    }
    made.color=mix(mix(paint,trim,ink.g),swatch(2,(b.code.y>>23)&7u),ink.r);
    made.emit=made.color*select(0.,.85,night)*smoothstep(0.,.1,min(inset.x,inset.y));
   }else if(end && b.size.x>2.){
    made.color*=.55+.45*smoothstep(.01,.03,abs(at.x));
    made.color=mix(made.color,vec3f(.75,.12,.06),step(abs(at.y+face.y*.36),.07)*step(.5,fract(at.x*2.4)));
   }
  }
  case 8u:{made.color=vec3f(.3,.32,.33)*(.75+.25*step(.3,fract(at.y*9.)));sheen=2.;}
  case 9u:{made.color=vec3f(.6,.3,.05);made.emit=vec3f(1.5,.62,.1)*select(.3,1.,night);}
  case 10u:{let ink=swatch(2,(b.code.y>>23)&7u);made.color=ink*.3;made.emit=ink*1.5*select(.4,1.,night);}
  default:{made.color=vec3f(.036,.04,.044);sheen=.4;}
 }
 if(c.params.z==6. && m!=3u && m!=4u){
  // Liveries fade to enamel and sepia, so only the tail lamps are red.
  made.color=mix(vec3f(dot(made.color,vec3f(.3,.59,.11)))*vec3f(1.04,.98,.88),made.color,.22);
  made.emit=grade(made.emit);
 }
 made.color*=1.-min(.9,fresnel)*min(1.,sheen)*.6;
 made.emit+=env*(fresnel*1.1+.035)*sheen;
 return tagged(relight(made,b.world,n),b.vehicle);
}
// The shutter reads the vehicle from alpha and leaves anything airborne as scenery.
fn tagged(color:vec4f,vehicle:u32)->vec4f {
 if(c.clock.y<0. && vehicle<arrayLength(&traffic)){return vec4f(color.rgb,f32(vehicle+1u)/255.);}
 return color;
}
fn nightScene()->bool{
 // The wet probe camera records the avenue at night without moving traffic.
 return c.params.z>=5. || c.params.z==3. || (c.clock.y>0. && c.params.z==1.);
}
fn atmosphere(rgb:vec3f,p:vec3f,falloff:f32)->vec3f {
 if(clearSky()){return aerial(rgb,p);}
 let fog=c.params.z==4.;
 let rain=c.params.z==1.;
 let haze=select(select(vec3f(.76,.78,.79),vec3f(.52,.603,.67),rain),vec3f(.74,.787,.81),fog);
 let density=select(select(falloff,.011,rain),.033*exp(-.034*max(p.y,0.)),fog);
 return mix(rgb*select(1.,.72,rain),haze,1.-exp(-density*distance(p,c.eye.xyz)));
}
fn skyColor(h:f32)->vec3f{
 if(c.params.z==5.){return mix(vec3f(.47,.36,.25),vec3f(.082,.106,.12),smoothstep(0.,.46,h));}
 if(c.params.z==6.){return mix(vec3f(.105,.1,.098),vec3f(.017,.022,.029),smoothstep(0.,.5,h));}
 if(c.params.z==4.){return vec3f(.74,.787,.81);}
 if(c.params.z==1. && !nightScene()){return mix(vec3f(.52,.603,.67),vec3f(.19,.26,.33),smoothstep(0.,.6,h));}
 if(nightScene()){
  return mix(vec3f(.29,.33,.41),vec3f(.043,.085,.166),smoothstep(0.,.63,h));
 }
 return mix(vec3f(.84,.72,.56),vec3f(.25,.37,.53),smoothstep(0.,.62,h));
}
@vertex fn sky(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
 return vec4f(f32((i<<1)&2)*2.-1.,f32(i&2)*2.-1.,1,1);
}
fn swell(p:vec2f)->f32 {
 let i=floor(p);
 let f=fract(p);
 let u=f*f*(3.-2.*f);
 return mix(mix(hash(i),hash(i+vec2f(1.,0.)),u.x),mix(hash(i+vec2f(0.,1.)),hash(i+1.),u.x),u.y);
}
fn billow(p:vec2f)->f32 {
 var sum=0.;
 var weight=.5;
 var q=p;
 for(var i=0;i<5;i++){
  sum+=weight*swell(q);
  q=vec2f(1.6*q.x+1.2*q.y,1.6*q.y-1.2*q.x)+7.3;
  weight*=.5;
 }
 return sum;
}
// The moon stands over the end of the avenue, a degree off the street's axis.
const moonDir=vec3f(.02,.2815,.9594);
// Its true half-angle in radians. Cloud and rain make it look larger.
const moonRadius=.00465;
fn moonlight()->vec3f {
 return select(vec3f(.6,.76,1.),vec3f(.9,.9,.86),c.params.z==6.)*1.15;
}
// How much of the moon reaches a point, from the street's shadow map.
fn moonVisible(p:vec3f)->f32 {
 let light=sunlight(p);
 if(any(abs(light.xy)>vec2f(.98))){return 1.;}
 let at=light.xy*vec2f(.5,-.5)+.5;
 var sum=0.;
 for(var i=0;i<4;i++){
  let tap=(vec2f(f32(i&1),f32(i>>1))-.5)*vec2f(2.4,1.6);
  sum+=textureSampleCompareLevel(depthMap,compare,at+tap/2048.,light.z-.0003);
 }
 return sum*.25;
}
// One-tap visibility of the key light, for volumes and small debris.
fn keyReaches(p:vec3f)->f32 {
 let light=sunlight(p);
 if(any(abs(light.xy)>vec2f(.98))){return 1.;}
 return textureSampleCompareLevel(depthMap,compare,light.xy*vec2f(.5,-.5)+.5,light.z-.0006);
}
// Droplets scatter moonlight forward in a tight glow over a wide, faint one.
fn aureole(apart:f32)->f32 {
 return .85*exp(-apart*62.)+.24*exp(-apart*15.)+.06*exp(-apart*4.);
}
fn moonlitSky(dir:vec3f,base:vec3f,pixel:f32)->vec3f {
 let apart=length(dir-moonDir);
 // Warping one deck by another tears the cloud instead of dotting it.
 let plane=dir.xz/(max(0.,dir.y)+.16);
 let drift=vec2f(c.clock.x*.011,c.clock.x*.004);
 let warp=vec2f(swell(plane*4.1+drift*3.),swell(plane*4.1+11.-drift*2.))-.5;
 let deck=billow(plane*vec2f(3.1,4.6)+warp*1.7+drift*2.);
 let shred=billow(plane*vec2f(9.,15.)+warp*3.4+drift*5.+23.);
 let thick=smoothstep(.34,.64,deck*.7+shred*.3);
 // Rain hangs below the deck in slanted curtains that thicken toward the street.
 let lean=dir.x-.1*dir.y;
 let curtain=swell(vec2f(lean*19.+c.clock.x*.05,dir.y*1.6-c.clock.x*.12))*.6+swell(vec2f(lean*47.,dir.y*2.3-c.clock.x*.21))*.4;
 let rain=(.35+.8*curtain)*exp(-max(0.,dir.y)*3.2);
 let depth=.3+2.3*thick*thick+rain;
 // Haze closes over the deck near the rooftops.
 var air=base*mix(.95,.5+.85*thick,smoothstep(.04,.24,dir.y));
 // Thin cloud glows most. Thick cloud keeps the light for its edges.
 let veil=depth*exp(-.62*depth)*1.15;
 // Small drops bend red light further, so the glow warms as it spreads.
 let tint=mix(vec3f(1.),vec3f(1.12,.93,.74),smoothstep(.015,.07,apart)*(1.-smoothstep(.1,.3,apart)));
 air+=moonlight()*tint*aureole(apart)*(.1+veil*(.45+.9*thick))*1.25;
 let disc=1.-smoothstep(moonRadius-pixel*.5,moonRadius+pixel*.5,apart);
 return air+moonlight()*18.*exp(-depth)*disc;
}
fn sprawl(p:vec3f,footprint:f32)->vec3f {
 let block=p.xz/vec2f(54.,61.);
 let street=abs(fract(block+.5)-.5)*vec2f(54.,61.);
 let soft=max(1.,footprint*.7);
 let road=1.-smoothstep(7.-soft,7.+soft,min(street.x,street.y));
 let cell=floor(p.xz/7.);
 let lit=step(.86,hash(cell))*(1.-smoothstep(3.,14.,footprint));
 let roof=hash(floor(block)+17.);
 let night=c.params.z>=5. || c.params.z==3.;
 var base=select(vec3f(.17,.165,.15),vec3f(.014,.019,.027),night)*(.6+.8*roof);
 base=mix(base,select(vec3f(.09,.09,.095),vec3f(.028,.024,.022),night),road);
 // Far windows average into a glow before they can shimmer.
 let glow=select(vec3f(0.),vec3f(1.,.55,.23),night)*(lit*.5*(1.-road)+road*.045+.012*smoothstep(3.,14.,footprint));
 return aerial(base+glow,p);
}
@fragment fn horizon(@builtin(position) p:vec4f)->@location(0) vec4f{
 let ndc=1.-2.*p.xy/c.screen.xy;
 if(clearSky() || c.params.z>=5.){
  // The wet mirror renders at half the size reported in the camera.
  let uv=p.xy*select(1.,2.,c.params.w==1.)/c.screen.xy;
  let dir=pixelRay(vec2f(2.*uv.x-1.,1.-2.*uv.y));
  var air=airlight(dir);
  let spread=length(vec2f(length(dpdx(dir)),length(dpdy(dir))));
  if(c.params.z>=5.){
   let high=smoothstep(42.,98.,c.eye.y);
   let clear=air+moonlight()*18.*(1.-smoothstep(moonRadius-spread*.35,moonRadius+spread*.35,length(dir-moonDir)));
   air=mix(moonlitSky(dir,air,spread*.7),clear,high);
  }
  let open=vec4f(develop(air,dir),1.);
  // From the drop the packed city ends inside the view. Carry its streets on to the haze.
  let high=smoothstep(30.,70.,c.eye.y)*f32(c.clock.y<=0. && c.params.w==0.);
  if(high<=0. || dir.y>-.015){return open;}
  let range=(c.eye.y+3.4)/-dir.y;
  return vec4f(mix(open.rgb,sprawl(c.eye.xyz+dir*range,range*spread/-dir.y),high*smoothstep(.015,.07,-dir.y)),1.);
 }
 var height=.46-p.y/c.screen.y;
 if(c.clock.y>0.){
  let cy=select(select(ndc.y,1.,c.clock.y==2.),-1.,c.clock.y==3.);
  height=cy/length(vec3f(ndc,1.));
 }
 return vec4f(skyColor(height),1);
}
// Decode the interpolated street probe into sharp and satin reflections.
// Weights are row-major, packed in groups of four by reflections.py.
fn lacquer(r:vec3f,p:vec3f,rough:f32)->vec3f {
 let groundY=surfaceAt(p.x,p.z);
 let dir=r+vec3f(p.x,p.y-groundY-1.4,0.)/22.;
 let slope=dir.y/max(.001,length(dir.xz));
 let zFrac=wrapMod(p.z+472.,192.)/192.;
 let uvw=vec3f(atan2(dir.x,dir.z)/6.2831853,(atan(slope)+.42)/1.9907963,(zFrac*23.+.5)/24.);
 let latent=textureSampleLevel(probes,wrap,uvw,0.);
 var h:array<vec4f,3>;
 for(var i=0u;i<3;i++){
  let j=4*i;
  h[i]=max(vec4f(0.),weights[12+i]+vec4f(dot(weights[j],latent),dot(weights[j+1],latent),
                   dot(weights[j+2],latent),dot(weights[j+3],latent)));
 }
 var rgb:vec3f;
 for(var i=0u;i<3;i++){
  let j=15+3*i;
  let bias=mix(weights[33][i],weights[33+(i+3)/4][(i+3)%4],rough);
  rgb[i]=bias+dot(h[0],mix(weights[j],weights[j+9],rough))+
    dot(h[1],mix(weights[j+1],weights[j+10],rough))+dot(h[2],mix(weights[j+2],weights[j+11],rough));
 }
 let street=mix(vec3f(.105,.116,.13),saturate(rgb),smoothstep(-.68,-.36,slope));
 return street*select(1.,.78,c.params.z==1.);
}
// Lit signs and shopfronts in 4 m bins down each side of the street. See cards.js.
struct Card { at:vec3f, code:u32, half:vec3f, kind:u32 }
struct Cards { top:vec4f, bins:array<vec2u,192>, list:array<Card> }
@group(0) @binding(34) var<storage,read> cards:Cards;
// The same lettering, paints and lamps as `placard`, without its weathering.
fn signLight(code:u32,q:vec2f,size:vec2f,foot:f32)->vec3f {
 let cell=signCell(code);
 let field=swatch(0,(code>>19)&15u);
 let second=swatch(1,(code>>19)&15u);
 let ink=swatch(2,(code>>23)&7u);
 let finish=(code>>26)&15u;
 let unit=min(size.x/cell.z,size.y/cell.w);
 let at=clamp(q/unit+.5*cell.zw,vec2f(.03),cell.zw-.03);
 let mask=textureSampleLevel(lettering,linearSampler,(cell.xy+at)/vec2f(32.,64.),clamp(log2(foot*64./unit),0.,5.)).rgb;
 let paint=mix(mix(field,second,mask.g),ink,mask.r);
 let edge=.5*size-abs(q);
 let rim=min(edge.x,edge.y);
 let trim=min(.09,.07*min(size.x,size.y));
 let border=1.-smoothstep(trim*.5,trim*.5+max(trim,foot),abs(rim-trim));
 var light=paint*.14;
 if(c.params.z==6. && ((code>>30)&1u)==1u){return grade(light);}
 switch(finish){
  case 0u:{light+=paint*vec3f(.6,.46,.3);}
  case 1u:{light=mix(field*.92+.02,ink*1.25,mask.r)+second*mask.g*.8;}
  case 2u:{light+=vec3f(1.,.74,.42)*(mask.b*.62+max(mask.r,mask.g*.8)*.5);}
  case 3u:{light=ink*(mask.r*1.15+mask.b*.95)+second*(mask.g*.95+border*.8)+vec3f(1.,.94,.86)*mask.r*.42;}
  case 4u:{light=mix(ink*mask.r*1.1+second*mask.g*.9+vec3f(1.,.66,.32)*mask.b*.5+field*.16,paint,step(.45,dot(field,vec3f(.33))))+vec3f(1.5,1.06,.6)*border*.6;}
  case 6u:{light=paint;}
  case 7u:{light+=ink*mask.r*.95+vec3f(.95,.9,.8)*mask.g*.5;}
  default:{}
 }
 return grade(light);
}
// A shop reduced to what paint can hold: bulkhead, glass, door, shelves and lamps.
fn shopfrontLight(code:u32,q:vec2f,size:vec2f,foot:f32)->vec3f {
 var trade=(code>>24)&31u;
 if(trade==0u){trade=max(1u,(code>>3)%12u);}
 var lamp=vec3f(1.,.72,.43);
 if(trade==6u || trade==7u || trade==14u || trade==15u){lamp=vec3f(.95,.9,.78);}
 if(trade==5u){lamp=vec3f(.74,.9,.9);}
 let at=q*vec2f(1.,-1.)+.5*size;
 let u=at.x/size.x;
 let soft=max(.02,foot);
 let door=1.-smoothstep(size.x/6.-soft,size.x/6.+soft,abs(q.x));
 let sill=mix(.46,.24,door);
 let glass=smoothstep(sill-soft,sill+soft,at.y)*(1.-.8*smoothstep(.035+soft,.035,abs(at.y-2.34)))*(1.-.7*smoothstep(.05+soft,.05,abs(abs(q.x)-size.x/6.)));
 // Goods blur into their shelf once the cell is smaller than the footprint.
 let shelf=vec2f(at.x/.34,at.y/.42);
 let item=vec2u(floor(shelf)+64.);
 let goods=mix(swatch(3,(item.x*7u+item.y*5u+code)%14u),vec3f(.5,.4,.31),smoothstep(.12,.5,foot));
 let stock=(1.-door)*(1.-smoothstep(1.5,2.1,at.y));
 var room=mix(vec3f(.62,.55,.46),goods,.75*stock)*(.5+.55*smoothstep(.3,2.3,at.y));
 let bulb=vec2f((fract(u*4.)-.5)*size.x*.25,at.y-2.62);
 room+=1.7*exp(-dot(bulb,bulb)/(.016+foot*foot));
 let open=select(1.,.05,c.params.z==6. && ((code>>29)&1u)==1u);
 return grade(mix(swatch(4,trade)*.22,room*lamp*open,glass));
}
// The nearest card along a reflected ray, with its coverage in alpha. The march
// starts at the kerb and crosses at most twelve bins before the wall ends it.
fn streetCard(dir:vec3f,p:vec3f,rough:f32,spread:f32)->vec4f {
 let side=sign(dir.x);
 let enter=max(0.,(8.9*side-p.x)/dir.x);
 let leave=min(90.,(17.2*side-p.x)/dir.x);
 if(leave<=enter){return vec4f(0.);}
 let groundY=surfaceAt(p.x,p.z);
 var o=vec3f(p.x,p.y-groundY,wrapMod(p.z+520.,384.)-520.);
 var d=select(dir,vec3f(1e-5),abs(dir)<vec3f(1e-5));
 // A ray that meets the road first carries on from its mirror image.
 if(d.y<0. && o.y+d.y*enter<0.){o.y=-o.y;d.y=-d.y;}
 if(o.y+d.y*enter>cards.top.x){return vec4f(0.);}
 let inv=1./d;
 let ahead=d.z>0.;
 let first=select(0,96,side>0.);
 var bin=i32(floor((o.z+d.z*enter+520.)*.25));
 var nearest=leave;
 var found=0u;
 var hit=false;
 for(var i=0;i<12;i++){
  if(bin<0 || bin>95){break;}
  let span=cards.bins[first+bin];
  for(var j=span.x;j<span.x+span.y;j++){
   let middle=(cards.list[j].at-o)*inv;
   let reach=abs(cards.list[j].half*inv);
   let near=middle-reach;
   let far=middle+reach;
   let t=max(near.x,max(near.y,near.z));
   if(t>.02 && t<nearest && t<min(far.x,min(far.y,far.z))){nearest=t;found=j;hit=true;}
  }
  let exit=(4.*f32(bin+select(0,1,ahead))-520.-o.z)*inv.z;
  if(nearest<=exit){break;}
  bin+=select(-1,1,ahead);
 }
 if(!hit){return vec4f(0.);}
 let card=cards.list[found];
 let local=o+d*nearest-card.at;
 let face=(card.at-o)*inv-abs(card.half*inv);
 let sideways=face.x>=max(face.y,face.z);
 let flat_=face.y>max(face.x,face.z);
 let size=2.*vec2f(select(card.half.x,card.half.z,sideways),card.half.y);
 let q=vec2f(select(local.x*sign(d.z),-local.z*side,sideways),-local.y);
 // A sign smaller than the footprint fills only part of it.
 let blur=nearest*(min(spread,2.)+rough*.13)+.004;
 let share=min(1.,size.x/blur)*min(1.,size.y/blur);
 let foot=min(blur,.4*min(size.x,size.y));
 let inset=.5*size-abs(q);
 let cover=select(saturate(inset.x/foot)*saturate(inset.y/foot),1.,flat_);
 let wide=sideways==(card.half.z>card.half.x);
 var light=vec3f(0.);
 if(card.kind==33u){light=districtLight(card.code)*1.3;}
 else if(card.kind==81u){
  let unlit=((card.code>>7)&3u)==2u || (c.params.z==6. && ((card.code>>30)&1u)==1u);
  light=grade(swatch(2,(card.code>>4)&7u)*select(1.15,.1,unlit));
 }else if(wide && !flat_){
  if(card.kind==10u){light=shopfrontLight(card.code,q,size,foot);}
  else{light=signLight(card.code,q,size,foot);}
  light*=select(1.25,1.04,c.params.z==6.);
 }else{return vec4f(0.);}
 // Direct view clips a lit sign to white. The coat reflects what it really emits.
 if(card.kind!=10u){light*=1.+dot(light,vec3f(.3,.59,.11));}
 return vec4f(light*exp(-nearest*.011),cover*share);
}
// What clear coat sees on the avenue. The probe carries the towers and sky, and
// every lit sign and shopfront is intersected where it hangs, so its edges stay
// sharp and slide along the body. Rays aimed down land in the wet road.
fn reflectStreet(dir:vec3f,p:vec3f,rough:f32,spread:f32,glossy:bool)->vec3f {
 let down=smoothstep(.015,-.05,dir.y);
 var env=lacquer(vec3f(dir.x,abs(dir.y),dir.z),p,rough);
 // A puddle's image of a car is too coarse to show the signs on its paint.
 if(glossy && !mirrored && nightScene() && abs(dir.x)>.02){
  let card=streetCard(dir,p,rough,spread);
  env=mix(env,card.rgb,card.a);
 }
 return env*mix(1.,.34,down)+vec3f(.01,.012,.014)*down;
}
// Halogen in Noir, xenon everywhere else.
fn headlamp(cold:vec3f)->vec3f {
 return select(cold,vec3f(1.,.66,.4)*min(1.1,max(cold.r,cold.b)),c.params.z==6.);
}
fn paintColor(seed:u32)->vec3f {
 let palette=array<vec3f,10>(
  vec3f(.81,.86,.88),vec3f(.076,.145,.225),vec3f(.064,.075,.092),
  vec3f(.55,.048,.041),vec3f(.165,.334,.323),vec3f(.69,.72,.75),
  vec3f(.385,.413,.44),vec3f(.26,.062,.084),vec3f(.82,.786,.69),vec3f(.12,.191,.246));
 return select(palette[seed%10]*(.84+.28*fract(f32(seed%701)*.314)),vec3f(1.,.36,.029),seed==777);
}
// Clip the reflected ray to the body and a tapered, raked glasshouse.
// The interval length gives a soft edge at grazing hits.
fn slab(origin:f32,dir:f32,lo:f32,hi:f32)->vec2f {
 let t=(vec2f(lo,hi)-origin)/select(dir,1e-6,abs(dir)<1e-6);
 return vec2f(min(t.x,t.y),max(t.x,t.y));
}
fn clipRange(a:vec2f,b:vec2f)->vec2f {
 return vec2f(max(a.x,b.x),min(a.y,b.y));
}
fn vehicleLight(b:Hit,d:vec3f,background:vec3f,rough:f32)->vec3f {
 let span=traffic[b.vehicle].info.zw;
 var nearest=13.;
 var result=background;
 for(var i=span.x;i<span.y;i++){
  let car=traffic[neighbors[i]];
  let delta=b.world.xz-car.pose.xy;
  let along=-dot(delta,d.xz);
  let heavy=car.cabin.x==0.;
  let span=max(2.7,car.body.y+.4);
  if(along< -span || abs(delta.x*d.z-delta.y*d.x)>span){continue;}
  let axis=car.pose.zw;
  let across=axis*vec2f(1,-1);
  let o=vec3f(dot(delta,across),b.world.y-surfaceAt(car.pose.x,car.pose.y),dot(delta,axis.yx));
  let v=vec3f(dot(d.xz,across),d.y,dot(d.xz,axis.yx));
  let seed=car.info.x;
  let vary=proportions(seed);
  let w=car.body.x*(1.+select(vary.x*.092,0.,heavy));
  let belt=car.body.w;
  let roof=select(car.cabin.x+vary.y*.32*(car.cabin.x-.97),belt+.05,heavy);
  let ends=car.body.yz+select((car.body.yz-1.83)*vary.z*.55,vec2f(0.),heavy);
  let width=slab(o.x,v.x,-w,w);
  let body=clipRange(clipRange(width,slab(o.z,v.z,-ends.y,ends.x)),slab(o.y,v.y,.16,belt));
  var hit=vec2f(nearest,nearest);
  if(body.x>0. && body.x<body.y){hit=body;}
  let rake=(car.cabin.zw+vary.w*.66*(roof-.97)-vec2f(car.cabin.y,1.24))/(roof-belt);
  let top=clipRange(slab(o.y,v.y,belt,roof),slab(o.x,v.x,-w*.83,w*.83));
  let back=slab(o.z-rake.x*(o.y-belt),v.z-rake.x*v.y,car.cabin.y,20.);
  let front=slab(o.z-rake.y*(o.y-belt),v.z-rake.y*v.y,-20.,1.24);
  let cabin=clipRange(top,clipRange(back,front));
  if(!heavy && cabin.x>0. && cabin.x<cabin.y && cabin.x<hit.x){hit=cabin;}
  if(hit.x>=nearest){continue;}
  nearest=hit.x;
  let p=o+v*nearest;
  let coat=select(paintColor(seed),swatch(0,(seed>>19)&15u),heavy);
  let paint=mix(vec3f(dot(coat,vec3f(.3,.59,.11))),coat,select(1.,.25,c.params.z==6. && seed!=777u));
  var color=paint*(.58+.49*smoothstep(.2,belt,p.y))+.055;
  color+=.13*exp(-abs(p.y-belt+.07)*34.);
  if(p.y>roof-.05){color=mix(color,background,.32);}
  if(heavy){
   if(belt<3.15 && p.y>1.2 && p.y<2.5){color=vec3f(.95,.76,.5)*step(.12,fract(p.z/1.5));}
  }else if(p.y>belt+.015 && p.y<roof-.05 && abs(p.z+.15)>.047){
   color=vec3f(.025,.047,.084)+background*(.14+.25*smoothstep(belt,roof,p.y));
  }else if(abs(p.x)>.92*w){
   let radius=length(vec2f(abs(p.z)-1.43,p.y-.344));
   if(radius<.36){color=vec3f(select(.028,.36,radius<.22));}
  }else if(abs(p.x)>.36 && abs(p.y-belt+.18)<.062 && abs(p.z)>1.9){
   color=select(vec3f(1.,.035,.012)*select(.55,1.,car.info.y!=0),headlamp(vec3f(.92,.97,1.)),p.z>0.);
  }
  let fade=(1.-smoothstep(9.,13.,nearest))*smoothstep(0.,.045+rough*.21,hit.y-hit.x);
  result=mix(background,color,fade*(1.-.32*rough));
 }
 return result;
}
// Specular AA GGX NDF with Kaplanyan/Toksvig curvature variance.
fn ggxAA(ndh:f32,r:f32,kappa:f32)->f32 {
 let r2=min(r*r+.0047+kappa*.45,1.);
 let a=r2*r2;
 let d=ndh*ndh*(a-1.)+1.;
 return a/(3.14159265*d*d+1e-5);
}
// Analytical overhead streetlamp / light-strip capsule reflection (High Pass rmLamp style).
fn lampRibbon(p:vec3f,R:vec3f,a:vec3f,b:vec3f,radius:f32,rough:f32)->f32 {
 let l0=a-p;
 let ld=b-a;
 let rDotLd=dot(R,ld);
 let denom=max(1e-4,dot(ld,ld)-rDotLd*rDotLd);
 let t=saturate((dot(R,l0)*rDotLd-dot(l0,ld))/denom);
 let q=l0+ld*t;
 let proj=dot(q,R);
 if(proj<=.05){return 0.;}
 let dist=length(q);
 let perp=length(q-R*proj);
 let ang=perp/max(.25,dist);
 let eff=clamp(rough+radius/max(.5,dist),.018,.85);
 let x=ang/eff;
 let core=exp(-x*x*2.4);
 let halo=exp(-x*x*.32)*.26;
 let atten=52./(32.+dist*dist);
 return (core+halo)*atten*(radius/max(.08,eff*dist*.45+.12));
}
// Mip-locked 0.6 mm metallic flake micro-normal; fades cleanly before Nyquist.
fn metallicFlake(localPos:vec3f,n:vec3f,foot:f32)->vec4f {
 let vis=1.-smoothstep(.00022,.00095,foot);
 if(vis<=.001){return vec4f(n,0.);}
 let cell=floor(localPos/.0006);
 let h1=hash(cell.xz+cell.y*17.3)-.5;
 let h2=hash(cell.zy*1.31+cell.x*23.7)-.5;
 let h3=hash(cell.xy*1.73+cell.z*31.1)-.5;
 return vec4f(normalize(n+vec3f(h1,h2,h3)*(.24*vis)),vis);
}
// Jittered rain beads / micro-droplet normal perturbation on hood, roof, and glass.
fn rainBeadNormal(localPos:vec3f,n:vec3f,time:f32,foot:f32)->vec4f {
 let fade=(1.-smoothstep(.005,.024,foot))*smoothstep(.24,.58,n.y);
 if(fade<=.001){return vec4f(n,0.);}
 let uv=localPos.xz*vec2f(22.,18.)+vec2f(0.,time*.18);
 let cell=floor(uv);
 let f=fract(uv)-.5;
 let jitter=(vec2f(hash(cell+11.3),hash(cell+29.7))-.5)*.58;
 let d=f-jitter;
 let rad=.14+.13*hash(cell+53.1);
 let r2=dot(d,d)/(rad*rad);
 if(r2>=1.){return vec4f(n,0.);}
 let h=sqrt(max(0.,1.-r2));
 let mask=(1.-smoothstep(.65,1.,sqrt(r2)))*fade;
 let pert=vec3f(d.x/rad,0.,d.y/rad)*(.34*h*mask);
 return vec4f(normalize(n+pert),mask);
}
fn autoPaint(b:Hit,ray:vec3f,n:vec3f,sun:f32,night:bool,spread:f32,localFoot:f32,normalVar:f32)->vec4f{
 let m=b.code.x;
 let x=abs(b.local.x);
 let y=b.local.y;
 let z=b.local.z;
 let seed=b.code.y;
 let paint=paintColor(seed);
 let wheel=vec2f(abs(z)-1.43,y-.344);
 let r=length(wheel);
 if(cutout && (m==100 || m==102) && x>.54 && r<.389){discard;}
 let pane=m==101 || m==109;
 let wetWeather=c.params.z==1. || c.params.z==2. || c.params.z==3. || c.params.z>=5.;
 var coatN=n;
 var beadMask=0.;
 if(wetWeather && (m==100 || m==101)){
  let bead=rainBeadNormal(b.local,n,c.clock.x,localFoot);
  coatN=bead.xyz;
  beadMask=bead.w;
 }
 let eyeDir=reflect(ray,coatN);
 let sideGlass=smoothstep(.69,.78,x);
 let axis=traffic[b.vehicle].pose.zw;
 let bow=vec2f(b.local.x*.28*(1.-sideGlass),z*.23*sideGlass);
 let offset=vec2f(axis.x,-axis.y)*bow.x+axis.yx*bow.y;
 let curve=eyeDir+vec3f(offset.x,(y-1.2)*.54-.09*sideGlass,offset.y);
 let sampleDir=select(eyeDir,normalize(vec3f(curve.x,curve.y*.60,curve.z)),pane);
 let coatRough=select(mix(.045,.022,beadMask),.018,pane || m==103);
 let heroBlend=select(0.,1.-smoothstep(1.8,15.,length(b.world.xz-c.screen.zw)),!mirrored && c.clock.y<=0.);
 var env=reflectStreet(sampleDir,b.world,coatRough,spread,m==100 || pane || m==103);
 if(heroBlend>.001 && (m==100 || pane || m==103 || m==19 || m==102 || m==107 || m==110)){
  let coatMip=clamp(coatRough*12.+spread*1.4+sqrt(normalVar)*1.2,0.,4.5);
  let probeEnv=textureSampleLevel(carProbe,cubeSampler,sampleDir,coatMip).rgb;
  env=mix(env,probeEnv,heroBlend);
 }
 if(m==100 || pane || m==103){
  env=vehicleLight(b,sampleDir,env,coatRough);
 }
 let nv=saturate(abs(dot(coatN,-ray)));
 let f=pow(1.-nv,3.);
 let halfVec=normalize(sunDir()-ray);
 let ndh=saturate(dot(coatN,halfVec));
 let keyTint=select(vec3f(1.),moonlight()*5.,c.params.z>=5.);
 let coatSpec=ggxAA(ndh,coatRough,normalVar)*keyTint*sun;
 let coat=.23+.74*f;
 let gloss=env*coat*select(1.,1.45,night)+coatSpec*.09;
 let shade=select(.69+.27*n.y+.4*sun,.47+.24*n.y+.72*sun,clearSky());
 // Coarse-mip (6.5) local bounce from live cubemap probe onto car doors & fenders.
 var ambientLight=vec3f(shade*select(1.,.48,night));
 if(heroBlend>.001){
  let localBounce=textureSampleLevel(carProbe,cubeSampler,n,6.5).rgb*3.14159265;
  ambientLight=mix(ambientLight,localBounce,.65*heroBlend);
 }
 var rgb=paint*ambientLight*(.91-.41*f)+gloss;
 if(m==100){
  // Dual-lobe clearcoat (rough = 0.045 topcoat over 0.42-0.74 metallic base),
  // angle-dependent paint flop, and mip-locked 0.6 mm metallic flakes.
  let coatFresnel=.04+.96*pow(1.-nv,5.);
  let flop=mix(.70,1.10,nv*nv);
  let baseRough=mix(.42,.74,fract(f32(seed%173u)*.618034));
  let metal=select(.68,.28,seed%3u==0u);
  let flakeInfo=metallicFlake(b.local,n,localFoot);
  let flakeN=flakeInfo.xyz;
  let flakeVis=flakeInfo.w;
  let baseDir=reflect(ray,flakeN);
  var broad=lacquer(normalize(baseDir+n*.35),b.world,baseRough);
  if(heroBlend>.001){
   let baseMip=clamp(baseRough*6.5+sqrt(normalVar)*.8,2.4,5.8);
   broad=mix(broad,textureSampleLevel(carProbe,cubeSampler,baseDir,baseMip).rgb,heroBlend);
  }
  let baseSpec=ggxAA(saturate(dot(flakeN,halfVec)),baseRough,normalVar);
  let flakeSparkle=mix(1.,.82+.55*pow(saturate(dot(flakeN,halfVec)),24.),flakeVis);
  let pigment=paint*flop*(ambientLight*(1.-metal)+broad*metal*1.85*flakeSparkle+keyTint*sun*baseSpec*metal*.18);
  rgb=pigment*(1.-coatFresnel)+env*(coatFresnel*1.42+.075)+coatSpec*(coatFresnel*.18+.025);
 }
 let isHeroCar=c.atmo.w>.5 && b.vehicle==u32(c.atmo.w-.5);
 if(m==19){
  let angle=atan2(wheel.y,wheel.x)+sign(z)*b.motion.x;
  let spokes=5.+f32(seed%3);
  let cut=abs(fract(angle*spokes/6.283+.28*r)-.5);
  let split=abs(cut-.09)<.066;
  let rim=r>.201 || r<.051 || split;
  let metal=vec3f(.54,.56,.58)+env*.4+cos(angle*spokes)*.14;
  rgb=select(vec3f(.074,.083,.09),metal,rim);
  if(r>.224){rgb=vec3f(.033+.043*smoothstep(.289,.337,r)+.024*n.y);}
  if(r<.033){rgb=vec3f(.11);}
  if(r>.06 && r<.18 && !rim){rgb+=.075+.04*sin(r*420.);}
  if(r>.22 && r<.234){rgb=vec3f(.68); }
  if(c.params.z==6. && r<.234){rgb*=.48;}
  if(isHeroCar && c.attitude.w>.02){
   let ring=(1.-smoothstep(.09,.29,r))*c.attitude.w;
   rgb+=vec3f(.14,.92,1.42)*ring*1.45;
  }
 }else if(m==101 || m==109){
  // Forward premultiplied-alpha car glass: crisp Fresnel reflections over dark interior depth.
  let post=x>.71 && (abs(z+.155)<.045 || (b.local.z< -.92 && abs(z+1.22)<.036));
  let glassF=.04+.96*pow(1.-nv,5.);
  let glassAlpha=saturate(.26+.74*glassF);
  let tintTrans=(1.-glassF)*exp(-.9/max(.28,nv));
  var interior=vec3f(.012,.018,.026)+ambientLight*vec3f(.02,.028,.038);
  if(m==101){
   let seat=length(vec2f((x-.385)*6.1,(y-1.096)*8.));
   interior*=.62+.38*smoothstep(.83,1.08,seat);
   interior*=.55+.45*smoothstep(.98,1.24,y);
  }
  if(post){interior=vec3f(.006,.008,.011);}
  let glassSpec=env*vec3f(.86,.93,.98)*(glassF*1.35+select(.14,.08,m==109))+coatSpec*glassF*.18;
  rgb=interior*tintTrans*(1.-glassAlpha)+glassSpec;
  if(post){rgb*=.35;}
  if(z< -.75 && x<.68 && m==101){
   rgb+=.022*smoothstep(.88,.99,fract(y*27.));
   if(abs(y-1.298)<.011 && x<.175 && z> -1.61){rgb=vec3f(.52+.52*b.motion.y,.024,.012);}
  }
 }else if(m==102 || m==107){
  rgb=vec3f(.023,.029,.038)+env*.075;
  if(m==107){
   let grille=vec2f(x*37.,y*48.);
   let row=floor(grille.y);
   let cell=abs(fract(grille+vec2f(.5*fract(row*.5)*2.,0.))-.5);
   let edge=max(cell.x,dot(cell,vec2f(.5,.82)));
   rgb=rgb*(.28+.94*smoothstep(.34,.44,edge))+.061*smoothstep(.44,.5,edge);
  }
  if(z< -1.96 && y>.65 && y<1.04){
   let strip=abs(y-.793-.055*x*x);
   rgb+=vec3f(.42,.006,.0)*exp(-strip*49.);
  }
 }else if(m==103){
  rgb=vec3f(.25)+env*.74;
 }else if(m==104 || m==108){
  let hot=b.motion.y;
  rgb=vec3f(1.,.076+.32*hot,.029+.20*hot);
  if(m==108 && hot<.5){rgb*=.27;}
  if(isHeroCar && c.atmo.z>.02){
   rgb+=vec3f(1.15,.52,.18)*c.atmo.z*1.75;
  }
 }else if(m==105){
  rgb=headlamp(vec3f(.88,.96,1.));
 }else if(m==106){
  // Seven-segment registration cut into a pale enamel plate.
  let uv=vec2f(b.local.x*14.+3.,(y-.49)*11.);
  let digits=array<u32,10>(119,36,93,109,46,107,123,37,127,111);
  let nDigit=u32(clamp(floor(uv.x),0.,5.));
  let number=(seed*1877u+3107u)/u32(pow(10.,f32(5u-nDigit)));
  let glyph=digits[number%10];
  let cell=vec2f(fract(uv.x)-.5,uv.y);
  let row=select(select(6u,3u,cell.y> -.175),0u,cell.y>.175);
  let col=select(1u,2u,cell.x>0.)+select(3u,0u,cell.y>0.);
  let bar=abs(cell.x)<.29 && abs(cell.y-.35*round(cell.y/.35))<.073 && (glyph&(1u<<row))!=0;
  let side=abs(abs(cell.x)-.235)<.077 && (glyph&(1u<<col))!=0;
  let ink=abs(uv.y)<.405 && x<.212 && (bar||side);
  rgb=select(vec3f(.92,.91,.84),vec3f(.042,.055,.068),ink);
 }else if(m==110){
  rgb=vec3f(.027)+env*.16;
  if(isHeroCar && c.attitude.w>.02){
   rgb+=vec3f(.14,.84,1.3)*c.attitude.w*.95;
  }
 }else{

  if(x>.82 && r<.448){
   rgb*=.32+.68*smoothstep(.394,.412,r);
   rgb+=env*.24*exp(-abs(r-.417)*145.);
  }
  if(x>.777 && y<.95){
   let joint=min(abs(z+.145),min(abs(z-.96),abs(z+1.045)));
   if(joint<.008){rgb*=.28;}
   if(abs(y-.804)<.018 && (abs(z+.917)<.092 || abs(z+.011)<.092)){rgb=env*.65+.12;}
  }
  if(z< -1.95){
   let line=.596+.037*smoothstep(.28,.91,x);
   rgb*=.74+.26*smoothstep(.0,.11,abs(y-line));
   if(abs(y-line)<.006){rgb*=.43;}
   if(y<.433 && x>.57 && x<.823 && y>.401){rgb=vec3f(.68,.02,.012);}
  }
  rgb*=.54+.46*smoothstep(.25,.79,y);
 }
 if(night){
  if(c.params.z>=5.){
   let noir=c.params.z==6.;
   if(m==100 || pane || m==103){
    // Analytical overhead streetlamp & avenue light-strip capsule reflections.
    let lampZ=lampBlock(b.world.z);
    let delta=b.world.z-lampZ;
    let baseIdx=clamp(round(delta/27.),-1.,1.);
    let stripRough=clamp(coatRough+sqrt(normalVar)*.35,.03,.32);
    let coatWeight=.25+.75*pow(1.-nv,4.);
    for(var k=-1;k<=1;k++){
     let bayZ=lampZ+27.*(baseIdx+f32(k));
     for(var side=-1;side<=1;side+=2){
      let sx=f32(side);
      let tint=lampTint(sx);
      let lampY=surfaceAt(sx*6.6,bayZ)+8.02;
      let armA=vec3f(sx*7.6,lampY,bayZ);
      let armB=vec3f(sx*4.8,lampY,bayZ);
      let stripA=vec3f(sx*6.6,lampY,bayZ-4.2);
      let stripB=vec3f(sx*6.6,lampY,bayZ+4.2);
      let rib=lampRibbon(b.world,sampleDir,armA,armB,.17,stripRough)*1.45+
              lampRibbon(b.world,sampleDir,stripA,stripB,.12,stripRough+.018)*.88;
      rgb+=tint*rib*coatWeight*select(1.,.78,pane);
     }
    }
   }
   // Overcast paint: reflections carry the form, pigment sits underneath.
   if(m<104 || m>105){
    let value=dot(rgb,vec3f(.3,.59,.11));
    rgb=mix(vec3f(value),rgb,select(.94,select(.62,.26,m==100 && seed!=777u),noir));
    if(m==100){
     // Only the road below occludes the sills. The coat already carries the form.
     rgb*=mix(.5,1.,smoothstep(.1,.6,y))*select(1.,.72,noir);
    }else{rgb*=select(.64,.34,m==106);}
   }else{rgb*=1.5;}
   return vec4f(aerial(rgb,b.world),1.);
  }
  let haze=1.-exp(-.009*distance(c.eye.xyz,b.world));
  return vec4f(mix(rgb,vec3f(.105,.155,.24),haze),1.);
 }
 return vec4f(atmosphere(rgb,b.world,.003),1.);
}
@group(0) @binding(11) var materials:texture_2d_array<f32>;
@group(0) @binding(12) var tile:sampler;
@group(0) @binding(16) var<storage,read> coefficients:array<vec4f,324>;
@group(0) @binding(17) var<storage,read> codes:array<u32>;
@group(0) @binding(18) var atlas:texture_storage_2d_array<rgba8unorm,write>;

@compute @workgroup_size(8,8)
fn decodeMaterial(@builtin(global_invocation_id) id:vec3u) {
 let side=textureDimensions(atlas).x;
 if(id.x>=side || id.y>=side){return;}
 let base=6u*4u*(512u*512u-side*side)/3u;
 let start=id.z*54;
 let input=unpack4x8unorm(codes[base+(id.z*side+id.y)*side+id.x]);
 var h:array<vec4f,4>;
 for(var i=0u;i<4;i++){
  let j=4*i;
  h[i]=max(vec4f(0.),coefficients[start+16+i]+vec4f(dot(input,coefficients[start+j]),dot(input,coefficients[start+j+1]),
    dot(input,coefficients[start+j+2]),dot(input,coefficients[start+j+3])));
 }
 for(var group=0u;group<2;group++){
  var output=coefficients[start+52+group];
  for(var i=0u;i<4;i++){
   let j=20+group*16+i*4;
   output[i]+=dot(h[0],coefficients[start+j])+dot(h[1],coefficients[start+j+1])+
              dot(h[2],coefficients[start+j+2])+dot(h[3],coefficients[start+j+3]);
  }
  textureStore(atlas,vec2i(id.xy),i32(id.z+group*6),output);
 }
}

// Second moment of the asphalt's slopes. Averaged down the mip chain, it keeps
// the spread of the stones a pixel can no longer resolve (LEAN mapping).
@group(0) @binding(19) var slopes:texture_storage_2d<rgba8unorm,write>;
@group(0) @binding(29) var finer:texture_2d<f32>;
@compute @workgroup_size(8,8) fn squareSlopes(@builtin(global_invocation_id) id:vec3u) {
 let at=vec2i(id.xy);
 let slope=vec2f(textureLoad(materials,at,3,0).a,textureLoad(materials,at,9,0).r)-.5;
 textureStore(slopes,at,vec4f(min(1.,8.*dot(slope,slope)),slope+.5,1.));
}
@compute @workgroup_size(8,8) fn averageSlopes(@builtin(global_invocation_id) id:vec3u) {
 if(any(id.xy>=textureDimensions(slopes))){return;}
 let at=vec2i(id.xy)*2;
 textureStore(slopes,vec2i(id.xy),.25*(textureLoad(finer,at,0)+textureLoad(finer,at+vec2i(1,0),0)+
  textureLoad(finer,at+vec2i(0,1),0)+textureLoad(finer,at+vec2i(1,1),0)));
}
@group(0) @binding(38) var cubeSrc:texture_2d_array<f32>;
@group(0) @binding(39) var cubeDst:texture_storage_2d_array<rgba16float,write>;
@compute @workgroup_size(8,8,1)
fn downsampleCube(@builtin(global_invocation_id) id:vec3u) {
 let dims=textureDimensions(cubeDst);
 if(id.x>=dims.x || id.y>=dims.y || id.z>=6u){return;}
 let p=vec2i(id.xy)*2;
 let layer=i32(id.z);
 let s=.25*(
  textureLoad(cubeSrc,p,layer,0)+
  textureLoad(cubeSrc,p+vec2i(1,0),layer,0)+
  textureLoad(cubeSrc,p+vec2i(0,1),layer,0)+
  textureLoad(cubeSrc,p+vec2i(1,1),layer,0));
 textureStore(cubeDst,vec2i(id.xy),layer,s);
}

@group(0) @binding(22) var lettering:texture_2d<f32>;
// The warm industrial layer sits over a colder street canyon. Use the
// reflected eye for the wet-road pass so its extinction follows the image.
fn lampBlock(z:f32)->f32 {
 // Each 88 m parcel has fixtures 27 m either side of its centre.
 return 88.*floor(z/88.)+44.;
}
fn lampTint(x:f32)->vec3f {
 if(c.params.z==6.){return select(vec3f(1.,.6,.27),vec3f(.82,.53,.27),x>0.);}
 return select(vec3f(1.,.59,.27),vec3f(.6,.82,.88),x>0.);
}
// World direction through a pixel, inverting project() for every camera.
fn pixelRay(ndc:vec2f)->vec3f {
 if(c.clock.y==3.){return normalize(vec3f(ndc.x,-1.,ndc.y));}
 if(c.clock.y==2.){return normalize(vec3f(ndc.x,1.,-ndc.y));}
 var v=vec3f(ndc*vec2f(c.eye.w,1.)/c.params.y,1.);
 if(c.clock.y>0.){v=vec3f(ndc,1.);}
 else{
  let bank=c.clock.w;
  v=vec3f(v.x*cos(bank)+v.y*sin(bank),v.y*cos(bank)-v.x*sin(bank),1.);
  let pitch=select(c.clock.z,.0891,c.clock.z==0.);
  v=vec3f(v.x,v.y*cos(pitch)-sin(pitch),cos(pitch)+v.y*sin(pitch));
 }
 let world=normalize(turn(v,c.params.x));
 return select(world,world*vec3f(1.,-1.,1.),c.params.w==1.);
}
// One overcast: ash overhead, with a buried sodium source past the avenue.
// Sky and haze share it, so distant masses dissolve without a seam.
fn neonAir(dir:vec3f)->vec3f {
 let up=max(0.,dir.y);
 let ahead=.5+.5*dir.z/max(.001,length(dir.xz));
 var air=mix(vec3f(.165,.19,.2),vec3f(.042,.064,.08),smoothstep(0.,.62,up));
 let veil=pow(ahead,5.)*exp(-up*3.3);
 let core=exp(-dot(dir.xy*vec2f(1.,.72),dir.xy*vec2f(1.,.72))*15.)*step(0.,dir.z);
 air+=vec3f(.27,.118,.062)*veil+vec3f(.46,.21,.085)*core;
 // Broad cloud shelves, compressed toward the horizon.
 let shelf=vec2f(dir.x,1.)/(up+.16);
 let cloud=sin(shelf.y*2.1+shelf.x*.8+c.clock.x*.021)*.6+sin(shelf.x*2.3-shelf.y*3.7)*.4;
 return air*c.skyTint.rgb*(1.+.11*cloud*smoothstep(.015,.2,up));
}
// Charcoal cloud over one sodium glow where the avenue meets the sky.
fn noirAir(dir:vec3f)->vec3f {
 let up=max(0.,dir.y);
 let ahead=.5+.5*dir.z/max(.001,length(dir.xz));
 var air=mix(vec3f(.082,.08,.076),vec3f(.015,.016,.019),smoothstep(0.,.52,up));
 let slot=exp(-dir.x*dir.x*34.)*step(0.,dir.z);
 air+=vec3f(.046,.034,.022)*pow(ahead,5.)*exp(-up*4.);
 air+=vec3f(.1,.056,.022)*slot*exp(-up*8.5)+vec3f(.34,.2,.085)*slot*exp(-up*24.);
 let shelf=vec2f(dir.x,1.)/(up+.16);
 let cloud=sin(shelf.y*2.1+shelf.x*.8+c.clock.x*.021)*.6+sin(shelf.x*2.3-shelf.y*3.7)*.4;
 return air*(1.+.17*cloud*smoothstep(.015,.2,up));
}
// Late sun through city haze: gold toward the light, slate away from it.
fn dayAir(dir:vec3f)->vec3f {
 let up=max(0.,dir.y);
 let sun=sunDir();
 let toward=.5+.5*dot(normalize(dir.xz+vec2f(1e-4)),normalize(sun.xz));
 let low=mix(vec3f(.5,.62,.73),vec3f(1.06,.88,.67),toward*toward*toward);
 let glow=max(0.,dot(dir,sun));
 let air=mix(low,vec3f(.15,.3,.5),smoothstep(.02,.56,up))+
   vec3f(.95,.66,.35)*(.15*pow(glow,9.)+.5*pow(glow,70.));
 let shelf=vec2f(dir.x,1.)/(up+.2);
 let cloud=sin(shelf.y*2.6+shelf.x*1.1)*.6+sin(shelf.x*3.1-shelf.y*4.3)*.4;
 return air*(1.+.05*cloud*smoothstep(.03,.25,up));
}
fn airlight(dir:vec3f)->vec3f {
 if(c.params.z>=5.){
  let glow=moonlight()*aureole(length(dir-moonDir)+.05);
  if(c.params.z==5.){return neonAir(dir)+glow*.5;}
  return noirAir(dir)+glow*.4;
 }
 return dayAir(dir);
}
// Linear light that prints as a given display value in Neon and Noir.
fn exposed(display:vec3f)->vec3f {
 return -log(1.-min(display,vec3f(.96)))/select(1.85,2.15,c.params.z==6.);
}
// Daylight develops in the scene pass: tinted toe, slow shoulder, fine grain.
fn develop(rgb:vec3f,dir:vec3f)->vec3f {
 // Neon and Noir stay linear. lens.wgsl develops the finished frame.
 if(c.params.z>=5.){return min(max(rgb,vec3f(0.)),vec3f(select(24.,6.,c.params.w==1.)));}
 var film=1.-exp(-max(rgb,vec3f(0.))*1.7);
 film=mix(film,film*film*(3.-2.*film),.44);
 film+=vec3f(.02,.021,.027)*(1.-film);
 let grain=hash(dir.xy*3171.+fract(c.clock.x)*vec2f(17.,31.))-.5;
 return film+.009*select(1.,0.,c.clock.y>0.)*grain;
}
fn aerial(rgb:vec3f,p:vec3f)->vec3f {
 let noir=c.params.z==6.;
 let day=clearSky();
 let eye=select(c.eye.xyz,c.eye.xyz*vec3f(1,-1,1),c.params.w==1.);
 let path=p-eye;
 let d=length(path);
 let ray=path/max(.01,d);
 // Analytic optical depth of a ground layer under thin, even haze.
 let rise=path.y*.027;
 let column=select((1.-exp(-rise))/rise,1.,abs(rise)<.001);
 let bank=1.+.2*sin(p.x*.031+p.z*.023-c.clock.x*.11);
 let hazeScale=select(1.,c.skyTint.w,c.params.z==5.);
 let mass=select(select(vec2f(.0015,.0072),vec2f(.0013,.0078),noir),vec2f(.0009,.0025),day)*hazeScale;
 let depth=d*(mass.x+mass.y*bank*exp(-max(0.,eye.y)*.027)*column);
 let nearBase=select(select(vec3f(.112,.143,.156),vec3f(.052,.051,.05),noir),vec3f(.42,.51,.6),day);
 let near=select(nearBase,nearBase*c.skyTint.rgb,c.params.z==5.);
 let air=mix(near,airlight(ray),smoothstep(5.,150.,d));
 var light=mix(air,rgb,exp(-depth));
 if(c.params.z==5. && abs(eye.x)<22.){
  // Signs colour the mist between the walls they hang on.
  let reach=min(d,46.);
  let halfway=eye+ray*reach*.62;
  let low=exp(-max(0.,halfway.y-4.)*.055)*exp(-max(0.,abs(halfway.x)-13.)*.2);
  light+=shopLight(halfway)*(1.-exp(-reach*.006))*low*.5*c.atmo.y;
 }
 // Integrate the luminous cores and soft halos of the closest street lamps
 // along the visible segment. A foreground surface cuts off the beam.
 let eyeLocalY=eye.y-surfaceAt(eye.x,eye.z);
 if(!day && eyeLocalY<22. && abs(eye.x)<22.){
  let center=lampBlock(eye.z);
  let fade=(1.-smoothstep(13.,22.,max(eyeLocalY,abs(eye.x))))*select(1.,.7,noir);
  let local=eye.z-center;
  let advanced=select(0.,sign(local),abs(local)>13.5);
  for(var i=0;i<3;i++){
   let index=f32(i)-1.;
   let slot=index+advanced+sign(ray.z);
   let z=center+slot*27.+sign(slot)*7.*step(1.5,abs(slot));
   let sx=select(-6.6,6.6,eye.x+ray.x*abs(z-eye.z)>0.);
   let lampY=surfaceAt(sx,z)+8.02;
   let source=vec3f(sx,lampY,z);
   let delta=source-eye;
   let along=clamp(dot(delta,ray),0.,d);
   let offset=delta-along*ray;
   let r2=dot(offset,offset);
   // Air below the shade catches more light than the air above it.
   let skirt=mix(.35,1.,smoothstep(.6,-1.4,eye.y+ray.y*along-lampY));
   light+=lampTint(source.x)*fade*(.085/(.09+r2)+.082*skirt*exp(-r2*.085))
     *smoothstep(0.,2.,along)*(1.-smoothstep(30.,41.,along));
  }
 }
 return develop(light,ray);
}
fn districtLight(seed:u32)->vec3f {
 if(c.params.z==6.){return vec3f(1.,.64,.31);}
 return array<vec3f,8>(vec3f(.93,.15,.075),vec3f(.93,.79,.57),vec3f(1.,.53,.2),
   vec3f(.52,.72,.74),vec3f(.2,.68,.72),vec3f(.98,.4,.15),vec3f(1.,.13,.46),vec3f(.1,.78,1.))[seed%8];
}
// Board-formed concrete with pour joints, runoff and a few occupied slots.
fn concrete(b:Hit,grid:vec2f,seed:u32)->vec3f {
 let p=b.world;
 let rnd=f32(seed%521);
 let coffer=vec2f(grid.x/7.,p.y/15.);
 let cell=fract(coffer);
 let id=floor(coffer);
 let tone=hash(id+rnd);
 let stain=hash(vec2f(floor(grid.x*2.6),rnd))*(.45+.55*cell.y);
 var base=vec3f(.118,.122,.118)*(.74+.34*tone)*(1.-.3*stain);
 if(b.normal.y>.5){return base*1.25;}
 if(b.normal.y<-.5){return base*.35;}
 // Returns toward the glow catch it. Faces toward the camera stay in shade.
 base*=.72+.5*abs(b.normal.x);
 base+=vec3f(.15,.083,.034)*(max(0.,b.normal.z)+.34*abs(b.normal.x))*smoothstep(0.,70.,p.y);
 let rib=smoothstep(.07,.1,cell.x)*(1.-smoothstep(.9,.93,cell.x));
 base*=.42+.58*rib;
 base*=.7+.3*smoothstep(.012,.03,cell.y);
 let slot=step(.58,cell.x)*step(cell.x,.72)*step(.1,cell.y)*step(cell.y,.9);
 if(slot>0.){
  let floorId=floor(p.y/3.);
  let on=hash(vec2f(floorId+id.x*7.,rnd+3.));
  base=vec3f(.02,.025,.028)+step(.83,on)*step(.28,fract(p.y/3.))*mix(vec3f(.78,.5,.25),vec3f(.5,.6,.6),tone);
 }
 return base;
}
// Megastructure cladding: thousands of occupied cells between dark ribs. Far
// away the lights settle to their average, so nothing sparkles.
fn hive(b:Hit,grid:vec2f,seed:u32)->vec3f {
 let steel=vec3f(.05,.058,.064)*(.7+.5*abs(b.normal.x));
 if(abs(b.normal.y)>.5){return steel*select(.5,1.5,b.normal.y>0.);}
 let y=b.local.y*b.size.y;
 let cell=vec2f(grid.x*.55,b.world.y/2.6);
 let id=floor(cell);
 let q=fract(cell);
 let far=smoothstep(.35,1.1,distance(b.world,c.eye.xyz)/620.);
 let chance=hash(id+f32(seed%97u));
 let zone=.25+.5*swell(id*vec2f(.07,.16)+f32(seed%31u));
 let lamp=step(chance,zone*.72)*step(.16,q.x)*step(.3,q.y)*(.45+.9*fract(chance*71.));
 let tone=mix(vec3f(1.,.6,.28),vec3f(.55,.85,.9),step(.8,fract(chance*19.)));
 // Close to, each cell is a room with a ceiling light, a blind and a frame.
 let close=1.-smoothstep(25.,90.,distance(b.world,c.eye.xyz));
 let blind=step(q.y,.35+.9*fract(chance*37.));
 let room=mix(1.,(.3+.9*smoothstep(.3,1.,q.y))*mix(.5,1.,blind)*step(.05,abs(q.x-.58))*step(.05,abs(q.y-.62)),close);
 var color=steel*mix(1.,.55+.45*step(.16,q.x)*step(.3,q.y)+.5*step(q.y,.04),close)+mix(tone*lamp*room,vec3f(.95,.66,.38)*zone*.26,far)*.5;
 let rib=abs(fract(grid.x/17.)-.5);
 color*=smoothstep(.02,.05,rib);
 // A lit cornice under each terrace, and a wash climbing from its foot.
 color+=vec3f(1.,.5,.2)*.9*smoothstep(1.3,.5,abs(.5*b.size.y-1.6-y));
 return color+vec3f(.16,.085,.035)*exp(-(y+.5*b.size.y)*.16);
}
// A koi seen from above, nose toward +x. Returns skin colour and coverage.
fn koi(at:vec2f,time:f32,skin:f32)->vec4f {
 var q=at;
 q.y+=.13*sin(q.x*2.6+time*2.3)*(.55-.45*q.x);
 let along=saturate((q.x+1.)*.5);
 let half=.46*pow(along+.03,.75)*pow(max(0.,1.-along),.42)*step(q.x,1.);
 let body=1.-smoothstep(half-.03,half,abs(q.y));
 let tail=(q.x+.92)/-.62;
 let lobe=abs(abs(q.y)-.17*tail);
 let fin=(1.-smoothstep(.1*(1.-tail*.5),.13,lobe))*step(0.,tail)*step(tail,1.);
 let side=vec2f(q.x-.3,abs(q.y)-.22);
 let pectoral=(1.-smoothstep(.0,.05,abs(side.x+side.y*.8)-.1*(1.-side.y*1.8)))*step(0.,side.y)*step(side.y,.36);
 let patch_=smoothstep(.5,.56,swell(at*vec2f(2.6,4.2)+skin));
 let scale=.78+.22*smoothstep(.2,.5,abs(fract(q.x*16.)-.5)+abs(fract(q.y*16.+.5*floor(q.x*16.))-.5));
 var color=mix(vec3f(1.,.9,.78),vec3f(1.,.24,.07),patch_)*scale;
 color=mix(color,vec3f(1.,.62,.42),max(fin,pectoral)*(1.-body)*.8);
 color*=1.-step(length(vec2f(q.x-.74,abs(q.y)-.1)),.035);
 return vec4f(color,saturate(body+(fin+pectoral)*.55));
}
// Building-height screens. The sign's finish picks what is playing.
fn mediaWall(b:Hit)->vec3f {
 let frame=vec3f(.03,.035,.038);
 if(abs(b.normal.y)>.5){return frame;}
 let sideways=abs(b.normal.x)>.5;
 let span=select(b.size.x,b.size.z,sideways);
 if(span<3.){return frame;}
 let across=select(-b.local.x*b.normal.z,b.local.z*b.normal.x,sideways);
 let size=vec2f(span,b.size.y);
 let q=vec2f(across,b.local.y)*size/min(size.x,size.y)*2.;
 let edge=min(.5*size.x-abs(across)*size.x,.5*size.y-abs(b.local.y)*size.y);
 let time=c.clock.x;
 let show=(b.code.y>>26)&15u;
 var rgb:vec3f;
 if(show==0u){
  // An iris, dilating and glancing.
  let look=vec2f(.14*sin(time*.37)+.06*sin(time*1.7),.05*sin(time*.53));
  let lid=abs(q.y+.05*q.x*q.x)-(1.02-.56*q.x*q.x*.42)*(1.-smoothstep(.985,1.,sin(time*.71)));
  let e=q-look;
  let r=length(e);
  let angle=atan2(e.y,e.x);
  let pupil=.24+.03*sin(time*.9);
  let fibre=.55+.45*swell(vec2f(angle*19.,r*3.5))+.3*swell(vec2f(angle*47.,r*9.));
  var iris=mix(vec3f(1.,.5,.1),vec3f(.06,.62,.72),smoothstep(pupil,.52,r))*fibre;
  iris*=smoothstep(pupil-.02,pupil+.03,r)*(1.-.75*smoothstep(.56,.68,r));
  let white=vec3f(.62,.56,.52)*(1.-.35*abs(q.x));
  rgb=mix(iris,white,smoothstep(.64,.69,r));
  rgb+=vec3f(1.6,1.5,1.3)*(1.-smoothstep(.07,.1,length(e-vec2f(-.17,.2))));
  let skin=vec3f(.3,.1,.085)*(.6+.5*smoothstep(1.4,.2,abs(q.y)))+vec3f(.34,.05,.1)*exp(-abs(lid)*9.);
  rgb=mix(rgb*smoothstep(0.,-.22,lid),skin,smoothstep(-.02,.02,lid));
 }else if(show==1u){
  // Koi circling over dark water.
  rgb=mix(vec3f(.01,.05,.085),vec3f(.02,.16,.2),swell(q*1.3+time*.12)*.8);
  for(var i=0;i<3;i++){
   let a=time*.22+f32(i)*2.1;
   let place=vec2f(.62*cos(a),(.5+.28*f32(i))*sin(a*1.3));
   let head=atan2(1.3*(.5+.28*f32(i))*cos(a*1.3),-.62*sin(a));
   let d=(q-place)/(.5-.05*f32(i));
   let fish=koi(vec2f(d.x*cos(head)+d.y*sin(head),d.y*cos(head)-d.x*sin(head)),time+f32(i)*2.,f32(i)*9.);
   rgb=mix(rgb,fish.rgb*1.25,fish.a);
  }
  rgb+=vec3f(.12,.3,.3)*pow(swell(q*3.+vec2f(time*.3,-time*.2)),6.);
 }else{
  // Late sun over a graded sea, with the sponsor underneath.
  let water=step(q.y,-.12);
  let y=mix(q.y,-.24-q.y,water);
  let ring=length(vec2f(q.x+.05*water*sin(q.y*40.+time*2.),y-.28));
  let slats=step(.16,fract(y*9.-time*.1))+step(.35,y);
  rgb=mix(vec3f(1.,.2,.34),vec3f(.1,.05,.28),saturate(y*.75+.1));
  rgb=mix(rgb,vec3f(1.5,.86,.34),(1.-smoothstep(.49,.5,ring))*min(1.,slats));
  rgb*=mix(1.,.5,water);
 }
 if(show==2u){
  let word=(q-vec2f(0.,-.72*size.y/min(size.x,size.y)))/vec2f(1.6,.4)+.5;
  if(all(word>vec2f(0.)) && all(word<vec2f(1.))){
   let cell=signCell(b.code.y);
   let ink=textureSampleLevel(lettering,linearSampler,(cell.xy+vec2f(word.x,1.-word.y)*cell.zw)/vec2f(32.,64.),0.).rgb;
   rgb+=vec3f(1.9,1.6,1.15)*(ink.r+ink.b*.24);
  }
 }
 // Cabinet seams, dead modules and a slow refresh band keep it an object.
 let panel=vec2f(across,b.local.y)*size/vec2f(2.,2.);
 rgb*=.8+.2*smoothstep(0.,.04,.5-max(abs(fract(panel.x)-.5),abs(fract(panel.y)-.5)));
 rgb*=.93+.07*step(.06,hash(floor(panel)));
 rgb*=.96+.06*sin(b.world.y*.5-time*3.);
 return rgb*1.25*smoothstep(.1,.35,edge)+frame;
}
// Projected light has no body. It adds over whatever stands behind it.
@fragment fn hologram(b:Hit)->@location(0) vec4f {
 if(mirrored && b.world.y<surfaceAt(b.world.x,b.world.z)-.35){discard;}
 let sideways=b.size.z>b.size.x;
 let face=select(abs(b.normal.z),abs(b.normal.x),sideways);
 if(face<.5 || (select(b.local.z*(c.eye.z-b.world.z),b.local.x*(c.eye.x-b.world.x),sideways)<0.)){discard;}
 let across=select(-b.local.x*b.normal.z,b.local.z*b.normal.x,sideways);
 let size=vec2f(select(b.size.x,b.size.z,sideways),b.size.y);
 let time=c.clock.x;
 let tear=.012*step(.93,hash(vec2f(floor(b.local.y*34.),floor(time*9.))));
 let at=vec2f(across+tear,b.local.y);
 var rgb=vec3f(0.);
 if(((b.code.y>>26)&15u)==1u){
  let q=at*size/size.y*2.;
  let fish=koi((q+vec2f(.08*sin(time*.4),.1*sin(time*.6)))*vec2f(1.,1.)/.92,time*.8,4.);
  rgb=fish.rgb*fish.a*vec3f(1.,.75,.8)+vec3f(.05,.5,.6)*fish.a*.35;
 }else{
  let cell=signCell(b.code.y);
  let uv=vec2f(at.x+.5,.5-at.y);
  if(uv.x>0. && uv.x<1.){
   let split=vec2f(.022,0.);
   let scale=cell.zw/vec2f(32.,64.);
   let base=cell.xy/vec2f(32.,64.);
   let here=textureSampleLevel(lettering,linearSampler,base+uv*scale,0.).r;
   let left=textureSampleLevel(lettering,linearSampler,base+saturate(uv-split)*scale,0.).r;
   let ink=swatch(2,(b.code.y>>23)&7u);
   rgb=ink*here*1.25+vec3f(.9,.05,.35)*max(0.,left-here)*.8+ink*.05;
  }
 }
 let scan=.66+.34*sin(b.world.y*26.-time*5.);
 let sweep=1.+.7*exp(-pow((fract(b.local.y*.5+.25-time*.11)-.5)*9.,2.));
 let fade=smoothstep(.5,.4,abs(b.local.y))*exp(-.0042*distance(b.world,c.eye.xyz));
 return vec4f(grade(rgb)*scan*sweep*fade*select(.55,.9,c.params.w==1.),1.);
}
// Signs index a cell of the atlas and a row of paints. See signage.js.
@group(0) @binding(26) var street:texture_2d<f32>;
fn swatch(row:i32,i:u32)->vec3f {
 let paint=textureLoad(street,vec2i(i32(i),6+row),0).rgb;
 return paint*paint*.45+paint*.55;
}
fn signCell(code:u32)->vec4f {
 return vec4f(vec4u(code,code>>5,code>>11,code>>15)&vec4u(31u,63u,15u,15u))+vec4f(0.,0.,1.,1.);
}
// Light from the shops and signs on this side of the avenue.
fn shopLight(p:vec3f)->vec3f {
 let theme=select(select(0.,1.,c.params.z==5.),2.,c.params.z==6.);
 let row=theme*2.+select(0.,1.,p.x>0.)+.5;
 return textureSampleLevel(street,linearSampler,vec2f(wrapMod(p.z+520.,384.)/384.,row/11.),0.).rgb;
}
struct Finish { color:vec3f, emit:vec3f }
// Keep Noir to amber and ivory. A trace of the paint separates one from the next.
fn grade(light:vec3f)->vec3f {
 if(c.params.z!=6.){return light;}
 let value=min(.98,dot(light,vec3f(.34,.5,.16)));
 return mix(value*vec3f(1.16,.83,.49),light,.07);
}
// Noir masonry stays charcoal. Only its lights warm, from amber up to ivory.
fn noirStone(rgb:vec3f)->vec3f {
 if(c.params.z!=6.){return rgb;}
 let value=dot(rgb,vec3f(.34,.5,.16));
 let light=mix(vec3f(1.18,.82,.46),vec3f(1.08,.96,.76),smoothstep(.35,.95,value));
 let tone=mix(vec3f(1.,.99,.96),light,smoothstep(.05,.24,value));
 return value*tone*mix(.62,.9,smoothstep(.05,.3,value));
}
fn placard(b:Hit,n:vec3f,dx:vec2f,dy:vec2f)->Finish {
 let code=b.code.y;
 let cell=signCell(code);
 let field=swatch(0,(code>>19)&15u);
 let second=swatch(1,(code>>19)&15u);
 let ink=swatch(2,(code>>23)&7u);
 let finish=(code>>26)&15u;
 let night=nightScene();
 let noir=c.params.z==6.;
 let lit=select(0.,1.,night && !(noir && ((code>>30)&1u)==1u));
 let alongZ=b.size.x<b.size.z;
 let facing=select(n.z,n.x,alongZ);
 var o:Finish;
 if(abs(facing)<.5){
  // The returns are painted tin.
  o.color=select(field*.5,vec3f(.06,.065,.07),finish==3u || finish==4u);
  return o;
 }
 let x=select(-b.local.x*n.z,b.local.z*n.x,alongZ);
 let size=vec2f(select(b.size.x,b.size.z,alongZ),b.size.y);
 let q=vec2f(x,-b.local.y)*size;
 // Fit the cell inside the board and keep its proportions.
 let unit=min(size.x/cell.z,size.y/cell.w);
 let at=clamp(q/unit+.5*cell.zw,vec2f(.03),cell.zw-.03);
 let scale=1./(unit*vec2f(32.,64.));
 let mask=textureSampleGrad(lettering,tile,(cell.xy+at)/vec2f(32.,64.),dx*scale,dy*scale).rgb;
 let edge=.5*size-abs(q);
 let rim=min(edge.x,edge.y);
 let wear=hash(floor(q*41.)+f32(code&255u));
 let paint=mix(mix(field,second,mask.g),ink,mask.r);
 let trim=min(.09,.07*min(size.x,size.y));
 switch(finish){
  case 0u:{
   // Painted board with a pinstripe, washed by lamps along its top edge.
   let stripe=1.-smoothstep(.1*trim,.34*trim,abs(rim-trim));
   o.color=mix(paint,second,stripe*.85)*(.93+.07*wear);
   let lamps=.5+.5*cos(q.x/size.x*3.*6.2831853);
   let wash=exp(-(q.y+.5*size.y)*.95/max(.4,size.y))*(.45+.55*lamps);
   o.emit=o.color*vec3f(1.05,.8,.52)*wash*1.15*lit;
  }
  case 1u:{
   // Vitreous panel over a lit cabinet.
   let tubes=.88+.12*cos(q.y/size.y*12.566);
   o.color=paint*select(1.,.55,rim<trim*.55);
   o.emit=(mix(field*.92+.02,ink*1.25,mask.r)+second*mask.g*.8)*tubes*lit*step(trim*.55,rim);
  }
  case 2u:{
   // Cut metal letters with a bright upper bevel, halo lit after dark.
   let sheen=.72+.5*smoothstep(.35,-.35,q.y/size.y)+.18*wear;
   let metal=max(mask.r,mask.g*.8);
   let stripe=1.-smoothstep(.1*trim,.34*trim,abs(rim-trim));
   o.color=mix(field,mix(second,ink,mask.r)*sheen,max(metal,stripe*.7));
   o.emit=vec3f(1.,.74,.42)*(mask.b*.62+metal*.5+stripe*.1)*lit;
  }
  case 3u:{
   // Glass tube on a dark tin can. The core burns toward white.
   let border=1.-smoothstep(.16*trim,.42*trim,abs(rim-trim*1.1));
   o.color=mix(field*.42,mix(ink,vec3f(.85),.35),max(mask.r,mask.g)*.9)+second*border*.35;
   let glow=ink*(mask.r*1.15+mask.b*.95)+second*(mask.g*.95+border*.8)+vec3f(1.,.94,.86)*mask.r*.42;
   o.emit=glow*lit+ink*mask.r*select(.22,0.,night);
  }
  case 4u:{
   // Letterboard or blade edged with chasing lamps.
   let pitch=max(.2,trim*2.6);
   let run=select(q.x,q.y,edge.x<edge.y);
   let spot=length(vec2f((fract(run/pitch)-.5)*pitch,rim-trim*.95));
   let lamp=(1.-smoothstep(pitch*.2,pitch*.36,spot))*step(rim,trim*2.);
   let chase=.55+.45*step(.34,fract(floor(run/pitch)/3.-c.clock.x*.9));
   let board=dot(field,vec3f(.33))>.45;
   o.color=mix(paint,vec3f(.95,.88,.72),lamp*.8);
   // Old Noir bulbs burn lower behind the letters.
   let lettered=select(1.,.62,noir)*select(ink*mask.r*1.1+second*mask.g*.9+vec3f(1.,.66,.32)*mask.b*.5+field*.16,paint*vec3f(1.05,.93,.72),board);
   o.emit=mix(lettered,vec3f(1.5,1.06,.6)*chase,lamp)*lit;
  }
  case 5u:{
   // A faded advertisement: courses show through and the edges have gone.
   let course=smoothstep(.04,.16,abs(fract(b.world.y/.19)-.5)*2.);
   let worn=.5+.25*sin(q.x*1.7+2.*sin(q.y*1.3))+.25*sin(q.y*2.9+1.7*sin(q.x*2.3));
   let brick=vec3f(.36,.2,.145)*(.8+.3*wear);
   let hold=smoothstep(0.,.5,rim)*(.5+.38*worn-.2*wear);
   o.color=mix(brick,paint*.84,clamp(hold+.3*max(mask.r,mask.g),0.,.9))*(.72+.28*course);
  }
  case 6u:{
   // A printed sheet behind glass in a dark frame.
   let sheet=step(trim*.8,rim);
   o.color=mix(vec3f(.07,.075,.08),paint,sheet);
   o.emit=paint*sheet*(.96+.06*sin(q.y*9.))*lit;
  }
  case 7u:{
   // Split flaps: a seam through each row and amber type.
   let row=fract((q.y/size.y+.5-.16)/.103);
   let seam=smoothstep(.0,.05,abs(row-.44));
   o.color=vec3f(.045,.048,.052)*(.8+.2*seam)+(ink*mask.r+second*mask.g*.4)*.55*seam;
   o.emit=(ink*mask.r*.95*seam+vec3f(.95,.9,.8)*mask.g*.5)*max(lit,.3);
  }
  default:{
   let wood=rim<.045;
   o.color=mix(select(vec3f(.055,.062,.06)*(.85+.4*wear),vec3f(.4,.27,.16),wood),mix(ink,vec3f(.95,.75,.4),mask.g)*.85,max(mask.r,mask.g));
   o.emit=o.color*lit*.22;
  }
 }
 o.emit=grade(o.emit);
 return o;
}
// Lamp tubes, rows of bulbs and plain painted tin share one small material.
fn fixture(b:Hit,n:vec3f)->Finish {
 let code=b.code.y;
 let mode=(code>>7)&3u;
 let field=swatch(0,code&15u);
 let ink=swatch(2,(code>>4)&7u);
 let night=nightScene();
 var o:Finish;
 o.color=field*(.86+.14*n.y);
 if(mode==2u){return o;}
 if(mode==1u){
  let p=fract(b.world.xz/.52)-.5;
  let lamp=1.-smoothstep(.13,.3,length(p));
  o.color=mix(field*.5,vec3f(.95,.86,.7),lamp);
  o.emit=mix(ink*.34,vec3f(1.5,1.1,.66),lamp)*select(.28,1.,night);
 }else{
  o.emit=mix(ink,vec3f(1.,.94,.84),.25)*select(.0,1.15,night);
 }
 o.emit=grade(o.emit);
 return o;
}
fn canvas(b:Hit,n:vec3f)->Finish {
 let code=b.code.y;
 let crossways=((code>>24)&3u)>1u;
 let style=(code>>4)&3u;
 let run=select(b.local.z*b.size.z,b.local.x*b.size.x,crossways);
 let field=swatch(0,code&15u);
 let second=swatch(1,code&15u);
 var o:Finish;
 o.color=field;
 if(style==3u){
  // A paper lantern: the ellipsoid this box holds, ribbed and lit entry inside.
  let eye=select(c.eye.xyz,c.eye.xyz*vec3f(1,-1,1),c.params.w==1.)-b.world;
  let entry=b.local*2.;
  let ray=normalize(eye)*-2./b.size;
  let a=dot(ray,ray);
  let half=dot(entry,ray);
  let reach=half*half-a*(dot(entry,entry)-1.);
  if(cutout && reach<0.){discard;}
  let q=entry-ray*(half+sqrt(max(0.,reach)))/a;
  let rib=.78+.22*smoothstep(.0,.3,abs(fract(q.y*4.)-.5)*2.);
  let cap=smoothstep(.84,.88,abs(q.y));
  let core=.42+.58*sqrt(max(0.,reach)/a);
  o.color=mix(field*.5,vec3f(.03),cap);
  o.emit=grade(field*vec3f(1.2,.8,.72)*rib*core*(1.-cap))*select(0.,1.25,nightScene());
  return o;
 }
 if(style==2u){
  // Four cloths, each split from the next, with a pale ring.
  let width=b.size.z/4.;
  let cell=vec2f((fract(run/width)-.5)*width,b.local.y*b.size.y);
  if(cutout && abs(cell.x)>width*.47 && cell.y<.24){discard;}
  let ring=abs(length(cell+vec2f(0.,.04))-.2);
  o.color=mix(field,vec3f(.86,.82,.72),1.-smoothstep(.022,.04,ring));
 }else{
  let cheek=abs(select(n.z,n.x,crossways))>.5;
  if(style==1u && !cheek){o.color=mix(field,second,smoothstep(.44,.5,abs(fract(run/.62)-.5)*2.));}
  if(!cheek && abs(n.y)<.3){
   // A scalloped valance.
   o.color*=.9;
   let lobe=abs(fract(run/.31)-.5)*2.;
   if(cutout && (b.local.y+.5)*.27<.075*lobe*lobe*lobe){discard;}
  }
  if(n.y<-.5){o.color*=.5;}
  o.color*=.86+.14*smoothstep(0.,.03,abs(fract(run/1.24)-.5));
 }
 if(nightScene()){
  let spill=shopLight(b.world);
  o.emit=grade(o.color*(spill*.55+vec3f(.35,.25,.14)*dot(spill,vec3f(.33)))*select(.75,1.5,n.y<-.5 || style==2u));
 }
 return o;
}

// What a shop keeps on its back wall. `p` is metres from the floor and left end.
fn stock(trade:u32,p:vec2f,seed:f32,light:vec3f)->vec3f {
 let wood=vec3f(.27,.16,.09);
 switch(trade){
  case 4u,17u:{
   // Books and record sleeves: thin spines, packed tight.
   let shelf=.42;
   let row=floor(p.y/shelf);
   let id=floor(p.x/.055+hash(vec2f(row,seed))*9.);
   let tone=hash(vec2f(id,row+seed));
   let tall=.25+.1*hash(vec2f(floor(id/5.),row));
   let inside=fract(p.y/shelf)*shelf;
   let spine=swatch(3,u32(tone*4.99));
   if(abs(fract(p.x/1.25)-.5)>.475 || inside<.035){return wood*.9;}
   return select(wood*.16,spine*(.7+.5*fract(tone*17.)),inside<tall);
  }
  case 5u:{
   // A bank of front-loading machines.
   let cell=vec2f((fract(p.x/.82)-.5)*.82,(fract(p.y/1.05)-.5)*1.05);
   if(p.y>2.1){return vec3f(.55,.66,.64);}
   let r=length(cell+vec2f(0.,.06));
   var body=vec3f(.78,.82,.8)*(1.-.35*step(.39,abs(cell.x)));
   body=mix(body,vec3f(.33,.36,.37),1.-smoothstep(.27,.285,r));
   let suds=hash(floor(cell*19.+floor(c.clock.x*3.))+floor(p.x/.82));
   body=mix(body,vec3f(.06,.1,.13)+.25*suds,1.-smoothstep(.215,.23,r));
   if(cell.y>.38 && cell.y<.48){body=vec3f(.12,.3,.32);}
   return body;
  }
  case 6u,19u:{
   // Pressed clothes on two rails.
   let rail=floor(p.y/1.5);
   let y=p.y-rail*1.5;
   let tone=hash(vec2f(floor(p.x/.2),rail+seed));
   let coat=swatch(3,5u+u32(tone*4.99));
   let u=abs(fract(p.x/.2)-.5);
   if(abs(y-1.42)<.018){return vec3f(.6);}
   return select(vec3f(.24,.23,.21),coat*(1.-2.7*u*u),y<1.34-.9*u*u && y>.3+.25*fract(tone*7.));
  }
  case 10u:{
   // Mirrors between walnut pilasters.
   let u=fract(p.x/1.5);
   if(p.y>1. && p.y<2.3 && abs(u-.5)<.36){return vec3f(.42,.47,.48)+light*.35*smoothstep(1.,2.3,p.y);}
   return wood*(.8+.3*step(.06,u));
  }
  case 11u:{
   // Bottles lying in racks.
   let cell=fract(p/.13)-.5;
   let glass=mix(vec3f(.06,.11,.05),vec3f(.23,.04,.05),step(.5,hash(floor(p/.13)+seed)));
   return select(wood*.6,glass+light*.3*(1.-smoothstep(.05,.14,length(cell-.14))),length(cell)<.36);
  }
  case 12u:{
   // Lobby: stone piers, a brass rail and a pool of light on each bay.
   let u=abs(fract(p.x/2.2)-.5);
   let pool=exp(-9.*u*u)*smoothstep(3.,.8,p.y);
   return mix(vec3f(.34,.11,.08),vec3f(.6,.52,.4),step(.38,u))*(.55+.75*pool)+vec3f(.7,.5,.22)*step(abs(p.y-2.3),.03);
  }
  case 14u:{
   // Magazine covers in tilted rows.
   let grid=p/vec2f(.27,.36);
   let uv=fract(grid);
   let cover=.5+.5*cos(6.2831*(hash(floor(grid)+seed)+vec3f(0.,.3,.58)));
   if(uv.y<.1 || abs(uv.x-.5)>.45){return vec3f(.1);}
   return mix(vec3f(dot(cover,vec3f(.33))),cover,.55)*(.55+.3*step(.72,uv.y));
  }
  case 15u:{
   return mix(vec3f(.1,.16,.24),vec3f(.75,.77,.72),step(.5,fract(p.y/.42))*step(.3,hash(floor(p*vec2f(5.,2.38)))))*.7;
  }
  case 16u:{
   // Cut flowers massed by colour.
   let tone=hash(floor(p/.085)+seed);
   let bloom=swatch(3,10u+u32(hash(vec2f(floor(p.x/.5),seed))*3.99));
   return select(vec3f(.1,.19,.07)*(.5+tone),bloom*(.6+.5*tone),tone>.52 && fract(p.y/.8)>.42);
  }
  case 3u,8u,18u:{
   // Kitchens: tile above a dark pass.
   let joint=min(fract(p.x/.15),fract(p.y/.15));
   return mix(vec3f(.5,.47,.4),vec3f(.3,.1,.07),step(p.y,1.3))*(.8+.2*step(.1,joint))*(.6+.5*smoothstep(2.6,1.2,p.y));
  }
  default:{
   // Shelves of goods. Loaves are round, tins and boxes square.
   let bread=trade==2u || trade==9u || trade==13u;
   let medicine=trade==7u;
   let grid=p/select(select(vec2f(.17,.4),vec2f(.3,.48),bread),vec2f(.12,.31),medicine);
   let uv=fract(grid);
   let tone=hash(floor(grid)+seed);
   if(uv.y<.1){return select(wood,vec3f(.7),medicine);}
   if(bread){
    let r=length((uv-vec2f(.5,.36))*vec2f(1.,1.35));
    return select(wood*.42,mix(vec3f(.5,.27,.1),vec3f(.74,.5,.24),tone)*(1.25-1.1*r),r<.42 && tone>.16);
   }
   let goods=abs(.35+.65*cos(6.2831*(vec3f(0.,.16,.3)+tone*.7)));
   let boxes=mix(vec3f(.62,.5,.34),goods,.45);
   let full=uv.y<.55+.35*fract(tone*9.) && abs(uv.x-.5)<.44;
   return select(wood*.3,select(boxes,vec3f(.72,.78,.74)*(.7+.4*tone),medicine),full);
  }
 }
}
// Trace a real box behind the glass: floor, ceiling, returns and back wall,
// with a counter, staff and a window display at their own depths.
fn interior(trade:u32,p:vec2f,size:vec2f,dir:vec3f,seed:f32,light:vec3f)->vec3f {
 let into=max(.1,dir.z);
 let kiosk=trade>=13u && trade<=15u;
 let deep=select(4.4,1.5,kiosk);
 let back=deep/into;
 let floorAt=select(1e3,-p.y/dir.y,dir.y<-.001);
 let roofAt=select(1e3,(size.y-p.y)/dir.y,dir.y>.001);
 let sideAt=select(1e3,(select(0.,size.x,dir.x>0.)-p.x)/dir.x,abs(dir.x)>.001);
 let t=min(min(back,sideAt),min(floorAt,roofAt));
 let q=vec3f(p,0.)+dir*t;
 var room=vec3f(0.);
 if(t==roofAt){
  let fitting=step(abs(fract(q.z/1.5)-.5),.1)*step(abs(fract(q.x/2.3)-.5),.34);
  room=light*(.3+2.*fitting);
 }else if(t==floorAt){
  let check=step(.5,fract(.5*(floor(q.x/.45)+floor(q.z/.45))));
  room=light*mix(.16,select(.24,.5,trade==1u || trade==8u || trade==5u || trade==2u),check);
 }else if(t==sideAt){
  // The same stock runs down both sides, a little darker than the back.
  room=mix(vec3f(.3,.25,.2),stock(trade,q.zy,seed+3.,light),select(.85,.0,trade==3u || trade==5u))*light*(.62+.3*smoothstep(.3,2.6,q.y));
 }
 else{room=stock(trade,q.xy,seed,light)*light*(.72+.42*smoothstep(.3,2.6,q.y));}
 // Someone is usually in. Figures stand behind the counter and in front of it.
 let quiet=select(.62,.5,trade==3u || trade==8u);
 for(var k=0;k<2;k++){
  let hit=select(1.3,2.7,k==0)*select(1.,.4,kiosk)/into;
  if(hit>t){continue;}
  let m=p+dir.xy*hit;
  if(k==1 && trade!=12u && trade!=4u && trade!=17u){
   if(m.y<1.04 && abs(m.x-size.x*.5)<size.x*.34){
    let front=select(vec3f(.3,.18,.1),vec3f(.42,.43,.41),trade==5u || trade==7u || trade==8u);
    room=select(front*light*(.38+.1*step(.06,fract(m.x/.34))),light*.95,m.y>.98);
   }
   if((trade==3u || trade==8u) && m.y<.74){
    let stool=abs(fract(m.x/.7)-.5)*.7;
    if((m.y>.66 && stool<.19) || stool<.025){room=vec3f(.34,.08,.05)*light;}
   }
  }
  let slot=m.x/.95+f32(k)*.5;
  let chance=hash(vec2f(floor(slot)+seed*3.,f32(k)+7.));
  if(chance>quiet){
   let sway=.02*sin(c.clock.x*(.6+chance)+floor(slot));
   let u=(fract(slot)-.5)*.95+(chance-.75)*.4+sway;
   let tall=1.56+.24*fract(chance*31.);
   let drop=tall-.14-m.y;
   let coat=swatch(3,5u+u32(fract(chance*57.)*4.99));
   // Shoulders, a taper to the waist, a coat hem and two legs.
   let half=select(.055,.215*smoothstep(-.03,.07,drop-.035)+.01-.055*smoothstep(.1,.5,drop)+.03*smoothstep(.5,.8,drop),drop>.035);
   let legs=m.y<.78;
   if(length(vec2f(u,(m.y-tall)*.82))<.112){room=vec3f(.36,.24,.17)*light;}
   else if(legs && drop>0. && abs(abs(u)-.085)<.062){room=vec3f(.07,.07,.08)*light;}
   else if(!legs && drop>0. && abs(u)<half){
    room=coat*light*(.6+.5*smoothstep(-.2,.2,u));
   }
  }
 }
 // Pendants over the counter.
 if(trade==3u || trade==8u || trade==9u || trade==11u || trade==18u || trade==2u){
  let hit=1.6/into;
  if(hit<t){
   let m=p+dir.xy*hit;
   let u=(fract(m.x/1.25)-.5)*1.25;
   let shade=length(vec2f(u,(m.y-2.12)*1.5));
   if(abs(u)<.012 && m.y>2.12){room=vec3f(.05);}
   if(shade<.15){room=light*mix(1.9,1.1,smoothstep(.0,.15,shade));}
   room+=light*.16*exp(-shade*3.4);
  }
 }
 // Goods set out behind the glass, either side of the door.
 let hit=.42/into;
 if(hit<t && !kiosk && trade!=12u && trade!=5u){
  let m=p+dir.xy*hit;
  let tone=hash(vec2f(floor(m.x/.38),seed+3.));
  let u=(fract(m.x/.38)-.5)*.38;
  if(abs(m.x-size.x*.5)>size.x*.17){
   if(m.y<.56){room=vec3f(.3,.2,.13)*light*.5;}
   else if(m.y<.7+.26*tone && abs(u)<.07+.09*fract(tone*13.) && tone>.25){
    room=stock(select(trade,16u,tone>.9),m,seed,light)*light*1.05;
   }
  }
 }
 return room;
}
// Plate glass: clear when square on, mirrored at a glance. Panels close the foot
// of each window and leave the middle bay as the door.
fn shopWindow(b:Hit,n:vec3f,ray:vec3f)->Finish {
 let seed=b.code.y;
 let p=b.world;
 let sideways=abs(n.x)>.5;
 let size=vec2f(select(b.size.x,b.size.z,sideways),b.size.y);
 let local=vec2f(select(b.local.x,b.local.z,sideways),b.local.y)+.5;
 let at=local*size;
 var o:Finish;
 var trade=(seed>>24)&31u;
 if(trade==0u){trade=max(1u,(seed>>3)%12u);}
 let door=abs(local.x-.5)<1./6.;
 if(abs(n.y)>.5 || at.y<select(.46,.24,door) || abs(at.y-2.34)<.035){
  let board=abs(fract(local.x*6.)-.5);
  o.color=swatch(4,trade)*(.92-.3*step(.45,board));
  return o;
 }
 if(min(local.x,1.-local.x)<.009 || local.y>.975){o.color=vec3f(.08,.106,.129);return o;}
 let noir=c.params.z==6.;
 let shut=noir && ((seed>>29)&1u)==1u;
 var lamp=vec3f(1.,.72,.43);
 if(trade==6u || trade==7u || trade==14u || trade==15u){lamp=vec3f(.95,.9,.78);}
 if(trade==5u){lamp=vec3f(.74,.9,.9);}
 let along=select(vec3f(1,0,0),vec3f(0,0,1),sideways);
 let dir=vec3f(dot(ray,along),ray.y,-dot(ray,n));
 var room=interior(trade,at,size,dir,f32(seed&255u)*.051,lamp);
 room=grade(room*select(1.,.05,shut));
 let bounce=reflect(ray,n);
 var env=skyColor(max(0.,bounce.y))*.48;
 if(c.clock.y<=0. && abs(p.x)<32. && p.y<38.){env=lacquer(bounce,p,.12);}
 let fresnel=pow(1.-abs(dot(ray,n)),3.);
 o.emit=room*(1.02-.6*fresnel)+env*(.07+.72*fresnel);
 if(door && abs(abs(at.x-size.x*.5)-.42)<.016 && abs(at.y-1.12)<.2){o.emit=vec3f(.25,.2,.12);}
 return o;
}
fn relight(made:Finish,p:vec3f,n:vec3f)->vec4f {
 let color=made.color;
 if(c.params.z>=5.){
  let moon=moonlight()*max(0.,dot(n,moonDir))*moonVisible(p+n*.11);
  let noir=c.params.z==6.;
  let dz=p.z-lampBlock(p.z);
  let d=vec3f(abs(p.x)-6.6,p.y-8.02,dz-clamp(round(dz/27.),-1.,1.)*27.);
  let pool=18./(18.+dot(d,d));
  let skylight=select(vec3f(.135,.172,.188),vec3f(.1,.1,.1),noir)*(.72+.5*n.y);
  let value=dot(color,vec3f(.3,.59,.11));
  let paint=mix(vec3f(value),color,select(.8,.22,noir));
  return vec4f(aerial(paint*(skylight+moon+lampTint(p.x)*.5*pool)+made.emit*select(1.25,1.04,noir),p),1.);
 }
 if(nightScene()){
  let d=vec3f(abs(p.x)-6.8,p.y-5.8,p.z-22.*round(p.z/22.));
  let lamp=select(vec3f(1.,.565,.239),vec3f(.19,.78,.98),p.x>0.);
  let night=color*(vec3f(.112,.156,.223)+lamp*.49*18./(18.+dot(d,d)))+made.emit*1.2;
  return vec4f(mix(night,vec3f(.16,.209,.287),1.-exp(-.014*distance(p,c.eye.xyz))),1.);
 }
 let light=sunlight(p+n*.11);
 let shadow=textureSampleCompareLevel(depthMap,compare,light.xy*vec2f(.5,-.5)+.5,light.z-.00022);
 let sun=max(0.,dot(n,sunDir()))*mix(.13,1.,shadow)*select(1.,.16,c.params.z==1. || c.params.z>=3.);
 var lit=color*(vec3f(.62,.69,.78)+vec3f(.63,.54,.39)*sun);
 if(clearSky()){
  let bounce=vec3f(.13,.1,.065)*exp(-p.y*.07)*(1.-max(0.,n.y));
  lit=color*(vec3f(.37,.44,.55)*(.82+.24*n.y)+bounce+vec3f(1.5,1.08,.66)*sun);
 }
 return vec4f(atmosphere(lit+made.emit,p,.004),1.);
}
// Shops and signs draw in their own pass over the walls. Keeping this work out
// of `paint` keeps every other pixel in the city cheap.
@fragment fn storefront(b:Hit)->@location(0) vec4f {
 let p=b.world;
 let m=b.code.x;
 let n=normalize(b.normal);
 let across=select(p.x,p.z,abs(n.x)>.5);
 let plane=vec2f(across,p.y);
 let dx=dpdx(plane);
 let dy=dpdy(plane);
 if(mirrored && p.y<surfaceAt(p.x,p.z)-.35){discard;}
 // Nothing is this deep. The early exit stops Metal keeping every branch's
 // registers live, which halves the cost of each shop pixel.
 if(p.y< -60.){return vec4f(0.);}
 let eye=mirrorEye();
 let ray=normalize(p-eye);
 var made:Finish;
 if(m==10){made=shopWindow(b,n,ray);}
 else if(m==80){made=placard(b,n,dx,dy);}
 else if(m==81){made=fixture(b,n);}
 else{made=canvas(b,n);}
 return relight(made,p,n);
}
fn architecture(b:Hit,st:vec2f)->vec3f {
 let m=b.code.x;
 let seed=b.code.y;
 let hue=districtLight(seed & 0xffffffu);
 let pos=b.world;
 let normal=b.normal;
 let horizontal=abs(normal.y)>.5;
 let grid=vec2f(dot(pos.xz,vec2f(normal.z,-normal.x)),pos.y)/vec2f(1.32,3.36);
 let uv=fract(grid);
 let row=hash(vec2f(floor(grid.y),f32(seed%521)));
 let bay=hash(floor(grid/vec2f(3.,1.))+f32(seed%521));
 let panel=hash(floor(grid));
 let streak=hash(vec2f(floor(grid.x*13.),floor(grid.y*.25)));
 let runoff=1.-.25*streak*(1.-uv.y);
 let steel=vec3f(.07,.079,.08)*(.72-.34*normal.z+.38*row+.21*panel)*runoff;
 if(m==38 || m==40){return concrete(b,grid,seed);}
 if(m==39){return mediaWall(b);}
 if(m==41){return hive(b,grid,seed);}
 if(m==33 || m==37){
  let strip=abs(b.local.y);
  if(horizontal || strip>.34){return steel*.61;}
  return hue*select(1.,.42,m==37)*(.72+.21*normal.z+.13*row)*(.64+.36*step(.06,uv.x));
 }
 if(horizontal){return steel*select(.44,1.8,normal.y>0.);}
 if(m==34){return steel*(.47+.53*step(.16,uv.x))+.08*hue*step(.46,abs(b.local.x));}
 let sill=min(uv.y,1.-uv.y);
 let mullion=min(uv.x,1.-uv.x);
 if(sill<.135 || mullion<.041){
  return steel*(.46+.54*step(.039,sill)+.43*step(.117,sill));
 }
 let view=normalize(pos-c.eye.xyz);
 let fresnel=pow(1.-abs(dot(view,normal)),3.);
 let sky=skyColor(max(0.,reflect(view,normal).y));
 let glass=(vec3f(.045,.086,.104)*(.42+.45*panel)+sky*(.045+.28*fresnel))*runoff;
 let shade=step(.39+.58*panel,uv.y);
 let interior=mix(vec3f(.5,.64,.65),vec3f(.98,.63,.32),step(.35,row));
 let lamps=smoothstep(.76,.9,bay*.72+row*.28)*(.37+.49*panel);
 let depth=fract(uv.x+view.x*.29+view.z*.33);
 return glass+interior*lamps*(1.-.74*shade)*(.59+.41*uv.y)*(.53+.47*step(.12,depth));
}

// Tangent-space metres from the outside face. The window cuts a hole in a
// larger room, so looking up reveals the ceiling rather than a deep sill.
fn upstairs(uv:vec2f, aperture:vec2f, dir:vec3f, cell:f32, glow:vec3f, pixel:f32)->vec3f {
 let style=fract(cell*43.7);
 let sill=clamp(2.85-aperture.y,.07,.84);
 let size=vec3f(aperture.x+.85,aperture.y+sill+.28,3.1+style*1.9);
 let origin=vec3f(uv*aperture+vec2f(.425,sill),0.);
 let inv=select(vec3f(-1.),vec3f(1.),dir>=vec3f(0.))/max(abs(dir),vec3f(.0001));
 let exitAt=(select(vec3f(0.),size,dir>=vec3f(0.))-origin)*inv;
 let t=min(exitAt.x,min(exitAt.y,exitAt.z));
 let hit=origin+t*dir;
 let ceiling=exitAt.y==t && dir.y>0.;
 let side=exitAt.x==t;
 let wall=select(hit.x,hit.z,side);
 let pool=vec2f(hit.x-size.x*.5,hit.z-size.z*.5);
 let wash=1./(1.+.27*dot(pool,pool));
 var light=glow*(.42+.68*wash)*(.63+.47*hit.y/size.y);
 if(ceiling){
  let strip=abs(fract(hit.z/1.65+style)-.5);
  let lamp=(1.-smoothstep(.075,.1+pixel,strip))*(1.-smoothstep(.55,.58+pixel,abs(pool.x)));
  light=glow*(.68+.45*wash+lamp*2.8);
 }else if(exitAt.y==t){
  light=glow*(.12+.24*wash);
 }else{
  let trim=step(.13,hit.y)*step(.09,size.y-hit.y);
  light*=mix(.46,1.,trim)*select(1.,.76,side);
  // Light falls off from a pool below the ceiling fitting.
  let offset=vec2f(wall-select(size.x*.5,size.z*.5,side),hit.y-size.y*.71);
  light*=.8+.85/(1.+dot(offset,offset)*3.);
  // Recessed shelving against one wall, with a dark kickboard.
  if(!side && abs(offset.x)<.42 && abs(offset.y)<.29){
   let print=max(abs(offset.x)/.42,abs(offset.y)/.29);
   light*=select(.22,.55+.32*smoothstep(-.06,.06,offset.y+.12*sin(offset.x*9.+cell*12.)),print<.88);
  }
  if(wall>.24 && wall<1.21 && hit.y<1.86 && style>.35){
   light*=.24+.27*step(.1,fract(hit.y*3.))*step(.13,fract(wall*6.));
  }
 }
 // A desk slab with a separate monitor and pedestal, in front of the wall.
 let deskX=size.x*(.32+.36*fract(cell*67.));
 let deskZ=.78+.68*style;
 let center=vec3f(deskX,.76,deskZ);
 let halfSize=vec3f(.77,.046,.36);
 let a=(center-halfSize-origin)*inv;
 let b=(center+halfSize-origin)*inv;
 let lo=min(a,b);
 let hi=max(a,b);
 let nearT=max(lo.x,max(lo.y,lo.z));
 if(nearT<min(t,min(hi.x,min(hi.y,hi.z)))){
  light=glow*select(.12,.53,nearT==lo.y && dir.y<0.);
 }
 let screenT=deskZ*inv.z;
 let q=origin.xy+dir.xy*screenT-vec2f(deskX,1.19);
 if(screenT<t && abs(q.x)<.35){
  if(abs(q.y)<.205){
   light=glow*.055;
   if(style>.52 && abs(q.x)<.32 && abs(q.y)<.18){light+=vec3f(.11,.25,.33)*min(1.,glow.g*3.);}
  }else if(q.y<0. && q.y>-.39 && abs(q.x)<.037){light=glow*.08;}
 }
 // Blinds hang just behind the glass. Integrate fine slats at a distance.
 let blindY=origin.y+.09*dir.y*inv.z;
 if(blindY>sill+aperture.y*(.28+fract(cell*19.3)*.94) && .09*inv.z<t){
  let slat=abs(fract(blindY*15.)-.5);
  let coverage=mix(.65,1.-smoothstep(.27,.38,slat),1.-smoothstep(.012,.045,pixel));
  light=mix(light,glow*.34,coverage);
 }
 return light;
}

// Each elevation fits whole windows between the corners.
struct Bay {
 aperture:vec2f,
 open:bool,
 uv:vec2f,
 cell:f32,
 layer:i32,
 tone:vec3f,
 depth:f32,
 glow:vec3f,
}
fn elevation(b:Hit,face:f32,span:f32)->Bay {
 let m=b.code.x;
 let seed=b.code.y;
 let rise=b.size.y;
 let y=(b.local.y+.5)*rise;
 let x=(face+.5)*span;
 let rnd=f32(seed%997u);
 var bay:Bay;
 bay.tone=vec3f(1.);
 bay.depth=1.;
 bay.layer=select(1,0,seed%3u!=0u && m==50);
 // pitch, storey, window width, window height
 var form=array<vec4f,6>(vec4f(2.5,3.5,.46,.6),vec4f(1.6,3.5,.93,.5),vec4f(2.7,3.6,.5,.66),
   vec4f(3.6,3.5,.74,.66),vec4f(5.9,40.,.66,.86),vec4f(1.5,3.7,.93,.9))[m-50];
 if(m==50){form.x+=.5*f32(seed%3u)-.3;form.z+=.05*f32((seed>>3)%3u);}
 if(m==52){form.x+=.5*f32((seed>>2)%3u);}
 let count=max(1.,round((span-.8)/form.x));
 let floors=max(1.,round(rise/form.y));
 let grid=vec2f((x-.4)*count/max(.5,span-.8),y/rise*floors);
 let id=floor(grid);
 let q=fract(grid);
 let inset=vec2f((1.-form.z)*.5,(1.-form.w)*.42);
 bay.aperture=vec2f(max(.5,span-.8)/count,rise/floors)*form.zw;
 bay.uv=(q-inset)/form.zw;
 bay.open=all(bay.uv>vec2f(0.)) && all(bay.uv<vec2f(1.)) && x>.4 && x<span-.4;
 bay.cell=hash(id+vec2f(rnd,rnd*.37+f32(b.normal.x>.5)*19.+f32(b.normal.z>.5)*41.));
 let row=hash(vec2f(id.y,rnd));
 var lot=(seed>>29)&3u;
 if((seed>>31)==0u){lot=select(1u,0u,m==50);}
 let second=fract(bay.cell*91.7);
 if(lot==0u){
  // Homes: lamps at many colour temperatures, the odd television.
  let lamp=mix(vec3f(1.,.55,.23),vec3f(1.,.82,.58),second);
  bay.glow=select(lamp*(.55+.6*fract(bay.cell*37.)),vec3f(.35,.55,.85)*.7,second>.93);
  bay.glow*=step(select(.74,.68,nightScene()),bay.cell);
 }else{
  // Offices keep whole floors on or go dark together.
  let working=step(.84,row)*step(.22,bay.cell)+step(.95,bay.cell);
  bay.glow=mix(vec3f(.74,.86,.84),vec3f(.98,.86,.64),step(.5,fract(row*17.)))*min(1.,working)*(.55+.3*second);
 }
 if(m==50){
  // Stone sill and lintel, a belt course and a heavier cornice.
  let stone=abs(q.x-.5)<form.z*.5+.045 && ((q.y<inset.y && q.y>inset.y-.05) || (q.y>inset.y+form.w && q.y<inset.y+form.w+.07));
  let belt=(id.y==1. && q.y<.06) || y>rise-.42;
  // Brick, chocolate stone, cream paint and slate-blue paint along one street.
  bay.tone=array<vec3f,6>(vec3f(1.),vec3f(.8,.66,.58),vec3f(1.1,1.02,.88),vec3f(.68,.73,.78),vec3f(.93,.72,.55),vec3f(.62,.56,.53))[(seed>>5)%6u];
  if(stone || belt){bay.layer=1;bay.tone=vec3f(1.22,1.15,1.02);}
  bay.depth=1.-.22*smoothstep(.42,.5,abs(q.x-.5)*.9)*step(y,rise-.5);
 }else if(m==51){
  let warm=seed%4u;
  bay.tone=array<vec3f,4>(vec3f(1.05,1.02,.96),vec3f(.74,.79,.8),vec3f(1.08,.86,.68),vec3f(.9,.92,.88))[warm];
  bay.depth=.8+.2*smoothstep(0.,.1,abs(q.y-inset.y-form.w));
  bay.layer=1;
 }else if(m==52){
  // Continuous piers, dark spandrels and a pale fluted crown.
  let pier=abs(q.x-.5)>form.z*.5;
  let crown=smoothstep(rise-5.5,rise-5.,y);
  bay.layer=1;
  bay.tone=select(vec3f(.37,.37,.38),vec3f(1.13,1.05,.92),pier || crown>0.);
  bay.depth=select(.86,1.,pier)*(1.-.3*smoothstep(.43,.5,abs(q.x-.5)));
  if(crown>0.){
   bay.open=false;
   bay.depth=.62+.38*step(.28,abs(fract(q.x*3.)-.5)*2.);
  }
 }else if(m==53){
  bay.layer=5;
  bay.tone=vec3f(.9,.89,.87);
  bay.depth=.72+.28*smoothstep(.0,.1,q.y)*smoothstep(0.,.08,min(q.x,1.-q.x));
 }else if(m==54){
  // Round-headed bays: a rectangle below the springing, a semicircle above.
  let width=span/count;
  let radius=form.z*width*.5;
  let p=vec2f((q.x-.5)*width,y-.7);
  let spring=rise-.7-radius-1.4;
  let edge=select(length(vec2f(p.x,p.y-spring)),abs(p.x),p.y<spring);
  bay.open=p.y>0. && edge<radius;
  bay.uv=vec2f(p.x/radius*.5+.5,clamp(p.y/(spring+radius),0.,1.));
  bay.tone=vec3f(1.14,1.07,.95)*select(1.,.82+.18*step(.12,fract(atan2(p.y-spring,p.x)*3.5)),edge<radius+.75 && p.y>spring);
  bay.depth=1.-.3*(1.-smoothstep(radius,radius+.16,edge));
  let lattice=min(abs(fract(p.x/1.1+.5)-.5)*1.1,abs(fract(p.y/1.9)-.5)*1.9);
  bay.glow=vec3f(1.,.74,.42)*(.42+.3*bay.uv.y)*step(.055,lattice);
 }else{
  // Curtain wall with a louvred plant floor every eighteen storeys.
  bay.layer=1;
  bay.tone=vec3f(.34,.38,.41);
  if(id.y%18.==17.){
   bay.open=false;
   bay.depth=.55+.45*step(.4,fract(y*2.2));
  }
 }
 return bay;
}
// Water, clock dials and aviation lamps carry their own light.
fn accent(b:Hit,ray:vec3f)->vec3f {
 let p=b.world;
 if(b.code.x==63){
  let beat=.5+.5*sin(c.clock.x*2.1+f32(b.code.y%7u));
  return vec3f(1.,.1,.05)*(.35+1.1*beat*beat);
 }
 if(b.code.x==64){
  let ripple=vec3f(sin(p.x*2.1+c.clock.x*1.3)+sin(p.z*3.4-c.clock.x),0.,cos(p.z*1.9+c.clock.x*1.1))*.018;
  let bounce=reflect(ray,normalize(vec3f(0.,1.,0.)+ripple));
  let sky=select(skyColor(max(0.,bounce.y)),airlight(bounce),clearSky() || c.params.z>=5.);
  let fresnel=.12+.88*pow(1.-saturate(abs(ray.y)),3.);
  return mix(vec3f(.035,.11,.13)*select(1.,.35,nightScene()),sky*vec3f(.72,.86,.94),fresnel*.82);
 }
 if(abs(b.normal.y)>.5){return vec3f(.12);}
 let face=vec2f(select(b.local.x*b.size.x,b.local.z*b.size.z,abs(b.normal.x)>.5),b.local.y*b.size.y)*vec2f(select(b.normal.z,-b.normal.x,abs(b.normal.x)>.5),1.);
 let r=length(face)/3.05;
 if(r>1.){return select(vec3f(.3,.28,.25),vec3f(.06),nightScene());}
 let angle=atan2(face.x,face.y);
 let tick=abs(fract(angle/6.2831853*12.+.5)-.5)<.07 && r>.74 && r<.9;
 let hour=vec2f(sin(2.2),cos(2.2));
 let minute=vec2f(sin(5.4),cos(5.4));
 let hands=(abs(face.x*hour.y-face.y*hour.x)<.17 && dot(face,hour)>-.3 && dot(face,hour)<1.55) ||
           (abs(face.x*minute.y-face.y*minute.x)<.11 && dot(face,minute)>-.4 && dot(face,minute)<2.35);
 if(r>.94 || tick || hands){return vec3f(.045,.05,.055);}
 return select(vec3f(.9,.86,.76),vec3f(1.35,1.05,.66),nightScene());
}

// Recesses darken before exposed aggregate. Wheel paths scour both the
// mineral deposit and the wet film. All masks stay anchored in world metres.
@group(0) @binding(31) var moments:texture_2d<f32>;
@group(0) @binding(33) var mirrorDepth:texture_depth_2d;
// Coverage of a painted line of half width `half`, `w` metres per pixel. Lines
// never draw thinner than a pixel. They fade instead of breaking up.
fn line(x:f32,half:f32,w:f32)->f32 {
 let wide=max(half,w*.5);
 return (1.-smoothstep(wide-w*.5,wide+w*.5,abs(x)))*half/wide;
}
// Exact box filter of a dash that fills `duty` of each period.
fn dash(t:f32,duty:f32,w:f32)->f32 {
 let a=t-w*.5;
 let b=t+w*.5;
 return (floor(b)*duty+min(fract(b),duty)-floor(a)*duty-min(fract(a),duty))/max(w,1e-4);
}
// Standing water pools in low spots, lane centers, and along the kerb.
fn pools(p:vec2f,centerPool:f32)->f32 {
 let field=swell(p*vec2f(.24,.13)+5.)*.58+swell(p*vec2f(.78,.42)+17.)*.28+swell(p*2.4)*.14;
 return field+.11*centerPool+.17*smoothstep(5.6,8.3,abs(p.x));
}
// Blur the planar reflection by roughness and by how far the reflected thing
// stands from the road, so tyres meet their image and towers run down the lane.
fn roadMirror(uv:vec2f,rough:f32,here:f32)->vec3f {
 let size=vec2f(textureDimensions(mirrorDepth));
 let at=clamp(vec2i(uv*size),vec2i(0),vec2i(size)-1);
 let there=.12/max(.0004,1.-textureLoad(mirrorDepth,at,0));
 let apart=saturate((there-here)/there);
 let reach=rough*rough*.42*smoothstep(0.,.75,apart)+.0005;
 let lod=max(0.,log2(reach*size.y*.3));
 var sum=vec3f(0.);
 var total=0.;
 for(var i=-3;i<=3;i++){
  let t=f32(i)/3.;
  let w=exp(-2.2*t*t);
  sum+=w*textureSampleLevel(mirror,linearSampler,uv+vec2f(0.,t*reach),lod).rgb;
  total+=w;
 }
 return sum/total;
}
struct Weather {
 wetness:f32, rim:f32, wear:f32, dust:f32, shade:f32, age:f32
}
fn weatherAt(p:vec2f,joint:f32,wear:f32,pores:f32,water:f32,shadow:f32)->Weather {
 let age=.35+.65*hash(floor(p*vec2f(1.6,.57)));
 let shade=1.-shadow;
 let hollow=saturate(joint+(.6-pores)*.65+.13*shade);
 let dust=hollow*(1.-wear)*age;
 let level=water+.48*hollow-.16*wear;
 let film=smoothstep(.43,.78,level);
 let rim=smoothstep(.23,.46,level)*(1.-film);
 return Weather(film,rim,wear,dust,shade,age);
}
@group(0) @binding(35) var wallDepth:texture_2d_array<f32>;

// Tangent coordinates follow increasing facade U and world height. Depth grows
// inward, so the view ray advances into the wall and the light ray climbs out.
fn masonryHit(uv:vec2f,layer:i32,lod:f32,depthUV:vec2f,view:vec3f)->vec3f {
 let delta=view.xy/max(.18,view.z)*depthUV;
 let steps=ceil(clamp(length(delta)*512.*exp2(-lod),4.,12.));
 var t=0.;
 var gap=textureSampleLevel(wallDepth,tile,uv,layer,lod).r;
 for(var i=0;i<12;i++){
  if(gap<=0.){break;}
  let next=t+1./steps;
  let d=textureSampleLevel(wallDepth,tile,uv+next*delta,layer,lod).r-next;
  if(d<=0.){
   t=mix(t,next,gap/max(.00001,gap-d));
   break;
  }
  t=next;
  gap=d;
 }
 return vec3f(uv+t*delta,t);
}

fn masonryLight(hit:vec3f,layer:i32,lod:f32,depthUV:vec2f,key:vec3f)->f32 {
 let t=hit.z;
 var shade=0.;
 if(key.z>.025 && t>.12){
  let climb=key.xy/max(.14,key.z)*depthUV;
  for(var i=1;i<=5;i++){
   let rise=t*f32(i)/6.;
   let blocker=textureSampleLevel(wallDepth,tile,hit.xy+rise*climb,layer,lod).r;
   shade=max(shade,smoothstep(.07,.27,t-rise-blocker));
  }
 }
 return 1.-shade;
}

fn lampOffset(p:vec3f,district:bool)->vec3f {
 let localZ=p.z-lampBlock(p.z);
 let dz=localZ-clamp(round(localZ/27.),-1.,1.)*27.;
 let localY=p.y-surfaceAt(p.x,p.z);
 return select(vec3f(abs(p.x)-6.8,localY-5.8,p.z-22.*round(p.z/22.)),
               vec3f(abs(p.x)-6.6,localY-8.02,dz),district)*vec3f(select(1.,-1.,p.x<0.),1.,1.);
}

@fragment fn paint(b:Hit)->@location(0) vec4f{
 let p=b.world;
 let m=b.code.x;
 let seed=b.code.y;
 let n=normalize(b.normal);
 let eye=mirrorEye();
 let ray=normalize(p-eye);
 var reflectedRay=reflect(ray,n);
 let spread=length(fwidth(reflectedRay));
 let localFoot=max(length(fwidth(b.local)),1e-5);
 let dndx=dpdx(n);
 let dndy=dpdy(n);
 let normalVar=clamp(dot(dndx,dndx)+dot(dndy,dndy),0.,.5);
 var shadow:f32;
 if(c.params.z>=5.){shadow=moonVisible(p+n*.11);}
 else{
  let light=sunlight(p+n*.11);
  shadow=textureSampleCompareLevel(depthMap,compare,light.xy*vec2f(.5,-.5)+.5,light.z-.00022);
 }
 let overcast=c.params.z==1. || c.params.z>=3.;
 var sun=max(0.,dot(n,sunDir()))*select(mix(.13,1.,shadow)*select(1.,.16,overcast),shadow,c.params.z>=5.);
 let rnd=f32(seed&255)/255.;
 var color=mix(vec3f(.33,.32,.315),vec3f(.86,.73,.55),rnd);
 var emit=vec3f(0);
 var spec=0.;
 let face=select(p.x,p.z,abs(n.x)>.5);
 let st=vec2f(face,p.y);
 let grain=hash(floor(st*54.));
 let noir=c.params.z==6.;
 let district=c.params.z>=5.;
 var pane=m==6 || m==25 || m==2 || m==4;
 var wall=m==1 || m==3;
 let horizontal=abs(n.y)>.5;
 let shaded=m>=50 && m<=55;
 // Undo the tower rotation before choosing the horizontal UV axis.
 let angle=select(0.,f32((seed>>24)&31u)*.2617994,m==25 || m==54 || m==55 || m==72);
 let sideFace=abs(turn(n,-angle).x)>.5;
 var bay:Bay;
 if(shaded){
  if(!horizontal){bay=elevation(b,select(b.local.x,b.local.z,sideFace),select(b.size.x,b.size.z,sideFace));}
  pane=bay.open;
  wall=!pane;
 }
 let along=turn(select(vec3f(1,0,0),vec3f(0,0,1),sideFace),angle);
 let facade=select(st,vec2f(dot(p,along),p.y),angle!=0. && (m==54 || m==72));
 let coords=select(facade,p.xz,horizontal);
 let dx=dpdx(coords);
 let dy=dpdy(coords);
 var lampVisibility=1.;
 var roadReflection=vec3f(0.);
 if(m>=32 && m<=41){
  return vec4f(aerial(noirStone(architecture(b,st)),p),1.);
 }
 if(mirrored && p.y<surfaceAt(p.x,p.z)-.35){discard;}
 if(m==63 || m==64 || m==70){
  let own=accent(b,ray);
  if(clearSky() || district){return vec4f(aerial(own,p),1.);}
  return vec4f(atmosphere(own,p,.004),1.);
 }
 var response=vec4f(.5,.8,1.,.35);
 var albedo=vec3f(1.);
 var relief=1.;
 var base_=vec4f(.5);
 if(m==12 || m==13 || wall || pane || m==9 || m==72){
  var layer=select(1,0,m==1);
  if(m==12){layer=3;}else if(m==13 || horizontal){layer=2;}else if(pane){layer=4;}
  if(m==3 && !horizontal && (seed%5u)<2u){layer=5;}
  if(shaded && wall && !horizontal){layer=bay.layer;}
  if(m==72){layer=1;}
  let scale=array<vec2f,6>(vec2f(2.32,1.89),vec2f(4.8,3.5),vec2f(4.),vec2f(4.7),vec2f(2.6,3.5),vec2f(4.8,3.45))[layer];
  var uv=coords/scale+select(vec2f(0.),vec2f(rnd,0.),wall);
  if(!mirrored && !horizontal && !pane && (wall || m==72) && (!shaded || bay.tone.r>=.5)){
   let range=distance(p,eye);
   let incidence=-dot(ray,n);
   if(range<12. && incidence>.09){
    // Use pre-trace gradients for both fields. Fade before a joint becomes
    // subpixel or the grazing ray would cross too many courses.
    // Blend a little of mip one into magnified grain to stabilize thin bevels.
    let lod=max(.38,log2(max(1.,512.*max(length(dx/scale),length(dy/scale)))));
    let fade=(1.-smoothstep(5.,12.,range))*(1.-smoothstep(.55,2.,lod))*smoothstep(.09,.25,incidence);
    if(fade>0.){
     let view=vec3f(dot(ray,along),ray.y,incidence);
     // The teacher's 0.68 and 0.65 steps occupy fractions of a 0.84 range.
     let depthUV=select(.011,.005,layer==5)/scale;
     let field=min(layer,2);
     let hit=masonryHit(uv,field,lod,depthUV,view);
     uv=mix(uv,hit.xy,fade);
     if(sun>0. && (!nightScene() || district)){
      let key=sunDir();
      let light=vec3f(dot(key,along),key.y,dot(n,key));
      sun*=mix(1.,masonryLight(hit,field,lod,depthUV,light),fade);
     }
     if(nightScene()){
      let key=normalize(-lampOffset(p,district));
      let light=vec3f(dot(key,along),key.y,dot(n,key));
      lampVisibility=mix(1.,masonryLight(hit,field,lod,depthUV,light),fade);
     }
    }
   }
  }
  let base=textureSampleGrad(materials,tile,uv,layer,dx/scale,dy/scale);
  response=textureSampleGrad(materials,tile,uv,layer+6,dx/scale,dy/scale);
  if(pane && !horizontal && (c.params.z==1. || c.params.z==3. || c.params.z>=5.)){
   // Stretched deposits from the glass field break up moving reflections.
   let flow=vec2f(2.8,.43);
   let runoff=textureSampleGrad(materials,tile,uv*flow+vec2f(rnd,c.clock.x*.067),10,dx*flow/scale,dy*flow/scale).w;
   let tangent=select(vec3f(1,0,0),vec3f(0,0,1),abs(n.x)>.5);
   reflectedRay=reflect(ray,normalize(n+tangent*(runoff-.32)*.115));
   response.y+=.13*runoff;
  }
  albedo=base.rgb;
  base_=base;
  let slope=vec2f(base.a,response.x)-.5;
  relief=clamp(1.+dot(slope,vec2f(select(.5,-.72,abs(n.x)>.5),1.08)),.59,1.42);
 }
 if(m==12){
  if(mirrored){discard;}
  let l=abs(p.x);
  let crossroad=abs(p.z-round(p.z/88.)*88.);
  let curb=smoothstep(7.,7.4,crossroad)*step(l,8.5);
  let gutter=curb*smoothstep(7.86,7.94,l);
  let drain=seed==3u;
  let rainy=c.params.z>0. && c.params.z!=4.;
  let uv=vec2f(p.x/17.+.5,wrapMod(p.z+488.,224.)/224.);
  let wpz=-488.+wrapMod(p.z+488.,224.);
  let wez=-488.+wrapMod(c.eye.z+488.,224.);
  let local=(vec2f(p.x,wpz)*8.-floor(vec2f(c.eye.x,wez)*8.))/vec2f(textureDimensions(reactions));
  let fade=1.-smoothstep(.36,.48,max(abs(local.x),abs(local.y)));
  var water=vec4f(.502,.502,0.,0.);
  var live=vec2f(0.);
  if(rainy){
   let apron=select(.023,.0,c.params.z==2.)+.09*gutter;
   water.a=apron;
   if(fade>0. && all(uv>=vec2f(0.)) && all(uv<=vec2f(1.))){
    let roadFade=fade*(1.-smoothstep(7.9,8.5,l));
    water=mix(water,textureSampleLevel(surface,linearSampler,uv,0.),roadFade);
    live=textureSampleLevel(reactions,linearSampler,local+.5,0.).rg*roadFade;
   }
  }
  let pixel=max(abs(dx)+abs(dy),vec2f(1e-4));
  // Feather paint across the approach to the crosswalk, not the whole junction.
  let open=smoothstep(11.-pixel.y,11.85+pixel.y,crossroad);
  let zebra=line(crossroad-10.,1.45,pixel.y)*dash(p.x*.98,.52,pixel.x*.98)*step(l,8.);
  let divider=line(l-.14,.058,pixel.x)*open;
  let stripe=max(line(l-3.3,.074,pixel.x)*dash(p.z/6.,.54,pixel.y/6.)*open,line(crossroad-13.,.18,pixel.y)*step(l,6.));
  let bike=line(l-6.05,.05,pixel.x)*open;
  let track=abs(abs(fract(l/3.3)*3.3-1.65)-.85);
  color=mix(vec3f(.235,.25,.27),albedo,.67)*(.82+.18*smoothstep(.06,.43,track))*(.87+.13*relief);
  let joint=max(gutter*(.45+.55*smoothstep(8.,8.5,l)),curb*(1.-smoothstep(.012,.05,abs(l-7.9))));
  let worn=(1.-smoothstep(.09,.48,track))*step(l,6.6);
  let moisture=select(0.,.34+water.a*2.,rainy && water.a>0.);
  let weather=weatherAt(p.xz,joint,worn,response.w,moisture,shadow);
  let wet=(.24+.62*weather.wetness+.14*weather.rim)*(1.-.55*live.x)*smoothstep(0.,.012,water.a);
  let grit=hash(floor(p.xz*32.));
  color*=.82+.34*response.w;
  color=mix(color,vec3f(.34,.32,.275)*(.6+grit),gutter*.68);
  color=mix(color,vec3f(.19,.129,.074),weather.dust*(.28+.65*step(.77,grit)));
  color*=1.-.32*joint-.19*weather.rim-.13*weather.shade*weather.dust+.08*weather.wear;
  let wear=clamp(.58+albedo.y*1.3,.55,1.);
  // Oil down the middle of each lane, thicker where queues stand.
  let middle=abs(fract(l/3.3)*3.3-1.65);
  let queue=.35+.65*smoothstep(38.,13.,crossroad);
  let streak=.55+.45*swell(p.xz*vec2f(4.,.16));
  let oil=(1.-smoothstep(.1,.7,middle))*queue*streak*step(l,6.6);
  color*=1.-.34*oil-.17*worn*streak;
  // Tyres scour the paint, and stones show through what is left.
  let chipped=wear*(1.-.42*worn)*mix(1.,smoothstep(.16,.5,response.w+.3*albedo.y),1.-smoothstep(.02,.12,pixel.x));
  let white=max(max(zebra,stripe),bike*.7);
  color=mix(color,vec3f(.93,.9,.8)*(.35+.65*chipped),white*(.45+.55*chipped));
  color=mix(color,vec3f(1.,.66,.18)*(.35+.65*chipped),divider*(.45+.55*chipped));
  let ripple=(water.rg-.502)*.12+vec2f(.006,-.014)*live.y+vec2f(hash(floor(p.xz*49.))-.5)*select(.005,0.,district);
  if(district){
   let rut=1.-smoothstep(.12,.58,track);
   // Two-regime wet road: (1) damp micro-rough asphalt preserving stone normals,
   // (2) standing puddles flattening asphalt normals by 97% for mirror reflections,
   // broken up by drier, higher-roughness tire tracks.
   let dryTrack=rut*step(l,6.6)*(.62+.38*swell(p.xz*vec2f(1.2,.11)+3.7));
   let centerPool=(1.-smoothstep(.18,.68,middle))*step(l,6.6);
   let level=pools(p.xz,centerPool)-.21*dryTrack+.35*water.a;
   let shore=max(.012,.05*pixel.y);
   let puddle=smoothstep(.58-shore,.62+shore,level);
   let damp=smoothstep(.36,.58,level);
   let puddleFlat=1.-.97*puddle;
   // Roughness of the stones, plus the slopes this pixel is too wide to show.
   let scale=vec2f(4.7);
   let moment=textureSampleGrad(moments,tile,coords/scale,dx/scale,dy/scale).rgb;
   let mean=moment.gb-.5;
   let variance=max(0.,moment.r*.125-dot(mean,mean));
   let micro=mix(.54,.38,max(oil*.7,white*.6))+.28*dryTrack*(1.-puddle)-.18*damp;
   let dampRough=clamp(pow(pow(micro,4.)+2.6*variance*(1.-.55*damp),.25),.24,.88);
   let rough=mix(dampRough,.015,puddle);
   // Damp regime tilts the film with stone normals; puddle flattens stone normals by 97%.
   let slope=vec2f(base_.a,response.x)-.5;
   let flatSlope=slope*puddleFlat;
   let tilt=(ripple*.75+flatSlope*.068)*(1.-.52*damp)+ripple*puddle*.45;
   let depth=distance(p,c.eye.xyz);
   let uv=b.pos.xy/c.screen.xy+tilt*smoothstep(.0,7.,depth);
   let facing=saturate(-ray.y);
   let fresnel=.02+.98*pow(1.-facing,5.);
   let film=mix(mix(.11,.42,damp)*(1.-.48*dryTrack),1.,puddle);
   // Gaps between stones hide part of the sky from the film. A puddle's surface
   // lies above them, so give back exactly what that occlusion took.
   let ao=saturate(1.-.42*joint-.5*(1.-response.z)-.2*response.w);
   let visible=max(.3,saturate(pow(facing+ao,exp2(-16.*rough-1.))-1.+ao));
   let lift=mix(1.,1./visible,puddle);
   let body=mix(.06+.09*damp,.035,puddle);
   let facet=normalize(vec3f(-flatSlope.x*.34-ripple.x*1.5,1.,-flatSlope.y*.34-ripple.y*1.5));
   if(c.clock.y>0.){
    roadReflection=lacquer(reflect(ray,facet),p,rough)*(fresnel*1.4+body)*film;
   }else{
    roadReflection=roadMirror(uv,rough,depth)*(fresnel*1.55+body)*film*visible*lift;
   }
   // The mirror is too coarse for so small a moon, so the wet stones catch it here.
   let between=normalize(moonDir-ray);
   let alpha=max(.03,rough*rough);
   let lobe=saturate(dot(facet,between));
   let peak=lobe*lobe*(alpha*alpha-1.)+1.;
   let spark=min(14.,alpha*alpha/(3.14159*peak*peak));
   let bend=.02+.98*pow(1.-saturate(dot(between,moonDir)),5.);
   roadReflection+=moonlight()*spark*bend*moonDir.y*film*visible*shadow*1.6;
   // Foam, tyre spray, dark wet puddles, and lighter matte-dry tire tracks.
   color*=1.-.56*puddle-.25*damp*(1.-puddle)+.16*dryTrack*(1.-puddle);
   roadReflection*=1.-.35*live.x*(1.-puddle);
   if(c.params.z==5.){roadReflection*=c.atmo.x;}
  }else if(rainy){
   let reflected=select(textureSampleLevel(mirror,linearSampler,b.pos.xy/c.screen.xy+ripple,0.).rgb,lacquer(reflect(ray,n),p,.15),c.clock.y>0.);
   if(nightScene()){
    let sheen=max(wet,.74*water.a);
    roadReflection=reflected*sheen*(.74+.42*pow(1.-abs(ray.y),3.));
   }else{color=mix(color,reflected*1.25,wet);}
  }
  if(!district){roadReflection*=(1.-.48*live.x)*(.72+.35*weather.wetness)*(1.-.42*joint);}
  color*=1.-.22*live.x;
  if(drain){
   let slot=step(.17,fract(p.z*11.))*step(.034,abs(l-8.2))*step(abs(l-8.2),.245)*step(abs(b.local.z),.43);
   color=mix(vec3f(.185,.165,.133),vec3f(.025,.022,.019),slot);
   roadReflection*=.24-.21*slot;
  }
  emit+=water.b*vec3f(.69,.83,.91)*smoothstep(.0,.012,water.a)*select(0.,1.,wet>0.);
  let d=abs(turn(p-vec3f(c.screen.z,0,c.screen.w),-c.params.x));
  color*=mix(.32+.68*smoothstep(.9,1.32,max(d.x,d.z*.43)),1.,c.attitude.z);
 }else if(cutout && (m==19 || m>=100)){
  let paint=autoPaint(b,ray,n,sun,nightScene(),spread,localFoot,normalVar);
  // Explicit exposure reserves alpha 0 for the rig, 255 for scenery.
  if(c.clock.y<0.){return vec4f(paint.rgb,f32(b.vehicle+1u)/255.);}
  return paint;
 }else if(m==24){
  let phase=(c.clock.x + select(0.,14.,(seed&4)!=0))%28.;
  let activeLens=select(select(0u,1u,phase<13.),2u,phase<10.5);
  let lens=seed>>3;
  color=vec3f(.07);
  let bulb=vec2f(length(b.local.xy),length(b.local.zy));
  let round=1.-smoothstep(.36,.45,select(bulb.x,bulb.y,abs(n.x)>.5));
  if(lens==activeLens){emit=select(1.,.78*round*(.8+.2*step(.3,fract(b.local.y*9.))),district)*select(select(vec3f(1,.03,.01),vec3f(1,.64,.02),lens==1),vec3f(.04,1,.56),lens==2);}
 }else if(m==14 || m==65){
  color=vec3f(.25,.39,.16);
  if(clearSky()){
   // Worn late-season turf, broken up so it does not read as a flat plate.
   let worn=.5+.25*sin(p.x*.23+1.9*sin(p.z*.17))+.25*sin(p.z*.31+1.3*sin(p.x*.41));
   color=mix(vec3f(.135,.17,.068),vec3f(.25,.235,.115),worn)*(.84+.3*hash(floor(p.xz*19.)));
  }
  if(m==65){color=vec3f(.12,.21,.075)*(.55+.75*hash(floor(p.xz*9.)+floor(p.y*9.)))*(.7+.3*n.y);}
 }
 else if(m==13 || m==9){
  color=albedo*response.z*relief*(.9+.11*rnd);
  if(m==13 && abs(p.x)<13.){
   let kerb=seed==1u;
   let grid=abs(fract(p.xz/vec2f(1.35,select(1.35,.91,kerb))+.5)-.5);
   let gap=1.-smoothstep(.004,.022,select(min(grid.x,grid.y),grid.y,kerb));
   let joint=max(gap,1.-smoothstep(.0,.09,abs(abs(p.x)-8.74)));
   let w=weatherAt(p.xz,joint,0.,response.w,select(0.,.29,overcast && c.params.z!=4.),shadow);
   color*=select(1.,1.22,kerb)*(1.-.4*gap-.21*w.dust-.22*w.rim-.19*w.wetness+.09*w.age);
  }
 }else if(m==21){emit=vec3f(1,.84,.54);}
 else if(pane && !horizontal){
  let local=vec2f(select(b.local.x,b.local.z,sideFace),b.local.y)+.5;
  let framed=m==6 || shaded;
  let grid=st/vec2f(1.85,3.45);
  let uv=select(select(fract(grid),local,framed),bay.uv,shaded);
  var cell=hash(select(floor(grid),floor(vec2f(face,p.y)- (local-.5)*vec2f(1.79,2.12)+.5),framed)+rnd);
  if(shaded){cell=bay.cell;}
  let edge=min(uv,1.-uv);
  let dirt=clamp(response.w+.28*exp(-edge.y*20.),0.,1.);
  let sight=vec2f(select(ray.x,ray.z,abs(n.x)>.5),ray.y)/max(.28,abs(dot(ray,n)));
  let inside=uv+sight*.32;
  let lived=select(select(.71,.86,clearSky()),select(.87,.9,noir),district);
  var glow=select(vec3f(.092,.12,.15)*select(1.,select(.3,.12,noir),district),vec3f(.96,.67,.36),cell>lived);
  if(shaded && dot(bay.glow,vec3f(1.))>.01){glow=grade(bay.glow)*select(1.,select(1.15,1.05,noir),district);}
  else if(shaded){glow=vec3f(.092,.12,.15)*select(1.,select(.3,.12,noir),district);}
  let recess=clamp(min(min(inside.x,1.-inside.x),min(inside.y,1.-inside.y))*9.,0.,1.);
  let blind=uv.y>min(1.,.34+cell*1.24);
  let slat=.68+.28*smoothstep(.02,.25,fract(uv.y*29.));
  var room=glow*select(.35+.65*recess,slat,blind);
  let incidence=saturate(abs(dot(ray,n)));
  let footprint=max(length(dx),length(dy));
  if(district && m!=54 && footprint<.15){
   let localRay=turn(ray,-angle);
   let tangent=select(localRay.x,localRay.z,sideFace);
   let aperture=select(vec2f(1.85,3.45),vec2f(select(b.size.x,b.size.z,sideFace),b.size.y),framed);
   let traced=upstairs(uv,select(aperture,bay.aperture,shaded),vec3f(tangent,ray.y,incidence),cell,glow,footprint);
   room=mix(traced,room,smoothstep(.055,.15,footprint));
  }
  var env=skyColor(max(0.,reflectedRay.y))*.48;
  if(c.clock.y<=0. && abs(p.x)<32. && p.y<38.){
   env=lacquer(reflectedRay,p,response.y);
  }
  let fresnel=select(pow(1.-incidence,3.),.04+.96*pow(1.-incidence,5.),district);
  color=albedo*(.6+dirt*.52);
  emit=room*(.76-.43*fresnel)+env*(.39+.46*fresnel)*(1.-.38*dirt);
  if(edge.x<.032 || edge.y<.04 || abs(uv.y-.71)<.011 || ((m==6 || m==50) && abs(uv.x-.5)<.014)){
   emit=vec3f(0.);
   color=vec3f(.08,.106,.129)+.085*smoothstep(.0,.035,edge.y);
  }
 }else if(m==11){
  let cloth=array<vec3f,5>(vec3f(.037,.16,.166),vec3f(.41,.128,.062),vec3f(.045,.1,.19),vec3f(.42,.29,.09),vec3f(.085,.17,.09));
  color=cloth[(seed>>4)%5u];
  if(seed%3u==1u){color=mix(color,vec3f(.74,.69,.58),step(.5,fract(face*1.15)));}
  color*=.79+.21*smoothstep(.0,.024,fract(face*4.));
  if(abs(b.local.y)>.41){color=vec3f(.082,.075,.07);}
 }else if(m==8 || m==23 || m==7){
  color=vec3f(.11,.14,.15)+.12*max(n.y,0.);
 }else if(wall || (horizontal && pane)){
  let tint=select(mix(vec3f(.65,.65,.67),vec3f(1.12,1.06,.96),rnd),
                  mix(vec3f(.61,.55,.51),vec3f(1.13,1.12,1.03),rnd),m==1);
  if(!horizontal){
   let wash=smoothstep(.24,.82,response.w)*(.46+.54*exp(-p.y*.19));
   albedo*=1.-wash*select(.26,.51,c.params.z==1. || c.params.z==3. || c.params.z>=5.);
   relief=clamp(1.+(relief-1.)*1.56,.42,1.65);
  }
  let foot=.69+.31*smoothstep(.06,1.8,p.y);
  color=albedo*tint*relief*response.z*foot*(1.06-.19*response.w);
  if(shaded && !horizontal){
   // Metal spandrels have no masonry coursing.
   if(bay.tone.r<.5){color=vec3f(.62,.61,.58)*(.94+.06*grain);}
   color*=bay.tone*bay.depth;
  }
  if(horizontal){color*=.52;}
  spec=.085*(1.-response.y);
 }else if(m==72){
  color=mix(vec3f(.5,.47,.42),albedo,.42)*relief*vec3f(1.08,1.02,.92);
  if(horizontal){color*=.84;}
 }else if(m==66){
  color=vec3f(.5,.43,.33)*(.84+.24*grain);
 }else if(m==61 || m==67){
  // Cedar staves, doors and benches.
  let stave=fract(face*select(3.2,6.,m==61));
  color=mix(vec3f(.3,.2,.125),vec3f(.44,.33,.23),hash(vec2f(floor(face*select(3.2,6.,m==61)),rnd)))*(.72+.28*smoothstep(0.,.12,stave));
  if(m==61 && abs(fract(p.y*1.15)-.5)>.46){color*=.45;}
 }else if(m==60 || m==69){
  let metal=array<vec3f,4>(vec3f(.17,.2,.235),vec3f(.245,.4,.345),vec3f(.33,.19,.135),vec3f(.2,.2,.2))[seed%4u];
  color=metal*(.8+.2*smoothstep(0.,.1,fract(face*1.6)))*(.9+.16*hash(vec2f(floor(face*1.6),rnd)));
 }else if(m==71){
  color=array<vec3f,4>(vec3f(.78,.72,.6),vec3f(.66,.2,.11),vec3f(.12,.33,.35),vec3f(.76,.5,.14))[seed%4u];
 }else {color*=.91+.14*grain;}
 // Relic Mode 2 (1,104 B) dynamic canyon occlusion & stress darkening on adjacent facades & wet asphalt.
 let cOcc=sampleCollapseOcclusion(p,n);
 if(m!=21 && m!=24){
  color*=clamp(1.-cOcc.x*.52-cOcc.y*.45-cOcc.z*.35,.22,1.);
 }
 let roadRefl=roadReflection*(1.-cOcc.w*.72);
 if(nightScene()){
  // Use the actual facade, shop recesses, traffic signals and wet road.
  // Warm shop spill on one side of the street, cooler lamps on the other.
  let warm=vec3f(1.,.565,.239);
  let cool=vec3f(.19,.78,.98);
  let lamp=select(select(warm,cool,p.x>0.),lampTint(p.x),district);
  let d=lampOffset(p,district);
  let pool=lampVisibility*18./(18.+dot(d,d));
  let ambient=vec3f(.112,.156,.223)+lamp*.49*pool;
  var night=color*ambient;
  if(pane && !horizontal){
   let window=select(warm,vec3f(.62,.81,1.),hash(floor(st/vec2f(2.,3.45))+rnd)>.72);
   night+=emit*window*1.52;
  }else if(m==13){
   night+=color*shopLight(p)*step(abs(p.x),20.)*.5;
  }else if(m==21 || m==24){
   night+=select(lamp*2.,emit*1.7,m==24);
  }else if(m==12){
   let streak=exp(-abs(abs(p.x)-5.9)*1.9)*(.65+.35*grain);
   night+=roadRefl+lamp*(.042+.42*streak)*pool;
  }
  if(district){
   let glow=districtLight(seed);
   // Shop light pools on the pavement and reaches the near lane.
   let spill=shopLight(p)*step(abs(p.x),20.);
   let reach=exp(-max(0.,12.6-abs(p.x))*.3);
   let band=reach*(.58+.42*grain);
   // Soot takes the colour out of masonry, paint and planting.
   let value=dot(color,vec3f(.3,.59,.11));
   let soot=mix(vec3f(value)*select(vec3f(1.,.98,.93),vec3f(1.,.99,.96),noir),color,select(.34,.26,noir));
   let glowward=select(vec3f(.5,.285,.12),vec3f(.16,.095,.046),noir)*(max(0.,n.z)+.3*abs(n.x))*smoothstep(2.,46.,p.y);
   let skylight=select(vec3f(.135,.172,.188),vec3f(.1,.1,.1),noir)*(.72+.5*n.y)+moonlight()*sun;
   if(m==21){night=lamp*2.;}
   else if(m==12){
    let asphalt=select(vec3f(.3,.32,.335),vec3f(.145,.146,.148),noir)*relief*relief*(.7+.6*response.w);
    night=soot*(asphalt+moonlight()*sun)+roadRefl*select(1.12,1.2,noir)+spill*band*select(.2,.14,noir)+
      lamp*value*(.3+.5*exp(-abs(abs(p.x)-6.6)*1.2))*pool*select(1.2,3.6,noir);
   }else if(m==14 || m==65){
    let patchy=hash(floor(p.xz*.7))*.3+.7*grain;
    night=select(vec3f(.034,.042,.039),vec3f(.019,.025,.028),noir)*(.7+.6*patchy)+lamp*.06*pool+moonlight()*sun*.12*patchy;
   }else if(pane && !horizontal){
    night=emit*mix(vec3f(.86,.91,.9),glow,.06)*select(.8,.58,noir)+soot*select(.05,.025,noir);
   }else if(m!=24){
    let near=reach*exp(-max(0.,p.y-1.)*.34);
    night=soot*(skylight+glowward+lamp*.66*pool+spill*near*select(.85,1.,noir));
   }
   if(collapseInfo.flashes[0].w>0.){night+=color*arcLight(p,n);}
   return vec4f(aerial(night,p),1.);
  }
  let haze=1.-exp(-.014*distance(p,c.eye.xyz));
  return vec4f(mix(night,vec3f(.16,.209,.287),haze),1.);
 }
 let gloss=skyColor(max(0.,reflectedRay.y))*(.39+.59*max(reflectedRay.y,0.));
 var lit=color*(vec3f(.62,.69,.78)+vec3f(.63,.54,.39)*sun);
 if(clearSky()){
  // Cool open shade against a low warm key, with street bounce under it.
  let bounce=vec3f(.13,.1,.065)*exp(-p.y*.07)*(1.-max(0.,n.y));
  lit=color*(vec3f(.37,.44,.55)*(.82+.24*n.y)+bounce+vec3f(1.5,1.08,.66)*sun);
 }
 let result=mix(lit,gloss,spec)+emit;
 return vec4f(atmosphere(result,p,.004),1.);
}
// Depth-tested pools sit just above road level, below curbs and tires.
// Draw one bounded quad per car, avoiding a per-pixel loop over traffic.
struct Beam {
 @builtin(position) pos:vec4f,
 @location(0) local:vec2f,
 @location(1) world:vec3f,
 @location(2) brake:f32,
}
@vertex fn beam(@builtin(vertex_index) i:u32,@builtin(instance_index) instance:u32,@location(0) center:vec3f,
 @location(1) dims:vec3f,@location(2) code:vec2u)->Beam {
 let k=array<u32,6>(0,1,2,2,1,3)[i%6u];
 var o:Beam;
 o.local=vec2f((f32(k&1)+f32(i/6u))*1.5-4.5,f32(k>>1)*23.-8.);
 let extra=max(0.,traffic[instance].body.y-2.4);
 o.world=vec3f(center.x,0.,center.z)+turn(vec3f(o.local.x,.012,o.local.y+sign(o.local.y)*extra),dims.x);
 o.world.y+=surfaceAt(o.world.x,o.world.z)+crown(o.world.x);
 o.pos=select(project(o.world),vec4f(2.,2.,2.,1.),center.y>12.);
 o.brake=f32(code.x&1u);
 return o;
}
@fragment fn lightPool(b:Beam)->@location(0) vec4f{
 let z=b.local.y;
 let x=abs(b.local.x);
 let forward=z>0.;
 let spread=select(.21+.055*abs(z),.27+.135*abs(z),forward);
 let side=(x-.68)/spread;
 let falloff=select(.35+.4*b.brake,.31,forward)*exp(-side*side);
 let fade=smoothstep(1.65,2.48,abs(z))*(1.-smoothstep(2.5,select(8.,15.,forward),abs(z)));
 let grit=.64+.45*hash(floor(b.world.xz*55.));
 let tint=select(vec3f(1.,.044,.01),headlamp(vec3f(.66,.84,1.)),forward);
 // The wet mirror already carries Noir's tail lamps. A painted pool would tint the road.
 let rear=select(.3,.05,c.params.z==6.);
 let strength=select(1.,select(rear,.42,forward)*.62,c.params.z>=5.);
 return vec4f(tint,strength*falloff*fade*grit*exp(-.027*distance(b.world,c.eye.xyz)));
}

struct Drop { @builtin(position) pos:vec4f, @location(0) uv:vec2f, @location(1) alpha:f32 }
@vertex fn spray(@builtin(vertex_index) i:u32,@location(6) point:vec4f)->Drop{
 var o:Drop;
 let corner=vec2f(f32((i<<1)&2),f32(i&2))*2.-1.;
 let rain=point.w<0.;
 let lift=select(surfaceAt(point.x,point.z)+crown(point.x),0.,rain);
 o.pos=project(point.xyz+vec3f(0.,lift,0.));
 o.uv=corner;
 o.pos.x+=corner.x*select(point.w,.009,rain)/c.eye.w+select(0.,corner.y*.017,rain);
 o.pos.y+=corner.y*select(point.w,.15,rain);
 o.alpha=select(.75,.52,rain);
 // Rain between the eye and the moon lights up.
 if(c.params.z>=5.){o.alpha*=.85+2.6*pow(saturate(dot(normalize(point.xyz-c.eye.xyz),moonDir)),14.);}
 return o;
}
@fragment fn splash(d:Drop)->@location(0) vec4f{
 let mask=d.alpha*max(0.,1.-dot(d.uv,d.uv));
 if(c.params.z==5.){return vec4f(.4,.4,.39,mask*.38);}
 if(c.params.z==6.){return vec4f(.29,.28,.26,mask*.3);}
 return vec4f(.86,.94,1.,mask);
}

// Steam from grates and food carts, lit by the shops it drifts past.
struct Puff { @builtin(position) pos:vec4f, @location(0) uv:vec2f, @location(1) world:vec3f, @location(2) life:vec2f }
@vertex fn vent(@builtin(vertex_index) i:u32,@builtin(instance_index) instance:u32,@location(0) source:vec4f)->Puff {
 let k=array<u32,6>(0,1,2,2,1,3)[i%6u];
 let puff=f32(i/6u);
 let seed=f32(instance)*3.7+puff*11.3;
 let age=fract(c.clock.x*(.13+.03*fract(seed*.37))+puff/7.);
 let uv=vec2f(f32(k&1u),f32(k>>1u))*2.-1.;
 let size=source.w*(.35+1.5*age);
 let drift=vec3f(.9*age*age+.25*sin(seed+age*4.),age*source.w*3.4,-.8*age);
 let across=vec3f(cos(c.params.x),0.,-sin(c.params.x));
 let vShift=cityTileShift(source.z,c.screen.w);
 let vPos=vec3f(source.x,source.y+surfaceAt(source.x,source.z+vShift),source.z+vShift);
 var o:Puff;
 o.world=vPos+drift+across*uv.x*size+vec3f(0.,uv.y*size,0.);
 o.pos=project(o.world);
 o.uv=uv;
 o.life=vec2f(age,seed);
 return o;
}
@fragment fn steam(o:Puff)->@location(0) vec4f {
 let r=dot(o.uv,o.uv);
 if(r>1.){discard;}
 let churn=swell(o.uv*2.1+vec2f(o.life.y,o.life.y*.7-c.clock.x*.5))*.65+swell(o.uv*4.7+vec2f(o.life.y*1.9,-c.clock.x*.8))*.35;
 let body=smoothstep(.28,.85,churn+.35*(1.-r))*(1.-r)*smoothstep(0.,.12,o.life.x)*(1.-o.life.x);
 let near=smoothstep(1.5,5.,distance(o.world,c.eye.xyz));
 let noir=c.params.z==6.;
 let light=select(vec3f(.2,.23,.25),vec3f(.15,.145,.135),noir)+shopLight(o.world)*.85+lampTint(o.world.x)*select(.14,.24,noir);
 return vec4f(develop(light,o.world),body*.5*near);
}

// Halve the wet mirror for rough asphalt.
@group(0) @binding(30) var wider:texture_2d<f32>;
@fragment fn halve(@builtin(position) pixel:vec4f)->@location(0) vec4f {
 let size=vec2f(textureDimensions(wider));
 let uv=pixel.xy*2./size;
 let d=.5/size;
 let sum=textureSampleLevel(wider,linearSampler,uv+d,0.).rgb+textureSampleLevel(wider,linearSampler,uv-d,0.).rgb+
  textureSampleLevel(wider,linearSampler,uv+d*vec2f(1.,-1.),0.).rgb+textureSampleLevel(wider,linearSampler,uv+d*vec2f(-1.,1.),0.).rgb;
 return vec4f(sum*.25,1.);
}
// Lathed capsule with independently sized ends for each articulated segment.
struct Limb {
 @builtin(position) pos:vec4f,
 @location(0) normal:vec3f,
 @location(1) color:vec3f,
 @location(2) @interpolate(flat) solid:f32,
 @location(3) world:vec3f,
}
@vertex fn limb(@builtin(vertex_index) id:u32,@location(0) a:vec4f,
 @location(1) b:vec4f,@location(2) color:vec4f)->Limb {
 let cell=id/6;
 let k=array<u32,6>(0,1,2,2,1,3)[id%6];
 let angle=f32(cell%12+(k&1))*6.2831853/12.;
 let ring=cell/12+(k>>1);
 let axis=normalize(b.xyz-a.xyz);
 let u=normalize(cross(axis,select(vec3f(0,0,1),vec3f(1,0,0),abs(axis.z)>.93)));
 let end=select(a,b,ring>3);
 let lat=(f32(ring)-select(3.,4.,ring>3))*.5235988;
 let n=axis*sin(lat)+(u*cos(angle)+cross(axis,u)*sin(angle))*cos(lat);
 let worldPos=end.xyz+n*end.w;
 var o:Limb;
 o.pos=project(worldPos);
 o.normal=n;
 o.color=color.xyz;
 o.solid=color.w;
 o.world=worldPos;
 return o;
}
@fragment fn suit(o:Limb)->@location(0) vec4f {
 let n=normalize(o.normal);
 let eye=mirrorEye();
 let view=normalize(eye-o.world);
 let fresnel=1.-saturate(abs(dot(n,view)));
 let lit=.59+.46*max(0.,dot(n,sunDir()))+.17*n.y;
 let hero=o.solid<.5;
 let rim=pow(fresnel,select(3.,2.15,hero));
 let crisp=pow(fresnel,3.8);
 if(c.params.z>=5. && o.color.x<=1.){
  let noir=c.params.z==6.;
  let value=dot(o.color,vec3f(.3,.59,.11));
  let soaked=mix(vec3f(value),o.color,select(.62,.5,noir))*(.1+.36*lit)*select(1.,.72,noir);
  if(hero){
   // Dual-tone neon avenue rim (warm amber signage left, cool cyan right) plus
   // moonlight crown rim so the swinging silhouette separates cleanly from dark streets.
   let warmRim=select(vec3f(1.,.52,.22),vec3f(.86,.56,.3),noir);
   let coolRim=select(vec3f(.26,.86,1.),vec3f(.62,.72,.82),noir);
   let sideTint=mix(warmRim,coolRim,smoothstep(-.45,.45,n.x));
   let crownRim=moonlight()*select(.55,.45,noir)*saturate(n.y+.35);
   let heroRim=(sideTint*(.58+.42*abs(n.x))+crownRim)*rim+mix(sideTint,vec3f(.95,.97,1.),.35)*crisp*.55;
   return vec4f(exposed(soaked+heroRim),o.solid);
  }
  let edge=select(vec3f(.62,.4,.2),vec3f(.7,.42,.2),noir)*(.45+.55*abs(n.x))+moonlight()*.3*saturate(n.y+.35);
  return vec4f(exposed(soaked+edge*rim),o.solid);
 }
 if(clearSky() && o.color.x<=1.){
  let key=max(0.,dot(n,sunDir()));
  return vec4f(o.color*(vec3f(.46,.5,.57)+.14*n.y+vec3f(.72,.56,.37)*key)+vec3f(.44,.31,.17)*rim*(.4+.6*key),o.solid);
 }
 return vec4f(select(o.color*lit+vec3f(.22,.28,.31)*rim*select(1.,1.45,hero),o.color,o.color.x>1.),o.solid);
}

// Wingsuit fabric triangles written by swing/motion.blood.
struct Fabric {
 @builtin(position) pos:vec4f,
 @location(0) normal:vec3f,
 @location(1) color:vec3f,
 @location(2) world:vec3f,
}
@vertex fn membrane(@location(0) p:vec3f,@location(1) normal:vec3f,@location(2) color:vec3f)->Fabric {
 var o:Fabric;
 o.pos=project(p);
 o.normal=normal;
 o.color=color;
 o.world=p;
 return o;
}
@fragment fn fabric(o:Fabric)->@location(0) vec4f {
 let eye=mirrorEye();
 let view=normalize(eye-o.world);
 var n=normalize(o.normal);
 if(dot(n,view)<0.){n=-n;}
 let key=max(0.,dot(n,sunDir()));
 let rim=pow(1.-saturate(dot(n,view)),3.);
 // Ripstop weave, fading out before it can shimmer.
 let weave=1.+.07*sin(o.world.x*90.)*sin(o.world.z*90.)*(1.-smoothstep(3.,9.,distance(eye,o.world)));
 if(c.params.z>=5.){
  let noir=c.params.z==6.;
  let value=dot(o.color,vec3f(.3,.59,.11));
  let cloth=mix(vec3f(value),o.color,select(.72,.5,noir))*(.2+.24*max(0.,n.y)+.3*key)*weave;
  let edge=select(vec3f(.34,.24,.2),vec3f(.4,.26,.14),noir)*rim+o.color*.06;
  return vec4f(exposed(cloth+edge),0.);
 }
 return vec4f(o.color*(vec3f(.46,.5,.57)+.14*n.y+vec3f(.72,.56,.37)*key)*weave,0.);
}

// The MSAA resolve carries rig coverage in inverse alpha. Exclude those
// samples from the shutter so the line stays sharp all the way to the wall.
@group(0) @binding(13) var frame:texture_2d<f32>;
@group(0) @binding(14) var shutterSampler:sampler;
@group(0) @binding(15) var<uniform> lens:vec4f;
@fragment fn shutter(@builtin(position) pixel:vec4f)->@location(0) vec4f {
 let size=vec2f(textureDimensions(frame));
 let uv=pixel.xy/size;
 let src=textureLoad(frame,vec2i(pixel.xy),0);
 let offset=uv-vec2f(.5,.48);
 let edge=smoothstep(.19,.63,length(offset));
 if(edge<.001 || src.a<.01){return vec4f(src.rgb,1);}
 let intensity=lens.x*edge;
 let flow=offset-vec2f(lens.y,lens.z)*.067;
 let streak=flow*intensity*.118;
 var sum=src.rgb;
 var weight=1.;
 for(var i=1;i<=10;i++){
  let t=f32(i)/10.;
  let sample=textureSampleLevel(frame,shutterSampler,uv-streak*t,0.);
  let w=sample.a*(1.-.63*t);
  sum+=sample.rgb*w;
  weight+=w;
 }
 let dir=flow*size;
 let angle=atan2(dir.y,dir.x);
 let lane=floor(angle*119.);
 let dash=hash(vec2f(lane,31.));
 let wind=pow(dash,11.)*smoothstep(.2,.85,fract(length(offset)*2.-lens.w*1.8+dash));
 let tunnel=sum/weight*(1.-.32*intensity)+vec3f(.72,.91,1.)*.18*wind*intensity*smoothstep(0.,.5,dot(src.rgb,vec3f(.3,.59,.11)));
 return vec4f(mix(src.rgb,tunnel,src.a),1);
}

@group(0) @binding(20) var leafMap:texture_2d_array<f32>;
@group(0) @binding(21) var leafSampler:sampler;
struct Grove {
 @builtin(position) pos:vec4f,
 @location(0) world:vec3f,
 @location(1) uv:vec2f,
 @location(2) tint:vec3f,
 @location(3) @interpolate(flat) layer:i32,
 @location(4) normal:vec3f,
}
fn bend(p:vec3f)->vec3f {
 let wind=sin(p.z*.42+c.clock.x*1.46)+.42*sin(p.x*1.32+c.clock.x*2.2);
 return p+vec3f(.011,0.,.004)*max(0.,p.y-2.)*wind;
}
@vertex fn branch(@builtin(vertex_index) id:u32,@location(0) a:vec4f,
 @location(1) b:vec4f,@location(2) style:vec4f)->Grove{
 let k=array<u32,6>(0,1,2,2,1,3)[id%6];
 let tShift=cityTileShift(a.z,c.screen.w);
 let tLift=surfaceAt(a.x,a.z+tShift);
 let tOff=vec3f(0.,tLift,tShift);
 if(style.z>0.){
  var base:Grove;
  base.uv=vec2f(f32(k&1),f32(k>>1))*2.-1.;
  base.world=a.xyz+tOff+vec3f(base.uv.x,0.,base.uv.y)*select(.64,1.,style.z>1.);
  base.pos=project(base.world);
  if(id>=6){base.pos=vec4f(2,2,2,1);}
  base.layer=-1-i32(style.z);
  base.tint=vec3f(.14,.105,.071);
  return base;
 }
 let t=f32(id/6+(k&1))/7.;
 let angle=t*6.2831853;
 let axis=normalize(b.xyz-a.xyz);
 let tangent=normalize(cross(axis,select(vec3f(0,0,1),vec3f(1,0,0),abs(axis.z)>.95)));
 let n=tangent*cos(angle)+cross(axis,tangent)*sin(angle);
 let end=select(a,b,k>1);
 var o:Grove;
 o.world=bend(end.xyz+n*end.w)+tOff;
 o.pos=project(o.world);
 o.tint=vec3f(.28,.198,.137)*style.x*(.64+.57*max(0.,dot(n,vec3f(.36,.78,-.55))));
 o.uv=vec2f(t*end.w*6.28,o.world.y);
 o.layer=-1;
 return o;
}
@vertex fn sprig(@builtin(vertex_index) id:u32,@location(0) center:vec4f,
 @location(1) rotation:vec4f,@location(2) tint:vec4f)->Grove{
 let k=array<u32,6>(0,1,2,2,1,3)[id];
 let tShift=cityTileShift(center.z,c.screen.w);
 let tLift=surfaceAt(center.x,center.z+tShift);
 let a=rotation.x;
 let side=vec3f(-sin(a),0,cos(a));
 let dir=vec3f(cos(a)*cos(rotation.y),sin(rotation.y),sin(a)*cos(rotation.y));
 let across=side*cos(rotation.z)+cross(dir,side)*sin(rotation.z);
 var o:Grove;
 o.uv=vec2f(f32(k&1),f32(k>>1));
 let wave=.039*sin(3.1*c.clock.x+tint.w+center.x*1.7+center.z);
 o.world=bend(center.xyz+center.w*((o.uv.y-.5)*dir+(o.uv.x-.5)*across))+vec3f(wave,.36*wave,0.)*o.uv.y+vec3f(0.,tLift,tShift);
 o.pos=project(o.world);
 o.tint=tint.rgb;
 o.normal=cross(dir,across);
 o.layer=i32(rotation.w);
 return o;
}
@fragment fn cutLeaves(o:Grove){
 if(textureSample(leafMap,leafSampler,o.uv,o.layer).a<.42){discard;}
}
@fragment fn foliage(o:Grove)->@location(0) vec4f{
 let sample=textureSample(leafMap,leafSampler,o.uv,max(0,o.layer));
 let light=sunlight(o.world+vec3f(0,.075,0));
 let sun=textureSampleCompareLevel(depthMap,compare,light.xy*vec2f(.5,-.5)+.5,light.z-.00018);
 var color=o.tint;
 var coverage=1.;
 if(o.layer< -1){
  let d=length(o.uv);
  if(o.layer== -3 && d> .89+.07*hash(floor(o.uv*20.))){discard;}
  color*=.67+.5*hash(floor(o.uv*73.));
  if(o.layer== -2 && d>.5){
   let metal=fract(o.uv.x*14.)<.54 || fract(o.uv.y*4.)<.08 || max(abs(o.uv.x),abs(o.uv.y))>.92;
   color=select(vec3f(.053,.042,.031),vec3f(.156,.164,.164),metal);
  }
  color*=.66+.44*sun;
 }else if(o.layer<0){
  let bark=hash(floor(o.uv*vec2f(49.,4.)));
  color*=mix(.7,1.22,bark)*(.71+.38*sun);
 }else{
  coverage=smoothstep(.22,.62,sample.a);
  if(coverage<.03 || (c.params.w==1. && coverage<.45)){discard;}
  let leaf=sample.rgb/max(sample.a,.01);
  // Two-sided diffuse response and warm transmitted light on thin backlit tips.
  let lightDir=sunDir();
  let eye=normalize(c.eye.xyz-o.world);
  let normal=normalize(o.normal+vec3f(.22*(leaf.r-.7),.18*leaf.g,0.));
  let facing=dot(normal,lightDir);
  let transmission=saturate(-facing*sign(dot(normal,eye)));
  let rim=pow(saturate(dot(-eye,lightDir)),3.);
  let clear=select(.19,1.,c.params.z==0. || c.params.z==2.);
  let direct=clear*sun;
  let sky=.55+.26*abs(normal.y);
  color*=leaf.r*(sky*vec3f(.83,.98,1.13)+direct*(.32+.91*abs(facing))*vec3f(1.13,.94,.58));
  color+=vec3f(.32,.295,.049)*(.39+.61*leaf.g)*direct*(transmission+.64*rim);
  color=mix(vec3f(.134,.102,.057),color,leaf.b);
 }
 let dist=distance(o.world,c.eye.xyz);
 if(nightScene()){
  if(c.params.z>=5.){
   let value=dot(color,vec3f(.3,.59,.11));
   let lampX=vec3f(abs(o.world.x)-6.6,o.world.y-surfaceAt(o.world.x,o.world.z)-8.02,abs(fract((o.world.z-lampBlock(o.world.z))/27.+.5)-.5)*27.);
   let lit=lampTint(o.world.x)*.75*9./(9.+dot(lampX,lampX));
   let sky=select(vec3f(.19,.235,.24),vec3f(.1,.122,.14),c.params.z==6.);
   // Backlit leaves pass some moonlight and catch the rest along their edges.
   let through=pow(saturate(dot(normalize(o.world-c.eye.xyz),moonDir)),5.);
   let moon=moonlight()*moonVisible(o.world+vec3f(0.,.075,0.))*(.22+.9*through);
   return vec4f(aerial(mix(vec3f(value),color,select(.3,.1,c.params.z==6.))*(sky+lit+moon),o.world),coverage);
  }
  return vec4f(mix(color*vec3f(.32,.34,.42),vec3f(.16,.209,.287),1.-exp(-.004*dist)),coverage);
 }
 if(clearSky()){color=mix(vec3f(dot(color,vec3f(.3,.59,.11))),color,.74)*vec3f(1.04,.95,.92);}
 return vec4f(atmosphere(color,o.world,.004),coverage);
}

// Camera-space motion and focus share the resolved scene and main-pass depth.
struct Exposure { previous:Camera, lens:vec4f, glow:vec4f, grade:vec4f }
@group(0) @binding(23) var sceneDepth:texture_depth_multisampled_2d;
@group(0) @binding(24) var<uniform> exposure:Exposure;
@group(0) @binding(25) var<storage,read> priorPose:array<vec4f>;
fn linearDepth(pixel:vec2i)->f32 {
 return .12/max(.00001,1.-textureLoad(sceneDepth,pixel,0));
}
fn rollXY(xy:vec2f,angle:f32)->vec2f{
 return xy*cos(angle)+vec2f(-xy.y,xy.x)*sin(angle);
}
fn pitchCS(camera:Camera)->vec2f{
 if(camera.clock.z==0.){return vec2f(.996,.089);}
 return vec2f(cos(camera.clock.z),sin(camera.clock.z));
}
fn unproject(uv:vec2f,z:f32)->vec3f{
 let ndc=(uv-.5)*vec2f(2.*c.eye.w,-2.);
 let xy=rollXY(ndc*z/c.params.y,-c.clock.w);
 let cs=pitchCS(c);
 let r=vec3f(xy.x,xy.y*cs.x-z*cs.y,z*cs.x+xy.y*cs.y);
 return c.eye.xyz+turn(vec3f(r.x,r.yz/dot(cs,cs)),c.params.x);
}
fn viewPoint(world:vec3f,cam:Camera)->vec3f{
 let r=turn(world-cam.eye.xyz,-cam.params.x);
 let cs=pitchCS(cam);
 return vec3f(rollXY(vec2f(r.x,r.y*cs.x+r.z*cs.y),cam.clock.w),r.z*cs.x-r.y*cs.y);
}
fn exposureVector(pixel:vec2f,z:f32,tag:u32)->vec2f{
 let size=c.screen.xy;
 let uv=pixel/size;
 var world=unproject(uv,z);
 if(tag<=arrayLength(&traffic)){
  let current=traffic[tag-1].pose;
  let old=priorPose[tag-1];
  let q=world.xz-current.xy;
  // Reject partial MSAA coverage masquerading as an unrelated vehicle.
  let body=traffic[tag-1].body;
  let reach=max(body.y,body.z)+1.7;
  if(dot(q,q)>reach*reach || world.y>max(3.,body.w+.3)){return vec2f(0.);}
  let local=vec2f(dot(q,vec2f(current.z,-current.w)),dot(q,current.wz));
  let prior=old.xy+vec2f(old.z,-old.w)*local.x+old.wz*local.y;
  world=vec3f(prior.x,world.y,prior.y);
 }else if(tag!=255u){return vec2f(0.);}
 let cam=exposure.previous;
 let p=viewPoint(world,cam);
 if(p.z<.12){return vec2f(0.);}
 let before=.5+p.xy*vec2f(.5/cam.eye.w,-.5)*cam.params.y/p.z;
 let motion=(before-uv)*size*exposure.lens.x;
 return motion*min(1.,64./max(1.,length(motion)));
}
fn finishLens(color:vec3f,xy:vec2f)->vec4f{
 let grade=exposure.grade;
 let uv=xy/c.screen.xy-.5;
 let edge=smoothstep(.085,.49,dot(uv,uv));
 let noise=(hash(floor(xy))-.5)*grade.z*.093;
 return vec4f(color*grade.x*(1.-grade.y*edge)+noise,1.);
}
@fragment fn expose(@builtin(position) pixel:vec4f)->@location(0) vec4f{
 let pos=vec2i(pixel.xy);
 let src=textureLoad(frame,pos,0);
 let tag=u32(round(src.a*255.));
 let hero=tag==u32(exposure.lens.y)+1u;
 let z=linearDepth(pos);
 if(tag==0u || z>1000.){return finishLens(src.rgb,pixel.xy);}
 var streak=vec2f(0.);
 if(exposure.lens.x>0. && !hero){streak=exposureVector(pixel.xy,z,tag);}
 let focus=exposure.lens.z;
 // Keep the tracked car sharp across its entire wheelbase.
 let trackHero=hero && exposure.glow.z>0.;
 let radius=select(min(19.,abs(1./focus-1./z)*exposure.lens.w*c.screen.y*.023),0.,trackHero);
 let bloom=exposure.glow.y;
 if(length(streak)<.65 && radius<.6 && bloom==0.){return finishLens(src.rgb,pixel.xy);}
 let count=select(8,16,radius>.6 || bloom>0.);
 var sum=src.rgb;
 var weight=1.;
 var light=vec3f(0.);
 var disk=vec2f(1.,0.);
 for(var i=0;i<count;i++){
  let t=(f32(i)+.5)/f32(count);
  disk=vec2f(-.737369*disk.x-.67549*disk.y,.67549*disk.x-.737369*disk.y);
  let tap=vec2i(pixel.xy+streak*t+disk*sqrt(t)*radius);
  let coord=clamp(tap,vec2i(0),vec2i(c.screen.xy)-1);
  let sample=textureLoad(frame,coord,0);
  let dz=abs(linearDepth(coord)-z);
  if(abs(sample.a-src.a)<.002 && dz<max(.13,z*.066)){
   sum+=sample.rgb;
   weight+=1.;
  }
  if(bloom>0.){
   let bp=clamp(vec2i(pixel.xy+disk*(.8+t*t*c.screen.y*.016)),vec2i(0),vec2i(c.screen.xy)-1);
   let bright=textureLoad(frame,bp,0);
   let l=max(bright.r,max(bright.g,bright.b));
   if(abs(linearDepth(bp)-z)<max(.22,z*.087) && bright.a>.0){
    light+=bright.rgb*smoothstep(exposure.glow.x,1.01,l);
   }
  }
 }
 return finishLens(sum/weight+light*(bloom/f32(count)),pixel.xy);
}

struct Flight { origin:vec4f, air:vec4f }
@group(0) @binding(40) var<uniform> flight:Flight;
@vertex fn transport(@location(0) p:vec3f,@location(1) n:vec3f,@location(2) color:vec3f)->Fabric {
 var q=p;
 var normal=n;
 if(p.z==10.55 && abs(p.x)>2.5){
  let hub=vec2f(sign(p.x)*4.52,1.57);
  q=vec3f(hub+rollXY(p.xy-hub,flight.origin.w*35.),p.z);
 }
 let angle=-min(.53,flight.air.x*.23);
 q=vec3f(rollXY(q.xy,angle),q.z)+flight.origin.xyz;
 normal=vec3f(rollXY(normal.xy,angle),normal.z);
 return Fabric(project(q),normal,color,q);
}
@fragment fn enamel(o:Fabric)->@location(0) vec4f {
 let v=normalize(c.eye.xyz-o.world);
 let n=normalize(o.normal)*select(-1.,1.,dot(v,o.normal)>0.);
 let l=sunDir();
 let h=normalize(l+v);
 let nv=saturate(dot(n,v));
 let nl=saturate(dot(n,l));
 let rough=select(.34,.18,o.color.b>o.color.r*2.);
 let a2=pow(rough,4.);
 let d=1.+(a2-1.)*pow(saturate(dot(n,h)),2.);
 let k=pow(rough+1.,2.)*.125;
 let f=.045+.955*pow(1.-saturate(dot(h,v)),5.);
 let spec=f*a2/(12.566*d*d*mix(nv,1.,k)*mix(nl,1.,k));
 let local=o.world-flight.origin.xyz;
 let cabin=smoothstep(1.,3.1,local.z)*(1.-smoothstep(1.4,1.75,length(local.xy-vec2f(0,.25))));
 let night=c.params.z>=5.;
 let sky=select(vec3f(.56,.68,.84),vec3f(.19,.29,.48),night);
 let fill=sky*(.46+.34*n.y)+vec3f(.13,.079,.05)*(1.-n.y);
 let direct=select(vec3f(1.2,1.,.7),vec3f(.6,.78,1.),night);
 let light=fill+direct*nl+vec3f(1.45,.69,.25)*cabin;
 let rim=pow(1.-nv,4.)*sky;
 let rgb=o.color*light+nl*spec*direct+rim;
 return vec4f(select(rgb,o.color,max(o.color.r,o.color.g)>1.),0.);
}

// Camera-relative grid, world-stable lot IDs. The last rows dissolve into aerial haze.
struct Tower {
 @builtin(position) pos:vec4f,
 @location(0) world:vec3f,
 @location(1) face:vec3f,
 @location(2) @interpolate(flat) seed:f32,
}
@vertex fn skyline(@builtin(vertex_index) id:u32,@builtin(instance_index) instance:u32)->Tower {
 let lot=instance/2u;
 let cell=floor(c.eye.xz/vec2f(54.,61.))+vec2f(f32(lot%89u)-44.,f32(lot/89u)-10.);
 let center=(cell+.5)*vec2f(54.,61.);
 let radius=distance(c.eye.xz,center);
 let seed=hash(cell);
 let district=swell(cell*.119);
 let crown=(instance&1u)==1u;
 let packed=abs(center.x)<128. && center.y>c.screen.w-140. && center.y<c.screen.w+580.;
 let lane=abs(center.x)<65. && center.y<c.screen.w-140.;
 let height=(24.+(27.+145.*district)*seed*seed+76.*smoothstep(.92,1.,seed))
    *select(1.,.31,lane)*smoothstep(29.,78.,c.eye.y)*(1.-smoothstep(1650.,2270.,radius));
 if(packed || height<1. || (crown && (radius>1150. || seed<.42))){
  return Tower(vec4f(0,0,-1,1),vec3f(0),vec3f(0),0.);
 }
 let size=vec2f(21.,24.)+vec2f(hash(cell+9.),hash(cell-31.))*vec2f(18.,21.);
 let q=vec3f(f32(id&1u),f32((id>>1u)&1u),f32((id>>2u)&1u))-.5;
 let local=select(select(q,q.yzx,id<16u),q.zxy,id<8u);
 let face=select(select(vec3f(0,0,1),vec3f(0,1,0),id<16u),vec3f(1,0,0),id<8u)*sign(q.z);
 let xz=center+local.xz*size*select(1.,.68,crown);
 let baseH=surfaceAt(center.x,center.y);
 let y=baseH+select(-8.+(local.y+.5)*(height+8.),height*(1.08+.18*local.y),crown);
 let world=vec3f(xz.x,y,xz.y);
 return Tower(project(world),world,face,seed);
}
@fragment fn farWindows(o:Tower)->@location(0) vec4f {
 let p=o.world;
 let uv=vec2f(p.x+p.z,p.y)/vec2f(3.1,3.55);
 let footprint=fwidth(uv);
 let aa=max(footprint,vec2f(.001))*.5;
 let window=1.-smoothstep(vec2f(.32,.24)-aa,vec2f(.32,.24)+aa,abs(fract(uv)-.5));
 let night=c.params.z>=5. || c.params.z==3.;
 let lit=step(.72,hash(floor(uv)+o.seed*23.));
 let pane=mix(lit*window.x*window.y,.082,smoothstep(.4,1.2,max(footprint.x,footprint.y)));
 let tint=select(vec3f(.35,.72,1.),vec3f(1.,.56,.23),o.seed>.45 || c.params.z==6.);
 let face=.58+.26*o.face.y+.31*dot(o.face,sunDir());
 var color=select(vec3f(.33,.34,.35),vec3f(.032,.045,.069),night)*face*(.6+.7*o.seed);
 if(abs(o.face.y)<.5){
  let band=1.-smoothstep(.22,.65,abs(fract((p.y+1.)/19.)-.5)*19.);
  color+=tint*(pane*select(.16,.79,night)+band*.32*step(.8,o.seed));
 }
 return vec4f(aerial(color,p),1.);
}

// ---------------------------------------------------------------------------
// Collapsing tower. plume.wgsl owns the geometry. The street lights it here.
// ---------------------------------------------------------------------------
// The warm and cool lamp rows meet gradually in dust and debris instead of at a seam down the middle.
fn lampBlend(x:f32)->vec3f {return mix(lampTint(-1.),lampTint(1.),smoothstep(-8.,8.,x));}
// Transformer arcs are brief point lights on the slab edges.
fn arcLight(p:vec3f,n:vec3f)->vec3f {
 var sum=0.;
 for(var i=0;i<4;i++){
  let f=collapseInfo.flashes[i];
  let d=f.xyz-p;
  let r2=dot(d,d);
  sum+=f.w*(.15+max(0.,dot(n,d*inverseSqrt(max(r2,.01)))))/(1.+r2*.012);
 }
 return vec3f(.62,.9,1.15)*sum;
}
// A hashed slope field whose variance moves from the normal into roughness as its cells
// shrink below a pixel (Toksvig / LEADR), so wet grit and glass glint close up and stay calm far off.
struct Micro { n:vec3f, kappa:f32 }
fn microNormal(n:vec3f,at:vec3f,grain:f32,sigma:f32,foot:f32)->Micro {
 // Cells halve as the lens closes in, so a glint stays a few pixels wide and never shows its square.
 let size=grain*exp2(floor(log2(clamp(foot*3./grain,.03,1.))));
 let seen=1.-smoothstep(.3,1.5,foot/size);
 let cell=floor(at/size);
 let tilt=vec3f(hash(cell.xy+cell.z*17.3),hash(cell.yz*1.31+cell.x*23.7),hash(cell.zx*1.73+cell.y*31.1))-.5;
 return Micro(normalize(n+tilt*2.*sigma*seen),sigma*sigma*(1.-seen*seen));
}
struct Ruin { albedo:vec3f, rough:f32, f0:f32, emit:vec3f }
fn ruinLight(m:Ruin,p:vec3f,n:vec3f,micro:Micro,ray:vec3f)->vec4f {
 let key=sunDir();
 let reach=select(keyReaches(p+n*.14),moonVisible(p+n*.14),c.params.z>=5.);
 let view=-ray;
 let noir=c.params.z==6.;
 let district=c.params.z>=5.;
 let occ=sampleCollapseOcclusion(p,n);
 let shade=clamp(1.-occ.x*.45-occ.y*.3-occ.z*.25,.25,1.);
 let facing=max(0.,dot(n,view));
 var diffuse:vec3f;
 var keyCol:vec3f;
 var gloss=vec3f(0.);
 if(nightScene()){
  let offset=lampOffset(p,district);
  let r2=dot(offset,offset);
  let lamp=-offset*inverseSqrt(max(r2,.01));
  let pool=18./(18.+r2);
  let tint=select(select(vec3f(1.,.565,.239),vec3f(.19,.78,.98),p.x>0.),lampBlend(p.x),district);
  let spill=shopLight(p)*exp(-max(0.,abs(p.x)-12.6)*.12)*exp(-max(0.,p.y-surfaceAt(p.x,p.z)-1.)*.12)*smoothstep(0.,4.,abs(p.x));
  keyCol=select(vec3f(.1,.14,.2),moonlight(),district);
  diffuse=select(vec3f(.112,.156,.223),select(vec3f(.135,.172,.188),vec3f(.1,.1,.1),noir),district)*(.72+.5*n.y)*shade;
  // Inside the cloud the dust itself is the fill light.
  let murk=collapseInfo.surge.z*smoothstep(1.2,.5,distance(p.xz,collapseInfo.origin.xz)/max(8.,collapseInfo.surge.x));
  diffuse+=airlight(vec3f(0.,.05,.9987))*murk*(.2+.34*max(0.,n.z)+.2*max(0.,n.y));
  diffuse+=keyCol*max(0.,dot(n,key))*reach+tint*pool*(.12+.75*max(0.,dot(n,lamp)))+spill*.7;
  let h=normalize(lamp+view);
  gloss+=tint*pool*max(0.,dot(n,lamp))*ggxAA(max(0.,dot(micro.n,h)),m.rough,micro.kappa)*.5;
 }else{
  let sun=max(0.,dot(n,key))*reach;
  keyCol=select(vec3f(.24,.24,.24),vec3f(1.5,1.08,.66),clearSky());
  diffuse=(select(vec3f(.62,.69,.78)*.8,vec3f(.37,.44,.55),clearSky())*(.82+.24*n.y)+vec3f(.13,.1,.065)*exp(-max(0.,p.y-surfaceAt(p.x,p.z))*.07)*(1.-max(0.,n.y)))*shade+keyCol*sun;
 }
 let arcs=arcLight(p,n);
 let halfway=normalize(key+view);
 gloss+=keyCol*max(0.,dot(n,key))*reach*ggxAA(max(0.,dot(micro.n,halfway)),m.rough,micro.kappa)*.6;
 let fresnel=m.f0+(1.-m.f0)*pow(1.-saturate(dot(micro.n,view)),5.);
 let bounce=reflect(ray,micro.n);
 let sky=select(skyColor(max(0.,bounce.y)),airlight(normalize(vec3f(bounce.x,max(.02,bounce.y),bounce.z))),clearSky() || district);
 gloss=min(gloss*m.f0*6.,vec3f(9.))+(sky+arcs*.4)*fresnel*(1.-m.rough)*(1.-m.rough)*mix(1.,reach,.3);
 let value=dot(m.albedo,vec3f(.3,.59,.11));
 let albedo=mix(vec3f(value),m.albedo,select(1.,select(.55,.2,noir),district));
 let lit=albedo*(diffuse+arcs)+gloss+m.emit;
 if(district || clearSky()){return vec4f(aerial(lit,p),1.);}
 return vec4f(atmosphere(lit,p,.014),1.);
}
// Crushed aggregate: pale stones in dark paste, with wet sand between them.
fn aggregate(at:vec3f,foot:f32)->vec4f {
 let broad=textureSampleLevel(billows,dustWrap,at/3.1,0.).a*.5+.5;
 let stones=textureSampleLevel(billows,dustWrap,at/1.9,0.).a*.5+.5;
 let stone=mix(.5,smoothstep(.42,.72,stones),1.-smoothstep(.05,.3,foot));
 let tone=mix(vec3f(.3,.285,.265),vec3f(.47,.445,.41),stone)*(.7+.55*broad);
 return vec4f(tone,stone);
}
// Broken concrete is lumpy. Two octaves of the curl volume tilt the normal where a pixel can resolve them.
fn fractured(n:vec3f,at:vec3f,foot:f32)->vec3f {
 let lumps=textureSampleLevel(billows,dustWrap,at/4.7,0.).rgb*.55+textureSampleLevel(billows,dustWrap,at/1.3,0.).rgb*.5*(1.-smoothstep(.03,.2,foot));
 return normalize(n+(lumps-n*dot(lumps,n))*(1.-smoothstep(.2,.9,foot)));
}
@fragment fn collapseDebrisFrag(o:DebrisOut)->@location(0) vec4f {
 let foot=length(fwidth(o.local));
 let p=o.world;
 let ray=normalize(p-mirrorEye());
 var n=normalize(o.normal);
 if(dot(n,ray)>0.){n=-n;}
 let kind=o.info.x;
 let rock=aggregate(o.local+o.info.y*3.7,foot);
 var m=Ruin(rock.rgb,mix(.34,.72,rock.a),.045,vec3f(0.));
 var grit=.05;
 var slope=.34;
 if(kind==SLAB){
  if(abs(o.normal.y)>.7){
   // Screeded deck above, soffit with service trays below.
   m.albedo=mix(rock.rgb,vec3f(.34,.33,.31),.55)*(1.-.35*step(.93,fract(o.local.x*.36)));
   m.rough=.6;
  }
  let rebar=step(.8,fract(o.local.x*2.1+o.local.z*2.1))*step(abs(abs(o.local.y)-.2),.05)*step(abs(o.normal.y),.6);
  m.albedo=mix(m.albedo,vec3f(.12,.07,.045),rebar);
 }else if(kind==CORE){
  m.albedo*=.55*(.75+.25*smoothstep(.02,.08,abs(fract(o.local.y*.42)-.5)));
 }else if(kind==CLADDING){
  if(o.info.z>.75){
   let bay=abs(fract(o.local.xy*vec2f(.42,.36)+.5)-.5);
   if(bay.x<.3 && bay.y<.32){
    m=Ruin(vec3f(.02,.028,.034),.12,.06,vec3f(0.));
    grit=.11;
    slope=.2;
   }else{m.albedo=vec3f(.43,.39,.33)*(.7+.5*rock.a);}
  }
 }else if(kind==REBAR){
  m=Ruin(vec3f(.17,.1,.065),.42,.3,vec3f(0.));
 }else if(kind==GLASS){
  m=Ruin(vec3f(.018,.03,.034),.07,.08,vec3f(0.));
  grit=.03;
  slope=.3;
 }else if(kind==STEEL){
  // Red-oxide primer worn through to dark mill scale where the section has buckled.
  let worn=smoothstep(.35,.7,rock.a*.6+o.info.w*.5);
  m=Ruin(mix(vec3f(.19,.085,.055),vec3f(.075,.08,.085),worn),mix(.55,.32,worn),.35,vec3f(0.));
  grit=.03;
  slope=.16;
 }else{
  let powder=smoothstep(.45,.95,n.y);
  m.albedo=mix(rock.rgb*(.55+.6*o.info.y),vec3f(.46,.43,.39),powder*.5);
  m.rough=mix(m.rough,.8,powder);
 }
 if(kind!=GLASS && kind!=STEEL && grit<.1){n=fractured(n,o.local+o.info.y*3.7,foot);}
 return ruinLight(m,p,n,microNormal(n,o.local+o.info.y,grit,slope,foot),ray);
}
// The standing elevation, drawn with the same bays, rooms and glass as the towers around it.
@fragment fn collapseShellFrag(o:ShellOut)->@location(0) vec4f {
 let foot=length(fwidth(o.local));
 let p=o.world;
 let ray=normalize(p-mirrorEye());
 var n=normalize(o.normal);
 if(dot(n,ray)>0.){n=-n;}
 let rock=aggregate(o.local+o.info.w*5.1,foot);
 var m=Ruin(rock.rgb,mix(.4,.75,rock.a),.045,vec3f(0.));
 var grit=.05;
 var slope=.3;
 if(o.info.x<.25){
  m.albedo=vec3f(.3,.28,.25)*(.6+.6*rock.a);
 }else if(o.info.x>.75){
  let side=o.wall<2u;
  let along=wallTangent(o.wall);
  var b:Hit;
  b.code=collapseInfo.facade.xy;
  b.size=collapseInfo.extents.xyz*vec3f(2.,1.,2.);
  b.local=vec3f(o.at.x,o.at.y,o.at.x);
  b.normal=wallNormal(o.wall);
  let span=select(b.size.x,b.size.z,side);
  let bay=elevation(b,o.at.x,span);
  let course=abs(fract(o.local.y/.62)-.5);
  let joint=(1.-smoothstep(.0,.03+foot,.5-course))*(1.-smoothstep(.05,.3,foot));
  m.albedo=vec3f(.46,.43,.38)*bay.tone*bay.depth*(.68+.5*(textureSampleLevel(billows,dustWrap,o.local*vec3f(.21,.05,.21),0.).a*.5+.5))*(1.-.3*joint);
  m.rough=.62;
  if(bay.open){
   let incidence=saturate(-dot(ray,n));
   let edge=min(bay.uv,1.-bay.uv)*bay.aperture;
   // Supply drops storey by storey as the columns go. A few circuits hold until the glass does.
   let gone=o.info.z;
   let flicker=step(.45,hash(vec2f(floor(gone*38.),bay.cell*91.)));
   let power=select(select(select(0.,.75,fract(bay.cell*53.)>.45),flicker,gone<.5),1.,gone<0.)*(1.-step(.02,o.info.y));
   let district=c.params.z>=5.;
   let idle=vec3f(.092,.12,.15)*select(1.,select(.3,.12,c.params.z==6.),district);
   // Late offices: more rooms are lit here than along the sleeping blocks beside it.
   let desk=vec3f(1.,.74,.44)*(.35+.5*fract(bay.cell*23.))*step(.45,fract(bay.cell*7.3));
   let glow=mix(idle,max(idle,grade(max(bay.glow,desk))*1.2),power);
   var room=glow*.8;
   if(foot<.15){room=mix(upstairs(bay.uv,bay.aperture,vec3f(dot(ray,along),ray.y,max(.05,incidence)),bay.cell,glow,foot),room,smoothstep(.055,.15,foot));}
   m=Ruin(vec3f(.02,.026,.03),.1,.06,room*(.9-.5*pow(1.-incidence,5.))*select(.55,1.,nightScene()));
   grit=.16;
   slope=.05;
   if(min(edge.x,edge.y)<.07 || abs(bay.uv.y-.71)*bay.aperture.y<.03){m=Ruin(vec3f(.07,.08,.085),.4,.1,vec3f(0.));}
  }
 }
 if(o.info.x<.75){n=fractured(n,o.local+o.info.w*5.1,foot);}
 return ruinLight(m,p,n,microNormal(n,o.local,grit,slope,foot),ray);
}
// Premultiplied: squibs cover, arcs add.
@fragment fn collapseBurstFrag(o:BurstOut)->@location(0) vec4f {
 let r=length(o.uv);
 let fade=saturate(o.info.w);
 if(o.info.z>.5){
  // The bolt restrikes along a new path every sixtieth of a second.
  let strike=floor(o.info.x*60.)+o.info.y*57.;
  var bolt=0.;
  for(var i=0;i<3;i++){
   let k=f32(i)*13.7+strike;
   let path=(swell(vec2f(o.uv.x*2.6+k,k*.37))-.5)*.9+(swell(vec2f(o.uv.x*9.+k,k*.91))-.5)*.34;
   bolt+=.0085/(abs(o.uv.y-path)+.006)*(1.-f32(i)*.3);
  }
  let star=.012/(r*r+.006);
  let power=(bolt*max(0.,1.-abs(o.uv.x)*1.05)+star)*smoothstep(1.,.35,r)*(.35+.65*fade)*step(.18,hash(vec2f(strike,3.1)));
  let hot=saturate(power*.35);
  return vec4f(mix(vec3f(.16,.62,1.),vec3f(.86,.97,1.),hot)*power*select(.5,2.6,c.params.z>=5.),0.);
 }
 let drift=textureSampleLevel(billows,dustWrap,vec3f(o.uv*.13,o.info.y*3.+o.info.x*.1),0.);
 let grain=drift.a*.6+textureSampleLevel(billows,dustWrap,vec3f(o.uv*.31+drift.rg*.09,o.info.y*5.-o.info.x*.16),0.).a*.75;
 // Eat the disc away from the rim inward so no sprite keeps a round outline.
 let body=smoothstep(.12,.7,(1.-r)*1.2+grain*1.15-.16)*smoothstep(1.,.45,r);
 let alpha=body*fade*fade*smoothstep(0.,.05,o.info.x)*.58*smoothstep(3.,13.,distance(o.world,c.eye.xyz))*
  smoothstep(.1,2.2,o.world.y-surfaceAt(o.world.x,o.world.z)); // flat sprites would cut a straight line into the road
 if(alpha<.004){discard;}
 let p=o.world;
 let bulge=sqrt(max(0.,1.-min(r*r,1.)));
 let skin=(1.-exp(-2.6*(1.-bulge)))*exp(-1.1*bulge);
 var light=select(vec3f(.5,.56,.62),vec3f(.135,.172,.188),nightScene())*(.65+.35*o.uv.y)+min(arcLight(p,vec3f(0.,0.,-1.))*1.4,vec3f(.8));
 light+=select(vec3f(.9,.7,.5),moonlight(),c.params.z>=5.)*((.05+.26*skin)*keyReaches(p)+.05)*(.55+1.1*grain)+airlight(vec3f(0.,.06,.998))*.34;
 if(nightScene()){
  let lamp=lampOffset(p,c.params.z>=5.);
  light+=lampBlend(p.x)*.5*18./(18.+dot(lamp,lamp))+shopLight(p)*.3;
 }
 return vec4f(aerial(light*vec3f(.66,.6,.53),p)*alpha,alpha);
}
