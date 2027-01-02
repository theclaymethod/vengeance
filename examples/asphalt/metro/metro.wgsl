@group(0) @binding(6) var probes:texture_3d<f32>;
@group(0) @binding(7) var<storage,read> weights:array<MetroVec4,35>;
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
}
fn turn(p:vec3f,a:f32)->vec3f {
 return vec3f(p.x*cos(a)+p.z*sin(a),p.y,p.z*cos(a)-p.x*sin(a));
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
// Decode the interpolated street probe into sharp and satin reflections (native f16 when shader-f16 is enabled).
// Weights are row-major, packed in groups of four by reflections.py.
fn lacquer(r:vec3f,p:vec3f,rough:f32)->vec3f {
 let dir=r+vec3f(p.x,p.y-1.4,0.)/22.;
 let slope=dir.y/max(.001,length(dir.xz));
 let uvw=vec3f(atan2(dir.x,dir.z)/6.2831853,(atan(slope)+.42)/1.9907963,((p.z+472.)/8.+.5)/24.);
 let latent=MetroVec4(textureSampleLevel(probes,wrap,uvw,0.));
 var h:array<MetroVec4,3>;
 for(var i=0u;i<3;i++){
  let j=4*i;
  h[i]=max(MetroVec4(MetroScalar(0.)),weights[12+i]+MetroVec4(dot(weights[j],latent),dot(weights[j+1],latent),
                   dot(weights[j+2],latent),dot(weights[j+3],latent)));
 }
 let rh=MetroScalar(rough);
 var rgb:vec3f;
 for(var i=0u;i<3;i++){
  let j=15+3*i;
  let bias=mix(weights[33][i],weights[33+(i+3)/4][(i+3)%4],rh);
  rgb[i]=f32(bias+dot(h[0],mix(weights[j],weights[j+9],rh))+
    dot(h[1],mix(weights[j+1],weights[j+10],rh))+dot(h[2],mix(weights[j+2],weights[j+11],rh)));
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
 if((m==100 || m==102) && x>.54 && r<.389){discard;}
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
 let highlight=pow(saturate(dot(eyeDir,normalize(vec3f(.38,1,-.66)))),110.);
 // Separate grazing clear coat from the diffuse base. The probe is
 // already exposed for the scene, so keep the night reflections in colour.
 let coat=.23+.74*f;
 let gloss=env*coat*select(1.,1.65,night)+sun*highlight*.95;
 let shade=.69+.27*n.y+.4*sun;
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
 if(night){return vec4f(rgb,1.);}
 let fog=1.-exp(-.003*distance(c.eye.xyz,b.world));
 return vec4f(mix(rgb,vec3f(.76,.78,.79),fog),1.);
}
