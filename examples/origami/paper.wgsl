struct View { scale: vec2f, center: vec2f, floorZ: f32, zoom: f32, classic: f32 }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var depths: texture_depth_2d;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
struct Surface {
 @builtin(position) clip: vec4f,
 @location(0) world: vec3f,
 @location(1) uv: vec2f
}
const sun = vec3f(-.31,.43,1.);
fn lightSpace(p: vec3f) -> vec4f {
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
 let c=mix(vec3f(.17,.29,.31),vec3f(.035,.081,.112),smoothstep(.0,1.65,r));
 return vec4f(c*(.41+.59*light)+.018*(hash(s.clip.xy)-.5),1.);
}
@fragment fn paper(s:Surface,@builtin(front_facing) front:bool)->@location(0) vec4f {
 var n=normalize(cross(dpdy(s.world),dpdx(s.world)));
 if(n.z<0.){ n= -n; }
 let sunDot=dot(n,normalize(sun));
 let lit=shadow(s.world,.0013,.00065);
 let grain=hash(floor(s.uv*1200.))-.5;
 let fiber=hash(floor(vec2f(s.uv.x+s.uv.y*.24,s.uv.y)*vec2f(140.,1900.)))-.5;
 let edge=min(s.uv,1.-s.uv);
 let rim=1.-smoothstep(.0004,.002,min(edge.x,edge.y));
 var base=select(vec3f(1.,.88,.66),vec3f(.99,.425,.18),front);
 // Ink is printed on the front of the sheet. The tip folds up to form the face.
 let coord=vec2f(s.uv.x+s.uv.y-1.,s.uv.y-s.uv.x);
 let corners=vec2f(min(abs(coord.x),abs(coord.y)),.61-max(abs(coord.x),abs(coord.y)));
 let xy=select(corners,vec2f(abs(coord.x),coord.y+.61),view.classic>0.5);
 let eye=xy-vec2f(.174,-.058);
 let line=abs(eye.y-.021+9.*eye.x*eye.x)-.007;
 let smile=max(line,abs(eye.x)-.052);
 let nose=max(abs(xy.y+.174)-.017,xy.x-.019-(xy.y+.174)*.82);
 let ink=1.-smoothstep(-.002,.002,min(nose,smile));
 if(front && view.classic>0.5){base=mix(base,vec3f(.16,.068,.055),ink);}
 if(front && view.classic<0.5){
   let uv=s.uv-.5;
   let r=length(uv)*1.4142;
   let dye=mix(vec3f(.53,.085,.17),vec3f(1.,.35,.16),smoothstep(.08,.76,r));
   base=mix(dye,vec3f(1.,.76,.34),smoothstep(.65,1.,r));
   let inset=min(edge.x,edge.y);
   let foil=1.-smoothstep(.0012,.003,abs(inset-.037));
   base=mix(base,vec3f(1.,.866,.54),foil*.86);
   base=mix(base,vec3f(1.,.875,.55),ink*.92);
 }
 let light=.52+.58*max(0.,sunDot)*(.15+.85*lit)+.10*n.y;
 // A faint compressed ridge remains visible when the plane opens flat.
 let spine=s.uv.x+s.uv.y-1.;
 let ridge=clamp(spine*240.,-1.,1.)*(1.-smoothstep(.001,.009,abs(spine)));
 let color=.048*ridge+base*light*(.98+.11*s.world.y-.065*s.world.x)+(.065*grain+.038*fiber+.14*rim)+vec3f(.01,.026,.05)*(1.-lit);
 return vec4f(color,1.);
}
