const LOOP=6283.18531;
const WIDTH=2048u;
const DEPTH=3072u;
const SUN=vec3f(-.838,.531,-.123);

@group(0) @binding(0) var<storage,read_write> heights:array<f32>;
@group(0) @binding(1) var surfaceOut:texture_storage_2d<rgba16float,write>;
@group(0) @binding(2) var lightOut:texture_storage_2d<rgba8unorm,write>;
@group(0) @binding(3) var detailOut:texture_storage_2d<rgba8unorm,write>;
@group(0) @binding(4) var mipIn:texture_2d<f32>;
@group(0) @binding(5) var mipFloat:texture_storage_2d<rgba16float,write>;
@group(0) @binding(6) var mipByte:texture_storage_2d<rgba8unorm,write>;

fn hash(p:vec2i,seed:u32)->vec2f{
 var v=vec2u(bitcast<u32>(p.x),bitcast<u32>(p.y))*vec2u(1597334673u,3812015801u)+seed*2654435769u;
 v^=v>>vec2u(16u);
 let n=(v.x^v.y)*vec2u(1597334673u,3812015801u);
 return vec2f(n)/4294967295.*2.-1.;
}
// Gradient noise with analytic derivative on a lattice that wraps in y (and x when periodX>0).
fn gradient(q:vec2f,periodX:i32,periodY:i32,seed:u32)->vec3f{
 let i=vec2i(floor(q));let f=fract(q);
 let w=f*f*f*(f*(f*6.-15.)+10.);let dw=30.*f*f*(f*(f-2.)+1.);
 var g:array<vec2f,4>;var v:array<f32,4>;
 for(var k=0;k<4;k++){
  let o=vec2i(k&1,k>>1);
  var c=i+o;
  if(periodX>0){c.x=((c.x%periodX)+periodX)%periodX;}
  c.y=((c.y%periodY)+periodY)%periodY;
  g[k]=hash(c,seed);v[k]=dot(g[k],f-vec2f(o));
 }
 let a=v[1]-v[0];let b=v[2]-v[0];let c=v[0]-v[1]-v[2]+v[3];
 let value=v[0]+w.x*a+w.y*b+w.x*w.y*c;
 let d=g[0]+w.x*(g[1]-g[0])+w.y*(g[2]-g[0])+w.x*w.y*(g[0]-g[1]-g[2]+g[3])+dw*(w.yx*c+vec2f(a,b));
 return vec3f(value,d);
}
fn noise(p:vec2f,cell:f32,seed:u32)->vec3f{
 let n=max(1.,round(LOOP/cell));
 return gradient(vec2f(p.x/cell,p.y/LOOP*n),0,i32(n),seed);
}
fn center(z:f32)->f32{return 92.*sin(z*.004)+49.*sin(z*.007+1.);}
fn crest(n:f32)->f32{let r=1.-saturate(abs(n)*1.7);return r*r;}

fn terrain(p:vec2f)->f32{
 let c=center(p.y);
 let warp=noise(p,240.,1u).x*52.+noise(p,92.,2u).x*24.;
 let lateral=abs(p.x-c);
 let buttress=crest(noise(p,88.,3u).x)*34.-17.+crest(noise(p,33.,4u).x)*10.-5.+noise(p,13.,5u).x*5.;
 let d=lateral+(warp+buttress)*smoothstep(14.,52.,lateral);
 let wall=212.+noise(p,540.,6u).x*190.;
 var h=wall*(.13*smoothstep(27.,64.,d)+.37*smoothstep(58.,76.,d)+.07*smoothstep(76.,112.,d)
   +.31*smoothstep(108.,124.,d)+.12*smoothstep(124.,250.,d));

 var ridge=0.;var amplitude=.62;var previous=1.;var cell=820.;
 for(var i=0u;i<7u;i++){
  let q=p+vec2f(noise(p,cell*1.7,20u+i).x,noise(p,cell*1.7,40u+i).x)*cell*.28;
  var r=1.-saturate(abs(noise(q,cell,7u+i).x)*1.75);r*=r;
  ridge+=r*amplitude*previous;previous=saturate(r*1.9);amplitude*=.52;cell*=.49;
 }
 h+=smoothstep(170.,720.,lateral+warp*3.)*ridge*455.;

 var slope=vec2f(0);var erosion=0.;amplitude=1.;cell=150.;
 for(var i=0u;i<6u;i++){
  let n=noise(p,cell,60u+i);
  slope+=n.yz*.9;
  erosion+=amplitude*n.x/(1.+dot(slope,slope)*.55);
  amplitude*=.52;cell*=.5;
 }
 h+=erosion*44.*smoothstep(30.,96.,d);

 let step=23.+noise(p,700.,80u).x*8.;
 let shift=warp*.13+noise(p,57.,81u).x*5.;
 let t=(h+shift)/step;
 let terrace=(floor(t)+smoothstep(.26,.74,fract(t)))*step-shift;
 h=mix(h,terrace,.72*smoothstep(16.,50.,h)*(1.-smoothstep(185.,300.,h)));

 h+=2.4+noise(p,27.,82u).x*3.6+noise(p,8.,83u).x*1.1;
 let river=c+13.*sin(p.y*.018)+5.*sin(p.y*.046);
 return mix(h,-3.4,1.-smoothstep(7.,21.,abs(p.x-river)+noise(p,19.,84u).x*5.));
}

fn position(i:vec2u)->vec2f{
 return vec2f((f32(i.x)+.5)*2.-2048.,(f32(i.y)+.5)*LOOP/f32(DEPTH));
}
@compute @workgroup_size(8,8) fn elevate(@builtin(global_invocation_id)id:vec3u){
 heights[id.y*WIDTH+id.x]=terrain(position(id.xy));
}
fn at(x:i32,y:i32)->f32{
 let cx=u32(clamp(x,0,i32(WIDTH)-1));
 let cy=u32((y+i32(DEPTH)*2)%i32(DEPTH));
 return heights[cy*WIDTH+cx];
}
fn sampleHeight(p:vec2f)->f32{
 let q=vec2f((p.x+2048.)*.5,p.y/LOOP*f32(DEPTH))-.5;
 let i=vec2i(floor(q));let f=fract(q);
 return mix(mix(at(i.x,i.y),at(i.x+1,i.y),f.x),mix(at(i.x,i.y+1),at(i.x+1,i.y+1),f.x),f.y);
}
@compute @workgroup_size(8,8) fn shade(@builtin(global_invocation_id)id:vec3u){
 let i=vec2i(id.xy);let p=position(id.xy);let h=at(i.x,i.y);
 let spacing=vec2f(2.,LOOP/f32(DEPTH));
 let n=normalize(vec3f((at(i.x-1,i.y)-at(i.x+1,i.y))/(2.*spacing.x),1.,(at(i.x,i.y-1)-at(i.x,i.y+1))/(2.*spacing.y)));
 var occlusion=0.;
 for(var k=0;k<8;k++){
  let a=f32(k)*.7853982+.4;let dir=vec2f(cos(a),sin(a));
  var horizon=0.;
  for(var j=0;j<4;j++){
   let r=4.*pow(3.1,f32(j));
   horizon=max(horizon,(sampleHeight(p+dir*r)-h)/r);
  }
  occlusion+=horizon/sqrt(1.+horizon*horizon);
 }
 let flat=length(SUN.xz);let rise=SUN.y/flat;
 var lit=0.;
 // Three azimuths across the sun's disc soften the penumbra.
 for(var s=-1;s<=1;s++){
  let turn=f32(s)*.035;
  let dir=mat2x2f(cos(turn),sin(turn),-sin(turn),cos(turn))*(SUN.xz/flat);
  var t=2.5;var ray=1.;
  for(var k=0;k<96;k++){
   let clearance=h+1.2+t*rise-sampleHeight(p+dir*t);
   ray=min(ray,saturate(clearance/(1.+t*.13)+.45));
   if(ray<=0.||h+t*rise>860.){break;}
   t+=2.2+t*.035;
  }
  lit+=ray/3.;
 }
 let around=(at(i.x-5,i.y)+at(i.x+5,i.y)+at(i.x,i.y-5)+at(i.x,i.y+5))*.25;
 textureStore(surfaceOut,i,vec4f(h,n.x,n.z,saturate(1.-occlusion/8.*1.15)));
 textureStore(lightOut,i,vec4f(lit,saturate(.5+(h-around)*.11),0.,1.));
}

fn rocky(p:vec2f)->f32{
 var h=0.;var amplitude=.5;var cells=6;
 for(var i=0u;i<6u;i++){
  let q=p*f32(cells);
  let n=gradient(q,cells,cells,90u+i).x;
  let r=1.-saturate(abs(gradient(q+7.3,cells,cells,100u+i).x)*1.8);
  h+=amplitude*(n*.85+r*r*.45);
  amplitude*=.56;cells*=2;
 }
 return h;
}
@compute @workgroup_size(8,8) fn grain(@builtin(global_invocation_id)id:vec3u){
 let size=f32(textureDimensions(detailOut).x);
 let p=(vec2f(id.xy)+.5)/size;let e=2./size;
 let h=rocky(p);
 let d=vec2f(rocky(p+vec2f(e,0))-rocky(p-vec2f(e,0)),rocky(p+vec2f(0,e))-rocky(p-vec2f(0,e)))/(2.*e);
 var m=0.;var amplitude=.62;var cells=4;
 for(var i=0u;i<5u;i++){m+=amplitude*gradient(p*f32(cells),cells,cells,120u+i).x;amplitude*=.55;cells*=2;}
 textureStore(detailOut,vec2i(id.xy),vec4f(saturate(h*.9+.25),saturate(d*.045+.5),saturate(m+.5)));
}

// Angular talus in three sizes. x: height in tile units, y: a tone for the topmost stone.
fn stones(p:vec2f)->vec2f{
 var top=vec2f(0.,.5);var cells=11;
 for(var layer=0u;layer<3u;layer++){
  let q=p*f32(cells);let i=vec2i(floor(q));
  for(var k=0;k<9;k++){
   let c=i+vec2i(k%3-1,k/3-1);
   let wrapped=((c%cells)+cells)%cells;
   let h=hash(wrapped,140u+layer);let g=hash(wrapped,150u+layer);
   let d=q-vec2f(c)-.5-h*.32;
   let a=g.x*3.14159;
   let r=vec2f(d.x*cos(a)+d.y*sin(a),(d.y*cos(a)-d.x*sin(a))*(1.25+.3*g.y));
   // Blending round and octagonal distances leaves broken corners, not pebbles.
   let corner=max(max(abs(r.x),abs(r.y)),(abs(r.x)+abs(r.y))*.74);
   let size=.3+.17*g.y;
   let edge=1.-mix(length(r),corner,.75)/size;
   let height=(min(edge*1.9,.62+.3*edge+.12*r.x))*size/f32(cells);
   if(edge>0.&&height>top.x){top=vec2f(height,h.y*.5+.5);}
  }
  cells=cells*2+3;
 }
 return top;
}
@compute @workgroup_size(8,8) fn talus(@builtin(global_invocation_id)id:vec3u){
 let size=f32(textureDimensions(detailOut).x);
 let p=(vec2f(id.xy)+.5)/size;let e=1./size;
 let s=stones(p);
 let d=vec2f(stones(p+vec2f(e,0)).x-stones(p-vec2f(e,0)).x,stones(p+vec2f(0,e)).x-stones(p-vec2f(0,e)).x)/(2.*e);
 textureStore(detailOut,vec2i(id.xy),vec4f(saturate(s.x*34.),saturate(d*.3+.5),s.y));
}

// x: height in 0..1, y: how hard the bed is. v runs up the wall, so beds depend on it
// alone and stay level where the projection changes axis.
fn beds(p:vec2f)->vec2f{
 let wave=gradient(p*vec2f(5.,9.),5,9,170u).x;
 let chip=gradient(p*vec2f(23.,31.),23,31,171u).x;
 let y=fract(p.y)*6.+.18*sin(p.y*6.283185*2.);
 let bed=((i32(floor(y))%6)+6)%6;
 let s=fract(y);
 let kind=hash(vec2i(bed,0),172u);
 let hard=kind.x*.5+.5;
 // A recessed foot swelling to a lip that breaks off unevenly at the top.
 let lip=.9+wave*.12+chip*.06;
 let face=mix(.18,.62+.38*hard,smoothstep(0.,.75,s))*(1.-smoothstep(lip-.05,lip+.03,s))
  +.1*smoothstep(lip,lip+.08,s);
 let count=3+((bed*5)%4);
 let u=fract(p.x+kind.y*.5+chip*.006)*f32(count);
 let block=i32(floor(u))%count;
 let gap=min(fract(u),1.-fract(u))/f32(count);
 let joint=1.-smoothstep(.002,.012,gap);
 let setback=(hash(vec2i(block,bed),173u).x*.5+.5)*.22;
 let grit=gradient(p*61.,61,61,174u).x*.07+chip*.1;
 return vec2f(saturate(face-setback*.7-joint*.4+grit+.08),hard);
}
@compute @workgroup_size(8,8) fn strata(@builtin(global_invocation_id)id:vec3u){
 let size=f32(textureDimensions(detailOut).x);
 let p=(vec2f(id.xy)+.5)/size;let e=2./size;
 let h=beds(p);
 let d=vec2f(beds(p+vec2f(e,0)).x-beds(p-vec2f(e,0)).x,beds(p+vec2f(0,e)).x-beds(p-vec2f(0,e)).x)/(2.*e);
 textureStore(detailOut,vec2i(id.xy),vec4f(h.x,saturate(d*.02+.5),h.y));
}

fn average(i:vec2u)->vec4f{
 let p=vec2i(i)*2;let limit=vec2i(textureDimensions(mipIn))-1;
 return (textureLoad(mipIn,min(p,limit),0)+textureLoad(mipIn,min(p+vec2i(1,0),limit),0)
  +textureLoad(mipIn,min(p+vec2i(0,1),limit),0)+textureLoad(mipIn,min(p+1,limit),0))*.25;
}
@compute @workgroup_size(8,8) fn halveFloat(@builtin(global_invocation_id)id:vec3u){
 textureStore(mipFloat,vec2i(id.xy),average(id.xy));
}
@compute @workgroup_size(8,8) fn halveByte(@builtin(global_invocation_id)id:vec3u){
 textureStore(mipByte,vec2i(id.xy),average(id.xy));
}
