@group(0) @binding(1) var detail:texture_2d<f32>;
@group(0) @binding(2) var repeatSampler:sampler;
@group(0) @binding(3) var jetShadow:texture_depth_2d;
@group(0) @binding(4) var shadowSampler:sampler_comparison;

struct Vertex{@location(0) p:vec3f,@location(1) n:vec3f,@location(2) info:vec4f}

// Same rigid hinge for the shadow, lit position and normal. Keep the
// original model coordinates for paint, fasteners and panel seams.
struct Pose { p:vec3f, n:vec3f }
fn pivot(v:vec3f,axis:vec3f,c:f32,s:f32)->vec3f{
 return v*c+cross(axis,v)*s+axis*dot(axis,v)*(1.-c);
}
fn articulate(v:Vertex)->Pose{
 let id=i32(v.info.y+.5);
 if(id==0){return Pose(v.p,v.n);}
 let side=select(1.,-1.,(id&1)==1);
 let brake=u.air.w;
 let roll=u.surf.z*side;
 var origin=vec3f(1.28*side,.04,-6.35);
 var axis=vec3f(1.,0.,0.);
 var angle=u.surf.x+.34*roll;
 if(id>=9){
  // Petals and ceramic liner open together about the fixed collar.
  let radial=normalize(vec3f(v.p.x-.74*side,v.p.y,0.));
  let slope=.105*u.jetPos.w+.065*(1.-u.jetFwd.w)-.035;
  let offset=slope*(-7.24-v.p.z);
  let n=v.n+vec3f(0.,0.,slope*dot(v.n,radial));
  return Pose(v.p+radial*offset,normalize(n));
 }else if(id>=5){
  // Quarter-chord from the trailing edge, including the outer wing snag.
  let outer=id<=6;
  origin=vec3f(1.5*side,.27,mix(1.5+select(0.,.26,outer),-2.95,.75));
  axis=normalize(vec3f(1.,-.038*side,mix(-.49,.055,.75)*side));
  angle=select(.48*roll-u.surf.w-.34*brake,roll+.65*brake,outer);
 }else if(id>=3){
  // Canted, swept hinge. Toe both rudders inward for speed braking.
  origin=vec3f(1.06*side,.36,mix(-2.05,-5.55,.70));
  axis=normalize(vec3f(sin(.35)*side,cos(.35),mix(-2.85,-.85,.70)/3.15));
  angle=.48*side*brake-u.surf.y;
 }
 angle=clamp(angle,-.7,.78);
 let c=cos(angle);let s=sin(angle);
 return Pose(origin+pivot(v.p-origin,axis,c,s),pivot(v.n,axis,c,s));
}
fn turn(v:vec3f)->vec3f{return u.jetRight.xyz*v.x+u.jetUp.xyz*v.y+u.jetFwd.xyz*v.z;}

@vertex fn caster(v:Vertex)->@builtin(position) vec4f{
 let d=turn(articulate(v).p);
 return vec4f(dot(d,SUN_RIGHT)/13.,dot(d,SUN_UP)/13.,.5-dot(d,SUN)/60.,1.);
}

struct Skin{
 @builtin(position) clip:vec4f,
 @location(0) p:vec3f,
 @location(1) n:vec3f,
 @location(2) model:vec3f,
 @location(3) modelN:vec3f,
 @location(4) uv:vec2f,
 @location(5) @interpolate(flat) mat:u32,
}
@vertex fn skin(v:Vertex)->Skin{
 let local=articulate(v);
 let p=u.jetPos.xyz+turn(local.p);
 return Skin(project(p),p,turn(local.n),v.p,v.n,v.info.zw,u32(v.info.x+.5));
}

fn sunlit(p:vec3f,n:vec3f)->f32{
 let d=p+n*.045-u.jetPos.xyz;
 let uv=vec2f(dot(d,SUN_RIGHT),-dot(d,SUN_UP))/26.+.5;
 let depth=.5-dot(d,SUN)/60.-.0007;
 var lit=0.;
 for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
  lit+=textureSampleCompareLevel(jetShadow,shadowSampler,uv+vec2f(f32(x),f32(y))/1700.,depth);
 }}
 return lit/9.;
}
fn environment(r:vec3f,rough:f32)->vec3f{
 let land=mix(vec3f(.42,.2,.08),vec3f(.17,.09,.05),saturate(-r.y*1.6));
 let horizon=smoothstep(-.14-rough*.4,.1+rough*.4,r.y);
 let above=mix(sky(r),vec3f(.24,.34,.55),rough*.75);
 return mix(land,above,horizon);
}
fn ggx(n:vec3f,v:vec3f,l:vec3f,rough:f32,f0:vec3f)->vec3f{
 let h=normalize(v+l);
 let nl=max(dot(n,l),0.);let nv=max(dot(n,v),.001);let nh=max(dot(n,h),0.);
 let a=rough*rough;let a2=a*a;
 let d=nh*nh*(a2-1.)+1.;
 let k=a*.5;
 let g=1./((nl*(1.-k)+k)*(nv*(1.-k)+k));
 let f=f0+(1.-f0)*pow(1.-max(dot(v,h),0.),5.);
 return f*(a2/(3.14159*d*d))*g*.25*nl;
}
fn hash2(p:vec2f)->f32{return fract(sin(dot(p,vec2f(127.1,311.7)))*43758.5453);}
fn seam(d:f32,width:f32)->f32{
 let aa=fwidth(d)*.9;
 return (1.-smoothstep(width,width+aa+.001,abs(d)))*saturate(width*2.4/(aa+1e-4));
}
fn nearest(v:f32,list:array<f32,8>)->f32{
 var best=100.;var items=list;
 for(var i=0;i<8;i++){if(abs(v-items[i])<abs(best)){best=v-items[i];}}
 return best;
}
fn star(p:vec2f,r:f32)->f32{
 let k1=vec2f(.809017,-.587785);let k2=vec2f(-k1.x,k1.y);
 var q=vec2f(abs(p.x),p.y);
 q-=2.*max(dot(k1,q),0.)*k1;
 q-=2.*max(dot(k2,q),0.)*k2;
 q.x=abs(q.x);q.y-=r;
 let ba=vec2f(-k1.y,k1.x)*.42-vec2f(0.,1.);
 let h=clamp(dot(q,ba)/dot(ba,ba),0.,r);
 return length(q-ba*h)*sign(q.y*ba.x-q.x*ba.y);
}
fn below(v:f32,list:array<f32,8>)->f32{
 var count=0.;var items=list;
 for(var i=0;i<8;i++){if(items[i]<8.9&&v>items[i]){count+=1.;}}
 return count;
}
// Perturbs a model-space normal by a height field given in metres.
fn bump(n:vec3f,p:vec3f,h:f32)->vec3f{
 let dx=dpdx(p);let dy=dpdy(p);
 let a=cross(dy,n);let b=cross(n,dx);
 let det=dot(dx,a);
 let g=sign(det)*(dpdx(h)*a+dpdy(h)*b);
 return normalize(abs(det)*n-g+n*1e-9)-n;
}
fn rivets(across:f32,along:f32)->f32{
 let cell=(fract(along/.085)-.5)*.085;
 let d=length(vec2f(abs(across)-.045,cell));
 let aa=length(vec2f(fwidth(across),fwidth(along)));
 return (1.-smoothstep(.007,.009+aa,d))*saturate(.022/(aa+1e-4));
}
// Low-visibility US star and bar.
fn insignia(p:vec2f)->f32{
 let aa=max(length(fwidth(p)),.004);
 let ring=abs(length(p)-.46)-.035;
 let s=star(p,.4);
 let bars=max(abs(abs(p.x)-.72)-.27,abs(p.y)-.17);
 let outline=abs(bars)-.03;
 let mask=min(min(ring,s),outline);
 return 1.-smoothstep(-aa,aa,mask);
}

@fragment fn lacquer(i:Skin)->@location(0) vec4f{
 let v=normalize(u.camPos.xyz-i.p);
 var n=normalize(i.n);
 let inward=dot(n,v)<0.;
 if(dot(n,v)<-.12){n=-n;}
 let m=i.model;let mn=normalize(i.modelN);
 let t=u.camPos.w;let boost=u.jetPos.w;
 let mottle=textureSample(detail,repeatSampler,m.xz*.19+m.y*.11);
 let streak=textureSample(detail,repeatSampler,vec2f((m.x+m.y)*.62,m.z*.055)).a;
 let oil=textureSample(detail,repeatSampler,vec2f((m.x+m.y*.6)*2.3+.4,m.z*.11)).r;
 let speck=textureSample(detail,repeatSampler,m.xz*1.7+m.y*.9).r;
 let fleck=textureSample(detail,repeatSampler,m.xz*6.3+m.y*3.1).r;

 var albedo=vec3f(0);var rough=.46;var f0=vec3f(.04);var emit=vec3f(0);var occlusion=1.;var relief=0.;
 let paint=i.mat==0u||i.mat==12u;
 if(paint||i.mat==1u){
  let upper=smoothstep(-.05,.75,mn.y);
  albedo=mix(vec3f(.125,.14,.16),vec3f(.078,.09,.108),upper);
  if(i.mat==1u){albedo=mix(albedo,vec3f(.058,.062,.068),.85);rough=.4;}

  var line=0.;var rivet=0.;var cell=vec2f(0);
  if(i.mat==12u){
   let fin=step(.5,m.y);
   let chords=array<f32,8>(.17,mix(.46,.7,fin),.745,9.,9.,9.,9.,9.);
   let spans=array<f32,8>(mix(.9,1.15,fin),mix(2.08,9.,fin),mix(4.4,2.6,fin),mix(5.5,9.,fin),9.,9.,9.,9.);
   let chord=nearest(i.uv.x,chords);
   let spanwise=nearest(i.uv.y,spans);
   line=max(seam(chord,.0016)*.8,seam(spanwise,.004)*step(.17,i.uv.x)*.8);
   rivet=max(rivets(spanwise,m.z),rivets(chord*3.2,i.uv.y));
   cell=vec2f(below(i.uv.x,chords)+select(0.,7.,m.x>0.),below(i.uv.y,spans)+fin*13.);
  }else{
   let frames=array<f32,8>(6.9,5.95,2.1,.95,-.55,-2.15,-3.75,-5.35);
   let z=nearest(m.z,frames);
   let long=min(min(abs(m.y-.02-m.z*.004),abs(abs(m.x)-.46)),abs(abs(m.x)-1.04));
   let within=step(-6.,m.z)*step(m.z,6.9);
   line=max(seam(z,.005),seam(long,.004)*within);
   rivet=max(rivets(z,m.x+m.y),rivets(long,m.z)*within);
   cell=vec2f(below(m.z,frames),floor(abs(m.x)/.5)+step(0.,m.x)*5.+step(.02,m.y)*11.);
   let hatch=floor(vec2f(m.z*1.9,(m.x+m.y*1.3)*2.4));
   let inner=fract(vec2f(m.z*1.9,(m.x+m.y*1.3)*2.4))-.5;
   let box=max(abs(inner.x),abs(inner.y))-.33;
   line=max(line,seam(box,.012)*step(.86,hash2(hatch+11.))*.8);
  }
  // Each panel was painted and touched up at a different time.
  let tone=hash2(cell);
  albedo*=1.+(tone-.5)*.17+select(0.,-.08,tone>.91)+select(0.,.1,tone<.08);
  rough+=(hash2(cell+5.)-.5)*.14;

  relief=-line*.0045-rivet*.0018+(mottle.r-.5)*.003;
  occlusion*=1.-line*.16-rivet*.08;
  albedo*=1.-line*.1;
  rough+=line*.18;

  albedo*=.84+mottle.a*.27+(speck-.5)*.16+(fleck-.5)*.1;
  let aft=smoothstep(2.,-5.5,m.z);
  let grime=smoothstep(.54,.82,streak)*(.12+.42*aft)+smoothstep(.6,.84,oil)*aft*.45;
  albedo=mix(albedo,vec3f(.05,.046,.042),saturate(grime));
  rough-=smoothstep(.56,.8,oil)*aft*.14;
  albedo*=mix(1.,.4,smoothstep(-5.1,-7.5,m.z)*(.6+mottle.a*.6));
  rough+=(mottle.r-.5)*.18;

  if(mn.y>.7&&m.y<.75){
   let left=insignia(vec2f(m.x+4.05,m.z+.95)/1.02);
   let worn=.5+.35*smoothstep(.34,.62,speck)-.2*smoothstep(.62,.8,fleck);
   albedo=mix(albedo,vec3f(.036,.044,.058),left*saturate(worn));
   let walk=max(abs(abs(m.x)-.98)-.3,abs(m.z-.4)-1.7);
   albedo*=1.-seam(walk,.012)*.35;
  }
  // Dark matte tub where the fuselage skin passes under the bubble.
  let opening=.47-.075*(m.z-4.3)*(m.z-4.3);
  if(i.mat!=12u&&m.y>.45&&m.z>2.4&&m.z<6.1&&abs(m.x)<opening){albedo=vec3f(.008,.009,.012);occlusion=.3;rough=.8;}
  // Bare titanium where airflow and boots have worn the paint through.
  var leading=0.;
  if(i.mat==12u){leading=1.-smoothstep(.004,.03+speck*.02,i.uv.x);}
  let wear=saturate(leading*smoothstep(.3,.62,mottle.r)+line*smoothstep(.62,.8,fleck)*.7);
  albedo=mix(albedo,vec3f(.23,.215,.2),wear);
  f0=mix(f0,vec3f(.4,.36,.32),wear);
  rough=mix(rough,.27,wear);
  // Anti-glare deck ahead of the windscreen.
  albedo=mix(albedo,vec3f(.035,.039,.045),step(.55,mn.y)*step(5.6,m.z)*(1.-step(7.7,m.z))*(1.-smoothstep(.2,.34,abs(m.x))));
  let strip=max(max(abs(m.z-6.35)-.46,abs(m.y-.06)-.04),.7-abs(mn.x));
  let tail=max(max(abs(i.uv.y-2.45)-.34,abs(i.uv.x-.36)-.028),.7-abs(mn.x));
  let formation=max(1.-step(0.,strip),(1.-step(0.,tail))*step(2.,m.y));
  albedo=mix(albedo,vec3f(.35,.4,.24),formation);
  emit+=vec3f(.028,.044,.012)*formation;
  if(i.mat==12u&&abs(mn.x)>.7){
   let band=seam(i.uv.y-2.78,.07);
   albedo=mix(albedo,vec3f(.045,.055,.075),band);
  }
 }else if(i.mat==3u){
  let flapId=floor(i.uv.x);
  let lengthwise=textureSample(detail,repeatSampler,vec2f(i.uv.x*2.3,m.z*.16)).a;
  f0=mix(vec3f(.2,.18,.16),vec3f(.3,.23,.17),hash2(vec2f(flapId,3.))*.7);
  // Heat tint runs straw, purple, then blue toward the petal tips.
  let heat=-m.z+(lengthwise-.5)*.28+(speck-.5)*.08;
  f0=mix(f0,vec3f(.36,.26,.13),smoothstep(7.5,7.72,heat));
  f0=mix(f0,vec3f(.24,.15,.26),smoothstep(7.74,7.94,heat));
  f0=mix(f0,vec3f(.13,.21,.34),smoothstep(7.96,8.16,heat));
  f0*=.65+lengthwise*.7;
  rough=.32+(speck-.5)*.3;
  f0*=1.-seam(fract(i.uv.x*2.)-.5,.03)*.5*step(-8.1,m.z);
  f0*=1.-seam(m.z+7.55,.018)*.65;
  let tip=smoothstep(-7.6,-8.3,m.z);
  emit=mix(vec3f(.5,.5,1.),vec3f(1.,.45,.2),.35)*tip*tip*boost*.22;
  if(inward){
   f0*=.25;
   emit=vec3f(1.,.33,.07)*(.04+boost*1.4)*(.35+tip*.4)*(.6+.4*step(.5,fract(i.uv.x*6.)));
  }
 }else if(i.mat==4u){
  albedo=vec3f(.012,.014,.018)*(1.+mottle.r);rough=.62;
  occlusion=mix(.18,1.,smoothstep(1.2,3.4,m.z));
  if(m.y>.35&&m.z>2.4&&m.z<6.1){albedo*=.6;occlusion=.3;rough=.8;}
 }else if(i.mat==5u||i.mat==15u){
  let c=vec2f(abs(m.x)-.74,m.y);
  let r=length(c);let a=atan2(c.y,c.x);
  let deep=saturate((m.z+8.24)/.8);
  let flicker=.9+.1*sin(t*91.+a*7.);
  if(i.mat==15u){
   albedo=vec3f(.05,.035,.025);rough=.5;f0=vec3f(.2,.14,.1);occlusion=.5;
   emit=vec3f(1.,.43,.1)*(.16+boost*5.5*flicker)*(.5+.5*speck);
  }else if(r>.36){
   let ridge=.5+.5*cos(a*24.);
   let hoop=smoothstep(.55,.95,abs(sin(m.z*34.)));
   albedo=vec3f(.2,.15,.105)*(.55+ridge*.45)*(1.-hoop*.45)*(.75+speck*.5);
   rough=.8;occlusion=mix(.75,.2,deep);
   emit=vec3f(1.,.27,.045)*(.025+boost*1.7*flicker)*deep*deep*(.35+ridge*.65)*(1.-hoop*.6);
  }else{
   albedo=vec3f(.02,.016,.014);rough=.5;occlusion=.3;
   let q=r/.33;
   let vanes=.65+.35*smoothstep(-.2,.8,cos(a*18.+q*5.))*step(.3,q);
   emit=(vec3f(1.,.33,.07)*(.18+boost*2.6)*(1.-q*.55)
     +vec3f(.55,.68,1.)*boost*16.*exp(-q*q*4.5))*vanes*flicker;
  }
 }else if(i.mat==6u){
  albedo=vec3f(.052,.062,.076)*(.8+mottle.a*.4);rough=.4;
 }else if(i.mat==7u){
  albedo=vec3f(.34,.36,.37)*(.9+speck*.2);rough=.32;
  albedo*=1.-.8*step(m.z,.12)*step(-.14,m.z);
  albedo=mix(albedo,vec3f(.3,.2,.04),seam(m.z+1.,.035));
 }else if(i.mat==8u||i.mat==21u){
  // Clear-coated composite with a rubber edge roll and hairline scuffs.
  let scuff=textureSample(detail,repeatSampler,vec2f(m.x+m.z*.4,m.y)*vec2f(2.1,9.)).r;
  let h=m-vec3f(0.,1.135,4.3);
  albedo=select(vec3f(.235,.245,.25),vec3f(.034,.038,.043),i.mat==21u)*(.9+scuff*.2);
  rough=.2+smoothstep(.55,.75,scuff)*.22;f0=vec3f(.05);
  if(i.mat==8u){
   let roll=1.-smoothstep(-.062,-.056,h.y+.03*step(h.z,.02));
   albedo=mix(albedo,vec3f(.014),roll*step(abs(h.x),.118));rough=mix(rough,.7,roll);
   let tape=max(abs(h.z+.055)-.011,.02-h.y);
   albedo=mix(albedo,vec3f(.09,.1,.11),1.-smoothstep(0.,.0015,tape));
   albedo*=1.-seam(abs(h.x)-.052,.0012)*.5*step(h.z,.02);
  }else{
   albedo*=1.-seam(abs(h.x)-.018,.0014)*.7;
  }
 }else if(i.mat==9u){
  albedo=vec3f(.3,.33,.36);rough=.28;f0=vec3f(.2);
 }else if(i.mat==13u){
  // Gold mirror coat, graded thinner toward the lower lip.
  let h=m-vec3f(0.,1.135,4.3);
  albedo=vec3f(.004,.003,.002);rough=.055;
  f0=mix(vec3f(.24,.15,.06),vec3f(.74,.47,.14),smoothstep(-.05,.055,h.y));
 }else if(i.mat==14u){
  let fold=textureSample(detail,repeatSampler,vec2f(m.x*1.1+m.z*.8,m.y*.7+m.z*.3)*1.3).a;
  let weave=textureSample(detail,repeatSampler,vec2f(m.x+m.z,m.y+m.z*.5)*9.).r;
  albedo=vec3f(.026,.032,.022)*(.72+fold*.5)*(.85+weave*.3);rough=.88;
  occlusion=.45+.45*smoothstep(.68,1.,m.y);
  relief=(fold-.5)*.035+(weave-.5)*.0016;
  albedo*=1.-seam(m.x,.0025)*.6*step(4.2,m.z);
 }else if(i.mat==16u){
  let grip=textureSample(detail,repeatSampler,vec2f(m.x,m.y)*11.).r;
  albedo=vec3f(.03,.034,.033)*(.8+grip*.4);rough=.5;relief=(grip-.5)*.0009;
  albedo*=1.-seam(m.z-4.447,.0016)*.6;
  occlusion=.5+.5*smoothstep(1.,1.07,m.y);
 }else if(i.mat==17u){
  albedo=vec3f(.028,.031,.031);rough=.55;occlusion=.7;
 }else if(i.mat==18u){
  let stitch=step(.5,fract(i.uv.y*26.))*(1.-smoothstep(.0,.03,abs(abs(fract(i.uv.x+.25)-.5)-.17)));
  albedo=mix(vec3f(.04,.041,.033)*(.85+speck*.3),vec3f(.1,.1,.08),stitch*.6);rough=.8;occlusion=.8;
 }else if(i.mat==19u){
  albedo=vec3f(.05);f0=vec3f(.42,.41,.39);rough=.3;
 }else if(i.mat==20u){
  albedo=vec3f(.022,.025,.02)*(.8+speck*.4);rough=.68;
 }else if(i.mat==10u){
  emit=vec3f(6.,.14,.08);
 }else{
  emit=vec3f(.08,5.,1.4);
 }

 n=normalize(n+turn(bump(mn,m,relief)));
 let shadow=sunlit(i.p,n);
 let nl=max(dot(n,SUN),0.);
 let nv=max(dot(n,v),.001);
 let irradiance=mix(vec3f(.46,.39,.35),vec3f(.7,.86,1.16),n.y*.5+.5);
 let metal=i.mat==3u;
 var color=select(albedo*(SUN_LIGHT*nl*shadow*.93+irradiance*.9*occlusion),vec3f(0),metal);
 color+=ggx(n,v,SUN,max(rough,.08),f0)*SUN_LIGHT*shadow;
 let grazing=f0+(max(vec3f(1.-rough),f0)-f0)*pow(1.-nv,5.);
 color+=environment(reflect(-v,n),rough)*grazing*occlusion*select(.36,.9,metal);
 if(i.mat==13u){
  let r=reflect(-v,n);
  let ridge=r.y-.05-.05*sin(r.x*9.)-.025*sin(r.z*23.+1.);
  color+=f0*(mix(vec3f(.34,.15,.06),sky(r)*1.25,smoothstep(-.012,.012,ridge))+vec3f(1.,.85,.6)*exp(-abs(ridge)*38.)*.5);
 }
 // Orange light off the sunlit rock below, strongest while low in the canyon.
 let low=1.-.65*smoothstep(150.,480.,u.jetPos.y);
 let under=saturate(.18-n.y*.9);
 color+=(albedo*1.25+f0*.35)*vec3f(.95,.4,.12)*under*low*occlusion;
 for(var k=0;k<i32(u.wreck.y);k++){
  let b=u.blasts[k];
  color+=ggx(n,v,normalize(b.core.xyz-i.p),max(rough,.16),f0)*b.glow.rgb/(1.+dot(b.core.xyz-i.p,b.core.xyz-i.p)/(b.body.w*b.body.w));
 }
 color+=(albedo*1.5+f0*.3)*blastLight(i.p,n)*occlusion;
 // Afterburner spill on the tail.
 for(var k=0;k<2;k++){
  let s=f32(k*2-1);
  let l=vec3f(.74*s,0.,-9.)-m;let d2=dot(l,l);
  color+=(albedo+f0*.6)*vec3f(1.,.44,.16)*boost*3.2/(1.+d2*1.5)*saturate(dot(mn,l*inverseSqrt(d2))+.25);
 }
 return vec4f(color+emit,1);
}

// Gold-ITO bubble: premultiplied reflection over a thin smoke transmission.
@fragment fn bubble(i:Skin)->@location(0) vec4f{
 let v=normalize(u.camPos.xyz-i.p);
 var n=normalize(i.n);
 if(dot(n,v)<0.){n=-n;}
 let nv=max(dot(n,v),0.);
 let f=pow(1.-nv,3.);
 let r=reflect(-v,n);
 let shadow=sunlit(i.p,n);
 // The combiner glass of the head-up display sits inside the bubble.
 let m=i.model;
 if(m.z>5.1&&m.z<5.26&&abs(m.x)<.12&&m.y<1.1){
  let rim=smoothstep(.075,.1,abs(m.x))+smoothstep(1.05,1.075,m.y);
  let alpha=.2+saturate(rim)*.5;
  return vec4f(vec3f(.05,.22,.13)*alpha+environment(r,0.)*(.08+f*.5),alpha);
 }
 let land=mix(vec3f(.5,.23,.08),vec3f(.12,.06,.035),saturate(-r.y*2.2));
 var reflected=mix(land,sky(r),smoothstep(-.018,.018,r.y));
 reflected+=vec3f(.9,.82,.7)*exp(-abs(r.y)*42.)*.45;
 reflected+=vec3f(1.,.75,.4)*pow(max(dot(r,SUN),0.),90.)*3.;
 let gold=mix(vec3f(1.,.64,.2),vec3f(1.,.87,.62),f);
 var color=reflected*gold*(.11+f*1.35)+ggx(n,v,SUN,.07,vec3f(.6,.45,.18))*SUN_LIGHT*shadow*1.6;
 let alpha=saturate(.09+f*.86);
 color+=vec3f(.035,.02,.003)*alpha;
 return vec4f(color,alpha);
}

struct Vapour{@builtin(position) clip:vec4f,@location(0) uv:vec2f,@location(1) alpha:f32,@location(2) p:vec3f}
@vertex fn ribbon(@location(0) p:vec3f,@location(1) info:vec3f)->Vapour{
 return Vapour(project(p),info.xy,info.z,p);
}
// uv.x in [-1,1] is a trailing vortex aged by uv.y; uv.x from 4 up is one of
// four stacked over-wing veils, two units apart.
@fragment fn vapour(i:Vapour)->@location(0) vec4f{
 let w=i.p.xz*.16+i.p.y*.11;
 var swirl=textureSample(detail,repeatSampler,w*.37).a;
 var grain=textureSample(detail,repeatSampler,w*1.3+.4).r;
 var body=0.;
 if(i.uv.x>2.){
  let layer=floor((i.uv.x-4.)*.5);
  let chord=i.uv.x-4.-layer*2.;let spanwise=i.uv.y;
  let t=u.camPos.w;
  // Slow lobes set where air saturates. Fine threads are drawn out along the chord.
  let drift=vec2f(spanwise*.9+layer*.37,chord*.22-t*(.9+layer*.12));
  swirl=textureSample(detail,repeatSampler,drift).a;
  let bend=(swirl-.5)*.11;
  let thread=textureSample(detail,repeatSampler,vec2f(spanwise*2.6+bend+layer*.19,chord*.16-t*1.7)).r;
  let wisp=textureSample(detail,repeatSampler,vec2f(spanwise*6.1+bend*2.,chord*.33-t*2.4)).r;
  let n=normalize(cross(dpdx(i.p),dpdy(i.p)));
  let path=min(1./max(abs(dot(n,normalize(i.p-u.camPos.xyz))),.3),2.6);
  // Suction peaks just behind the leading edge, then the veil evaporates aft.
  let onset=.05+.07*layer*.3+(swirl-.5)*.1;
  let front=smoothstep(onset,onset+.12,chord)*exp(-max(chord-.22,0.)*(2.6+layer*.5))*(1.-smoothstep(.72,1.,chord));
  let sides=smoothstep(0.,.16,spanwise)*(1.-smoothstep(.55,1.,spanwise+(swirl-.5)*.3));
  let silk=.16+.84*pow(saturate(thread*.75+wisp*.45-.08),2.2);
  let a=saturate(i.alpha*front*sides*silk*path*1.5)*(1.-layer*.14);
  let phase=pow(max(dot(normalize(i.p-u.camPos.xyz),SUN),0.),5.);
  let sheen=.5+.5*cos(6.2832*(vec3f(0.,.33,.67)+chord*1.6+swirl*.8));
  let veil=mix(vec3f(.72,.84,1.02),vec3f(1.08,1.02,.95),silk)+(sheen-.5)*.09+vec3f(1.1,.78,.45)*phase;
  return vec4f(veil*a,a*.72);
 }else{
  let age=i.uv.y;
  let ragged=abs(i.uv.x)+(swirl-.5)*(.5+age)+(grain-.5)*.35;
  body=exp(-ragged*ragged*3.5)*(1.-smoothstep(.65,1.,abs(i.uv.x)))
    *smoothstep(age*(.6-.34*u.air.x)-.12,age*(.6-.34*u.air.x)+.34,swirl*.6+grain*.5);
 }
 let a=saturate(i.alpha*body*1.35);
 let sunward=pow(max(dot(normalize(i.p-u.camPos.xyz),SUN),0.),4.);
 let color=mix(vec3f(.66,.75,.9),vec3f(.95,.95,.96),swirl)+vec3f(.8,.52,.26)*sunward;
 return vec4f(color*a,a);
}
