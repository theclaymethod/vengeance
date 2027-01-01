@group(0) @binding(1) var surfaceMap:texture_2d<f32>;
@group(0) @binding(2) var lightMap:texture_2d<f32>;
@group(0) @binding(3) var detail:texture_2d<f32>;
@group(0) @binding(4) var terrainSampler:sampler;
@group(0) @binding(5) var repeatSampler:sampler;
@group(0) @binding(6) var jetShadow:texture_depth_2d;
@group(0) @binding(7) var shadowSampler:sampler_comparison;
@group(0) @binding(8) var gravel:texture_2d<f32>;

@fragment fn heavens(i:Screen)->@location(0) vec4f{
 let d=ray(i.uv);
 var c=sky(d);
 let s=max(dot(d,SUN),0.);
 let q=(d.xz*2600./(max(d.y,0.)+.09)+u.camPos.xz)*.00005;
 let wisp=textureSample(detail,repeatSampler,q*vec2f(1.,.28)).a;
 let breakup=textureSample(detail,repeatSampler,q*vec2f(3.7,1.9)+.31).a;
 let cirrus=smoothstep(.5,.86,wisp*.72+breakup*.34)*smoothstep(.02,.2,d.y);
 c=mix(c,vec3f(.9,.88,.87)+vec3f(.9,.6,.35)*pow(s,8.),cirrus*.52);
 c+=vec3f(48.,34.,19.)*smoothstep(.99991,.99996,s);
 return vec4f(c,1);
}

const COLUMNS=481u;
// Rock resistance by elevation: drives ledges, their lighting and the colour beds.
fn strataHeight(p:vec3f)->f32{return p.y+6.*sin(p.x*.013)+5.*sin(p.z*.021)+p.x*.018;}
fn hardness(y:f32)->f32{return textureSampleLevel(detail,repeatSampler,vec2f(.87,y/230.),1.).r;}
struct Ground{@builtin(position) clip:vec4f,@location(0) p:vec3f,@location(1) map:vec2f}
@vertex fn terrain(@builtin(vertex_index)i:u32)->Ground{
 let row=f32(i/COLUMNS);let col=f32(i%COLUMNS)-240.;
 // Camera-centred grid with fine spacing near the aircraft on every heading.
 let dz=row-215.;
 let far=max(abs(dz)-115.,0.);
 let z=floor(u.camPos.z/4.)*4.+dz*4.+sign(dz)*far*far*.85;
 let outer=max(abs(col)-130.,0.);
 let x=floor(u.camPos.x/2.)*2.+col*2.+sign(col)*outer*outer*.7;
 let spacing=max(2.+outer*1.4,4.+far*1.7);
 let s=textureSampleLevel(surfaceMap,terrainSampler,vec2f((x+2048.)/4096.,z/LOOP),clamp(log2(spacing*.4),0.,5.));
 var p=vec3f(x,max(s.r,0.),z);
 let tilt=length(s.gb);
 let ledge=(hardness(strataHeight(p))-.5)*19.*smoothstep(.3,.75,tilt)*smoothstep(5.,28.,s.r)*(1.-smoothstep(240.,320.,s.r))*(1.-smoothstep(900.,1800.,far*40.));
 let push=vec2f(select(s.g,-s.g,fract((x+2048.)/8192.)>=.5),s.b)/max(tilt,.001)*ledge;
 let map=p.xz;
 p.x+=push.x;p.z+=push.y;
 return Ground(project(p),p,map);
}

// Branches around texture reads close only where the blend weight has already
// reached zero, so the undefined derivatives on their borders never show.
// Two projections of a wall texture, blended by facing. Returns height, tangent slope and tone.
fn siding(p:vec3f,y:f32,weight:vec3f,scale:vec2f)->vec4f{
 let across=weight.z/max(weight.x+weight.z,.001);
 var a=vec4f(.5);var b=vec4f(.5);
 if(across<.98){a=textureSample(detail,repeatSampler,vec2f(p.z,y)*scale);}
 if(across>.02){b=textureSample(detail,repeatSampler,vec2f(p.x,y)*scale+.43);}
 return mix(a,b,across);
}
fn elevation(p:vec2f,level:f32)->f32{
 return textureSampleLevel(surfaceMap,terrainSampler,vec2f((p.x+2048.)/4096.,p.y/LOOP),level).r;
}
// Haze split into sunlit and shaded air, so each canyon bend separates from the next.
fn layered(color:vec3f,p:vec3f)->vec3f{
 let v=p-u.camPos.xyz;let dist=max(length(v),.01);let d=v/dist;
 let heading=normalize(SUN.xz);let rise=SUN.y/length(SUN.xz);
 var open=0.;
 for(var k=0;k<3;k++){
  let a=u.camPos.xyz+v*(.3+.28*f32(k));
  open+=saturate((a.y+70.*rise-elevation(a.xz+heading*70.,3.))/46.+.5)/3.;
 }
 let clear=smoothstep(30.,420.,dist);
 let haze=column(u.camPos.y,d.y,dist,.00042,.0036)*mix(.45,1.,clear)+dist*.00009;
 let bank=.55+.9*textureSampleLevel(detail,repeatSampler,p.xz/610.,2.).a;
 let mist=column(u.camPos.y,d.y,dist,.0021,.05)*smoothstep(110.,520.,dist)*bank;
 let air=sky(normalize(vec3f(d.x,max(d.y,0.)*.35+.045,d.z)))*.92;
 let scatter=mix(vec3f(.13,.2,.34),air,.3+.7*open);
 let through=exp(-haze*vec3f(.9,1.,1.16));
 let pale=mix(vec3f(.3,.38,.52),mix(vec3f(.52,.57,.66),vec3f(.92,.75,.56),pow(max(dot(d,SUN),0.),3.)),.25+.75*open);
 return mix(pale,color*through+scatter*(1.-through),exp(-min(mist,1.3)));
}
// Rock colour and light where a reflected ray lands.
fn farWall(hit:vec3f)->vec3f{
 let y=strataHeight(hit);
 let bandA=textureSampleLevel(detail,repeatSampler,vec2f(.13,y/330.),1.).a;
 let bandB=textureSampleLevel(detail,repeatSampler,vec2f(.61,y/96.),1.).r;
 let lit=textureSampleLevel(lightMap,terrainSampler,vec2f((hit.x+2048.)/4096.,hit.z/LOOP),1.5).r;
 let rock=mix(mix(vec3f(.25,.095,.048),vec3f(.43,.215,.085),smoothstep(.42,.58,bandA)),vec3f(.52,.38,.235),smoothstep(.55,.68,bandB));
 return rock*(SUN_LIGHT*lit*.62+vec3f(.26,.28,.36));
}

struct Bumps{height:f32,normal:vec3f,mottle:f32}
fn triplanar(p:vec3f,weight:vec3f,scale:f32,seed:f32)->Bumps{
 var a=vec4f(.5);var b=vec4f(.5);var c=vec4f(.5);
 if(weight.x>.015){a=textureSample(detail,repeatSampler,vec2f(p.z,p.y*1.9)*scale+seed);}
 if(weight.y>.015){b=textureSample(detail,repeatSampler,p.xz*scale+seed);}
 if(weight.z>.015){c=textureSample(detail,repeatSampler,vec2f(p.x,p.y*1.9)*scale+seed);}
 let ga=a.gb*2.-1.;let gb=b.gb*2.-1.;let gc=c.gb*2.-1.;
 let n=vec3f(0.,ga.y,ga.x)*weight.x+vec3f(gb.x,0.,gb.y)*weight.y+vec3f(gc.x,gc.y,0.)*weight.z;
 return Bumps(dot(weight,vec3f(a.r,b.r,c.r)),-n,dot(weight,vec3f(a.a,b.a,c.a)));
}
fn jetShade(p:vec3f)->f32{
 let d=p-u.jetPos.xyz;
 let uv=vec2f(dot(d,SUN_RIGHT),-dot(d,SUN_UP))/26.+.5;
 let depth=clamp(.5-dot(d,SUN)/60.,0.,.999);
 var lit=0.;
 for(var k=0;k<8;k++){
  let r=sqrt((f32(k)+.5)/8.)*.0065;let a=f32(k)*2.39996;
  lit+=textureSampleCompareLevel(jetShadow,shadowSampler,uv+vec2f(cos(a),sin(a))*r,depth);
 }
 let inside=all(uv>vec2f(0))&&all(uv<vec2f(1));
 return select(1.,lit*.125,inside);
}

@fragment fn ground(i:Ground)->@location(0) vec4f{
 let p=i.p;
 let q=vec3f(i.map.x,p.y,i.map.y);
 let uv=vec2f((q.x+2048.)/4096.,q.z/LOOP);
 let surface=textureSample(surfaceMap,terrainSampler,uv);
 let baked=textureSample(lightMap,terrainSampler,uv);
 let macroN=normalize(vec3f(select(surface.g,-surface.g,fract(uv.x*.5)>=.5),sqrt(max(.02,1.-surface.g*surface.g-surface.b*surface.b)),surface.b));
 var weight=pow(abs(macroN),vec3f(5.));weight/=weight.x+weight.y+weight.z;
 let coarse=triplanar(q,weight,1./61.,0.);
 let fine=triplanar(q,weight,1./11.,.37);
 let dist=distance(p,u.camPos.xyz);
 var micro=Bumps(.5,vec3f(0.),.5);
 if(dist<262.){micro=triplanar(q,weight,1./2.9,.71);}
 // True surface tilt. The heightfield normal alone smears flat cover up cliff edges.
 let level=smoothstep(.45,.72,abs(normalize(cross(dpdx(p),dpdy(p))).y));
 let close=1.-smoothstep(60.,260.,dist);
 var n=normalize(macroN+coarse.normal*.95+fine.normal*.5*(1.-smoothstep(300.,900.,dist))+micro.normal*.38*close);
 let steep=smoothstep(.25,.7,length(macroN.xz))*(1.-smoothstep(250.,330.,p.y));
 let warp=(coarse.mottle-.5)*9.+(fine.mottle-.5)*2.5;
 let y=strataHeight(p)+warp;
 let lip=hardness(y-3.)-hardness(y+3.);
 n=normalize(n+vec3f(0.,lip*6.5*steep,0.));
 // Bedding planes: metre-thick courses, then hand-sized laminae up close.
 var course=vec4f(.5);var lamina=vec4f(.5);var joint=vec4f(.5);
 if(steep>0.||p.y>200.){course=siding(q,y,weight,vec2f(1./118.,1./14.));}
 if(steep>0.&&dist<622.){
  lamina=siding(q,strataHeight(p)+(coarse.mottle-.5)*2.6,weight,vec2f(1./33.,1./3.4));
  joint=siding(q,p.y,weight,vec2f(1./21.,1./88.));
 }
 let nearWall=steep*(1.-smoothstep(220.,620.,dist));
 let fracture=smoothstep(.45,.3,joint.r)*nearWall;
 n=normalize(n+vec3f(0.,(course.b-.5)*-2.1*steep+(lamina.b-.5)*-1.7*nearWall,0.)
   +cross(vec3f(0.,1.,0.),macroN)*(joint.g-.5)*.9*nearWall);
 let bandA=textureSample(detail,repeatSampler,vec2f(.13+p.z*.00006,y/330.)).a;
 let bandB=textureSample(detail,repeatSampler,vec2f(.61,y/96.)).r;
 let bandC=textureSample(detail,repeatSampler,vec2f(.87,y/230.)).r;
 var rock=mix(vec3f(.25,.095,.048),vec3f(.43,.215,.085),smoothstep(.42,.58,bandA));
 rock=mix(rock,vec3f(.52,.38,.235),smoothstep(.55,.68,bandB));
 rock=mix(rock,vec3f(.14,.07,.05),smoothstep(.56,.76,bandC)*.7);
 rock=mix(rock,vec3f(.6,.47,.33),smoothstep(.57,.72,1.-bandC)*.55);
 rock*=.62+coarse.height*.52+fine.height*.28;
 rock*=mix(1.,.55+.85*smoothstep(.36,.66,hardness(y)),steep);
 rock*=mix(1.,.62+.72*smoothstep(.3,.68,course.r),steep*.75)*mix(1.,.6+.76*smoothstep(.28,.7,lamina.r),nearWall*.85);
 // Iron staining runs down from the ledges. Pale caliche fills the thin beds.
 rock=mix(rock,rock*vec3f(.5,.4,.4),smoothstep(.56,.74,joint.a)*nearWall*.6);
 rock=mix(rock,vec3f(.56,.45,.33),smoothstep(.66,.74,lamina.r)*smoothstep(.5,.62,course.a)*nearWall*.4);
 rock*=1.-fracture*.4;
 let alpine=smoothstep(215.,330.,p.y+warp*2.);
 rock=mix(rock,vec3f(.12,.114,.115)*max(.25,coarse.height*1.9+fine.height*.9-.55),alpine);

 // Concave ground collects scree and snow; exposed ribs stay bare.
 let cavity=saturate((.5-baked.g)*2.2);
 let flatness=macroN.y+(fine.height-.5)*.22+(micro.height-.5)*.16*close+cavity*.1;
 let scree=mix(vec3f(.24,.15,.095),vec3f(.44,.31,.19),smoothstep(.3,.75,micro.height))*(.7+fine.height*.6);
 let rubble=smoothstep(.6,.82,flatness)*(1.-alpine*.6)*level;
 var albedo=mix(rock,scree,smoothstep(.64,.9,flatness)*(1.-alpine*.94));
 // Loose stone at two sizes: fist to boulder, thickest where slopes meet the floor.
 var small=vec4f(.3,.5,.5,.5);var large=vec4f(0.,.5,.5,.5);
 if(rubble>0.||surface.r<.4){
  if(dist<522.){small=textureSample(gravel,repeatSampler,q.xz/8.3);}
  large=textureSample(gravel,repeatSampler,q.xz/29.+.37);
 }
 let strewn=smoothstep(.42,.6,coarse.mottle+cavity*.3-.04);
 let boulder=smoothstep(.1,.2,large.r)*strewn*rubble;
 let cobble=rubble*(1.-boulder)*(1.-smoothstep(160.,520.,dist));
 albedo*=mix(1.,.34+1.1*small.r+.34*small.a,cobble*.85);
 albedo=mix(albedo,mix(vec3f(.19,.105,.065),vec3f(.5,.36,.24),large.a)*(.6+fine.height*.7),boulder*.85);
 let strew=(small.gb-.5)*-2.3*cobble+(large.gb-.5)*-3.3*boulder;
 n=normalize(n+vec3f(strew.x,0.,strew.y));
 albedo*=mix(1.,.8+micro.height*.4,close);
 let shrubs=textureSample(detail,repeatSampler,q.xz/73.+.21).a;
 let leaves=textureSample(detail,repeatSampler,q.xz/19.).r;
 let green=smoothstep(.72,.86,flatness)*smoothstep(.62,.8,macroN.y)*(1.-smoothstep(110.,235.,p.y))*smoothstep(.5,.58,shrubs*.6+leaves*.5)*level*(1.-boulder);
 albedo=mix(albedo,vec3f(.032,.058,.024)*(.6+leaves),green*.92);

 let forest=smoothstep(.56,.74,macroN.y+(fine.height-.5)*.3)*smoothstep(135.,175.,p.y)*(1.-smoothstep(265.,335.,p.y+warp*3.))
  *smoothstep(.46,.55,shrubs*.55+leaves*.45)*level;
 albedo=mix(albedo,vec3f(.021,.04,.027)*(.5+leaves),forest*.93);

 let snowLine=p.y+(coarse.mottle-.5)*120.+(coarse.height-.5)*50.;
  // Vertically stretched noise lays snow down couloirs instead of in spots.
 let couloir=textureSample(detail,repeatSampler,vec2f((p.x+p.z*.7)/47.,p.y/310.)).r;
 let rill=textureSample(detail,repeatSampler,vec2f((p.x-p.z*.6)/21.,p.y/96.)).r;
 let cling=macroN.y+(fine.height-.5)*.42+(couloir-.5)*.3+(rill-.5)*.42+(micro.height-.5)*.2*close+(baked.g-.5)*-1.1
  +(course.r-.5)*.34+(lamina.r-.5)*.16*nearWall+(small.r-.3)*.1*close;
 let pack=max(smoothstep(295.,395.,snowLine)*smoothstep(.5,.76,cling),
  smoothstep(235.,330.,snowLine)*smoothstep(.78,1.,cling)*.7);
 // The pack ends in a crisp melt line close up and softens with distance.
 let melt=mix(.09,.3,smoothstep(150.,1100.,dist));
 let snow=smoothstep(.45-melt,.45+melt,pack);
 // Wet, dark scree fringe where the snowpack thins out.
 albedo=mix(albedo,vec3f(.2,.17,.145)*(.6+micro.height*.8),smoothstep(.06,.34,pack)*(1.-snow)*.72);
 albedo=mix(albedo,vec3f(.56,.62,.72)*(.84+fine.height*.2+(course.a-.5)*.3),snow);
 let rim=(pack-.45)/(melt+.05);
 let shadedNormal=normalize(mix(n,macroN,snow*.72)+vec3f(0.,snow*exp(-rim*rim)*-.22,0.)+fine.normal*snow*.16*close);
 // Silt darkens and takes a sheen where the river keeps it wet.
 let damp=(1.-smoothstep(.3,2.1,surface.r+(fine.height-.5)*.9))*level;
 albedo*=1.-damp*.55;

 var shadow=baked.r;
 // Walls span only a few heightfield texels, so their shadows are marched per pixel.
 let wall=smoothstep(.35,.75,length(macroN.xz));
 if(wall>0.&&dot(macroN,SUN)>-.15){
  let origin=q+macroN*3.5;
  let rise=SUN.y/length(SUN.xz);let heading=normalize(SUN.xz);
  var travel=3.5;var open=1.;
  for(var k=0;k<22;k++){
   let at=origin.xz+heading*travel;
   let h=textureSampleLevel(surfaceMap,terrainSampler,vec2f((at.x+2048.)/4096.,at.y/LOOP),min(travel*.008,2.)).r;
   open=min(open,saturate((origin.y+travel*rise-h)/(2.+travel*.1)+.5));
   travel+=3.5+travel*.14;
  }
  shadow=mix(shadow,open,wall);
 }
 shadow*=jetShade(p);
 let sun=max(dot(shadedNormal,SUN),0.);
 let crevice=mix(1.,.5+.9*smoothstep(.15,.8,fine.height),max(steep,cavity)*(1.-shadow*.6));
 let ao=surface.a*(.75+.5*coarse.height)*(1.-saturate(-lip*2.6)*.5*steep)*crevice*(1.-cavity*.22);
 // Shaded walls are lit by the strip of sky over the channel, which still reveals relief.
 let strip=normalize(vec3f(clamp((center(p.z)-p.x)*.02,-1.,1.)*.75,1.,.12));
 let wrap=(.5+.5*dot(shadedNormal,strip))/max(.5+.5*dot(macroN,strip),.3);
 let relief=mix(1.,clamp(wrap*wrap,.2,2.1),1.-.55*shadow);
 let skylight=vec3f(.42,.58,.9)*(.38+.62*shadedNormal.y);
 let bounce=vec3f(.42,.21,.095)*(1.-shadedNormal.y*.6);
 // Light thrown back off the sunlit wall across the canyon.
 let opposite=vec3f(.95,.46,.2)*saturate(shadedNormal.x*.8+.15)*steep*(.35+.65*smoothstep(0.,200.,p.y));
 var color=albedo*(SUN_LIGHT*sun*shadow+(skylight+bounce+opposite)*ao*relief*(.86+.2*(1.-shadow)));

 let bed=surface.r;
 let water=1.-smoothstep(-.35,.35,bed);
 let view=normalize(u.camPos.xyz-p);
 if(water>0.){
  let t=u.camPos.w;
  let calm=1./(1.+dist*.007);
  let a=textureSample(detail,repeatSampler,p.xz/23.+vec2f(0.,t*.07)).gb*2.-1.;
  let b=textureSample(detail,repeatSampler,p.xz/8.5-vec2f(t*.05,t*.11)).gb*2.-1.;
  let c=textureSample(detail,repeatSampler,p.xz/2.3+vec2f(t*.09,-t*.21)).gb*2.-1.;
  let chop=(a+b)*.085*(.35+.65*calm)+c*.05*calm*close;
  let wave=normalize(vec3f(-chop.x,1.,-chop.y));
  var mirror=reflect(-view,wave);mirror.y=max(mirror.y,.02);
  let fresnel=.02+.98*pow(1.-max(dot(view,wave),0.),5.);
  // March the mirrored ray through the heightfield to find the canyon wall it meets.
  var image=sky(mirror);
  var travel=5.;var before=0.;
  for(var k=0;k<18;k++){
   let at=p+mirror*travel;
   if(at.y<elevation(at.xz,1.)){image=farWall(p+mirror*mix(before,travel,.5));break;}
   before=travel;travel*=1.27;
   if(at.y>420.){break;}
  }
  // Cobbles show through the shallows before the channel drops away.
  let shoal=smoothstep(-2.,-.1,bed);
  let body=mix(vec3f(.006,.034,.04),vec3f(.085,.105,.07)*(.45+small.r*1.1),shoal*shoal);
  var river=body*(.5+shadow*.9)+image*fresnel;
  river+=SUN_LIGHT*pow(max(dot(mirror,SUN),0.),520.)*shadow*7.;
  // Foam gathers in a lace of thin threads along the banks and over shallow bars.
  let flow=vec2f(0.,t*.31);
  let coil=textureSample(detail,repeatSampler,p.xz/17.+flow*.5+a*.014).a-.5;
  let curl=textureSample(detail,repeatSampler,p.xz/7.3+flow*.8+b*.014+.5).a-.5;
  let lace=1.-min(abs(coil),abs(curl)*1.15)*13.;
  let churn=textureSample(detail,repeatSampler,p.xz*vec2f(1./31.,1./74.)+flow*.12).a;
  let bank=smoothstep(-1.9,.1,bed);
  let crest=bank*bank*.5+smoothstep(.57,.74,churn)*.36;
  let soft=.05+fwidth(lace)*.7;
  let foam=smoothstep(1.02-crest-soft,1.02-crest+soft,lace*.66+b.x*.12)*step(.001,crest);
  river=mix(river,vec3f(.66,.72,.74)*(.34+shadow*1.25),foam*.82);
  color=mix(color,river,water);
 }

 for(var k=0;k<2;k++){
  let s=f32(k*2-1);
  let nozzle=u.jetPos.xyz+u.jetRight.xyz*.74*s-u.jetFwd.xyz*9.5;
  let l=nozzle-p;let d2=dot(l,l);
  color+=albedo*vec3f(1.,.46,.18)*u.jetPos.w*420./(40.+d2)*max(dot(shadedNormal,l*inverseSqrt(d2)),0.);
 }
 color+=sky(reflect(-view,shadedNormal))*damp*(1.-water)*(.01+.3*pow(1.-max(dot(view,shadedNormal),0.),5.))*.5;
 return vec4f(layered(color,p),1);
}
