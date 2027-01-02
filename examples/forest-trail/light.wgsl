override RAD_STEPS: i32 = 16;
override AO_TAPS: i32 = 7;
override SSR_STEPS: i32 = 18;

fn shadowAt(p:vec3f)->f32{
  let s=sunSpace(p);
  if(any(abs(s.xy)>vec2f(.99))){return 1.;}
  return textureSampleCompareLevel(shadowMap,nearer,s.xy*vec2f(.5,-.5)+.5,s.z);
}
fn softShadow(p:vec3f,n:vec3f,turn:f32)->f32{
  let s=sunSpace(p+n*.034+f.sun*.02);
  if(any(abs(s.xy)>vec2f(.98))){return 1.;}
  var lit=0.;
  for(var i=0;i<4;i++){
    let a=(f32(i)+turn*4.)*2.39996;
    let r=sqrt((f32(i)+.5)/4.)*.0024;
    lit+=textureSampleCompareLevel(shadowMap,nearer,s.xy*vec2f(.5,-.5)+.5+r*vec2f(cos(a),sin(a)),s.z);
  }
  return lit/4.;
}
fn depthOf(pixel:vec2f)->f32{
  return NEAR/max(1e-5,textureLoad(depthMap,clamp(vec2i(pixel),vec2i(0),vec2i(f.size)-1),0));
}

const WARM=vec3f(1.,.72,.4);
// Direction back to one headlight and the light it throws at p. Side is the lamp's x on the wagon.
fn headlight(p:vec3f,side:f32)->vec4f{
  let d=p-(f.truck*vec4f(side,.585,1.14,1)).xyz;
  let r=max(length(d),.12);
  let aim=dot(d/r,normalize(f.truck[2].xyz-f.truck[1].xyz*.09+f.truck[0].xyz*side*.42));
  let cone=.7*smoothstep(.9,.982,aim)+.3*smoothstep(.62,.95,aim);
  return vec4f(-d/r,f.beam*cone/(1.+.075*r*r));
}

// One neural evaluation serves each 6 x 6 screen block.
@compute @workgroup_size(8,8)
fn radiance(@builtin(global_invocation_id) gid:vec3u){
  if(any(gid.xy>=textureDimensions(grid))){return;}
  let pixel=min(vec2f(gid.xy)*6.+3.,f.size-1.);
  let z=depthOf(pixel);
  let dir=ray(pixel);
  let unit=normalize(dir);
  let p=f.eye+dir*min(z,60.);
  let range=min(26.,length(dir)*z);
  let start=dither(vec2f(gid.xy));
  var beam=0.;
  var glare=0.;
  let radN=RAD_STEPS;
  for(var i=0;i<radN;i++){
    let q=f.eye+unit*(range*(f32(i)+start)/f32(radN));
    beam+=opening(q)*shadowAt(q);
    if(f.beam>0.){glare+=headlight(q,-.33).w+headlight(q,.33).w;}
  }
  let facing=max(0.,dot(unit,f.sun));
  let n=neural(vec4f(opening(p),facing,sat((p.y-ground(p.xz))*.4),beam*range/(26.*f32(radN))));
  textureStore(grid,gid.xy,vec4f(n.xyz,glare*range/f32(radN)));
}

@vertex fn screen(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
  return vec4f(select(-1.,3.,i==1u),select(-1.,3.,i==2u),0,1);
}
fn cocAt(z:f32,uv:vec2f,kind:f32)->f32{
  let m=f.scale.x;
  let slope=mix(1.,1.85,m);
  let isTruck=select(0.,1.,kind>=TRUCK&&kind<=LAMP);
  let dead=mix(mix(.14,.06,m),.17,isTruck*m);
  let depthC=f.bokeh*slope*(z-f.focus)/max(z,.2);
  let tilt=(uv.y-.54)*m*f.bokeh*.34*smoothstep(.12,.85,abs(z-f.focus));
  let c=depthC+tilt*(1.-isTruck);
  return sign(c)*clamp(abs(c)-f.bokeh*dead,0.,f.bokeh*1.25);
}
// Distant trunks dissolve into the mist behind the last instanced trees.
fn backdrop(d:vec3f)->vec3f{
  let a=atan2(d.x,d.z);
  var c=mist(d);
  let sway=noise(vec2f(a*9.,d.y*6.))*.7;
  let trunks=smoothstep(.6,.68,noise(vec2f(a*43.+sway,d.y*.8)))*.3+smoothstep(.62,.7,noise(vec2f(a*97.+9.+sway,d.y*1.7)))*.2;
  c*=mix(vec3f(1),vec3f(.4,.33,.27),trunks*smoothstep(-.05,.01,d.y));
  let scrub=noise(vec2f(a*38.,d.y*55.))*.6+noise(vec2f(a*110.,d.y*150.))*.4;
  let band=smoothstep(.075,.0,d.y+(.5-scrub)*.06)*smoothstep(-.09,-.015,d.y);
  c=mix(c,c*vec3f(.72,.55,.38),band*.6);
  return mix(c,c*vec3f(.94,.9,.84),smoothstep(.01,-.09,d.y));
}
fn air(p:vec3f,d:f32)->f32{
  return exp(-max(0.,d-4.5)*f.skyTop.w*exp(-max(0.,p.y-.2)*.06)-pow(max(0.,d-19.)/17.,2.));
}
fn ggx(n:vec3f,v:vec3f,l:vec3f,rough:f32)->f32{
  let h=normalize(v+l);
  let a=rough*rough;
  let t=sat(dot(n,h));
  let q=t*t*(a*a-1.)+1.;
  let k=a*.5;
  let nv=sat(dot(n,v)); let nl=sat(dot(n,l));
  return a*a/(3.1416*q*q)*nl/(4.*(nv*(1.-k)+k)*(nl*(1.-k)+k)+.001)*(.04+.96*pow(1.-sat(dot(v,h)),5.));
}
fn crease(p:vec3f,n:vec3f,pixel:vec2f,z:f32,turn:f32)->f32{
  let reach=clamp(.34*f.focal*f.size.y*.5/z,3.,90.);
  var hidden=0.;
  let aoN=AO_TAPS;
  for(var i=0;i<aoN;i++){
    let a=(f32(i)+turn*f32(aoN))*2.39996;
    let q=pixel+vec2f(cos(a),sin(a))*reach*sqrt((f32(i)+turn)/f32(aoN));
    let v=f.eye+ray(q)*depthOf(q)-p;
    let d=dot(v,v);
    hidden+=max(0.,dot(v,n)-.006-z*.0012)/(d+.012)*(1.-smoothstep(.08,.3,d));
  }
  return pow(sat(1.-hidden*(.77/f32(aoN))),1.6);
}

@fragment fn shade(@builtin(position) at:vec4f)->@location(0) vec4f{
  let id=vec2i(at.xy);
  let raw=textureLoad(depthMap,id,0);
  let dir=ray(at.xy);
  let unit=normalize(dir);
  let field=textureSampleLevel(lightMap,smoothly,at.xy/(vec2f(textureDimensions(lightMap))*6.),0);
  if(raw==0.){return vec4f(backdrop(unit)+f.haze.rgb*(field.z*f.grade.w*.42)+WARM*(field.w*f.skyTop.w*1.15),cocAt(200.,at.xy/f.size,0.));}
  let z=NEAR/raw;
  let p=f.eye+dir*z;
  let g=textureLoad(albedoMap,id,0);
  let s=textureLoad(normalMap,id,0);
  let kind=round(g.a*16.);
  let d=length(dir)*z;
  let turn=dither(at.xy);
  let n=normalize(s.xyz);
  let facing=max(0.,dot(unit,f.sun));
  let canopy=opening(p);
  let direct=mix(.12,1.,canopy)*softShadow(p,n,turn);
  let sun=f.sunColor.rgb*direct;
  var ao=1.;
  if(z<18.){ao=mix(crease(p,n,at.xy,z,turn),1.,smoothstep(12.,18.,z));}
  let sky=mix(f.fillDown.rgb,f.fillUp.rgb,n.y*.5+.5);
  let glow=f.haze.rgb*(.4*f.haze.w*pow(sat(dot(n,normalize(vec3f(f.sun.x,.25,f.sun.z)))*.5+.5),2.));
  let ambient=(sky+glow)*(.4+.75*field.x)*ao;
  let nl=dot(n,f.sun);
  let albedo=g.rgb;
  var c=albedo*(ambient+sun*max(0.,nl)*.95);
  if(kind==LEAF){
    let through=sat(-nl*.55+.45)*(.35+field.y*1.1);
    let vivid=pow(albedo,vec3f(.86,.94,1.02));
    c=albedo*(ambient+sun*max(0.,nl)*.6)+vivid*sun*through*(.35+.9*pow(facing,3.));
    c+=vivid*f.haze.rgb*(pow(facing,9.)*field.y*canopy*f.haze.w);
  }
  let rough=mix(.86,.13,sqrt(s.w));
  let strength=select(1.,.25,kind==LEAF);
  c+=sun*ggx(n,-unit,f.sun,rough)*3.1416*strength;
  if(kind==DROP){c=mist(reflect(unit,n))*.28+mist(unit)*.12+sun*pow(max(0.,dot(reflect(unit,n),f.sun)),40.)*2.+albedo*.12;}
  if(kind==LAMP){
    if(albedo.g>.3){c+=albedo*(f.sunColor.w*.5+f.beam*6.);}else{c+=albedo*f.sunColor.w*5.5;}
  }else if(f.beam>0.){
    for(var i=0;i<2;i++){
      let lamp=headlight(p,select(-.33,.33,i==1));
      let wrapped=sat(dot(n,lamp.xyz)*.72+.28);
      let spread=select(wrapped,wrapped*.7+.15,kind==LEAF);
      c+=WARM*(lamp.w*13.)*(albedo*spread+min(1.,ggx(n,-unit,lamp.xyz,rough))*strength*.5);
    }
  }
  let T=air(p,d);
  c=c*T+(mist(unit)*(.86+.2*field.x))*(1.-T);
  c+=f.haze.rgb*(field.z*f.grade.w*(.22+.62*pow(facing,3.))*smoothstep(.5,14.,d));
  c+=WARM*(field.w*f.skyTop.w*1.15);
  return vec4f(c,cocAt(z,at.xy/f.size,kind));
}

// Traces the lit frame for reflections in puddles, slick mud and the truck's finish.
@fragment fn wetten(@builtin(position) at:vec4f)->@location(0) vec4f{
  let id=vec2i(at.xy);
  let base=textureLoad(litMap,id,0);
  let s=textureLoad(normalMap,id,0);
  let kind=round(textureLoad(albedoMap,id,0).a*16.);
  if(s.w<.12||kind==LEAF||kind==DROP||kind==LAMP||kind==0.){return base;}
  let z=depthOf(at.xy);
  let dir=ray(at.xy);
  let unit=normalize(dir);
  let p=f.eye+dir*z;
  let turn=dither(at.xy);
  let blur=(1.-s.w)*.16;
  let n=normalize(s.xyz+blur*(vec3f(turn,fract(turn*7.13),fract(turn*13.7))-.5));
  var r=reflect(unit,n);
  if(kind==WATER||kind==SOIL){r.y=abs(r.y)+.015;}
  var hit=backdrop(normalize(r))*mix(vec3f(.62,.6,.58),vec3f(.9,.91,.93),smoothstep(.25,.0,abs(r.y-.12))*.5+.25);
  if(kind==WATER){hit=backdrop(normalize(vec3f(r.x,r.y+.08,r.z)))*vec3f(.92,.95,1.);}
  var t=.05+.05*turn;
  for(var i=0;i<SSR_STEPS;i++){
    let q=p+n*.008+r*t;
    let v=q-f.eye;
    let w=dot(v,f.forward);
    if(w<.1){break;}
    let uv=vec2f(dot(v,f.right)/f.aspect,dot(v,f.up))*f.focal/w*vec2f(.5,-.5)+.5;
    if(any(uv<vec2f(0))||any(uv>vec2f(1))){break;}
    let seen=depthOf(uv*f.size);
    if(seen<w-.004&&w-seen<.12+t*.22){
      let fade=smoothstep(0.,.06,min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y)));
      hit=mix(hit,textureSampleLevel(litMap,smoothly,uv,0).rgb,fade);
      break;
    }
    t*=1.42;
  }
  let head=select(.03,mix(.04,.24,sat((s.w-.86)/.14)),kind==WATER);
  let fresnel=head+(1.-head)*pow(1.-sat(dot(-unit,n)),select(5.,3.4,kind==WATER));
  let T=air(p,length(dir)*z);
  let gain=fresnel*s.w*select(1.,.62,kind==TRUCK)*T;
  return vec4f(mix(base.rgb,hit,sat(gain)),base.a);
}
