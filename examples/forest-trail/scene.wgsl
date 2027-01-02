override SHADE_MAP:bool=false;
fn place(p:vec3f)->vec4f{
  if(SHADE_MAP){return vec4f(sunSpace(p),1);}
  return project(p);
}
struct V {
  @builtin(position) clip:vec4f,
  @location(0) world:vec3f,
  @location(1) normal:vec3f,
  @location(2) uv:vec4f,
  @location(3) @interpolate(flat) kind:vec4f,
}
struct G { @location(0) albedo:vec4f, @location(1) normal:vec4f }
fn surface(color:vec3f,id:f32,normal:vec3f,gloss:f32)->G{
  return G(vec4f(color,id/16.),vec4f(normalize(normal),gloss));
}
fn turnHue(t:f32)->vec3f{
  let low=mix(vec3f(.07,.04,.022),vec3f(.25,.115,.035),smoothstep(0.,.5,t));
  return mix(low,vec3f(.5,.3,.105),smoothstep(.5,1.,t));
}
fn corner(i:u32)->vec2f{return vec2f(f32(i%2u),f32(i/2u))*2.-1.;}

@vertex fn soil(@builtin(vertex_index) id:u32)->V{
  let t=f32(id%193u)-96.;
  let far=max(0.,abs(t)-64.)/32.;
  let z=(floor((f.center-32.)/.08)+f32(id/193u))*.08;
  let o=select(t*.05,sign(t)*(3.2+32.*far*far),abs(t)>64.);
  let p=vec2f(path(z)+o,z);
  let m=mudAt(p);
  let y=max(ground(p)+clump(p)+m.x,waterline(z)+m.y);
  let world=vec3f(p.x,y,z);
  return V(place(world),world,vec3f(0,1,0),vec4f(o,0,0,0),vec4f(0));
}
fn relief(p:vec2f,trail:f32,rough:f32)->f32{
  let o=p.x-path(p.y);
  let edge=abs(abs(o)-.47);
  let rut=1.-smoothstep(.1,.14,edge);
  let phase=fract(p.y/.115+edge*4.4+select(0.,.5,o>0.)+noise(p*5.)*.12);
  let bar=smoothstep(.1,.18,phase)*(1.-smoothstep(.52,.6,phase));
  let lug=bar*smoothstep(.006,.016,edge)*(.6+.4*smoothstep(.3,.6,noise(p*3.+11.)));
  let turned=mat2x2f(.8,.6,-.6,.8)*p;
  let clod=(smoothstep(.46,.7,noise(turned*11.))*.026+smoothstep(.48,.72,noise(p.yx*27.+7.))*.012)*(1.-.75*rut);
  let fine=(noise(p*78.)-.5)*.004;
  let m=mudAt(p);
  let bermMask=m.w*smoothstep(.0015,.014,m.x)*f.clay.z;
  let curlRidge=bermMask*(smoothstep(.35,.72,noise(turned*19.+3.5))*.0075+smoothstep(.4,.75,noise(p.yx*37.+11.))*.004);
  let macroBump=mix(1.,1.38,f.scale.x);
  return ground(p)+clump(p)+m.x+((clod+curlRidge)*macroBump+fine*rough-.019*rut*lug*rough)*trail;
}
@fragment fn soilPaint(v:V)->G{
  let p=v.world.xz;
  let mScale=f.scale.x;
  let uv=p/mix(3.,7.8,mScale);
  let scrap=textureSample(litter,tile,uv);
  let other=textureSample(litter,tile,vec2f(uv.y,-uv.x)*.73+.37);
  let coarse=textureSample(loam,tile,p/mix(.9,2.25,mScale));
  let crumb=textureSample(loam,tile,vec2f(p.y,-p.x)/mix(.37,.96,mScale)+.37);
  let squeeze=textureSample(ridges,tile,vec2f(v.uv.x/.62+noise(p*1.7)*.5,p.y/.46+noise(p*2.3+5.)*.4));
  let swell=textureSample(ridges,tile,p/vec2f(.83,.61)+f.time*vec2f(.021,.047));
  let chop=textureSample(ridges,tile,p.yx/vec2f(.47,.39)-f.time*vec2f(.052,.017));
  let away=distance(v.world,f.eye);
  let m=mudAt(p);
  let edge=abs(v.uv.x)+(noise(p*2.5)-.5)*.8+(noise(p*9.)-.5)*.35;
  let trail=max(1.-smoothstep(.72,1.2,edge),0.)*(1.-.75*smoothstep(.62,.72,noise(p*2.1+5.))*smoothstep(.25,.05,abs(abs(v.uv.x)-.12)));
  let detail=1.-smoothstep(5.,18.,away);
  let rough=detail*(.7+.6*m.w);
  let e=.006+.0018*away;
  let h=relief(p,trail,rough);
  var n=normalize(vec3f(h-relief(p+vec2f(e,0),trail,rough),e,h-relief(p+vec2f(0,e),trail,rough)));
  let rut=smoothstep(.17,.06,abs(abs(v.uv.x)-.47));
  let grit=((coarse.xy-.5)*1.5+vec2f(.5-crumb.y,crumb.x-.5)*1.1)*mix(1.,1.48,mScale);
  let fresh=m.w*f.clay.z;
  let bermCurl=fresh*smoothstep(.001,.012,m.x);
  let rutWall=fresh*smoothstep(-.002,-.018,m.x);
  let clayShear=sat(bermCurl*1.25+rutWall*.9);
  let folds=(squeeze.xy-.5)*.55*(1.-.8*rut);
  n=normalize(n+vec3f(grit.x+folds.x,0,grit.y+folds.y)*trail*(.4+.6*detail)*(1.-.45*clayShear));
  let level=waterline(p.y)+m.y;
  let depth=level-h;
  let knob=coarse.b*.65+crumb.b*.35;
  let damp=smoothstep(.04,0.,-depth);
  let wet=sat(.2+.45*noise(p*1.3)+.3*m.w+.25*rut+.45*damp+.32*clayShear*f.clay.y-.25*noise(p*15.));
  var clay=mix(vec3f(.2,.142,.098),vec3f(.066,.047,.034),sat(wet*1.15));
  clay*=(.42+1.15*knob+.3*noise(p*6.))*(1.-.3*rut*smoothstep(0.,.018,ground(p)+clump(p)+m.x-h));
  clay=mix(clay,vec3f(.054,.037,.025)*(.72+.55*knob),clayShear*.52*f.clay.y);
  if(depth>.0008){
    let q=vec2f(.03,0);
    let ripple=vec2f(mudAt(p-q.xy).y-mudAt(p+q.xy).y,mudAt(p-q.yx).y-mudAt(p+q.yx).y)/.06;
    let breeze=vec2f(noise(p*6.+f.time*.9)-.5,noise(p*6.-f.time*.8+31.)-.5)*.012;
    let wave=(swell.xy-.5)*.045+(chop.yx-.5)*.028+breeze+ripple;
    let cover=smoothstep(.001,.018,depth);
    let silt=mix(vec3f(.13,.1,.07),vec3f(.085,.074,.062),sat(depth*18.));
    let surfaceNormal=normalize(mix(n,normalize(vec3f(wave.x,1,wave.y)),smoothstep(.002,.013,depth)));
    return surface(mix(clay*.6,silt,cover),WATER,surfaceNormal,mix(.86,1.,cover));
  }
  let rim=smoothstep(-.012,-.001,depth);
  clay*=1.-.4*rim;
  var carpet=mix(scrap.rgb,other.rgb,smoothstep(.42,.58,noise(p*.9+7.)));
  carpet*=.86+.3*noise(p*2.3+19.);
  let cover=1.-trail;
  let carpetNormal=vec3f((noise(p*13.)-.5)*.8,1,(noise(p*13.+50.)-.5)*.8);
  n=mix(n,normalize(n+carpetNormal*.8),cover);
  let clayGloss=sat(clayShear*(.55+.45*f.clay.y));
  let film=max(max(smoothstep(.32,.8,wet-(knob-.45)*.9),rim),clayGloss*.92);
  return surface(mix(clay,carpet,cover),SOIL,n,mix(mix(.22,.92,film),.22*noise(p*4.),cover));
}

@vertex fn trunk(@builtin(vertex_index) id:u32,@location(0) a:vec4f,@location(1) b:vec4f,@location(2) m:vec4f)->V{
  let shift=vec3f(0,0,nearestCopy(m.x));
  let axis=normalize(b.xyz-a.xyz);
  let x=normalize(cross(axis,vec3f(.01,.02,1)));
  let t=f32(id%2u);
  let turn=f32(id/2u)/11.*TAU;
  let n=cos(turn)*x+sin(turn)*cross(axis,x);
  let p=mix(a,b,t);
  let bulge=1.+.16*sin(turn*3.+m.z*40.)*smoothstep(.15,.5,p.w);
  let girth=p.w*mix(1.,1.65,f.scale.x);
  let world=p.xyz+shift+girth*n*bulge;
  return V(place(world),world,n,vec4f(turn,dot(p.xyz,axis),girth,p.y-ground(p.xz)),m);
}
@fragment fn bark(v:V)->G{
  let q=vec2f(v.uv.x*max(1.,floor(v.uv.z*22.))*1.9,v.uv.y);
  let ridge=noise(vec2f(q.x*3.,q.y*2.2)+v.kind.y*90.)*.6+noise(vec2f(q.x*8.,q.y*7.)+20.)*.4;
  let side=normalize(cross(v.normal,vec3f(0,1,.01)));
  let slope=noise(vec2f(q.x*3.+.5,q.y*2.2)+v.kind.y*90.)-noise(vec2f(q.x*3.-.5,q.y*2.2)+v.kind.y*90.);
  let n=normalize(v.normal+side*slope*.9);
  var c=mix(vec3f(.032,.025,.02),vec3f(.15,.12,.095),ridge)*mix(.75,1.2,v.kind.y);
  let moss=smoothstep(.5,.72,noise(v.world.xz*7.+v.world.y*3.)*.5+.5*sat(v.normal.y*.8+.35)+.35*exp(-v.uv.w*1.3)-.12);
  c=mix(c,mix(vec3f(.035,.036,.016),vec3f(.11,.11,.045),noise(v.world.xz*45.+v.world.y*31.)),moss*.6);
  return surface(c,SOLID,n,.06);
}

@vertex fn stone(@location(0) q:vec3f,@location(1) a:vec4f,@location(2) b:vec4f,@location(3) c:vec4f)->V{
  let s=c.x;
  let isPebble=a.w<.075;
  let chipAmt=mix(1.,select(1.,.48,isPebble),f.scale.x);
  let lump=noise(q.xy*2.1+s)+noise(q.yz*2.3+s*1.7)+noise(q.zx*1.9+s*.6)-1.5;
  let fine=noise(q.xy*6.+s)+noise(q.yz*6.+s*3.)-1.;
  var p=q*(1.+(.46*lump+.17*fine+.07*(noise(q.xy*15.+s)+noise(q.yz*14.+s)-1.))*chipAmt);
  for(var i=0;i<6;i++){
    let h=normalize(vec3f(sin(s*3.1+f32(i)*2.4),.25+.5*sin(s+f32(i)*1.9),cos(s*2.3+f32(i)*2.4)));
    p-=h*max(0.,dot(p,h)-.6)*chipAmt;
  }
  let co=cos(b.w); let si=sin(b.w);
  let rScale=a.w*mix(1.,select(1.85,2.85,isPebble),f.scale.x);
  p*=b.xyz*rScale;
  p=vec3f(p.x*co-p.z*si,p.y,p.x*si+p.z*co);
  let sink=select(0.,a.w*.25*f.scale.x,isPebble);
  let world=a.xyz+vec3f(0,-sink,0)+p+vec3f(0,0,nearestCopy(c.y));
  return V(place(world),world,p/rScale,vec4f(p,rScale),c);
}
@fragment fn granite(v:V)->G{
  let face=normalize(cross(dpdx(v.world),dpdy(v.world)));
  let n0=normalize(mix(normalize(v.normal),face*sign(dot(face,v.normal)),.88));
  let q=v.world;
  let fleck=noise(q.xz*37.+q.y*23.);
  let n=normalize(n0+.7*(vec3f(fleck,noise(q.xy*30.+9.),noise(q.yz*31.+4.))-.5));
  var c=mix(vec3f(.05,.043,.036),vec3f(.22,.195,.16),noise(q.xz*7.+q.y*5.+v.kind.x)*.6+fleck*.4);
  c=mix(c,vec3f(.33,.33,.27),smoothstep(.62,.78,noise(q.xz*19.+q.y*13.))*.55);
  let moss=smoothstep(.6,.85,n0.y*.75+(noise(q.xz*5.+v.kind.x)-.5)*.9);
  c=mix(c,vec3f(.08,.085,.035),moss*.4);
  c*=mix(.4,1.,smoothstep(-.1,.35,v.uv.y/v.uv.w+.2));
  let wetPebble=select(0.,.32*f.scale.x,v.uv.w<.18);
  return surface(c,SOLID,n,sat((.4-.26*moss)*noise(q.xz*11.)+wetPebble));
}

@vertex fn sprig(@builtin(vertex_index) id:u32,@location(0) a:vec4f,@location(1) b:vec4f,@location(2) m:vec4f)->V{
  let q=corner(id);
  let n=normalize(b.xyz);
  let x0=normalize(cross(n,vec3f(.3,.1,1)));
  let y0=cross(n,x0);
  let x=x0*cos(b.w)+y0*sin(b.w);
  let y=cross(n,x);
  var p=a.xyz+(x*q.x+y*q.y)*a.w;
  p.y-=.12*a.w*dot(q,q);
  let breeze=sin(f.time*1.15+a.x+a.z*.7)*.035+sin(f.time*3.1+m.w*40.+q.x*2.)*.014;
  p+=vec3f(breeze,breeze*.5*q.y,breeze*.6);
  p.z+=nearestCopy(m.z);
  return V(place(p),p,normalize(n+vec3f(q.x,.4,q.y)*.35),vec4f((q.x*.5+.5+m.x)*.5,q.y*.5+.5,q),m);
}
@fragment fn sprigPaint(v:V)->G{
  let t=textureSampleBias(sprays,tile,v.uv.xy,-1.6);
  if(t.a<.45||dot(v.uv.zw,v.uv.zw)>.86+.3*noise(v.world.xy*31.)){discard;}
  let c=t.rgb/t.a;
  let hue=sat(v.kind.y+(c.g-.5)*.45);
  return surface(turnHue(hue)*(.3+.95*c.r),LEAF,v.normal,c.r);
}

@vertex fn fallen(@builtin(vertex_index) id:u32,@location(0) a:vec4f,@location(1) b:vec4f,@location(2) m:vec4f)->V{
  let cellId=id/6u;
  let k=array<vec2u,6>(vec2u(0,0),vec2u(1,0),vec2u(0,1),vec2u(0,1),vec2u(1,0),vec2u(1,1))[id%6u];
  let g=vec2f(f32(cellId%2u+k.x),f32(cellId/2u+k.y))-1.;
  let flying=m.z>.5;
  let turn=b.x+select(0.,f.time*1.4,flying);
  let roll=select(0.,f.time*2.3+m.w*9.,flying);
  var l=vec3f(g.x,(g.y*g.y*.34+g.x*g.x*.20)*b.w,g.y);
  l=vec3f(l.x,l.y*cos(roll)-l.z*sin(roll),l.y*sin(roll)+l.z*cos(roll));
  var n=normalize(vec3f(-.4*b.w*g.x,1,-.68*b.w*g.y));
  let tilt=vec2f(b.y,b.z);
  l.y+=dot(l.xz,tilt);
  n=normalize(n-vec3f(tilt.x,0,tilt.y));
  let c=cos(turn); let s=sin(turn);
  let leafScale=a.w*mix(1.,select(3.45,2.2,flying),f.scale.x);
  var p=vec3f(l.x*c-l.z*s,l.y,l.x*s+l.z*c)*leafScale+a.xyz;
  n=vec3f(n.x*c-n.z*s,n.y,n.x*s+n.z*c);
  if(flying){
    let fall=fract(m.w-f.time*(.045+.03*m.y));
    p.y+=fall*6.-a.y+ground(a.xz);
    p.x+=path(a.z)+.5*sin(fall*9.+m.w*20.);
    p.z+=.4*cos(fall*7.+m.w*9.);
  }else{
    let mud=mudAt(a.xz);
    p.y=max(p.y+mud.x,waterline(a.z)+mudAt(p.xz).y+.006+.4*l.y*leafScale);
  }
  p.z+=nearestCopy(a.z);
  return V(place(p),p,n,vec4f((g.x*.5+.5+m.x)*.25,g.y*.5+.5,mudAt(a.xz).w,0),m);
}
@fragment fn fallenPaint(v:V,@builtin(front_facing) front:bool)->G{
  let t=textureSampleBias(leaves,tile,v.uv.xy,-.7);
  if(t.a<.45){discard;}
  let c=t.rgb/t.a;
  let hue=sat(v.kind.y+(c.g-.5)*.4);
  var paint=mix(turnHue(hue),vec3f(.24,.155,.085),.32+.3*sin(v.kind.w*31.));
  paint=mix(paint,vec3f(.09,.05,.028),v.uv.z*.75);
  paint=mix(paint,vec3f(luma(paint))*vec3f(1.12,1.,.82),.18);
  return surface(paint*(.25+.95*c.r),LEAF,v.normal,.3+.5*c.r);
}

@vertex fn frond(@builtin(vertex_index) id:u32,@location(0) a:vec4f,@location(1) b:vec4f,@location(2) m:vec4f)->V{
  let t=f32(id/2u)/8.;
  let side=f32(id%2u)*2.-1.;
  let out=vec3f(cos(b.x),0,sin(b.x));
  let across=vec3f(-out.z,0,out.x);
  let s=bends[u32(b.z)];
  let bend=s.bend*t*t;
  let grass=m.z;
  let frondScale=a.w*mix(1.,1.75,f.scale.x);
  var p=a.xyz+frondScale*(out*t*mix(.9,.35,grass)+vec3f(0,(.92*t-.72*t*t*(1.-.6*grass))*b.y,0));
  p+=vec3f(bend.x,-.45*dot(bend,bend),bend.y)*frondScale*1.2;
  let width=frondScale*b.w*(1.-.15*t);
  p+=across*side*width+vec3f(0,-.25*abs(side)*width*(1.-grass),0);
  p.z+=nearestCopy(m.y);
  let n=normalize(vec3f(0,1,0)-out*(.9-1.3*t)+across*side*.3);
  return V(place(p),p,n,vec4f((side*.5+.5+grass)*.5,1.-t,t,distance(a.xyz+vec3f(0,0,nearestCopy(m.y)),f.eye)),m);
}
@fragment fn frondPaint(v:V)->G{
  let t=textureSampleBias(fronds,tile,v.uv.xy,-.8);
  if(t.a<.38||v.uv.w<1.25){discard;}
  let c=t.rgb/t.a;
  let fern=mix(vec3f(.085,.08,.028),vec3f(.3,.16,.045),smoothstep(.2,.7,v.kind.x));
  let straw=mix(vec3f(.19,.14,.055),vec3f(.44,.33,.15),v.kind.x);
  return surface(mix(fern,straw,v.kind.z)*(.35+.9*c.r)*(.45+.65*v.uv.z),LEAF,v.normal,c.r);
}

fn assemble(p:vec4f,part:f32)->vec3f{
  if(part>=1.&&part<5.){
    let idx=u32(part)-1u;
    let w=f.wheels[idx];
    let c=cos(w.spin); let s=sin(w.spin);
    var r=vec3f(p.x,p.y*c-p.z*s,p.y*s+p.z*c);
    // Subtle dynamic contact-patch sidewall bulge proportional to wheel load and clay moisture.
    let rad=length(r.yz);
    let contact=smoothstep(-.07,-.225,r.y)*exp(-pow(r.z/.135,2.));
    let sidewall=smoothstep(.148,.192,rad)*(1.-.38*smoothstep(.235,.27,rad))*smoothstep(.02,.08,abs(r.x));
    let deflect=f.load[idx]*(.7+.35*f.clay.y)*f.clay.z;
    r.x+=sign(r.x)*contact*sidewall*deflect*.015;
    r.y+=contact*smoothstep(.16,.245,rad)*deflect*.009;
    let lean=f.truck[0].y;
    let side=normalize(vec3f(w.ahead.y,lean,-w.ahead.x));
    let ahead=vec3f(w.ahead.x,0,w.ahead.y);
    return w.hub+side*r.x+cross(ahead,side)*r.y+ahead*r.z;
  }
  if(part>=9.){
    let bend=p.w*p.w;
    let tip=f.scale.yz;
    let local=p.xyz+vec3f(tip.x*bend,-.18*dot(tip,tip)*bend,tip.y*bend);
    return (f.truck*vec4f(local,1)).xyz;
  }
  var world=(f.truck*vec4f(p.xyz,1)).xyz;
  if(part>=5.){
    let i=u32(part)-5u;
    let rest=vec4f(select(-.47,.47,i%2u==1u),TIRE,select(-.64,.66,i<2u),1);
    world+=p.w*(f.wheels[i].hub-(f.truck*rest).xyz);
  }
  return world;
}
@vertex fn chassis(@location(0) p:vec4f,@location(1) n:vec4f,@location(2) c:vec4f)->V{
  let world=assemble(p,n.w);
  let normal=assemble(vec4f(p.xyz+n.xyz*.01,p.w),n.w)-world;
  return V(place(world),world,normal,vec4f(p.xyz,n.w),c);
}
@fragment fn chassisPaint(v:V)->G{
  let id=floor(v.kind.w);
  var gloss=fract(v.kind.w);
  let l=v.uv.xyz;
  let wheel=v.uv.w>=1.&&v.uv.w<5.;
  let q=vec2f(l.x+l.z*.83,l.y+l.z*.29-l.x*.17);
  let speck=noise(q*27.)*.6+noise(q*71.+13.)*.4;
  let patchy=noise(q*9.+5.);
  var dirt=smoothstep(.6,.4,l.y+(patchy-.5)*.24+(speck-.5)*.22);
  dirt=max(dirt,.65*smoothstep(.62,.74,speck)*smoothstep(.86,.44,l.y));
  let crown=smoothstep(.255,.276,length(l.yz));
  if(wheel){dirt=.8*sat(smoothstep(.4,.7,patchy*.5+speck*.5)*.5+crown*(.45+.55*speck));}
  let dust=smoothstep(.5,1.,v.normal.y)*.18*patchy;
  var c=v.kind.rgb;
  if(id==GLASS){
    if(dither(v.clip.xy)>.46){discard;}
    return surface(c,id,v.normal,gloss);
  }
  let worn=noise(q*3.4)*.65+noise(q*19.)*.35;
  let lexan=select(0.,f.scale.x,id==TRUCK&&!wheel);
  c*=.8+.4*mix(worn,.82,lexan*.55);
  c=mix(c,vec3f(luma(c))*vec3f(1.12,1.04,.9),smoothstep(.52,.78,noise(q*5.5+31.))*.4*(1.-.55*lexan));
  c=mix(c,c*vec3f(1.06,1.08,1.07),lexan*.35);
  var mud=mix(vec3f(.07,.048,.032),vec3f(.18,.128,.082),smoothstep(.3,.75,speck));
  if(wheel){mud=mix(mud*.55,mud*1.5,crown);}
  if(id==LAMP){c*=.6+.4*(.5+.5*sin(l.x*420.))*(.6+.4*sin(l.y*420.));}
  let keep=select(1.,.4,id!=TRUCK);
  c=mix(c,mud,sat((dirt*.92+dust)*keep));
  gloss=mix(gloss,max(gloss,.82),lexan*(1.-dirt*.7));
  gloss=mix(gloss,select(.16,.4,wheel),dirt*keep);
  return surface(c,id,v.normal,gloss);
}

@vertex fn splatter(@builtin(vertex_index) id:u32,@builtin(instance_index) i:u32)->V{
  let d=spray[i];
  let q=corner(id);
  let r=abs(d.size)*mix(1.,1.45,f.scale.x)*step(.001,d.life)*min(1.,d.life*6.);
  let v=vec2f(dot(d.vel,f.right),dot(d.vel,f.up));
  let along=v/max(length(v),.01);
  let stretch=1.+min(2.6,length(v)*select(.55,.6,d.size>0.));
  let o=along*q.x*stretch+vec2f(-along.y,along.x)*q.y;
  let pos=d.pos+vec3f(0,0,nearestCopy(d.pos.z));
  let p=pos+(f.right*o.x+f.up*o.y)*r;
  return V(place(p),p,-f.forward,vec4f(q,o),vec4f(d.size,f32(i),0,0));
}
@fragment fn splatterPaint(v:V)->G{
  let r=dot(v.uv.xy,v.uv.xy);
  if(r>1.){discard;}
  let n=normalize(f.right*v.uv.z+f.up*v.uv.w-f.forward*sqrt(1.-r));
  if(v.kind.x>0.){return surface(vec3f(.24,.22,.2),DROP,n,1.);}
  let tone=fract(v.kind.y*.137);
  let clay=mix(vec3f(.056,.038,.025),vec3f(.108,.074,.048),tone);
  return surface(clay,SOLID,n,mix(.48,.86,f.clay.y));
}
