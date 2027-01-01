// One reachable discard makes the GPU shade hidden pixels for the whole pipeline,
// so each pipeline compiles in only the ones it needs.
override mirrored=false;
override cutout=false;
struct Camera { eye:vec4f, params:vec4f, screen:vec4f, clock:vec4f }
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
fn clearSky()->bool{return c.params.z==0. || c.params.z==2.;}
// Clear weather is lit late in the day from beyond the park, so cars, leaves
// and the swinger carry a warm edge. Overcast modes keep the high sun.
fn sunDir()->vec3f {
 return normalize(select(vec3f(.38,1,-.66),vec3f(.46,.66,.6),clearSky()));
}
fn sunlight(p:vec3f)->vec3f {
 let q=p-vec3f(0,0,c.eye.z+42.);
 let d=sunDir();
 let reach=select(vec2f(62.,74.),vec2f(80.,104.),clearSky());
 return vec3f((q.xz-d.xz/d.y*q.y)/reach,.9-p.y/350.);
}
fn project(p:vec3f)->vec4f {
 if(c.params.w==2.){return vec4f(sunlight(p),1);}
 var q=p-c.eye.xyz;
 if(c.params.w==1.){q.y=-p.y-c.eye.y;}
 let r=turn(q,-c.params.x);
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
 if(code.x==82){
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
 b.world=center+turn(shape,a);
 if(code.x==12u && code.y!=0u){
  b.world.y+=crown(b.world.x)-select(0.,.006,code.y==3u);
  b.normal.x+=sign(center.x)*.02*b.normal.y;
 }
 b.pos=project(b.world);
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
 b.world=center+turn(shape,dims.x);
 b.world.y+=crown(b.world.x);
 b.pos=project(b.world);
 // Inverse-transpose of the roof taper and fore/aft rake. Reflections
 // stay attached to the glass when a seed changes the roof silhouette.
 let nx=normal.x/(scale.x-roof*variation.w*.16);
 let nz=normal.z/scale.z;
 let shear=variation.w*step(.97,local.y)*(.66*nz-.16*local.x*nx);
 b.normal=turn(vec3f(nx,(normal.y-shear)/scale.y,nz),dims.x);
 b.local=local;
 b.code=vec2u(u32(mat),code.y);
 b.vehicle=instance;
 b.motion=vec2f(dims.z,f32(code.x));
 return b;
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
@fragment fn horizon(@builtin(position) p:vec4f)->@location(0) vec4f{
 let ndc=1.-2.*p.xy/c.screen.xy;
 if(clearSky() || c.params.z>=5.){
  // The wet mirror renders at half the size reported in the camera.
  let uv=p.xy*select(1.,2.,c.params.w==1.)/c.screen.xy;
  let dir=pixelRay(vec2f(2.*uv.x-1.,1.-2.*uv.y));
  return vec4f(develop(airlight(dir),dir),1.);
 }
 var height=.46-p.y/c.screen.y;
 if(c.clock.y>0.){height=select(ndc.y,1.,c.clock.y==2.)/length(vec3f(ndc,1.));}
 return vec4f(skyColor(height),1);
}
// Decode the interpolated street probe into sharp and satin reflections.
// Weights are row-major, packed in groups of four by reflections.py.
fn lacquer(r:vec3f,p:vec3f,rough:f32)->vec3f {
 let dir=r+vec3f(p.x,p.y-1.4,0.)/22.;
 let slope=dir.y/max(.001,length(dir.xz));
 let uvw=vec3f(atan2(dir.x,dir.z)/6.2831853,(atan(slope)+.42)/1.9907963,((p.z+472.)/8.+.5)/24.);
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
  if(along< -2.7 || abs(delta.x*d.z-delta.y*d.x)>2.7){continue;}
  let axis=car.pose.zw;
  let across=axis*vec2f(1,-1);
  let o=vec3f(dot(delta,across),b.world.y,dot(delta,axis.yx));
  let v=vec3f(dot(d.xz,across),d.y,dot(d.xz,axis.yx));
  let seed=car.info.x;
  let vary=proportions(seed);
  let w=car.body.x*(1.+vary.x*.092);
  let belt=car.body.w;
  let roof=car.cabin.x+vary.y*.32*(car.cabin.x-.97);
  let ends=car.body.yz+(car.body.yz-1.83)*vary.z*.55;
  let width=slab(o.x,v.x,-w,w);
  let body=clipRange(clipRange(width,slab(o.z,v.z,-ends.y,ends.x)),slab(o.y,v.y,.16,belt));
  var hit=vec2f(nearest,nearest);
  if(body.x>0. && body.x<body.y){hit=body;}
  let rake=(car.cabin.zw+vary.w*.66*(roof-.97)-vec2f(car.cabin.y,1.24))/(roof-belt);
  let top=clipRange(slab(o.y,v.y,belt,roof),slab(o.x,v.x,-w*.83,w*.83));
  let back=slab(o.z-rake.x*(o.y-belt),v.z-rake.x*v.y,car.cabin.y,20.);
  let front=slab(o.z-rake.y*(o.y-belt),v.z-rake.y*v.y,-20.,1.24);
  let cabin=clipRange(top,clipRange(back,front));
  if(cabin.x>0. && cabin.x<cabin.y && cabin.x<hit.x){hit=cabin;}
  if(hit.x>=nearest){continue;}
  nearest=hit.x;
  let p=o+v*nearest;
  let paint=paintColor(seed);
  var color=paint*(.58+.49*smoothstep(.2,belt,p.y))+.055;
  color+=.13*exp(-abs(p.y-belt+.07)*34.);
  if(p.y>roof-.05){color=mix(color,background,.32);}
  if(p.y>belt+.015 && p.y<roof-.05 && abs(p.z+.15)>.047){
   color=vec3f(.025,.047,.084)+background*(.14+.25*smoothstep(belt,roof,p.y));
  }else if(abs(p.x)>.92*w){
   let radius=length(vec2f(abs(p.z)-1.43,p.y-.344));
   if(radius<.36){color=vec3f(select(.028,.36,radius<.22));}
  }else if(abs(p.x)>.36 && abs(p.y-belt+.18)<.062 && abs(p.z)>1.9){
   color=select(vec3f(1.,.035,.012)*select(.55,1.,car.info.y!=0),vec3f(.92,.97,1.),p.z>0.);
  }
  let fade=(1.-smoothstep(9.,13.,nearest))*smoothstep(0.,.045+rough*.21,hit.y-hit.x);
  result=mix(background,color,fade*(1.-.32*rough));
 }
 return result;
}
fn autoPaint(b:Hit,ray:vec3f,n:vec3f,sun:f32,night:bool)->vec4f{
 let m=b.code.x;
 let x=abs(b.local.x);
 let y=b.local.y;
 let z=b.local.z;
 let seed=b.code.y;
 let paint=paintColor(seed);
 let wheel=vec2f(abs(z)-1.43,y-.344);
 let r=length(wheel);
 if(cutout && (m==100 || m==102) && x>.54 && r<.389){discard;}
 let eyeDir=reflect(ray,n);
 let pane=m==101 || m==109;
 let sideGlass=smoothstep(.69,.78,x);
 let axis=traffic[b.vehicle].pose.zw;
 let bow=vec2f(b.local.x*.28*(1.-sideGlass),z*.23*sideGlass);
 let offset=vec2f(axis.x,-axis.y)*bow.x+axis.yx*bow.y;
 let curve=eyeDir+vec3f(offset.x,(y-1.2)*.54-.09*sideGlass,offset.y);
 let sampleDir=select(eyeDir,normalize(vec3f(curve.x,curve.y*.60,curve.z)),pane);
 let rough=select(.14+.18*fract(f32(seed%173)*.618),.019,pane || m==103);
 var env=lacquer(sampleDir,b.world,rough);
 if(m==100 || pane || m==103){
  env=vehicleLight(b,sampleDir,env,rough);
 }
 let f=pow(saturate(1.-abs(dot(n,ray))),3.);
 let highlight=pow(saturate(dot(eyeDir,sunDir())),110.);
 // Separate grazing clear coat from the diffuse base. The probe is
 // already exposed for the scene, so keep the night reflections in colour.
 let coat=.23+.74*f;
 let gloss=env*coat*select(1.,1.65,night)+sun*highlight*.95;
 let shade=select(.69+.27*n.y+.4*sun,.47+.24*n.y+.72*sun,clearSky());
 var rgb=paint*shade*(.91-.41*f)*select(1.,.59,night)+gloss;
 if(m==100){
  let grazing=pow(1.-saturate(abs(dot(n,ray))),5.);
  rgb+=env*(.095+.21*grazing);
 }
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
 }else if(m==101 || m==109){
  let post=x>.71 && (abs(z+.155)<.045 || (b.local.z< -.92 && abs(z+1.22)<.036));
  rgb=vec3f(.01,.022,.038)+env*vec3f(.72,.84,.89)*select(.66,.34,m==109)+gloss*.12;
  if(m==101){
   let seat=length(vec2f((x-.385)*6.1,(y-1.096)*8.));
   rgb*=.78+.22*smoothstep(.83,1.08,seat);
   rgb*=.66+.34*smoothstep(.98,1.24,y);
  }
  if(post){rgb*=.23;}
  if(z< -.75 && x<.68 && m==101){
   rgb+=.023*smoothstep(.88,.99,fract(y*27.));
   if(abs(y-1.298)<.011 && x<.175 && z> -1.61){rgb=vec3f(.48+.52*b.motion.y,.023,.012);}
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
 }else if(m==105){
  rgb=vec3f(.88,.96,1.);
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
    // Move the long fixture reflection across the clear coat and back glass.
    let lampZ=lampBlock(b.world.z);
    let delta=b.world.z-lampZ;
    let nearest=lampZ+27.*clamp(round(delta/27.),-1.,1.);
    for(var side=-1;side<=1;side+=2){
     let toLamp=vec3f(f32(side)*6.6,8.02,nearest)-b.world;
     let tint=lampTint(f32(side));
     let alignment=saturate(dot(normalize(toLamp),sampleDir));
     let lobe=pow(alignment,36.)*.27+pow(alignment,274.)*.85;
     rgb+=tint*lobe*(75./(42.+dot(toLamp,toLamp)));
    }
   }
   // Overcast paint: reflections carry the form, pigment sits underneath.
   if(m<104 || m>105){
    let value=dot(rgb,vec3f(.3,.59,.11));
    rgb=mix(vec3f(value),rgb,select(.8,.62,noir));
    if(m==100){
     // Cloud light on the shoulders, sodium on the far edge, road-dark sills.
     let sheen=pow(1.-saturate(abs(dot(n,ray))),2.5);
     rgb*=(.4+.28*smoothstep(-.15,.95,n.y))*smoothstep(.02,.72,y)*select(1.,.66,noir);
     rgb+=select(vec3f(.17,.185,.185),vec3f(.07,.084,.1),noir)*smoothstep(.45,1.,n.y)*(.35+.65*sheen)
       +select(vec3f(.5,.29,.13),vec3f(.4,.2,.085),noir)*sheen*saturate(.3+n.z)*.5;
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

@group(0) @binding(22) var lettering:texture_2d<f32>;
// The warm industrial layer sits over a colder street canyon. Use the
// reflected eye for the wet-road pass so its extinction follows the image.
fn lampBlock(z:f32)->f32 {
 // Each 88 m parcel has fixtures 27 m either side of its centre.
 return 88.*floor(z/88.)+44.;
}
fn lampTint(x:f32)->vec3f {
 if(c.params.z==6.){return select(vec3f(1.,.6,.27),vec3f(.6,.4,.22),x>0.);}
 return select(vec3f(1.,.59,.27),vec3f(.6,.82,.88),x>0.);
}
// World direction through a pixel, inverting project() for every camera.
fn pixelRay(ndc:vec2f)->vec3f {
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
 air+=vec3f(.3,.148,.062)*veil+vec3f(.64,.33,.12)*core;
 // Broad cloud shelves, compressed toward the horizon.
 let shelf=vec2f(dir.x,1.)/(up+.16);
 let cloud=sin(shelf.y*2.1+shelf.x*.8+c.clock.x*.021)*.6+sin(shelf.x*2.3-shelf.y*3.7)*.4;
 return air*(1.+.11*cloud*smoothstep(.015,.2,up));
}
// Charcoal cloud with one ember: crimson only where the avenue meets the sky.
fn noirAir(dir:vec3f)->vec3f {
 let up=max(0.,dir.y);
 let ahead=.5+.5*dir.z/max(.001,length(dir.xz));
 var air=mix(vec3f(.066,.08,.095),vec3f(.011,.016,.024),smoothstep(0.,.52,up));
 let slot=exp(-dir.x*dir.x*34.)*step(0.,dir.z);
 air+=vec3f(.046,.034,.022)*pow(ahead,5.)*exp(-up*4.);
 air+=vec3f(.115,.014,.012)*slot*exp(-up*8.5)+vec3f(.3,.155,.058)*slot*exp(-up*24.);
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
 if(c.params.z==5.){return neonAir(dir);}
 if(c.params.z==6.){return noirAir(dir);}
 return dayAir(dir);
}
// Film response in display space: tinted toe, slow shoulder, fine grain.
fn develop(rgb:vec3f,dir:vec3f)->vec3f {
 let noir=c.params.z==6.;
 let day=clearSky();
 var film=1.-exp(-max(rgb,vec3f(0.))*select(select(1.85,2.15,noir),1.7,day));
 film=mix(film,film*film*(3.-2.*film),select(.36,.44,noir || day));
 film+=select(select(vec3f(.012,.019,.023),vec3f(.007,.01,.014),noir),vec3f(.02,.021,.027),day)*(1.-film);
 let grain=hash(dir.xy*3171.+fract(c.clock.x)*vec2f(17.,31.))-.5;
 return film+select(select(.017,.022,noir),.009,day)*select(1.,0.,c.clock.y>0.)*grain;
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
 let mass=select(select(vec2f(.0015,.0072),vec2f(.0013,.0078),noir),vec2f(.0009,.0025),day);
 let depth=d*(mass.x+mass.y*bank*exp(-max(0.,eye.y)*.027)*column);
 let near=select(select(vec3f(.112,.143,.156),vec3f(.042,.052,.063),noir),vec3f(.42,.51,.6),day);
 let air=mix(near,airlight(ray),smoothstep(5.,150.,d));
 var light=mix(air,rgb,exp(-depth));
 // Integrate the luminous cores and soft halos of the closest street lamps
 // along the visible segment. A foreground surface cuts off the beam.
 if(!day && eye.y<22. && abs(eye.x)<22.){
  let center=lampBlock(eye.z);
  let fade=(1.-smoothstep(13.,22.,max(eye.y,abs(eye.x))))*select(1.,.7,noir);
  let local=eye.z-center;
  let advanced=select(0.,sign(local),abs(local)>13.5);
  for(var i=0;i<3;i++){
   let index=f32(i)-1.;
   let slot=index+advanced+sign(ray.z);
   let z=center+slot*27.+sign(slot)*7.*step(1.5,abs(slot));
   let source=vec3f(select(-6.6,6.6,eye.x+ray.x*abs(z-eye.z)>0.),8.02,z);
   let delta=source-eye;
   let along=clamp(dot(delta,ray),0.,d);
   let offset=delta-along*ray;
   let r2=dot(offset,offset);
   // Air below the shade catches more light than the air above it.
   let skirt=mix(.35,1.,smoothstep(.6,-1.4,eye.y+ray.y*along-8.02));
   light+=lampTint(source.x)*fade*(.085/(.09+r2)+.082*skirt*exp(-r2*.085))
     *smoothstep(0.,2.,along)*(1.-smoothstep(30.,41.,along));
  }
 }
 return develop(light,ray);
}
fn districtLight(seed:u32)->vec3f {
 if(c.params.z==6.){return vec3f(1.,.64,.31);}
 return array<vec3f,6>(vec3f(.93,.15,.075),vec3f(.93,.79,.57),vec3f(1.,.53,.2),
   vec3f(.52,.72,.74),vec3f(.25,.6,.61),vec3f(.98,.4,.15))[seed%6];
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
// Moonlight Music: a building-height screen whose phase turns with the ride.
fn moonScreen(b:Hit)->vec3f {
 if(abs(b.normal.z)<.5){return vec3f(.03,.035,.038);}
 let uv=vec2f(-b.local.x*b.normal.z,b.local.y)*vec2f(1.,1.55);
 let edge=min(.5-abs(b.local.x),(.5-abs(b.local.y))*1.55);
 var rgb=mix(vec3f(.17,.075,.045),vec3f(.085,.105,.11),smoothstep(-.7,.5,uv.y));
 let q=(uv-vec2f(0.,.2))/.35;
 let r2=dot(q,q);
 let height=sqrt(max(0.,1.-r2));
 let phase=.95-c.clock.x*.03;
 let sun=dot(vec3f(q,height),vec3f(sin(phase),.1,cos(phase)));
 let maria=.5+.25*sin(q.x*5.1+2.*sin(q.y*3.7))+.25*sin(q.y*6.3+1.7*sin(q.x*4.3+1.));
 let moon=vec3f(2.5,2.22,1.8)*smoothstep(-.03,.55,sun)*(.72+.28*maria)+vec3f(.045,.05,.052);
 rgb=mix(rgb+vec3f(.62,.45,.28)*exp(-max(0.,sqrt(r2)-1.)*3.6),moon,1.-smoothstep(.965,1.,r2));
 let word=(uv-vec2f(0.,-.48))/vec2f(.68,.17)+.5;
 if(all(word>vec2f(0.)) && all(word<vec2f(1.))){
  let cell=signCell(b.code.y);
  let ink=textureSampleLevel(lettering,linearSampler,(cell.xy+vec2f(word.x,1.-word.y)*cell.zw)/vec2f(32.,64.),0.).rgb;
  rgb+=vec3f(1.9,1.6,1.15)*(ink.r+ink.b*.24);
 }
 // Panel seams and dropped rows keep it a physical installation.
 let panel=vec2f(b.local.x*12.,b.local.y*18.);
 rgb*=.86+.14*smoothstep(.0,.03,.5-max(abs(fract(panel.x)-.5),abs(fract(panel.y)-.5)));
 rgb*=.91+.09*step(.05,hash(floor(panel)));
 return rgb*smoothstep(.006,.02,edge)+vec3f(.018,.022,.024);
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
 return textureSampleLevel(street,linearSampler,vec2f((p.z+520.)/384.,row/11.),0.).rgb;
}
struct Finish { color:vec3f, emit:vec3f }
// Keep Noir to amber and ivory. A trace of the paint separates one from the next.
fn grade(light:vec3f)->vec3f {
 if(c.params.z!=6.){return light;}
 let value=min(.98,dot(light,vec3f(.34,.5,.16)));
 return mix(value*vec3f(1.16,.83,.49),light,.16);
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
 if(mirrored && p.y< -.2){discard;}
 // Nothing is this deep. The early exit stops Metal keeping every branch's
 // registers live, which halves the cost of each shop pixel.
 if(p.y< -60.){return vec4f(0.);}
 let eye=select(c.eye.xyz,c.eye.xyz*vec3f(1,-1,1),c.params.w==1.);
 let ray=normalize(p-eye);
 var made:Finish;
 if(m==10){made=shopWindow(b,n,ray);}
 else if(m==80){made=placard(b,n,dx,dy);}
 else if(m==81){made=fixture(b,n);}
 else{made=canvas(b,n);}
 let light=sunlight(p+n*.11);
 let shadow=textureSampleCompareLevel(depthMap,compare,light.xy*vec2f(.5,-.5)+.5,light.z-.00022);
 let overcast=c.params.z==1. || c.params.z>=3.;
 let sun=max(0.,dot(n,sunDir()))*mix(.13,1.,shadow)*select(1.,.16,overcast);
 let color=made.color;
 if(c.params.z>=5.){
  let noir=c.params.z==6.;
  let dz=p.z-lampBlock(p.z);
  let d=vec3f(abs(p.x)-6.6,p.y-8.02,dz-clamp(round(dz/27.),-1.,1.)*27.);
  let pool=18./(18.+dot(d,d));
  let skylight=select(vec3f(.135,.172,.188),vec3f(.082,.1,.124),noir)*(.72+.5*n.y);
  let value=dot(color,vec3f(.3,.59,.11));
  let paint=mix(vec3f(value),color,select(.8,.5,noir));
  return vec4f(aerial(paint*(skylight+lampTint(p.x)*.5*pool)+made.emit*select(1.25,1.04,noir),p),1.);
 }
 if(nightScene()){
  let d=vec3f(abs(p.x)-6.8,p.y-5.8,p.z-22.*round(p.z/22.));
  let lamp=select(vec3f(1.,.565,.239),vec3f(.19,.78,.98),p.x>0.);
  let night=color*(vec3f(.112,.156,.223)+lamp*.49*18./(18.+dot(d,d)))+made.emit*1.2;
  return vec4f(mix(night,vec3f(.16,.209,.287),1.-exp(-.014*distance(p,c.eye.xyz))),1.);
 }
 var lit=color*(vec3f(.62,.69,.78)+vec3f(.63,.54,.39)*sun);
 if(clearSky()){
  let bounce=vec3f(.13,.1,.065)*exp(-p.y*.07)*(1.-max(0.,n.y));
  lit=color*(vec3f(.37,.44,.55)*(.82+.24*n.y)+bounce+vec3f(1.5,1.08,.66)*sun);
 }
 return vec4f(atmosphere(lit+made.emit,p,.004),1.);
}
fn architecture(b:Hit,st:vec2f)->vec3f {
 let m=b.code.x;
 let seed=b.code.y;
 let noir=c.params.z==6.;
 let ink=select(vec3f(.017,.021,.052),vec3f(.019,.023,.028),noir);
 let hue=districtLight(seed & 0xffffffu);
 if(!noir){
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
  if(m==39){return moonScreen(b);}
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
 // Blackened stone, unlit crowns and a handful of people still working.
 let shade=.52+.5*abs(b.normal.x)+.16*b.normal.z;
 if(m==33 || m==37){return hue*(.09+.17*hash(vec2f(f32(seed%521),floor(b.world.y*.1))))*shade;}
 if(m==34){return ink*1.4*shade;}
 let grid=st/vec2f(1.52,3.15);
 let cell=fract(grid);
 let lit=hash(floor(grid)+f32(seed%521));
 let floorLight=hash(vec2f(floor(grid.y),f32(seed%513)));
 var color=vec3f(.046,.051,.057)*(.72+.4*hash(floor(grid*vec2f(.5,1.))+7.))*shade;
 if(abs(b.normal.y)>.5){return color*.7;}
 // A third of the towers keep floodlights at the foot of each setback.
 if(seed%3==0){
  let lift=saturate(.5-b.local.y);
  color+=hue*.17*lift*lift*lift*shade;
 }
 if(cell.x<.17){return color*.5;}
 if(cell.x>.24 && cell.y>.18 && cell.y<.84){
  color=vec3f(.016,.021,.026)+skyColor(.1)*.1*shade;
  if(lit>.94-.17*step(.82,floorLight)){
   color+=mix(hue,vec3f(.7,.76,.74),step(.88,fract(lit*57.)))*(.2+.5*fract(lit*131.));
  }
 }
 return color;
}

// One elevation of a shaded building. Bays and storeys fit the face exactly,
// so no window is cut by a corner. Alpha-like `open` marks glass.
struct Bay {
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
@fragment fn paint(b:Hit)->@location(0) vec4f{
 let p=b.world;
 let m=b.code.x;
 let seed=b.code.y;
 let n=normalize(b.normal);
 let eye=select(c.eye.xyz,c.eye.xyz*vec3f(1,-1,1),c.params.w==1.);
 let ray=normalize(p-eye);
 var reflectedRay=reflect(ray,n);
 let light=sunlight(p+n*.11);
 let shadow=textureSampleCompareLevel(depthMap,compare,light.xy*vec2f(.5,-.5)+.5,light.z-.00022);
 let overcast=c.params.z==1. || c.params.z>=3.;
 let sun=max(0.,dot(n,sunDir()))*mix(.13,1.,shadow)*select(1.,.16,overcast);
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
 var bay:Bay;
 if(shaded){
  if(!horizontal){bay=elevation(b,select(b.local.x,b.local.z,abs(n.x)>.5),select(b.size.x,b.size.z,abs(n.x)>.5));}
  pane=bay.open;
  wall=!pane;
 }
 let coords=select(st,p.xz,horizontal);
 let dx=dpdx(coords);
 let dy=dpdy(coords);
 var roadReflection=vec3f(0.);
 if(m>=32 && m<=40){
  return vec4f(aerial(architecture(b,st),p),1.);
 }
 if(mirrored && p.y< -.2){discard;}
 if(m==63 || m==64 || m==70){
  let own=accent(b,ray);
  if(clearSky() || district){return vec4f(aerial(own,p),1.);}
  return vec4f(atmosphere(own,p,.004),1.);
 }
 var response=vec4f(.5,.8,1.,.35);
 var albedo=vec3f(1.);
 var relief=1.;
 if(m==12 || m==13 || wall || pane || m==9 || m==72){
  var layer=select(1,0,m==1);
  if(m==12){layer=3;}else if(m==13 || horizontal){layer=2;}else if(pane){layer=4;}
  if(m==3 && !horizontal && (seed%5u)<2u){layer=5;}
  if(shaded && wall && !horizontal){layer=bay.layer;}
  if(m==72){layer=1;}
  let scale=array<vec2f,6>(vec2f(2.32,1.89),vec2f(4.8,3.5),vec2f(4.),vec2f(4.7),vec2f(2.6,3.5),vec2f(4.8,3.45))[layer];
  let uv=coords/scale+select(vec2f(0.),vec2f(rnd,0.),wall);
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
  let uv=vec2f(p.x/17.+.5,(p.z+488.)/224.);
  let local=(p.xz*8.-floor(c.eye.xz*8.))/vec2f(textureDimensions(reactions));
  let fade=1.-smoothstep(.36,.48,max(abs(local.x),abs(local.y)));
  var water=vec4f(.502,.502,0.,0.);
  var live=vec2f(0.);
  if(rainy){
   let apron=select(.023,.0,c.params.z==2.)+.09*gutter;
   water.a=apron;
   if(fade>0. && all(uv>=vec2f(0.)) && all(uv<=vec2f(1.))){
    water=mix(water,textureSampleLevel(surface,linearSampler,uv,0.),fade);
    live=textureSampleLevel(reactions,linearSampler,local+.5,0.).rg*fade;
   }
  }
  let zebra=abs(crossroad-10.)<1.45 && fract(p.x*.98)<.52 && l<8.;
  let divider=abs(l-.14)<.058 && crossroad>11.;
  let stripe=abs(l-3.3)<.074 && fract(p.z/6.)<.54 && crossroad>11.;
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
  if(zebra || stripe || (abs(crossroad-13.)<.18 && l<6.)){color=vec3f(.93,.9,.8)*wear;}
  if(divider){color=vec3f(1.,.66,.18)*wear;}
  let ripple=(water.rg-.502)*.12+vec2f(.006,-.014)*live.y+vec2f(hash(floor(p.xz*49.))-.5)*.005;
  if(district){
   // Rough wet asphalt draws highlights into vertical columns. Puddles stay clear.
   let pooled=max(weather.wetness*.72,smoothstep(.03,.46,water.a));
   let uv=b.pos.xy/c.screen.xy+ripple*.55;
   let reach=mix(.085,.018,pooled)*smoothstep(1.,26.,distance(p,c.eye.xyz)+6.);
   let jitter=hash(b.pos.xy)-.5;
   var sum=vec3f(0.);
   for(var i=0;i<6;i++){
    let t=(f32(i)-2.5+jitter)/2.5;
    sum+=textureSampleLevel(mirror,linearSampler,uv+vec2f(0.,t*reach),0.).rgb;
   }
   let grazing=pow(1.-abs(ray.y),4.);
   roadReflection=sum/6.*mix(.56+.2*response.w,.88,pooled)*(.68+.8*grazing);
  }else if(rainy){
   let reflected=textureSampleLevel(mirror,linearSampler,b.pos.xy/c.screen.xy+ripple,0.).rgb;
   if(nightScene()){
    let sheen=max(wet,.74*water.a);
    roadReflection=reflected*sheen*(.74+.42*pow(1.-abs(ray.y),3.));
   }else{color=mix(color,reflected*1.25,wet);}
  }
  roadReflection*=(1.-.48*live.x)*(.72+.35*weather.wetness)*(1.-.42*joint);
  color*=1.-.22*live.x;
  if(drain){
   let slot=step(.17,fract(p.z*11.))*step(.034,abs(l-8.2))*step(abs(l-8.2),.245)*step(abs(b.local.z),.43);
   color=mix(vec3f(.185,.165,.133),vec3f(.025,.022,.019),slot);
   roadReflection*=.24-.21*slot;
  }
  emit+=water.b*vec3f(.69,.83,.91)*smoothstep(.0,.012,water.a)*select(0.,1.,wet>0.);
  let d=abs(turn(p-vec3f(c.screen.z,0,c.screen.w),-c.params.x));
  color*=.32+.68*smoothstep(.9,1.32,max(d.x,d.z*.43));
 }else if(m==19 || m>=100){
  let paint=autoPaint(b,ray,n,sun,nightScene());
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
  let local=vec2f(select(b.local.x,b.local.z,abs(n.x)>.5),b.local.y)+.5;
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
  if(shaded && dot(bay.glow,vec3f(1.))>.01){glow=bay.glow*select(1.,select(1.15,.8,noir),district);}
  else if(shaded){glow=vec3f(.092,.12,.15)*select(1.,select(.3,.12,noir),district);}
  let recess=clamp(min(min(inside.x,1.-inside.x),min(inside.y,1.-inside.y))*9.,0.,1.);
  let blind=uv.y>min(1.,.34+cell*1.24);
  let slat=.68+.28*smoothstep(.02,.25,fract(uv.y*29.));
  var room=glow*select(.35+.65*recess,slat,blind);
  var env=skyColor(max(0.,reflectedRay.y))*.48;
  if(c.clock.y<=0. && abs(p.x)<32. && p.y<38.){
   env=lacquer(reflectedRay,p,response.y);
  }
  let fresnel=pow(1.-abs(dot(ray,n)),3.);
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
 if(nightScene()){
  // Use the actual facade, shop recesses, traffic signals and wet road.
  // Warm shop spill on one side of the street, cooler lamps on the other.
  let warm=vec3f(1.,.565,.239);
  let cool=vec3f(.19,.78,.98);
  let lamp=select(select(warm,cool,p.x>0.),lampTint(p.x),district);
  let localZ=p.z-lampBlock(p.z);
  let dz=localZ-clamp(round(localZ/27.),-1.,1.)*27.;
  let d=select(vec3f(abs(p.x)-6.8,p.y-5.8,p.z-22.*round(p.z/22.)),
               vec3f(abs(p.x)-6.6,p.y-8.02,dz),district);
  let pool=18./(18.+dot(d,d));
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
   night+=roadReflection+lamp*(.042+.42*streak)*pool;
  }
  if(district){
   let glow=districtLight(seed);
   // Shop light pools on the pavement and reaches the near lane.
   let spill=shopLight(p)*step(abs(p.x),20.);
   let reach=exp(-max(0.,12.6-abs(p.x))*.3);
   let band=reach*(.58+.42*grain);
   // Soot takes the colour out of masonry, paint and planting.
   let value=dot(color,vec3f(.3,.59,.11));
   let soot=mix(vec3f(value)*select(vec3f(1.,.98,.93),vec3f(.95,.98,1.03),noir),color,select(.34,.26,noir));
   let glowward=select(vec3f(.5,.285,.12),vec3f(.15,.062,.034),noir)*(max(0.,n.z)+.3*abs(n.x))*smoothstep(2.,46.,p.y);
   let skylight=select(vec3f(.135,.172,.188),vec3f(.082,.1,.124),noir)*(.72+.5*n.y);
   if(m==21){night=lamp*2.;}
   else if(m==12){
    let asphalt=select(vec3f(.13,.155,.165),vec3f(.06,.074,.09),noir);
    night=soot*asphalt+roadReflection*select(1.12,1.2,noir)+spill*band*select(.2,.14,noir)+
      lamp*value*(.3+.5*exp(-abs(abs(p.x)-6.6)*1.2))*pool*select(1.2,3.6,noir);
   }else if(m==14 || m==65){
    let patchy=hash(floor(p.xz*.7))*.3+.7*grain;
    night=select(vec3f(.034,.042,.039),vec3f(.019,.025,.028),noir)*(.7+.6*patchy)+lamp*.06*pool;
   }else if(pane && !horizontal){
    night=emit*mix(vec3f(.86,.91,.9),glow,.06)*select(.8,.58,noir)+soot*select(.05,.025,noir);
   }else if(m!=24){
    let near=reach*exp(-max(0.,p.y-1.)*.34);
    night=soot*(skylight+glowward+lamp*.66*pool+spill*near*select(.85,1.,noir));
   }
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
@vertex fn beam(@builtin(vertex_index) i:u32,@location(0) center:vec3f,
 @location(1) dims:vec3f,@location(2) code:vec2u)->Beam {
 let k=array<u32,6>(0,1,2,2,1,3)[i%6u];
 var o:Beam;
 o.local=vec2f((f32(k&1)+f32(i/6u))*1.5-4.5,f32(k>>1)*23.-8.);
 o.world=center+turn(vec3f(o.local.x,.012,o.local.y),dims.x);
 o.world.y+=crown(o.world.x);
 o.pos=project(o.world);
 o.brake=f32(code.x);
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
 let tint=select(vec3f(1.,.044,.01),vec3f(.66,.84,1.),forward);
 let strength=select(1.,select(.3,.42,forward),c.params.z>=5.);
 return vec4f(tint,strength*falloff*fade*grit*exp(-.027*distance(b.world,c.eye.xyz)));
}

struct Drop { @builtin(position) pos:vec4f, @location(0) uv:vec2f, @location(1) alpha:f32 }
@vertex fn spray(@builtin(vertex_index) i:u32,@location(6) point:vec4f)->Drop{
 var o:Drop;
 let corner=vec2f(f32((i<<1)&2),f32(i&2))*2.-1.;
 o.pos=project(point.xyz+vec3f(0.,crown(point.x),0.));
 o.uv=corner;
 let rain=point.w<0.;
 o.pos.x+=corner.x*select(point.w,.009,rain)/c.eye.w+select(0.,corner.y*.017,rain);
 o.pos.y+=corner.y*select(point.w,.15,rain);
 o.alpha=select(.75,.52,rain);
 return o;
}
@fragment fn splash(d:Drop)->@location(0) vec4f{
 let mask=d.alpha*max(0.,1.-dot(d.uv,d.uv));
 if(c.params.z==5.){return vec4f(.55,.5,.43,mask*.38);}
 if(c.params.z==6.){return vec4f(.4,.43,.46,mask*.3);}
 return vec4f(.86,.94,1.,mask);
}

// Lathed capsule with independently sized ends for each articulated segment.
struct Limb {
 @builtin(position) pos:vec4f,
 @location(0) normal:vec3f,
 @location(1) color:vec3f,
 @location(2) @interpolate(flat) solid:f32,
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
 var o:Limb;
 o.pos=project(end.xyz+n*end.w);
 o.normal=n;
 o.color=color.xyz;
 o.solid=color.w;
 return o;
}
@fragment fn suit(o:Limb)->@location(0) vec4f {
 let n=normalize(o.normal);
 let lit=.59+.46*max(0.,dot(n,sunDir()))+.17*n.y;
 let rim=pow(1.-abs(n.z),3.);
 if(c.params.z>=5. && o.color.x<=1.){
  let noir=c.params.z==6.;
  let value=dot(o.color,vec3f(.3,.59,.11));
  let soaked=mix(vec3f(value),o.color,select(.62,.5,noir))*(.1+.36*lit)*select(1.,.72,noir);
  return vec4f(soaked+select(vec3f(.62,.4,.2),vec3f(.7,.42,.2),noir)*rim*(.45+.55*abs(n.x)),o.solid);
 }
 if(clearSky() && o.color.x<=1.){
  let key=max(0.,dot(n,sunDir()));
  return vec4f(o.color*(vec3f(.46,.5,.57)+.14*n.y+vec3f(.72,.56,.37)*key)+vec3f(.44,.31,.17)*rim*(.4+.6*key),o.solid);
 }
 return vec4f(select(o.color*lit+vec3f(.22,.28,.31)*rim,o.color,o.color.x>1.),o.solid);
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
 if(style.z>0.){
  var base:Grove;
  base.uv=vec2f(f32(k&1),f32(k>>1))*2.-1.;
  base.world=a.xyz+vec3f(base.uv.x,0.,base.uv.y)*select(.64,1.,style.z>1.);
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
 o.world=bend(end.xyz+n*end.w);
 o.pos=project(o.world);
 o.tint=vec3f(.28,.198,.137)*style.x*(.64+.57*max(0.,dot(n,vec3f(.36,.78,-.55))));
 o.uv=vec2f(t*end.w*6.28,o.world.y);
 o.layer=-1;
 return o;
}
@vertex fn sprig(@builtin(vertex_index) id:u32,@location(0) center:vec4f,
 @location(1) rotation:vec4f,@location(2) tint:vec4f)->Grove{
 let k=array<u32,6>(0,1,2,2,1,3)[id];
 let a=rotation.x;
 let side=vec3f(-sin(a),0,cos(a));
 let dir=vec3f(cos(a)*cos(rotation.y),sin(rotation.y),sin(a)*cos(rotation.y));
 let across=side*cos(rotation.z)+cross(dir,side)*sin(rotation.z);
 var o:Grove;
 o.uv=vec2f(f32(k&1),f32(k>>1));
 let wave=.039*sin(3.1*c.clock.x+tint.w+center.x*1.7+center.z);
 o.world=bend(center.xyz+center.w*((o.uv.y-.5)*dir+(o.uv.x-.5)*across))+vec3f(wave,.36*wave,0.)*o.uv.y;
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
   let lampX=vec3f(abs(o.world.x)-6.6,o.world.y-8.02,abs(fract((o.world.z-lampBlock(o.world.z))/27.+.5)-.5)*27.);
   let lit=lampTint(o.world.x)*.75*9./(9.+dot(lampX,lampX));
   let sky=select(vec3f(.19,.235,.24),vec3f(.1,.122,.14),c.params.z==6.);
   return vec4f(aerial(mix(vec3f(value),color,.3)*(sky+lit),o.world),coverage);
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
  if(dot(q,q)>16. || world.y>3.){return vec2f(0.);}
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
