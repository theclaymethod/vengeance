struct Camera{
 eye:vec3f,time:f32,
 right:vec3f,aspect:f32,
 up:vec3f,zoom:f32,
 forward:vec3f,world:f32,
 state:vec4f, // beacon states, gate Z, charged
 fx:vec4f, // radius, distance, live fraction, destination
 lamp:vec4f, // lantern intensity, inward speed, live image scale, full-screen pass
 optics:vec4f, // pocket marble glass lens blend (0..1)
}
@group(0) @binding(0) var<uniform> c:Camera;
@group(0) @binding(1) var lighting:texture_3d<f32>;
@group(0) @binding(2) var linearFilter:sampler;
@group(0) @binding(4) var destination:texture_2d<f32>;
const PI=3.14159265;
@group(0) @binding(5) var mineral:texture_2d<f32>;
@group(0) @binding(6) var wrap:sampler;
@group(0) @binding(7) var glyphs:texture_2d<f32>;
@group(0) @binding(8) var image:texture_2d<f32>;
@group(0) @binding(9) var glowMap:texture_2d<f32>;
const fogs=array<vec3f,4>(vec3f(.054,.115,.17),vec3f(.071,.092,.17),vec3f(.124,.41,.46),vec3f(.37,.31,.23));
const glows=array<vec3f,4>(vec3f(.92,.63,.39),vec3f(.76,.28,.57),vec3f(.25,.87,.95),vec3f(1,.69,.32));
fn hash(p:vec2f)->f32{
 var a=fract(p.xyx*.1031);
 a+=dot(a,a.yzx+33.33);
 return fract((a.x+a.y)*a.z);
}
fn noise(p:vec2f)->f32{
 let ip=floor(p);
 let f=smoothstep(vec2f(0),vec2f(1),fract(p));
 return mix(mix(hash(ip),hash(ip+vec2f(1,0)),f.x),mix(hash(ip+vec2f(0,1)),hash(ip+1.),f.x),f.y);
}
fn fb(p:vec2f)->f32{return .56*noise(p)+.28*noise(p*2.13)+.16*noise(p*4.34);}
fn project(p:vec3f)->vec4f{
 let v=p-c.eye;
 let z=dot(v,c.forward);
 return vec4f(dot(v,c.right)*c.zoom/c.aspect,dot(v,c.up)*c.zoom,z*1.00025-.025,z);
}
struct Screen{@builtin(position) clip:vec4f,@location(0) uv:vec2f}
@vertex fn fullscreen(@builtin(vertex_index) i:u32)->Screen{
 let v=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[i];
 return Screen(vec4f(v,1,1),v);
}
fn ray(uv:vec2f)->vec3f{return normalize(c.forward+(uv.x*c.aspect*c.right+uv.y*c.up)/c.zoom);}
fn stone(uv:vec2f)->vec4f{return textureSampleLevel(mineral,wrap,uv,0);}
fn aces(x:vec3f)->vec3f{
 let a=max(vec3f(0),x);
 return sqrt(saturate(a*(2.51*a+.03)/(a*(2.43*a+.59)+.14)));
}
@fragment fn sky(v:Screen)->@location(0) vec4f{
 let d=ray(v.uv);
 let i=u32(c.world);
 let sun=normalize(vec3f(-.63,.85,-.31));
 var rgb=mix(fogs[i]*1.7,array<vec3f,4>(vec3f(.035,.105,.22),vec3f(.002,.006,.021),vec3f(.21,.57,.99),vec3f(.145,.38,.69))[i],smoothstep(.0,.79,d.y));
 if i>=2{
   rgb+=vec3f(1,.73,.41)*(.22/(.03+distance(d,sun))+.28);
   rgb+=vec3f(.9,.91,.89)*smoothstep(.39,.75,fb(d.xz/(abs(d.y)+.06)*3.));
 }
 if i==3{rgb=mix(rgb*.53,vec3f(.32,.54,.84),smoothstep(.22,.73,d.y));}
 return vec4f(aces(rgb),1);
}
struct Surface{@builtin(position) clip:vec4f,@location(0) p:vec3f,@location(1) n:vec3f,@location(2) base:vec3f,@location(3) @interpolate(flat) mat:f32}
@vertex fn vertex(@location(0) p:vec3f,@location(1) n:vec3f,@location(2) base:vec3f,@location(3) mat:f32)->Surface{
 return Surface(project(p),p,n,base,mat);
}
fn caustic(q:vec2f)->vec3f{
 let a=q+sin(q.yx*2.2+c.time*.6)*.31;
 let v=sin(a.x*4.+c.time*.67)+sin(a.y*4.4)+sin(3.6*(a.x+a.y)+c.time*.37);
 return exp(-abs(vec3f(v)+vec3f(.083,0,-.085))*5.3);
}
// Integral through a slanted cylindrical light volume, clipped at the surface.
fn beam(d:vec3f,dist:f32,origin:vec3f,axis:vec3f,r:f32)->f32{
 let w=c.eye-origin;
 let a=w-axis*dot(w,axis);
 let b=d-axis*dot(d,axis);
 let k=max(.0001,dot(b,b));
 let t=-dot(a,b)/k;
 let q=a+b*t;
 let h=sqrt(max(0.,(r*r-dot(q,q))/k));
 let path=max(0.,min(dist,t+h)-max(0.,t-h));
 let streak=.63+.56*noise(q.xz*4.+.12*c.time);
 return path*streak;
}
fn specular(n:vec3f,l:vec3f,v:vec3f,rough:f32)->f32{
 let h=normalize(l+v);
 let nh=saturate(dot(n,h));
 let a=rough*rough;
 let d=nh*nh*(a*a-1.)+1.;
 let f=.036+.964*pow(1.-saturate(dot(h,v)),5.);
 return min(3.,a*a*f/(PI*d*d+.00002))*saturate(dot(n,l));
}
fn line(q:vec2f,width:f32)->f32{
 let d=abs(fract(q+.5)-.5);
 return 1.-smoothstep(width,width*1.85,min(d.x,d.y));
}
@fragment fn forest(v:Surface)->@location(0) vec4f{
 let p=v.p;
 if v.mat==4. && p.y>2. {
   let uv=p.xy+vec2f(.18,-.21)*p.z;
   let foliage=stone(uv*.59).x*.49+stone(uv*1.8).x*.29+stone(uv*7.14).x*.22;
   if foliage<.48{discard;}
 }
 let fog=1.-exp(-max(0.,distance(c.eye,p)-5.)*.021);
 return vec4f(aces(mix(v.base*vec3f(.029,.063,.065),fogs[0]*.66,fog)),1);
}
@fragment fn surface(v:Surface)->@location(0) vec4f{
 let p=v.p;
 let delta=p-c.eye;
 let dist=length(delta);
 let eye=-delta/dist;
 let normal=normalize(select(-v.n,v.n,dot(eye,v.n)>0.));
 let i=u32(c.world);
 let ground=v.mat==1.;
 var amb=textureSampleLevel(lighting,linearFilter,p/vec3f(16,10,24)+vec3f(.5,0,.5),0).rgb;
 // Modulate decoded irradiance near the carried lamp. The falloff
 // follows the viewer, and no dormant world needs a lighting update.
 let lamp=c.eye+.48*c.right-.42*c.up+.49*c.forward-p;
 let power=2.75*c.lamp.x*(1.+.035*sin(c.time*11.3)+.018*sin(c.time*19.1))/(1.+dot(lamp,lamp));
 let amber=vec3f(1.,.47,.14);
 amb*=1.+amber*(12.*power);
 let q=select(p.xz+vec2f(.58,.81)*p.y,vec2f(p.x+p.z,p.y),abs(normal.y)<.34);
 let skew=mat2x2f(.86,.51,-.51,.86);
 let coarse=stone(skew*q*.146);
 let middle=stone(q*.61+coarse.r*.117);
 let small=stone(skew*q*2.31);
 let pores=small.a-.5;
 let height=coarse.x*.58+middle.x*.31+small.x*.11;
 let fuzz=vec3f(middle.y-.5,small.z-.5,middle.z-.5)+.6*(small.yzz-.5);
 var n=normalize(normal+fuzz*select(.32,.79,i==2));
 var base=v.base*(.45+height+.23*pores);
 var rough=clamp(.31+height*.5,.22,.93);
 var wet=0.;
 let crevice=1.-smoothstep(.27,.58,middle.r+.21*pores);
 base*=1.-select(.47,.15,i==3)*crevice;
 let floorUV=p.xz*vec2f(.73,1.24);
 if ground{
   let uv=floorUV+vec2f(.5*floor(floorUV.y),0);
   let border=abs(fract(uv)-.5);
   let seam=max(border.x,border.y)+.028*(middle.x-.5)+.013*pores;
   wet=smoothstep(.34,.59,coarse.r*.74+.26*middle.r+.028*pores);
   if i==0{
     let moss=smoothstep(.431,.51,seam+.081*(height-.49)+.021*pores);
     base*=.27+hash(floor(uv))*.47;
     base=mix(base,vec3f(.074,.15,.025)*(.5+middle.x+pores*.77),moss);
     base*=1.-.71*smoothstep(.476,.505,seam);
     wet*=1.-moss;
     let lichen=smoothstep(.55,.71,middle.r+.24*pores)*smoothstep(.39,.49,seam);
     base=mix(base,vec3f(.21,.26,.052)*(.56+height),lichen*.61);
     wet=.16+.76*wet;
   }else if i==1{
     let aggregate=smoothstep(.5,.92,small.w);
     base*=.47+aggregate+middle.x*.45;
     base*=1.-.85*smoothstep(.953,.994,abs(sin(p.z*.4+height*.37)));
     let crack=abs(sin(p.x*4.1+p.z*1.7+coarse.r*7.+middle.r*.8));
     base*=1.-.65*(1.-smoothstep(.0,.07,crack))*smoothstep(.32,.69,height);
     wet=.29+.69*wet;
   }else if i==2{
     wet=.75;
     base*=.4+1.2*coarse.x;
   }else{
     let vein=stone(p.xz*vec2f(.13,.72)+middle.x*.067);
     base=v.base*(.69+.33*vein.x+.14*height-.37*line(uv*.63,.0043)-.31*smoothstep(.72,.94,vein.x)+.062*pores);
     wet=.26+.12*coarse.x;
   }
   rough=mix(.65,.078,wet);
   n=normalize(normal+fuzz*(.41-.39*wet));
 }else if v.mat==3.{
   let grain=stone(q*select(vec2f(2.7,.099),vec2f(.1,2.7),abs(normal.y)>.5));
   let worn=smoothstep(.54,.8,grain.r*.71+.29*middle.r+.16*pores);
   base*=.28+.93*grain.r+.23*grain.a;
   base=mix(base,vec3f(.31,.189,.106),worn*.54);
   rough=mix(.25,.7,worn);
   if i==0 && abs(p.x)<3.3 {base*=vec3f(1.09,.43,.31);}
 }else if v.mat==6.{
   let layer=stone(p.xz*.147+vec2f(.073,1.18)*p.y+.13*coarse.x);
   base*=.36+layer.x*layer.x*1.51+pores*.36;
   base*=mix(vec3f(.21,.32,.31),vec3f(1),smoothstep(.21,1.52,p.y+.7*height));
   let vein=abs(fract(p.y*2.6+.79*layer.x+.53*coarse.r)-.5);
   base*=1.-.38*(1.-smoothstep(.008,.079,vein));
   base+=vec3f(.14,.11,.07)*smoothstep(.59,.78,layer.x+.1*pores);
   rough=.15+.58*smoothstep(.22,2.14,p.y+height*.56);
 }else if v.mat==7.{
   let wall=vec2f(atan2(p.x,p.z)*11.6,p.y);
   let panel=wall*vec2f(.66,1.26);
   let hole=length(fract(panel)-.5);
   let form=stone(wall*vec2f(.085,1.82));
   base*=.68+.29*form.r+.19*hash(floor(vec2f(wall.x*.29,wall.y*5.)));
   base*=1.-.23*line(wall*vec2f(.33,5.),.007)-.72*(1.-smoothstep(.021,.032,hole));
   base*=1.-.53*smoothstep(.79,.99,small.a)*smoothstep(.5,.75,middle.x);
   let runoff=stone(wall*vec2f(1.04,.053)+.019*middle.r);
   let stain=smoothstep(.46,.78,runoff.x+.09*pores)*smoothstep(4.1,8.7,p.y);
   base*=1.-.31*stain-.16*(1.-smoothstep(.2,1.7,p.y+.23*height));
   base*=.91+.14*middle.r+.12*pores;
   n=normalize(normal+.23*fuzz);
 }else if v.mat==8.{
   base*=1.-.55*line(q*vec2f(4,7),.026);
 }else if v.mat==9.{
   rough=.26;
   base*=.37+1.2*height;
 }else if v.mat==11.{
   base*=.78+.22*smoothstep(.45,.49,fract(p.z*3.));
 }
 var color=base*amb*(.49+.44*max(0.,n.y));
 if power>0. {
   let l=normalize(lamp);
   color+=amber*(5.6*power)*(base*saturate(dot(n,l))+specular(n,l,eye,rough));
 }
 var scatter=vec3f(0);
 if i<2{
   let side=sign(p.x);
   let lampPos=vec3f(side*3.93,2.57,round(p.z*.25)*4.);
   let falloff=lampPos-p;
   let l=normalize(falloff);
   let light=select(vec3f(1,.386,.094),select(vec3f(.03,.43,1),vec3f(1,.018,.085),side>0.),i==1);
   let intensity=1.7/(.35+dot(falloff,falloff));
   color+=light*intensity*(base*max(0.,dot(n,l))+specular(n,l,eye,rough));
   color+=vec3f(.12,.21,.33)*specular(n,normalize(vec3f(-.38,.94,.45)),eye,rough);
   if ground{color*=1.-.67*smoothstep(2.89,4.29,abs(p.x));}
   if i==1{
     // Shopfront spill across the junction. Only the wet road gets a highlight.
     for(var j=0;j<2;j++){
       let spill=select(vec3f(-1.7,2.1,30.6),vec3f(5.3,2.,30.6),j==1)-p;
       let s=normalize(spill);
       color+=vec3f(1.,.66,.33)*(9./(3.+dot(spill,spill)))*(base*max(0.,dot(n,s))+select(0.,specular(n,s,eye,rough),ground));
     }
     let t=clamp((4.33-c.eye.z)/max(.001,-eye.z),0.,dist);
     let pos=c.eye-eye*t;
     let steam=beam(-eye,dist,vec3f(2.97,0,4.33),normalize(vec3f(-.15,1,.035)),.74)
       * (1.-smoothstep(1.3,4.75,pos.y));
     let eddy=fb(pos.xy*2.12-vec2f(0,c.time*.48));
     scatter+=vec3f(.37,.39,.52)*steam*.27*smoothstep(.26,.76,eddy);
   }else{
     scatter+=vec3f(.066,.102,.19)*exp(-max(p.y,0.)*1.4)*smoothstep(4.,19.,dist)*noise(p.xz*.3+c.time*.11);
   }
 }else if i==2{
   let sun=normalize(vec3f(-.58,1,.14));
   let sunFoot=p.xz-sun.xz/sun.y*p.y;
   let pool=1.-smoothstep(1.4,3.95,length(sunFoot-vec2f(1.8,3.6))+.7*coarse.x);
   // Advect the decoded neural irradiance through a moving water lens.
   let drift=vec3f(sin(c.time*.54+p.z),0,cos(c.time*.63+p.x));
   let causticGI=textureSampleLevel(lighting,linearFilter,(p+drift)/vec3f(16,10,24)+vec3f(.5,0,.5),0).rgb;
   let water=caustic((p.xz+vec2f(.34,.71)*p.y)*1.21+middle.r*.13+causticGI.xz*.34);
   let strata=stone(p.xz*.32+vec2f(.087,.74)*p.y);
   let skyLight=.14+.86*saturate(dot(n,sun)*.79+.28);
   let cavity=smoothstep(.21,.68,strata.x+.11*pores);
   let mineral=mix(vec3f(.071,.045,.027),vec3f(.62,.43,.24),cavity);
   let strength=smoothstep(0.,1.74,p.y);
   color*=mix(.47,.32,strength);
   color+=mineral*skyLight*strength*base;
   color+=base*causticGI*water*1.71*exp(-p.y*.48);
   color+=vec3f(.45,.68,.75)*specular(n,sun,eye,rough)*.69;
   color+=vec3f(1.15,1.09,.93)*pool*(base*max(0.,dot(n,sun))*1.3+specular(n,sun,eye,rough));
   if ground{
     let shoal=stone(skew*p.xz*.52+middle.r*.067);
     color+=vec3f(.012,.29,.21)*(.27+pool)*(water+.37)*(.49+shoal.r);
     color+=vec3f(.01,.076,.061)*(.61+shoal.x);
     color*=.065+.87*smoothstep(.0,3.15,4.51-abs(p.x)+coarse.x*.64);
   }
   scatter+=vec3f(.48,.68,.76)*beam(-eye,dist,vec3f(1.8,0,3.6),sun,1.41)*.072;
 }else{
   let sun=normalize(vec3f(-.68,1,-.42));
   let opening=p.xz+sun.xz/sun.y*(9.76-p.y);
   let sunlit=1.-smoothstep(4.22,4.55,length(opening));
   let facing=max(0.,dot(n,sun));
   let shadow=select(.26,1.,length(p.xz)<12.46);
   color*=shadow*(.46+.65*max(0.,dot(normal,normalize(vec3f(-.75,.52,-.25)))));
   color+=vec3f(3.4,1.69,.55)*sunlit*(base*facing+specular(n,sun,eye,rough));
   scatter+=vec3f(.86,.52,.21)*beam(-eye,dist,vec3f(0,9.76,0),sun,4.33)*.029;
 }
 if !ground{color*=.29+.71*smoothstep(0.,.88,p.y);}
 if v.mat==2.{
   color=v.base*(1.75+.63*height);
   if i<2 && p.y>1.8 && p.y<2.94 {
     let center=select(2.57,2.28,i==1);
     color*=vec3f(1,.76,.53)*(.84-.69*smoothstep(.06,.39,abs(p.y-center)));
   }
   if i<2 && p.y>1.8 {color*=.62+.38*smoothstep(.12,.24,fract(p.y*42.));}
 }else if v.mat==5.{
   let glyph=textureSampleLevel(glyphs,linearFilter,vec2f((v.base.x+round(v.base.z))/7.,v.base.y),0);
   color=pow(glyph.rgb,vec3f(2.2))*2.61;
 }else if v.mat==10.{
   let grid=line(p.zy*select(vec2f(3.,5.),vec2f(1.64,1.21),i==1),.042);
   color=v.base*(.21+.31*height)*(.11+.89*noise(p.zy*vec2f(.71,.64)))*(1.-.97*grid);
 }else if v.mat==12.{
   // One box per building. Hash each pane for occupancy, hue and blinds.
   let wall=select(p.xy,p.zy,abs(normal.x)>.5)/vec2f(1.24,1.62);
   let block=floor(p.z*.1)*17.+floor(v.base.x*900.);
   let room=floor(wall)+block;
   let pane=abs(fract(wall)-vec2f(.5,.54))-vec2f(.35,.29);
   let soft=.0016*dist;
   let glass=(1.-smoothstep(-soft,soft,max(pane.x,pane.y)))*step(abs(normal.y),.5);
   let lit=step(.36,hash(room))*(.35+.65*hash(room+5.3));
   let blind=.55+.45*smoothstep(.2,.75,fract(wall.y)+.5*hash(room+2.7)-.25);
   let mullion=smoothstep(.012,.03,abs(fract(wall.x)-.5));
   let hue=mix(vec3f(1.,.53,.19),select(vec3f(.25,.62,1.),vec3f(1.,.2,.42),hash(room+8.8)>.6),step(.68,hash(room+3.1)));
   color=mix(color+v.base*vec3f(.16,.2,.34),hue*1.9*lit*blind*mullion+vec3f(.008,.014,.027),glass);
 }else if v.mat==13.{
   color=v.base*(1.45+.35*height);
 }
 for(var j=0;j<2;j++){
   let b=vec3f(5.24*f32(j)-2.62,1.44,1.15);
   let r=distance(p,b);
   if ground{
     let offset=p.xz-b.xz;
     let castShadow=offset-vec2f(.59,.41)*clamp(dot(offset,vec2f(.59,.41))/.516,0.,1.);
     if i==3 {color*=.19+.81*smoothstep(.19,.43,length(castShadow));}
     color*=.16+.84*smoothstep(.34,.84,distance(p.xz,b.xz));}
   color+=mix(vec3f(1,.46,.11),vec3f(.18,1,.74),c.state[j])*(.083+.19*c.state[j])/(.43+r*r*r);
 }
 // Integrate exponential ground mist along the visible segment.
 let fall=delta.y*.82;
 let column=exp(-.82*c.eye.y)*dist*select((1.-exp(-fall))/select(fall,1.,abs(fall)<.001),1.,abs(fall)<.001);
 let drift=stone((c.eye.xz+.57*delta.xz)*.071+vec2f(.009,.014)*c.time);
 let mist=column*array<f32,4>(.062,.038,.087,.009)[i]*(.29+drift.r);
 let fog=1.-exp(-mist-max(0.,dist-2.)*array<f32,4>(.024,.018,.023,.012)[i]);
 color=mix(color,fogs[i]*select(.34,1.,i!=1),fog)+scatter;
 let exposure=array<f32,4>(.68,.71,.69,.81)[i];
 return vec4f(aces(color*exposure),1.-.93*wet);
}

override FIT_STEPS: i32 = 12;
override AO_TAPS: i32 = 6;
override HAZE_TAPS: i32 = 8;

struct Overlay{@builtin(frag_depth) depth:f32,@location(0) color:vec4f}
// Invert the angular parameterization used by fit.py. The distant field and
// live entrance both sample the camera ray, not a stretched image of the disk.
fn fitted(d:vec3f)->vec3f{
 let theta=acos(clamp(d.z,-1.,1.));
 var lo=0.;
 var hi=1.;
 for(var i=0;i<FIT_STEPS;i++){
   let r=.5*(lo+hi);
   let angle=mix(.3,.94,smoothstep(.2,.7,r))*r-.44*log(1.-.993*r*r);
   if angle<theta {lo=r;} else {hi=r;}
 }
 return radiance(d.xy*(.5*(lo+hi)/max(.00001,length(d.xy))));
}
// Ellis metric r(l)^2=b0^2+l^2. Integrating b/(r sqrt(r^2-b^2))
// over both ends gives 2q K(q), q=b/b0. Subtract the paraxial
// slope to preserve the calibrated entrance field. AGM evaluates K
// without tracing many steps near the unstable circular light orbit.
fn ellisExcess(q:f32)->f32{
 var a=1.;
 var b=sqrt(max(.0004,1.-q*q));
 for(var i=0;i<3;i++){
   let mean=.5*(a+b);
   b=sqrt(a*b);
   a=mean;
 }
 return PI*q*(2./(a+b)-1.);
}
fn entrance(uv:vec2f)->vec3f{
 var rgb=vec3f(0);
 if c.fx.z<1. {rgb=fitted(ray(uv));}
 if c.fx.z>0. {
   let live=textureSampleLevel(destination,linearFilter,uv*vec2f(.5,-.5)+.5,0.).rgb;
   rgb=mix(rgb,live,c.fx.z);
 }
 return rgb;
}
@fragment fn portal(v:Screen)->Overlay{
 let base=v.uv*c.lamp.z;
 let d=ray(base);
 let offset=vec3f(0,2.27,c.state.z)-c.eye;
 let along=dot(d,offset);
 let radius=c.fx.x;
 let radial=length(d*along-offset);
 // Near the neck use proper distance l and areal radius sqrt(b²+l²).
 // The critical cone reaches a hemisphere at l=0. Its complement is
 // exactly the other mouth's cone after the antipodal camera swap.
 let l=max(0.,c.fx.y-radius);
 let neck=1.-smoothstep(0.,1.25,l);
 let axis=offset/max(.0001,c.fx.y);
 let mu=clamp(dot(d,axis),-1.,1.);
 let areal=mix(c.fx.y,sqrt(radius*radius+l*l),neck);
 let critical=mix(sqrt(max(0.,1.-radius*radius/(c.fx.y*c.fx.y))),
                  l/sqrt(radius*radius+l*l),neck);
 let impact=length(d-axis*mu)*areal/radius;
 let edge=(mu-critical)*areal/radius;
 let inside=c.lamp.w>0.;
 if !inside && edge < -.12 {discard;}
 let z=max(.025,(along-sqrt(max(0.,radius*radius-radial*radial)))*dot(d,c.forward));
 let depth=select(1.00025-.025/z,0.,inside);
 let front=impact-1.47+.42*sqrt(max(0.,c.fx.y*c.fx.y-radius*radius));
 let pulse=(1.-neck)*saturate(c.lamp.y/4.3)*exp(-14.*front*front)*sin(27.*front);
 let q=saturate(impact+.034*pulse*impact*(1.-impact));
 let tangent=axis-d*mu;
 let normal=tangent/max(.0001,length(tangent));
 // The two halves bend symmetrically at contact. Compress the elliptic
 // integral to the live camera's field of view, including grazing rays.
 let marble=c.optics.x*(1.-neck);
 let bend=tanh((.31+.22*marble)*ellisExcess(q));
 let side=mu/sqrt(.065+mu*mu);
 let angle=mix(asin(saturate(radius/c.fx.y))*((1.35+.32*marble)*bend+.115*q*pulse+.18*marble*q*q*q),
               side*(.16*impact+.16*bend),neck);
 let bent=d*cos(angle)+normal*sin(angle);
 let ndc=c.zoom*vec2f(dot(bent,c.right)/c.aspect,dot(bent,c.up))/max(.1,dot(bent,c.forward));
 let delta=ndc-base;
 let fraction=abs(delta)/max(vec2f(.0001),1.-sign(delta)*base);
 let excess=max(0.,max(fraction.x,fraction.y)-.88);
 let limit=(.88+.12*excess/(.12+excess))/(.88+excess);
 let uv=base+delta*limit;
 let transmit=smoothstep(-.004-.018*neck,.004+.018*neck,edge);
 var rgb=vec3f(0);
 if transmit>0. {
   rgb=entrance(uv);
   let dispStart=mix(.80,.42,marble);
   if q>dispStart {
     let dispAmt=mix(.003,.011,marble)*smoothstep(dispStart,.98,q)*(1.-neck);
     let split=(base-uv)*dispAmt;
     rgb.r=entrance(uv+split).r;
     rgb.b=entrance(uv-split).b;
   }
   if marble>.001 {
     // Crown-glass marble shell: subtle inner-edge cool tint + dual studio/sky Fresnel speculars.
     let hitDist=max(.025,along-sqrt(max(0.,radius*radius-radial*radial)));
     let surfN=normalize(d*hitDist-offset);
     let ndv=saturate(dot(-d,surfN));
     let fresnel=.04+.96*pow(1.-ndv,4.);
     let refl=reflect(d,surfN);
     let keyDir=normalize(vec3f(-.46,.78,-.42));
     let fillDir=normalize(vec3f(.62,.36,-.69));
     let specKey=pow(saturate(dot(refl,keyDir)),64.)*1.35+pow(saturate(dot(refl,keyDir)),12.)*.18;
     let specFill=pow(saturate(dot(refl,fillDir)),28.)*.45;
     let glassRim=smoothstep(.64,.99,q);
     let skyTint=mix(vec3f(.42,.66,.95),vec3f(1.,.82,.64),saturate(refl.y*.5+.5));
     rgb=mix(rgb,rgb*vec3f(.87,.95,1.05),marble*.26*pow(q,2.5));
     rgb+=marble*(skyTint*fresnel*.48+vec3f(.96,.98,1.)*specKey+vec3f(.62,.86,1.)*specFill+vec3f(.72,.92,1.)*glassRim*fresnel*.28);
   }
 }
 if inside && transmit<1. {
   let localUV=mix(base,uv,neck);
   rgb=mix(src(localUV*vec2f(.5,-.5)+.5).rgb,rgb,transmit);
 } else {rgb*=transmit;}
 let tint=mix(glows[u32(c.fx.w)],glows[u32(c.world)],.5*neck);
 let rimColor=mix(mix(tint,vec3f(1),.42),vec3f(.78,.94,1.),marble*.55);
 let rim=(.19*exp(-abs(edge)*42.)+.8*exp(-abs(edge)*240.))*(.72+.28*c.state.w)*(1.-.78*neck);
 return Overlay(depth,vec4f(rgb+rim*rimColor,select(transmit,1.,inside)));
}
struct Sprite{@builtin(position) clip:vec4f,@location(0) uv:vec2f,@location(1) @interpolate(flat) id:u32}
@vertex fn sprite(@builtin(vertex_index) v:u32,@builtin(instance_index) id:u32)->Sprite{
 let uv=array<vec2f,6>(vec2f(-1,-1),vec2f(1,-1),vec2f(1,1),vec2f(1,1),vec2f(-1,1),vec2f(-1,-1))[v];
 var center=vec3f(5.24*f32(id)-2.62,1.44+.045*sin(c.time*2.+f32(id)*3.),1.15);
 var sz=vec2f(1.);
 if id>=2{
    let f=f32(id);
    let a=hash(vec2f(f,1));
    let b=hash(vec2f(f,2));
    let speed=array<f32,4>(-1.16,-1.36,.04,.035)[u32(c.world)];
    center=vec3f((a-.5)*13.+.28*sin(c.time+b*6.),fract(hash(vec2f(f,3))+c.time*speed*(.54+a*.5))*8.,b*25.-12.);
    sz=select(vec2f(.005+.011*a),vec2f(.003+.003*b,.047+.10*a),c.world<2.);
 }
 let wind=select(0.,.13*uv.y*sz.y,id>=2 && c.world<2.);
 return Sprite(project(center+(uv.x*sz.x+wind)*c.right+uv.y*sz.y*c.up),uv,id);
}
@fragment fn mote(s:Sprite)->@location(0) vec4f{
 let r=length(s.uv);
 if r>1. {discard;}
 if s.id>=2{
   let hue=array<vec3f,4>(vec3f(.18,.22,.27),vec3f(.14,.22,.33),vec3f(.12,.35,.32),vec3f(.82,.54,.24))[u32(c.world)];
   let dust=select(1.,1.85,c.world==3.);
   let sparkle=sin(c.time+f32(s.id));
   return vec4f(hue*(1.-r)*(.24+.74*sparkle*sparkle)*dust,0);
 }
 let power=c.state[s.id];
 let col=mix(vec3f(1,.42,.055),vec3f(.104,1,.68),power);
 let ring=exp(-abs(r-.193-.018*power)*320.);
 let a=c.time+3.*f32(s.id);
 let q=vec2f(dot(s.uv,vec2f(cos(a),sin(a))),dot(s.uv,vec2f(-sin(a),cos(a))));
 let orbit=exp(-abs(length(q*vec2f(1,2.6))-.26)*270.);
 let hot=exp(-r*r*105.)+1.-smoothstep(.071,.085,r);
 let flare=exp(-abs(s.uv.y)*130.-abs(s.uv.x)*3.8);
 return vec4f((col*(exp(-8.4*r)*.87+ring+orbit+.62*flare)+hot*(col+.5))*(1.+power*.38),0);
}

fn src(q:vec2f)->vec4f{return textureSampleLevel(image,linearFilter,q,0);}
@fragment fn bloom(v:Screen)->@location(0) vec4f{
 let uv=v.uv*vec2f(.5,-.5)+.5;
 let d=1./vec2f(textureDimensions(image));
 let h=vec2f(d.x,-d.y);
 let rgb=.25*(src(uv+d)+src(uv-d)+src(uv+h)+src(uv-h)).rgb;
 return vec4f(rgb*smoothstep(.66,.96,max(rgb.r,max(rgb.g,rgb.b))),1);
}
@group(0) @binding(10) var depths:texture_depth_2d;
fn linearZ(uv:vec2i)->f32{
 let pixel=clamp(uv,vec2i(0),vec2i(textureDimensions(depths))-1);
 return .025/(1.00025-textureLoad(depths,pixel,0));
}
// Opposed depth differences cancel flat slopes. Reject large discontinuities
// so distant backdrops do not cast a halo around the gate or nearby props.
fn contact(pixel:vec2i)->f32{
 let z=linearZ(pixel);
 let radius=clamp(f32(textureDimensions(depths).y)*.048/z,2.,19.);
 var shadow=0.;
 let aoN=AO_TAPS;
 for(var j=0;j<aoN;j++){
   let a=f32(j)*1.618;
   let offset=vec2i(round(vec2f(cos(a),sin(a))*radius*(.34+.13*f32(j)*6./f32(aoN))));
   let dz=vec2f(z-linearZ(pixel+offset),z-linearZ(pixel-offset));
   let valid=1.-smoothstep(vec2f(.16),vec2f(.75),abs(dz));
   shadow+=saturate(dot(clamp(dz*9.,vec2f(-1),vec2f(1)),valid)-.05);
 }
 return 1.-(.348/f32(aoN))*shadow;
}
fn glow(q:vec2f)->vec3f{return textureSampleLevel(glowMap,linearFilter,q,0).rgb;}
@fragment fn finish(v:Screen)->@location(0) vec4f{
 let uv=v.uv*vec2f(.5,-.5)+.5;
 let s=src(uv);
 let d=ray(v.uv);
 var rgb=s.rgb;
 // Project the wet film onto a vertical facade proxy. The source is the
 // already shaded camera image. No secondary views or ray marching.
 if s.a<.998 && d.y<-.001{
   let p=c.eye-d*c.eye.y/d.y;
   let i=u32(c.world);
   let w=1.-s.a;
   let still=stone(p.xz*.31);
   let wave=stone(p.xz*vec2f(.47,1.26)+vec2f(.017,-.038)*c.time);
   let ripple=stone(p.xz*vec2f(1.1,4.3)+.058*c.time);
   let width=array<f32,4>(3.96,3.66,4.68,11.5)[i];
   let plane=clamp((sign(d.x)*width-c.eye.x)/(d.x+1e-6),0.,21.);
   let gate=(7.*sign(d.z)-c.eye.z)/select(d.z,.00001,abs(d.z)<.00001);
   let crossfade=select(0.,1.-smoothstep(1.54,3.53,abs(c.eye.x+d.x*gate)),gate>0. && abs(d.z)>.01);
   let extent=mix(plane,clamp(gate,0.,23.),crossfade);
   let height=max(0.,-extent*d.y-c.eye.y);
   let mapped=project(vec3f(c.eye.x+extent*d.x,height,c.eye.z+extent*d.z));
   let q=mapped.xy/max(.001,mapped.w)*vec2f(.5,-.5)+.5;
   let slope=(still.gb-.5)*.019+(ripple.gb-.5)*.027+(wave.rr-.5)*.064;
   let motion=select(slope*(.86-.81*w),vec2f(.049,.21)*(wave.rg-.5)+slope,i==2);
   let reflected=src(q+motion).rgb;
   let mask=smoothstep(.0,.046,min(min(q.x,q.y),min(1.-q.x,1.-q.y)));
   let fresnel=pow(1.+d.y,3.);
   let amount=select(w*(.44+.64*fresnel),.23+.66*fresnel,i==2);
   if i==2{
     let sunSpark=smoothstep(.61,.83,wave.x+.4*(ripple.x-.5));
     rgb+=vec3f(.49,.75,.77)*sunSpark*(.32+.68*fresnel);
   }
   rgb=mix(rgb,reflected,mask*amount);
   if i<2{
     let z=fract(p.xz*1.44)-.5;
     let seed=hash(floor(p.xz*1.44));
     let age=fract(c.time*1.87+seed*27.);
     let ring=abs(length(z+(seed-.5)*.32)-age*.26);
     rgb+=vec3f(.38,.53,.74)*exp(-ring*155.)*(1.-age)*w*step(.69,seed);
   }
 }
 rgb*=contact(vec2i(v.clip.xy));
 var haze=glow(uv)*.14;
 let hN=HAZE_TAPS;
 let hScale=8./f32(hN);
 for(var j=0;j<hN;j++){
   let a=f32(j)*(6.283185/f32(hN));
   let b=vec2f(cos(a)/c.aspect,sin(a));
   haze+=(glow(uv+b*.006)*.059+glow(uv+b*.019)*.043)*hScale;
 }
 rgb+=haze*select(.38,.15,c.world>1.);
 rgb=(rgb-.19)*1.06+.19;
 rgb*=1.-.083*dot(v.uv,v.uv);
 rgb+=(hash(v.clip.xy)-.5)*.016;
 return vec4f(rgb,1);
}
