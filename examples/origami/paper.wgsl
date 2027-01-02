struct View { scale: vec2f, center: vec2f, floorZ: f32, zoom: f32, classic: f32, phase: f32, mobile: f32, _p0: f32, _p1: f32, _p2: f32 }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var depths: texture_depth_2d;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
struct Surface {
 @builtin(position) clip: vec4f,
 @location(0) world: vec3f,
 @location(1) uv: vec2f
}
fn sunDir() -> vec3f {
 let p = select(0., view.phase, view.classic < .5);
 return vec3f(-.31 + .14 * sin(p * .45), .43 + .09 * sin(p * .33), 1.);
}
fn lightSpace(p: vec3f) -> vec4f {
 let sun = sunDir();
 return vec4f((p.xy-p.z*sun.xy)*.32,.5-p.z*.16,1.);
}
@vertex fn castShadow(@location(0) pos: vec3f)->@builtin(position) vec4f {
 return lightSpace(pos);
}
@vertex fn sheet(@location(0) pos: vec3f,@location(1) uv: vec2f)->Surface {
 return Surface(vec4f((pos.xy-view.center)*view.scale,.5-pos.z*.15,1.),pos,uv);
}
@vertex fn table(@builtin(vertex_index) i:u32)->Surface{
 let p = vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.;
 return Surface(vec4f(p,.99,1.),vec3f(p/view.scale+view.center,view.floorZ),p);
}
fn shadow(p:vec3f,radius:f32,bias:f32)->f32 {
 let q=lightSpace(p);
 let xy=q.xy*vec2f(.5,-.5)+.5;
 if(view.mobile>.5){
   return textureSampleCompareLevel(depths,shadowSampler,xy,q.z-bias);
 }
 var sum=0.;
 for(var i=0;i<16;i++){
   let a=f32(i)*2.39996;
   let d=vec2f(cos(a),sin(a))*sqrt(f32(i)+.5)*.25;
   sum+=textureSampleCompareLevel(depths,shadowSampler,xy+d*radius,q.z-bias);
 }
 return sum/16.;
}
fn hash(p:vec2f)->f32 {
 var q=fract(p.xyx*vec3f(.1031,.1030,.0973));
 q+=dot(q,q.yzx+33.33);
 return fract((q.x+q.y)*q.z);
}
@fragment fn ground(s:Surface)->@location(0) vec4f {
 let r=length(s.uv-vec2f(-.3,.36));
 let light=shadow(s.world,.009,.0005);
 let contact=select(shadow(s.world,.0016,.00025),light,view.mobile>.5);
 let mid=select(shadow(s.world,.0042,.0004),light,view.mobile>.5);
 let contactAO=mix(.56,1.,contact)*mix(.82,1.,mid);
 let c=mix(vec3f(.17,.29,.31),vec3f(.035,.081,.112),smoothstep(.0,1.65,r));
 return vec4f(c*(.41+.59*light)*contactAO,.64);
}
// Value noise in [-.5,.5] with its analytic gradient in yz.
fn pulp(p:vec2f)->vec3f {
 let cell=floor(p);
 let f=p-cell;
 let u=f*f*(3.-2.*f);
 let du=6.*f*(1.-f);
 let a=hash(cell);
 let b=hash(cell+vec2f(1.,0.))-a;
 let c=hash(cell+vec2f(0.,1.))-a;
 let d=hash(cell+1.)-a-b-c;
 return vec3f(a+b*u.x+c*u.y+d*u.x*u.y-.5,du*(vec2f(b,c)+d*u.yx));
}
// Sheet position and its screen derivatives, in the units of the folded mesh.
struct Footprint { at:vec2f, dx:vec2f, dy:vec2f }
// One layer of fibers. Each layer fades before its cells shrink below a pixel.
// Returns the value and a slope normalized to the steep direction.
fn fibers(q:Footprint,along:vec2f,rate:vec2f)->vec3f {
 let turn=mat2x2f(along.x,-along.y,along.y,along.x);
 let dx=turn*q.dx;
 let dy=turn*q.dy;
 let span=rate*sqrt(dx*dx+dy*dy);
 let keep=1.-smoothstep(vec2f(.35),vec2f(1.),span);
 let n=pulp(turn*q.at*rate);
 return vec3f(n.x,(n.yz*rate/rate.y)*turn)*keep.x*keep.y;
}
// Slope in xy and worn fiber in z, at signed distance d from a fold line.
// Widening to the pixel footprint while dimming conserves the line's weight.
fn crease(q:Footprint,d:f32,across:vec2f,strength:f32)->vec3f {
 let pixel=vec2f(dot(across,q.dx),dot(across,q.dy));
 let core=.0045*.0045;
 let width2=core+.5*dot(pixel,pixel);
 let x=d/sqrt(width2);
 let bell=exp(-x*x)*strength*core/width2;
 return vec3f(across*2.33*x*bell,bell);
}
fn creases(q:Footprint)->vec3f {
 let p=q.at;
 if(view.classic>.5){
   let side=select(vec2f(-1.),vec2f(1.),p>=vec2f(0.));
   let m=abs(p);
   let keel=normalize(vec2f(1.,.158384));
   let wing=normalize(vec2f(1.,.531709));
   let ear=normalize(vec2f(1.,-1.52));
   return crease(q,p.x,vec2f(1.,0.),1.)
     +crease(q,p.y,vec2f(0.,1.),.5)
     +crease(q,dot(vec2f(m.x,p.y-1.),keel),keel*vec2f(side.x,1.),.45)
     +crease(q,dot(vec2f(m.x,p.y-1.),wing),wing*vec2f(side.x,1.),.45)
     +crease(q,dot(m-vec2f(.105,0.),ear),ear*side,.35)
     +crease(q,m.y-.51,vec2f(0.,side.y),.35);
 }
 // Butterfly folds lie every 22.5 degrees. Lotus pleats split each of them.
 let sector=.19634954;
 let k=round(atan2(p.y,p.x)/sector);
 let across=vec2f(-sin(k*sector),cos(k*sector));
 let odd=abs(k)%2.;
 let spine=abs(abs(k)-8.)<.5;
 let strength=select(mix(.5,.25,odd),1.,spine);
 return crease(q,dot(p,across),across,strength)*smoothstep(.05,.15,length(p));
}
// Compression in sheet units. The reverse face sees a raised rib.
fn dent(q:Footprint,front:bool)->f32 {
 let h=saturate(creases(q).z);
 return select(1.-h,h,front);
}
fn paperHit(q:Footprint,v:vec3f,l:vec3f,front:bool)->vec3f {
 let depth=.00147;
 let weight=smoothstep(.22,.8,depth*view.zoom)*smoothstep(.08,.22,v.z);
 let slide=-v.xy*depth/max(v.z,.22);
 var probe=q;
 var lo=0.;
 var hi=1.;
 for(var i=1;i<=8;i++){
  let t=f32(i)/8.;
  probe.at=q.at+t*slide;
  if(t>=dent(probe,front)){hi=t;break;}
  lo=t;
 }
 for(var i=0;i<3;i++){
  let mid=.5*(lo+hi);
  probe.at=q.at+mid*slide;
  if(mid>=dent(probe,front)){hi=mid;}else{lo=mid;}
 }
 let hit=q.at+slide*hi;
 var block=0.;
 if(l.z>0.){
  for(var i=1;i<=5;i++){
   let rise=hi*f32(i)/5.;
   probe.at=hit+l.xy*depth*rise/max(l.z,.08);
   block=max(block,hi-rise-dent(probe,front));
  }
 }
 let blend=weight*smoothstep(.0001,.015,creases(q).z);
 return vec3f(mix(q.at,hit,blend),1.-blend*smoothstep(.025,.16,block));
}
@fragment fn paper(s:Surface,@builtin(front_facing) front:bool)->@location(0) vec4f {
 let wx=dpdx(s.world);
 let wy=dpdy(s.world);
 let ux=dpdx(s.uv);
 let uy=dpdy(s.uv);
 var n=normalize(cross(wy,wx));
 if(n.z<0.){ n= -n; }
 let coord=vec2f(s.uv.x+s.uv.y-1.,s.uv.y-s.uv.x);
 var q=Footprint(coord,vec2f(ux.x+ux.y,ux.y-ux.x),vec2f(uy.x+uy.y,uy.y-uy.x));
 let area=q.dx.x*q.dy.y-q.dx.y*q.dy.x;
 let tx=(wx*q.dy.y-wy*q.dx.y)/area;
 let ty=(wy*q.dx.x-wx*q.dy.x)/area;
 let lightDir=normalize(sunDir());
 var visibility=1.;
 // Skip flat paper and fade before the crease becomes subpixel.
 if(view.mobile<.5 && view.zoom*.00147>.22 && n.z>.08 && creases(q).z>.0001){
  let local=transpose(mat3x3f(tx,ty,n));
  let hit=paperHit(q,local[2],local*lightDir,front);
  q.at=hit.xy;
  visibility=hit.z;
 }
 let laid=fibers(q,vec2f(.956,.292),vec2f(20.,230.));
 let crossed=select(fibers(q,vec2f(.559,-.829),vec2f(34.,310.)),vec3f(0.),view.mobile>.5);
 let grain=fibers(q,vec2f(.788,.616),vec2f(430.));
 let cloud=select(fibers(q,vec2f(1.,0.),vec2f(24.)),vec3f(0.),view.mobile>.5);
 let fold=creases(q);
 // Folding is rigid, so sheet axes map to unit tangents. A bump raised on the
 // front reads as a dent from the back.
 let slope=.075*laid.yz+.055*crossed.yz+.05*grain.yz+.28*fold.xy;
 let tilt=tx*slope.x+ty*slope.y;
 n=normalize(n-select(-tilt,tilt,front));
 let sunDot=dot(n,lightDir);
 let lit=shadow(s.world,.0013,select(.00065,.0045,view.mobile>.5))*visibility;
 let edge=min(s.uv,1.-s.uv);
 let inset=min(edge.x,edge.y);
 let pixel=.5*sqrt(max(dot(ux,ux),dot(uy,uy)));
 let rim=1.-smoothstep(.0012-max(.0008,pixel),.0012+max(.0008,pixel),inset);
 var base=select(vec3f(1.,.88,.66),vec3f(.99,.425,.18),front);
 // Ink is printed on the front of the sheet. The tip folds up to form the face.
 let corners=vec2f(min(abs(coord.x),abs(coord.y)),.61-max(abs(coord.x),abs(coord.y)));
 let xy=select(corners,vec2f(abs(coord.x),coord.y+.61),view.classic>0.5);
 let eye=xy-vec2f(.174,-.058);
 let line=abs(eye.y-.021+9.*eye.x*eye.x)-.007;
 let smile=max(line,abs(eye.x)-.052);
 let nose=max(abs(xy.y+.174)-.017,xy.x-.019-(xy.y+.174)*.82);
 let blur=max(.002,1.4142*pixel);
 let ink=1.-smoothstep(-blur,blur,min(nose,smile));
 if(front && view.classic>0.5){base=mix(base,vec3f(.16,.068,.055),ink);}
 var foil=0.;
 if(front && view.classic<0.5){
   let uv=s.uv-.5;
   let r=length(uv)*1.4142;
   let dye=mix(vec3f(.53,.085,.17),vec3f(1.,.35,.16),smoothstep(.08,.76,r));
   base=mix(dye,vec3f(1.,.76,.34),smoothstep(.65,1.,r));
   let soft=max(.0009,pixel);
   foil=1.-smoothstep(.0021-soft,.0021+soft,abs(inset-.037));
   base=mix(base,vec3f(1.,.866,.54),foil*.86);
   base=mix(base,vec3f(1.,.875,.55),ink*.92);
 }
 // Orthographic eye. Rough pulp scatters broadly, metallic trim reflects a tinted key.
 let halfDir=normalize(lightDir+vec3f(0.,0.,1.));
 let nl=saturate(sunDot);
 let nv=max(.001,n.z);
 let nh=saturate(dot(n,halfDir));
 let rough=mix(clamp(.72+.1*laid.x+.08*fold.z,.6,.9),.34,foil);
 let a2=rough*rough*rough*rough;
 let den=nh*nh*(a2-1.)+1.;
 let ggx=a2/(3.141593*den*den);
 let smith=.5/max(.001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
 let f0=mix(vec3f(.04),vec3f(.94,.69,.29),foil);
 let fresnel=f0+(1.-f0)*pow(1.-halfDir.z,5.);
 let key=lit*nl;
 // Tight contact AO between overlapping folded layers, inside folded valleys, and at ground contact.
 let layerAO=mix(.64,1.,select(shadow(s.world,.0036,.00085),lit,view.mobile>.5));
 let foldDepth=smoothstep(.03,.38,1.-abs(n.z));
 let creasePinch=saturate(fold.z*1.15)*foldDepth;
 let centerPinch=(1.-smoothstep(.02,.24,length(coord)))*foldDepth;
 let floorAO=mix(.78,1.,smoothstep(0.,.14,max(0.,s.world.z-view.floorZ)));
 let contactAO=layerAO*(1.-.24*creasePinch)*(1.-.22*centerPinch)*floorAO;
 let light=((.52+.10*n.y)*contactAO+.58*key*(1.-fresnel))*(1.-foil);
 let reflected=reflect(vec3f(0.,0.,-1.),n);
 let fill=foil*f0*(.63+.36*reflected.y+.15*reflected.z)*(.55+.45*lit)*contactAO;
 let diffuse=base*light*(.98+.11*s.world.y-.065*s.world.x);
 let detail=.05*grain.x+.034*laid.x+.026*crossed.x+.022*cloud.x+.022*fold.z+.14*rim;
 let color=diffuse+fill+1.82*key*ggx*smith*fresnel+detail+vec3f(.01,.026,.05)*(1.-lit)*contactAO;
 return vec4f(color,.72*smoothstep(.055,.48,abs(s.world.z)));
}
// Interleaved Gradient Noise (Jimenez) triangular-PDF dither at 16f -> 8-bit swapchain boundary.
@group(0) @binding(0) var developedTex: texture_2d<f32>;
fn ign(p:vec2f)->f32 {
 return fract(52.9829189*fract(dot(p,vec2f(.06711056,.00583715))));
}
fn triDither(p:vec2f)->vec3f {
 let n=vec3f(ign(p),ign(p+vec2f(17.,31.)),ign(p+vec2f(47.,13.)));
 return select(sqrt(2.*n)-1.,1.-sqrt(2.-2.*n),n>=vec3f(.5));
}
@vertex fn presentVert(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
 return vec4f(f32((i<<1u)&2u)*2.-1.,f32(i&2u)*2.-1.,0.,1.);
}
@fragment fn presentDither(@builtin(position) p:vec4f)->@location(0) vec4f {
 let c=textureLoad(developedTex,vec2i(p.xy),0).rgb;
 return vec4f(clamp(c+triDither(p.xy)*(1.25/255.),vec3f(0.),vec3f(1.)),1.);
}
