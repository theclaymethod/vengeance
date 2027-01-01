struct Frame {
  viewProj:mat4x4f,
  sunProj:mat4x4f,
  eye:vec4f,      // w: time
  right:vec4f,    // w: tan of half horizontal field
  up:vec4f,       // w: tan of half vertical field
  forward:vec4f,  // w: roar strength
  sun:vec4f,      // w: bone count
  boxMin:vec4f,
  boxMax:vec4f,
  ring:vec4f,     // x, z, radius, strength
  body:vec4f,     // x, z, sin heading, cos heading
}
struct Chunk { pos:vec4f, q:vec4f, size:vec4f, tint:vec4f }
struct Bone { a:vec4f, b:vec4f, m:vec4f }

@group(0) @binding(1) var<uniform> frame:Frame;
@group(0) @binding(2) var<storage,read> cells:array<u32>;
@group(0) @binding(3) var field:texture_storage_3d<rgba16float,write>;
@group(0) @binding(4) var<storage,read> chunks:array<Chunk>;
@group(0) @binding(5) var lighting:texture_3d<f32>;
@group(0) @binding(6) var linear:sampler;
@group(0) @binding(7) var shadowMap:texture_depth_2d;
@group(0) @binding(8) var shadowSampler:sampler_comparison;
@group(0) @binding(9) var<storage,read> bones:array<Bone>;

const grid=vec3i(48,16,48);
const origin=vec3f(-48,0,-48);
const bounds=vec3f(96,40,96);
const sunColor=vec3f(2.5,1.55,.9);
const skyColor=vec3f(.24,.34,.55);

fn hash(p:vec3f)->f32{
  var a=fract(p*.1031);
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
fn noise(p:vec3f)->f32{
  let i=floor(p);let f=fract(p);let a=f*f*(3.-2.*f);
  let x=vec3f(1,0,0);let y=x.zxy;let z=x.yzx;
  return mix(mix(mix(hash(i),hash(i+x),a.x),mix(hash(i+y),hash(i+x+y),a.x),a.y),
    mix(mix(hash(i+z),hash(i+x+z),a.x),mix(hash(i+y+z),hash(i+1.),a.x),a.y),a.z);
}

// The Relic field predicts how much sky and sun reach each cell of the city.
fn cell(c:vec3i)->vec2f{
  if(any(c<vec3i(0))||any(c>=grid)){return vec2f(0);}
  let v=cells[(c.z*grid.y+c.y)*grid.x+c.x];
  return vec2f(min(1.,f32(v&0xffffu)/220.),min(1.,f32(v>>16u)/14.));
}
@compute @workgroup_size(4,4,4)
fn light(@builtin(global_invocation_id) id:vec3u){
  let c=vec3i(id);
  let uv=(vec3f(id)+.5)/vec3f(grid);
  let sun=frame.sun.xyz;
  var fill=0.;
  for(var x=-1;x<=1;x++){for(var z=-1;z<=1;z++){
    fill+=cell(c+vec3i(x,0,z)).x+.6*cell(c+vec3i(x,1,z)).x;
  }}
  var depth=0.;
  let step=sun*vec3f(grid)/bounds*3.;
  for(var i=1;i<6;i++){depth+=cell(vec3i(floor(vec3f(id)+.5+step*f32(i)))).x;}
  let dust=cell(c).y;
  let net=neural(Debris(uv,dust,sun*.5+.5,saturate(fill*.11),saturate(depth*.28)));
  textureStore(field,c,vec4f(net.ambient,net.visibility,net.scatter,dust));
}
fn sampleField(p:vec3f)->vec4f{
  return textureSampleLevel(lighting,linear,(p-origin)/bounds,0);
}

fn skyAt(ray:vec3f)->vec3f{
  let h=max(ray.y,0.);
  var color=mix(vec3f(.95,.46,.24),vec3f(.30,.20,.34),smoothstep(0.,.16,h));
  color=mix(color,vec3f(.045,.07,.17),smoothstep(.12,.6,h));
  let toward=max(0.,dot(ray,frame.sun.xyz));
  color+=vec3f(1.,.55,.25)*(.35*pow(toward,6.)+3.*pow(toward,600.));
  let uv=ray.xz/(h+.12);
  let cloud=noise(vec3f(uv*1.3,0))+.5*noise(vec3f(uv*3.1,1))+.25*noise(vec3f(uv*7.,2));
  color=mix(color,vec3f(.62,.27,.24),smoothstep(.9,1.35,cloud)*smoothstep(.02,.2,h)*.75);
  return color;
}
fn finish(color:vec3f,world:vec3f)->vec4f{
  let d=world-frame.eye.xyz;
  let dist=length(d);
  let fog=1.-exp(-max(0.,dist-30.)*.0085);
  var c=mix(color,skyAt(normalize(vec3f(d.x,.015*dist,d.z))),fog);
  c=1.-exp(-c*1.25);
  return vec4f(pow(c,vec3f(.4545)),1);
}

// Sphere approximation of the colossus is enough for its ground shadow.
fn beastShadow(p:vec3f)->f32{
  var light=1.;
  let sun=frame.sun.xyz;
  for(var i=0u;i<u32(frame.sun.w);i++){
    let b=bones[i];
    let c=(b.a.xyz+b.b.xyz)*.5;
    let r=(b.a.w+b.b.w)*.5+length(b.b.xyz-b.a.xyz)*.18;
    let along=dot(c-p,sun);
    if(along>r*.5){
      let off=length(c-p-sun*along);
      light=min(light,smoothstep(.65,1.25,off/max(r,.01)));
    }
  }
  return light;
}
fn sunlight(p:vec3f)->f32{
  let s=frame.sunProj*vec4f(p,1);
  let uv=s.xy*vec2f(.5,-.5)+.5;
  var lit=0.;
  for(var x=-1;x<=1;x++){for(var y=-1;y<=1;y++){
    lit+=textureSampleCompareLevel(shadowMap,shadowSampler,uv+vec2f(f32(x),f32(y))/1400.,s.z-.0015);
  }}
  if(any(uv<vec2f(0))||any(uv>vec2f(1))){return 1.;}
  return lit/9.;
}
fn illuminate(p:vec3f,n:vec3f,albedo:vec3f)->vec3f{
  let env=sampleField(p+n*1.4);
  let diffuse=max(0.,dot(n,frame.sun.xyz));
  var sun=0.;
  if(diffuse>0.){sun=diffuse*sunlight(p+n*.06)*beastShadow(p);}
  let bounce=vec3f(.22,.12,.08)*max(0.,.5-.5*n.y);
  return albedo*(skyColor*(.55+.45*n.y)*(.25+1.1*env.x)+bounce*env.x+sunColor*sun*(.75+.25*env.y));
}

struct Screen { @builtin(position) clip:vec4f, @location(0) ndc:vec2f }
@vertex fn screen(@builtin(vertex_index) i:u32)->Screen{
  let p=vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.;
  return Screen(vec4f(p,0,1),p);
}
@fragment fn heavens(v:Screen)->@location(0) vec4f{
  let ray=normalize(frame.forward.xyz+frame.right.xyz*v.ndc.x*frame.right.w+frame.up.xyz*v.ndc.y*frame.up.w);
  var c=skyAt(ray);
  c=1.-exp(-c*1.25);
  return vec4f(pow(c,vec3f(.4545)),1);
}

struct Ground { @builtin(position) clip:vec4f, @location(0) world:vec3f }
@vertex fn plane(@builtin(vertex_index) i:u32)->Ground{
  let q=array(vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),vec2f(-1,1),vec2f(1,-1),vec2f(1,1));
  let p=vec3f(q[i].x*220.,0,q[i].y*220.);
  return Ground(frame.viewProj*vec4f(p,1),p);
}
@fragment fn street(v:Ground)->@location(0) vec4f{
  let p=v.world;
  // Streets run between the 11.5 unit blocks.
  let g=abs(fract(p.xz/11.5)-.5)*11.5;
  let road=1.-step(g.x,2.9)*step(g.y,2.9);
  var albedo=mix(vec3f(.24,.22,.2),vec3f(.055,.055,.064),road);
  albedo*=.8+.35*noise(p*3.)+.15*noise(p*17.);
  let mid=vec2f(5.75)-g;
  let dash=step(mid.x,.09)*step(.5,fract(p.z*.6))*step(.9,mid.y)+step(mid.y,.09)*step(.5,fract(p.x*.6))*step(.9,mid.x);
  albedo=mix(albedo,vec3f(.75,.52,.14),saturate(dash)*road);
  var color=illuminate(p,vec3f(0,1,0),albedo);
  let r=length(p.xz-frame.ring.xy);
  color+=vec3f(1.6,.75,.3)*frame.ring.w*exp(-abs(r-frame.ring.z)*1.6);
  return finish(color,p);
}

fn turn(q:vec4f,v:vec3f)->vec3f{ return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v); }
fn corner(i:u32)->vec3f{
  let face=i/6u;
  let q=array(vec2f(-1,-1),vec2f(1,-1),vec2f(1,1),vec2f(-1,-1),vec2f(1,1),vec2f(-1,1));
  let axis=face/2u;
  let side=f32(face%2u)*2.-1.;
  var p=vec3f(0);
  p[axis]=side;
  p[(axis+1u)%3u]=q[i%6u].x;
  p[(axis+2u)%3u]=q[i%6u].y;
  return p*.5;
}
struct Block {
  @builtin(position) clip:vec4f,
  @location(0) world:vec3f,
  @location(1) local:vec3f,
  @location(2) @interpolate(flat) id:u32,
  @location(3) @interpolate(flat) axis:u32,
  @location(4) normal:vec3f,
}
@vertex fn block(@builtin(vertex_index) i:u32,@builtin(instance_index) id:u32)->Block{
  let c=chunks[id];
  let local=corner(i);
  let axis=i/12u;
  var n=vec3f(0);
  n[axis]=f32((i/6u)%2u)*2.-1.;
  let world=c.pos.xyz+turn(c.q,local*c.size.xyz);
  return Block(frame.viewProj*vec4f(world,1),world,local,id,axis,turn(c.q,n));
}
@vertex fn shadowCast(@builtin(vertex_index) i:u32,@builtin(instance_index) id:u32)->@builtin(position) vec4f{
  let c=chunks[id];
  return frame.sunProj*vec4f(c.pos.xyz+turn(c.q,corner(i)*c.size.xyz),1);
}
@fragment fn facade(v:Block)->@location(0) vec4f{
  // Dither away masonry that would hide the colossus from the camera.
  let focus=(frame.boxMin.xyz+frame.boxMax.xyz)*.5-frame.eye.xyz;
  let reach=length(focus);
  let offset=v.world-frame.eye.xyz;
  let along=dot(offset,focus/reach);
  if(along<reach+1.){
    let width=3.+6.*saturate(along/reach);
    let keep=smoothstep(width*.7,width,length(offset-focus/reach*along));
    if(keep<=fract(52.98*fract(dot(v.clip.xy,vec2f(.0671,.00584))))){discard;}
  }
  let c=chunks[v.id];
  let n=normalize(v.normal);
  let kind=c.pos.w;
  let loose=c.tint.w>.5;
  var albedo=c.tint.rgb*(.85+.3*noise(v.world*2.3));
  var emit=vec3f(0);
  var gloss=0.;
  if(v.axis!=1u){
    let uv=vec2f(select(v.local.x,v.local.z,v.axis==0u),v.local.y)+.5;
    var pane=step(.18,uv.x)*step(uv.x,.82)*step(.24,uv.y)*step(uv.y,.8);
    if(kind==1.){
      pane=step(.05,uv.x)*step(uv.x,.95)*step(.12,uv.y)*(1.-step(abs(uv.x-.5),.025));
    }
    if(kind==2.){pane*=0.;albedo*=mix(1.,.65,step(.7,uv.y));}
    if(pane>.5){
      let k=hash(vec3f(f32(v.id),f32(v.axis),floor(uv.x*2.)));
      albedo=mix(vec3f(.025,.04,.07),c.tint.rgb*.35,select(0.,1.,kind==1.));
      gloss=1.;
      if(k>.8&&!loose){emit=vec3f(1.25,.72,.28)*(.35+k*.5);}
    }
  }else{
    albedo=vec3f(.21,.2,.2)*(.75+.5*noise(v.world*4.));
  }
  if(loose){
    // Broken faces show raw concrete and dark voids.
    let grit=noise(v.local*7.+f32(v.id));
    albedo=mix(albedo*.75,vec3f(.16,.13,.11),smoothstep(.48,.68,grit));
    gloss*=step(grit,.4);
  }
  var color=illuminate(v.world,n,albedo)+emit;
  if(gloss>0.){
    let ray=normalize(v.world-frame.eye.xyz);
    let bounce=reflect(ray,n);
    color+=skyAt(bounce)*(.12+.7*pow(1.-abs(dot(n,ray)),3.))*gloss;
  }
  return finish(color,v.world);
}

// Cairnmaw is a smooth union of tapered capsules, ray marched inside its box.
struct Hull { @builtin(position) clip:vec4f, @location(0) world:vec3f }
@vertex fn hull(@builtin(vertex_index) i:u32)->Hull{
  var p=mix(frame.boxMin.xyz,frame.boxMax.xyz,corner(i)+.5);
  p.y=max(p.y,0.);
  let clip=frame.viewProj*vec4f(p,1);
  return Hull(clip,p);
}
var<private> near:array<u32,64>;
var<private> nearCount:u32;
struct Hit { d:f32, kind:f32 }
fn bodySpace(p:vec3f)->vec3f{
  let d=p.xz-frame.body.xy;
  return vec3f(d.x*frame.body.w-d.y*frame.body.z,p.y,d.x*frame.body.z+d.y*frame.body.w);
}
fn creature(p:vec3f)->Hit{
  var rock=1e5;var other=1e5;var kind=1.;
  for(var j=0u;j<nearCount;j++){
    let b=bones[near[j]];
    let pa=p-b.a.xyz;
    let ba=b.b.xyz-b.a.xyz;
    let h=saturate(dot(pa,ba)/max(dot(ba,ba),1e-4));
    let r=mix(b.a.w,b.b.w,h);
    let off=pa-ba*h;
    if(b.m.x<.5){
      let d=length(off)-r;
      let k=b.m.y;
      let t=saturate(.5+.5*(d-rock)/k);
      rock=mix(d,rock,t)-k*t*(1.-t);
    }else{
      var d=length(off)-r;
      if(b.m.x<1.5){
        // Six sided cross section keeps the crystals faceted.
        let axis=ba/max(length(ba),1e-4);
        let u=normalize(cross(axis,vec3f(.37,.11,.92)));
        let q=vec2f(dot(off,u),dot(off,cross(axis,u)));
        let hex=max(abs(q.x),max(abs(q.x*.5+q.y*.866),abs(q.x*.5-q.y*.866)));
        let along=dot(pa,axis);
        d=max(hex-r*1.08,max(-along,along-length(ba)));
      }
      if(d<other){other=d;kind=b.m.x;}
    }
  }
  let q=bodySpace(p);
  if(rock<.6){
    let plates=abs(noise(q*1.35)-.5);
    rock-=.17*smoothstep(0.,.07,plates)+.08*noise(q*3.4)-.11;
  }
  if(other<rock){return Hit(other,kind);}
  return Hit(rock,0.);
}
struct Flesh { @location(0) color:vec4f, @builtin(frag_depth) depth:f32 }
@fragment fn flesh(v:Hull)->Flesh{
  let eye=frame.eye.xyz;
  let ray=normalize(v.world-eye);
  var start=1e5;var end=0.;
  nearCount=0u;
  for(var i=0u;i<u32(frame.sun.w);i++){
    let b=bones[i];
    let c=(b.a.xyz+b.b.xyz)*.5;
    let r=length(b.b.xyz-b.a.xyz)*.5+max(b.a.w,b.b.w)+.45;
    let along=dot(c-eye,ray);
    let off=dot(c-eye,c-eye)-along*along;
    if(off<r*r){
      let half=sqrt(r*r-off);
      start=min(start,along-half);
      end=max(end,along+half);
      near[nearCount]=i;nearCount++;
    }
  }
  if(nearCount==0u){discard;}
  var t=max(start,0.);
  var hit=Hit(1.,0.);
  var found=false;
  for(var i=0;i<96;i++){
    let p=eye+ray*t;
    if(p.y<0.){break;}
    hit=creature(p);
    if(hit.d<.012+t*.0004){found=true;break;}
    t+=hit.d*.72;
    if(t>end){break;}
  }
  if(!found){discard;}
  let p=eye+ray*t;
  let e=vec2f(1,-1)*.045;
  let n=normalize(e.xyy*creature(p+e.xyy).d+e.yyx*creature(p+e.yyx).d+
    e.yxy*creature(p+e.yxy).d+e.xxx*creature(p+e.xxx).d);
  let ao=saturate(.25+.75*creature(p+n*.7).d/.6);
  let q=bodySpace(p);
  let sun=frame.sun.xyz;
  let rim=pow(1.-saturate(dot(n,-ray)),3.);
  var albedo=vec3f(.085,.068,.072)*(.6+.8*noise(q*2.1)+.35*noise(q*9.));
  // Moss settles on upward facing stone.
  albedo=mix(albedo,vec3f(.052,.095,.035),smoothstep(.75,1.,n.y+.6*noise(q*1.7)-.35));
  let seam=1.-smoothstep(.004,.03,abs(noise(q*1.35)-.5));
  let pulse=.65+.35*sin(frame.eye.w*2.2-q.y);
  let diffuse=max(0.,dot(n,sun))*sunlight(p+n*.35);
  let env=sampleField(p+n*1.5);
  var color=albedo*(skyColor*(.5+.5*n.y)*(.5+env.x)*1.5*ao+sunColor*diffuse*1.35+vec3f(.3,.14,.08)*max(0.,-n.y)*ao);
  color+=vec3f(1.,.33,.05)*seam*pulse*(.22+frame.forward.w*2.2)*smoothstep(1.,4.,p.y);
  color+=vec3f(.85,.45,.3)*rim*.22*ao;
  if(hit.kind==1.){
    let spec=pow(saturate(dot(reflect(ray,n),sun)),24.);
    color=vec3f(1.,.38,.06)*(.16+.55*diffuse+.9*rim+.3*pulse+frame.forward.w*1.6)+vec3f(1.5,1.1,.7)*spec;
  }else if(hit.kind==2.){
    color=vec3f(3.4,2.3,.55);
  }else if(hit.kind==3.){
    color=vec3f(1.4,.18,.03)*(.5+frame.forward.w*3.);
  }
  let clip=frame.viewProj*vec4f(p,1);
  return Flesh(finish(color,p),clip.z/clip.w);
}

struct Mote { @builtin(position) clip:vec4f, @location(0) uv:vec2f, @location(1) rgba:vec4f }
@vertex fn mote(@builtin(vertex_index) i:u32,@location(0) place:vec4f,@location(1) rgba:vec4f)->Mote{
  let q=array(vec2f(-1,-1),vec2f(1,-1),vec2f(1,1),vec2f(-1,-1),vec2f(1,1),vec2f(-1,1));
  let uv=q[i];
  let p=place.xyz+(frame.right.xyz*uv.x+frame.up.xyz*uv.y)*place.w;
  let env=sampleField(place.xyz);
  let lit=rgba.rgb*(skyColor*1.1*(.4+env.x)+sunColor*.34*env.y);
  let c=1.-exp(-lit*1.25);
  return Mote(frame.viewProj*vec4f(p,1),uv,vec4f(pow(c,vec3f(.4545)),rgba.a));
}
@fragment fn puff(v:Mote)->@location(0) vec4f{
  let fall=saturate(1.-dot(v.uv,v.uv));
  return vec4f(v.rgba.rgb,v.rgba.a*fall*(.55+.45*noise(vec3f(v.uv*2.5,v.rgba.a*9.))));
}
