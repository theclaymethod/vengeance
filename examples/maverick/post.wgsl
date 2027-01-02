@group(0) @binding(1) var source:texture_2d<f32>;
@group(0) @binding(2) var linearClamp:sampler;
@group(0) @binding(3) var cloudTotal:texture_2d<f32>;
@group(0) @binding(4) var cloudNear:texture_2d<f32>;
@group(0) @binding(5) var jetLayer:texture_2d<f32>;
@group(0) @binding(6) var jetDepth:texture_depth_multisampled_2d;
@group(0) @binding(7) var glow:texture_2d<f32>;
@group(0) @binding(8) var grain:texture_2d<f32>;
@group(0) @binding(9) var grainSampler:sampler;

fn hash(p:vec2f)->f32{return fract(sin(dot(p,vec2f(12.9898,78.233)))*43758.5453);}
@group(0) @binding(10) var worldDepth:texture_depth_multisampled_2d;

@group(0) @binding(11) var blastLayer:texture_2d<f32>;

struct Front{bend:vec2f,vapour:f32,dust:f32,halo:vec3f,shimmer:f32}
// A pressure front bends the background and condenses a thin shell of vapour.
// Where it meets the ground it lifts dust. Hot air glows and ripples around the fire.
fn shock(r:vec3f,reach:f32)->Front{
 var f=Front(vec2f(0),0.,0.,vec3f(0),0.);
 for(var k=0;k<i32(u.wreck.y);k++){
  let b=u.blasts[k];let R=b.body.w;
  let v=b.body.xyz-u.camPos.xyz;
  let along=dot(v,r);
  let miss=v-r*along;let d=length(miss);
  if(b.wave.y>0.&&along>0.){
   let width=b.wave.x*.035+.7;
   let x=(d-b.wave.x)/width;
   let out=-miss/max(d,.01);
   let seen=b.wave.y*b.look.w*smoothstep(.55,.9,reach/along);
   f.bend+=vec2f(dot(out,u.camRight.xyz)/u.camUp.w,-dot(out,u.camUp.xyz))*exp(-x*x)*seen;
   // Limb brightening: a sharp leading edge with a soft trailing veil.
   f.vapour+=seen*select(exp(x*.55)*.7,1.,x>0.)*exp(-max(x,0.)*max(x,0.)*5.);
   let sweep=(length(r*reach-v)-b.wave.x)/(width*1.8);
   f.dust+=seen*exp(-sweep*sweep);
  }
  let c=b.core.xyz-u.camPos.xyz;
  let near=dot(c,r);let h=length(c-r*near)+R*.3;
  f.halo+=b.glow.rgb*b.look.w*R*(atan((reach-near)/h)+atan(near/h))/h;
  let above=(c-r*near+u.camUp.xyz*R*.7)/(R*1.7);
  f.shimmer+=b.wave.z*exp(-dot(above,above))*step(0.,near)*step(near-R,reach);
 }
 return f;
}

// The march stops at 1500 m, so everything beyond that is one surface.
fn sceneDistance(pixel:vec2i)->f32{
 let raw=textureLoad(worldDepth,pixel,0);
 return min(NEAR/max(raw,1e-6),1500.);
}
struct Vapour{total:vec4f,near:vec4f}
// Four-tap bilinear tent that cancels the cloud march's 2x2 ordered offset.
fn upsampleTent(uv:vec2f)->Vapour{
 let size=vec2f(textureDimensions(cloudTotal));
 let q=uv*size-.5;
 let base=floor(q);
 let t=q-base;
 var wx=array<f32,4>((1.-t.x)*.25,.5-t.x*.25,.25+t.x*.25,t.x*.25);
 var wy=array<f32,4>((1.-t.y)*.25,.5-t.y*.25,.25+t.y*.25,t.y*.25);
 let low=vec2f(wx[0]+wx[1],wy[0]+wy[1]);
 let a=base-1.+vec2f(wx[1],wy[1])/low;
 let b=base+1.+vec2f(wx[3],wy[3])/(1.-low);
 var total=vec4f(0);var near=vec4f(0);
 for(var k=0;k<4;k++){
  let right=(k&1)==1;let down=k>1;
  let at=(vec2f(select(a.x,b.x,right),select(a.y,b.y,down))+.5)/size;
  let w=select(low.x,1.-low.x,right)*select(low.y,1.-low.y,down);
  total+=textureSampleLevel(cloudTotal,linearClamp,at,0.)*w;
  near+=textureSampleLevel(cloudNear,linearClamp,at,0.)*w;
 }
 return Vapour(total,near);
}
// A one-texel tent followed by bilinear filtering removes the march's 2x2 offset.
// Where depth changes, texels marched against another surface are rejected.
fn upsample(uv:vec2f)->Vapour{
 let size=vec2f(textureDimensions(cloudTotal));
 let full=vec2f(textureDimensions(worldDepth));
 let q=uv*size-.5;
 let base=floor(q);
 let t=q-base;
 var wx=array<f32,4>((1.-t.x)*.25,.5-t.x*.25,.25+t.x*.25,t.x*.25);
 var wy=array<f32,4>((1.-t.y)*.25,.5-t.y*.25,.25+t.y*.25,t.y*.25);
 let here=sceneDistance(vec2i(clamp(uv,vec2f(0),vec2f(.9999))*full));
 var uneven=false;
 for(var k=0;k<4;k++){
  let corner=base+vec2f(f32(k&1),f32(k>>1))*3.-1.;
  let there=sceneDistance(vec2i(clamp((corner+.5)/size,vec2f(0),vec2f(.9999))*full));
  uneven=uneven||abs(there-here)>.08*min(there,here);
 }
 if(!uneven){return upsampleTent(uv);}
 var total=vec4f(0);var near=vec4f(0);
 var sum=0.;
 for(var y=0;y<4;y++){for(var x=0;x<4;x++){
  let texel=vec2i(clamp(base+vec2f(f32(x),f32(y))-1.,vec2f(0),size-1.));
  let there=sceneDistance(vec2i((vec2f(texel)+.5)/size*full));
  let w=wx[x]*wy[y]/(1.+60.*abs(there-here)/min(there,here));
  total+=textureLoad(cloudTotal,texel,0)*w;near+=textureLoad(cloudNear,texel,0)*w;sum+=w;
 }}
 return Vapour(total/sum,near/sum);
}

// Tapered afterburner volume marched in aircraft space.
fn turbulence(p:vec3f)->f32{
 let a=textureSampleLevel(grain,grainSampler,vec2f(p.x*.9+p.y*.37,p.z*.16),0.).a;
 let b=textureSampleLevel(grain,grainSampler,vec2f(p.y*1.7-p.x*.53+.31,p.z*.43),0.).r;
 return a*.65+b*.35;
}
struct Exhaust{fire:vec3f,haze:f32}
fn plume(o:vec3f,d:vec3f,limit:f32,dither:f32)->Exhaust{
 let boost=u.jetPos.w;
 let reach=mix(2.6,12.5,boost);
 let power=mix(.14,1.,boost);
 let t=u.camPos.w;
 var sum=vec3f(0);var haze=0.;
 for(var k=0;k<2;k++){
  let s=f32(k*2-1);
  let q=o-vec3f(.74*s,0.,-8.2);
  let a=dot(d.xy,d.xy);let b=dot(q.xy,d.xy);let c=dot(q.xy,q.xy)-1.;
  let disc=b*b-a*c;
  if(disc<=0.||a<1e-6){continue;}
  var enter=(-b-sqrt(disc))/a;var leave=(-b+sqrt(disc))/a;
  if(abs(d.z)>1e-5){
   let x=(0.-q.z)/d.z;let y=(-reach-q.z)/d.z;
   enter=max(enter,min(x,y));leave=min(leave,max(x,y));
  }
  enter=max(enter,0.);leave=min(leave,limit);
  if(leave<=enter){continue;}
  let stride=(leave-enter)/44.;
  var emission=vec3f(0);
  for(var j=0;j<44;j++){
   let p=q+d*(enter+(f32(j)+dither)*stride);
   let along=-p.z;let radius=length(p.xy);
   let life=saturate(along/reach);
   let fade=pow(1.-smoothstep(.5,1.,life),1.25)*smoothstep(0.,.12,along);
   // The shear layer grows rougher and wider as it mixes with still air.
   let n=turbulence(vec3f(p.xy*1.15+f32(k)*3.7,along-t*46.));
   let shear=(n-.5)*(.06+.5*life);
   let width=.4*(1.-.3*smoothstep(0.,.45,life))+.2*smoothstep(.35,1.,life);
   let r=max(radius+shear*.55,0.)/width;
   haze+=exp(-radius*radius*2.6/(width*width*3.))*fade*stride*.2;
   if(r>1.6){continue;}
   // Mach cells tighten and dim downstream.
   let cell=(along-.5)/(.98-.018*along);
   let wave=.5+.5*cos(cell*6.2832);
   let disk=pow(wave,8.)*exp(-pow(r/(.2+.3*wave),2.))*exp(-along*.3)*smoothstep(.15,.45,along);
   let cone=exp(-pow((r-abs(fract(cell)-.5)*1.5)/.13,2.))*exp(-along*.42);
   let core=exp(-r*r*6.)*exp(-along*.34);
   let body=exp(-r*r*1.7)*(.35+n*.9)*(.65+.7*wave);
   let sheath=exp(-pow((r-.9)/.24,2.))*(.35+n*1.3);
   // Violet holds the axis while amber burns in the shear layer, then takes the whole tail.
   let violet=mix(vec3f(.2,.4,1.),vec3f(.5,.13,.98),smoothstep(.04,.3,life));
   let ember=mix(vec3f(1.25,.47,.07),vec3f(1.2,.27,.05),smoothstep(.5,.95,life));
   let rim=smoothstep(.42,1.1,r+(n-.5)*.5)*smoothstep(.03,.22,life)*.85;
   let hue=mix(violet,ember,saturate(rim+smoothstep(.36,.74,life+(n-.5)*.2)));
   let flicker=.9+.1*sin(t*131.+along*7.+f32(k)*2.);
   emission+=(vec3f(.55,.72,1.)*core*.9+vec3f(.6,.72,1.)*disk*3.*boost+vec3f(.35,.45,1.)*cone*.9*boost
     +hue*body*(.8+.5*smoothstep(.35,.7,life))+mix(vec3f(1.1,.42,.09),hue,smoothstep(0.,.18,life))*sheath*.55)*fade*flicker*power;
  }
  sum+=emission*stride;
 }
 return Exhaust(sum,saturate(haze)*boost);
}

@fragment fn composite(i:Screen)->@location(0) vec4f{
 let uv=i.uv;let t=u.camPos.w;
 let aspect=u.camUp.w;
 let away=(uv-u.flow.xy)*vec2f(aspect,1.);
 let radius=length(away);
 let rush=u.jetUp.w;

 let pixel=vec2i(i.p.xy);
 let r=ray(uv);
 let local=vec3f(dot(r,u.jetRight.xyz),dot(r,u.jetUp.xyz),dot(r,u.jetFwd.xyz));
 let rel=u.camPos.xyz-u.jetPos.xyz;
 let eye=vec3f(dot(rel,u.jetRight.xyz),dot(rel,u.jetUp.xyz),dot(rel,u.jetFwd.xyz));
 let raw=textureLoad(jetDepth,pixel,0);
 let limit=select(NEAR/raw/max(.05,dot(r,u.camFwd.xyz)),1e5,raw<=0.);
 var exhaust=Exhaust(vec3f(0),0.);
 if(u.wreck.x<.5){exhaust=plume(eye,local,limit,hash(i.p.xy+fract(t*7.)));}
 let fire=exhaust.fire;

 // Hot exhaust refracts whatever is behind it, well past the visible flame.
 let ripple=textureSampleLevel(grain,grainSampler,uv*vec2f(aspect,1.)*3.1+vec2f(t*1.9,-t*2.7),0.).gb-.5;
 let bursting=u.wreck.y>.5;
 var front=Front(vec2f(0),0.,0.,vec3f(0),0.);
 let reach=min(NEAR/max(textureLoad(worldDepth,pixel,0),1e-6)/max(dot(r,u.camFwd.xyz),.05),3000.);
 var shimmer=ripple*.016*exhaust.haze*(1.-textureSampleLevel(jetLayer,linearClamp,uv,0.).a);

 let inset=min(uv,1.-uv);
 if(bursting){
  front=shock(r,reach);
  shimmer+=(front.bend+ripple*.0035*min(front.shimmer,1.))*smoothstep(0.,.07,min(inset.x,inset.y));
 }
 let smear=rush*smoothstep(.45,1.05,radius)*.031;
 var bg=vec3f(0);
 if(smear>0.){
  // Static interleaved gradient noise prevents radial blur banding without per-frame boiling.
  let jitter=fract(52.9829189*fract(dot(i.p.xy,vec2f(.06711056,.00583715))));
  for(var k=0;k<9;k++){
   let f=(f32(k)+jitter)/9.-.5;
   bg+=textureSampleLevel(source,linearClamp,uv+shimmer-(uv-u.flow.xy)*smear*f,0.).rgb;
  }
  bg/=9.;
 }else{
  bg=textureSampleLevel(source,linearClamp,uv+shimmer,0.).rgb;
 }
 var blast=vec4f(0);
 if(bursting){
  bg=mix(bg,vec3f(1.05,.86,.66),saturate(front.dust*16.)*.55*step(reach,2900.));
  bg+=front.halo*.013+vec3f(.95,1.,1.08)*min(front.vapour*26.,.8);
  let half=.5/vec2f(textureDimensions(blastLayer));
  for(var k=0;k<4;k++){
   blast+=textureSampleLevel(blastLayer,linearClamp,uv+shimmer+half*(vec2f(f32(k&1),f32(k>>1))*2.-1.),0.)*.25;
  }
 }
 // Vapour is already soft, so one reconstruction serves both layers without smear.
 let vapour=upsample(uv+shimmer);
 bg=bg*(1.-vapour.total.a)+vapour.total.rgb;
 // Cloud between the camera and the fireball is already in its opacity.
 if(u.wreck.z<.5){bg=bg*(1.-blast.a)+blast.rgb;}
 bg*=1.-.26*rush*smoothstep(.54,1.16,radius);

 let jet=textureSampleLevel(jetLayer,linearClamp,uv,0.);
 let near=vapour.near;
 var color=bg*(1.-jet.a)+jet.rgb*(1.-near.a)+near.rgb*jet.a;
 // A little extinction keeps the flame's hues from washing out over sunlit rock.
 color*=1.-.55*saturate(dot(fire,vec3f(.25,.5,.25)));
 color+=fire*(1.-near.a*.6);
 if(u.wreck.z>.5){color=color*(1.-blast.a)+blast.rgb;}

 let angle=atan2(away.y,away.x)/6.2831853;
 var streaks=0.;
 let speeding=rush>0.&&radius>.42;
 for(var k=0;k<2&&speeding;k++){
  let bins=150.+f32(k)*90.;
  let cell=floor(angle*bins);
  let h=hash(vec2f(cell,f32(k)+4.));
  let across=abs(fract(angle*bins)-.5)*2.;
  let travel=fract(log(radius+.02)*(1.15+h*.5)-t*(2.6+h*2.2)+h*17.);
  let dash=smoothstep(0.,.14,travel)*smoothstep(.34,.14,travel);
  streaks+=step(.86,h)*dash*smoothstep(1.,.1,across);
 }
 let bright=dot(color,vec3f(.21,.72,.07));
 color+=vec3f(.8,.88,1.)*streaks*smoothstep(.42,1.,radius)*rush*(.07+bright*.2)*(1.-jet.a);
 color=mix(color,vec3f(1.1,.16,.05),u.air.z*.34*smoothstep(.55,1.15,length((uv-.5)*vec2f(1.,1.15))*1.5));
 let gGrey=u.gates[0].axis.w;
 let redout=u.gates[0].right.w;
 if(gGrey>.001||redout>.001){
  let edgeR=length((uv-.5)*vec2f(aspect,1.));
  let luma=dot(color,vec3f(.2126,.7152,.0722));
  if(gGrey>.001){
   let desat=saturate(gGrey*(.55+.45*smoothstep(.18,.72,edgeR)));
   color=mix(color,vec3f(luma),desat);
   let tunnel=smoothstep(mix(.85,.14,gGrey),mix(1.35,.58,gGrey),edgeR);
   color*=1.-gGrey*(.22+.76*tunnel);
  }
  if(redout>.001){
   let redEdge=smoothstep(.22,.92,edgeR);
   color=mix(color,vec3f(1.05,.12,.06)*(.25+.75*luma),saturate(redout*(.18+.55*redEdge)));
  }
 }
 return vec4f(color*(1.-u.wreck.w),1);
}

fn tap(uv:vec2f)->vec3f{return textureSampleLevel(source,linearClamp,uv,0.).rgb;}
fn box(uv:vec2f,d:vec2f)->vec3f{
 return (tap(uv+d*vec2f(-1,-1))+tap(uv+d*vec2f(1,-1))+tap(uv+d*vec2f(-1,1))+tap(uv+d))*.25;
}
@fragment fn threshold(i:Screen)->@location(0) vec4f{
 let texel=1./vec2f(textureDimensions(source));
 let c=box(i.uv,texel);
 let l=max(c.r,max(c.g,c.b));
 return vec4f(min(c*max(l-1.35,0.)/max(l,.001),vec3f(18.)),1);
}
@fragment fn shrink(i:Screen)->@location(0) vec4f{
 return vec4f(box(i.uv,1./vec2f(textureDimensions(source))),1);
}
@fragment fn spread(i:Screen)->@location(0) vec4f{
 let d=vec2f(2.1,.83)/vec2f(textureDimensions(source));
 return vec4f((box(i.uv,d*.7)+box(i.uv,d*1.6))*.5,1);
}

fn filmic(x:vec3f)->vec3f{return saturate((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14));}
@fragment fn grade(i:Screen)->@location(0) vec4f{
 let e=1./vec2f(textureDimensions(source));
 let sharp=tap(i.uv);
 let a=tap(i.uv+vec2f(e.x,0.));let b=tap(i.uv-vec2f(e.x,0.));
 let g=tap(i.uv+vec2f(0.,e.y));let h=tap(i.uv-vec2f(0.,e.y));
 // Unsharp mask limited to the local range, so silhouettes never ring.
 let low=min(sharp,min(min(a,b),min(g,h)));let high=max(sharp,max(max(a,b),max(g,h)));
 var c=clamp(sharp+(sharp-(a+b+g+h)*.25)*.55,low,high)+textureSampleLevel(glow,linearClamp,i.uv,0.).rgb*.17;
 let d=i.uv-.5;
 c*=1.-.34*dot(d,d);
 c=filmic(c*.76);
 let grey=dot(c,vec3f(.21,.72,.07));
 c=saturate(mix(vec3f(grey),c,1.08));
 c=pow(c,vec3f(1./2.2));
 return vec4f(c+(hash(i.p.xy)-.5)/255.,1);
}
