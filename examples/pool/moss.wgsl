// A planted moss garden around the basin. Look reference: webgpu.toys/moss by
// Luis Bizarro. The placement, geometry and shading here are written for this
// pool, and the moss takes its light from the same sun and neural flux.
const SPAN=5.6;      // half width of the planted square in metres
const ROCKS=9u;
const SHOOTS=10u;    // blades per tuft, each 5 vertices
const LANES=768u;    // deck candidates per side, the rest grow on the stones
const DECK=LANES*LANES;
struct Rock {at:vec3f,size:vec3f}
fn rock(i:u32)->Rock {
    var at=array<vec3f,9>(
        vec3f(-3.62,.16,-.62),vec3f(-3.47,.06,.34),vec3f(-4.30,.10,.18),
        vec3f(3.66,.17,-2.05),vec3f(3.45,.05,-1.18),vec3f(4.42,.08,-1.45),
        vec3f(-1.30,.04,-3.43),vec3f(-.72,.02,-3.36),vec3f(3.43,.04,1.42));
    var size=array<vec3f,9>(
        vec3f(.60,.58,.66),vec3f(.38,.30,.36),vec3f(.44,.34,.50),
        vec3f(.62,.64,.58),vec3f(.36,.27,.33),vec3f(.46,.33,.42),
        vec3f(.40,.29,.35),vec3f(.22,.16,.24),vec3f(.35,.25,.42));
    return Rock(at[i],size[i]);
}
fn hash3(p:vec3f)->f32 {
    var k=fract(p*vec3f(.1031,.1030,.0973));
    k+=dot(k,k.yzx+33.33);
    return fract((k.x+k.y)*k.z);
}
fn noise3(x:vec3f)->f32 {
    let i=floor(x);
    let f=fract(x);
    let t=f*f*(3.-2.*f);
    let a=mix(vec4f(hash3(i),hash3(i+vec3f(0,1,0)),hash3(i+vec3f(0,0,1)),hash3(i+vec3f(0,1,1))),
              vec4f(hash3(i+vec3f(1,0,0)),hash3(i+vec3f(1,1,0)),hash3(i+vec3f(1,0,1)),hash3(i+1.)),t.x);
    let b=mix(a.xz,a.yw,t.y);
    return mix(b.x,b.y,t.z);
}
fn random4(n:u32)->vec4f {
    var v=vec4u(n,n^0x9e3779b9u,n*3u+7u,n+0x7f4a7c15u)*1664525u+1013904223u;
    v+=v.yzwx*v.wxyz; v^=v>>vec4u(16u); v+=v.yzwx*v.wxyz; v^=v>>vec4u(16u);
    return vec4f(v>>vec4u(8u))/16777216.;
}
// Moss grows as packed domes. x is the dome height, y how deep the crease is.
fn cushion(p:vec3f)->vec2f {
    let c=floor(p);
    var a=9.;
    var b=9.;
    for(var i=0;i<27;i++){
        let g=c+vec3f(f32(i%3),f32((i/3)%3),f32(i/9))-1.;
        let q=g+.5+.42*(vec3f(hash3(g),hash3(g+17.3),hash3(g+41.9))*2.-1.)-p;
        let d=dot(q,q);
        if(d<a){b=a;a=d;}else{b=min(b,d);}
    }
    return vec2f(sqrt(max(0.,1.-a*1.15)),smoothstep(.02,.42,sqrt(b)-sqrt(a)));
}
// A stone is an ellipsoid worn into broad facets with finer pitting.
fn stoneAt(i:u32,u:vec3f)->vec3f {
    let r=rock(i);
    let q=u+f32(i)*7.31;
    let wear=.34*(noise3(q*1.55)-.5)+.13*(noise3(q*3.7)-.5)+.035*(noise3(q*9.)-.5);
    return r.at+r.size*u*(1.+wear);
}
fn stoneNormal(i:u32,u:vec3f)->vec3f {
    let a=normalize(cross(u,select(vec3f(0,1,0),vec3f(1,0,0),abs(u.y)>.9)));
    let b=cross(u,a);
    let p=stoneAt(i,u);
    let n=normalize(cross(stoneAt(i,normalize(u+a*.03))-p,stoneAt(i,normalize(u+b*.03))-p));
    return n*sign(dot(n,u));
}
fn stoneMoss(p:vec3f,n:vec3f)->f32 {
    let broken=noise3(p*3.1+4.)*.62+noise3(p*9.5)*.38;
    let skirt=1.-smoothstep(.02,.24,p.y);
    return smoothstep(.40,.60,n.y*.40+broken*.66+skirt*.34-.055);
}
fn edgeOf(p:vec2f)->f32 {return max(abs(p.x),abs(p.y))-3.;}
fn seamOf(p:vec2f)->f32 {
    let t=.5-abs(fract(p*SLABS)-.5);
    return min(t.x,t.y)/SLABS;
}
fn footprint(p:vec2f)->f32 {
    var d=9.;
    for(var i=0u;i<ROCKS;i++){
        let r=rock(i);
        let q=(p-r.at.xz)/r.size.xz;
        d=min(d,(length(q)-1.)*min(r.size.x,r.size.z));
    }
    return d;
}
// Thickness from 0 to 1. Moss starts where water stays: under stones, along the
// lip, in the coping joint and then outward through the paving seams.
fn deckMoss(p:vec2f)->f32 {
    let e=edgeOf(p);
    let near=footprint(p);
    let wide=noise(p*.83+11.);
    let lumps=noise(p*5.3+3.)*.6+noise(p*13.)*.4;
    let skirt=exp(-max(near,0.)*4.6);
    let damp=clamp(skirt*1.1+smoothstep(.46,.74,wide),0.,1.);
    let lip=exp(-pow((e-.045)/.085,2.))*(.34+.9*damp);
    let joint=exp(-pow((e-.19)/.05,2.))*(.42+.7*damp);
    let seam=exp(-pow(seamOf(p)/.030,2.))*step(.19,e)*smoothstep(.10,.62,damp+.35*exp(-max(e,0.)*1.2));
    let bed=skirt*1.15+smoothstep(.60,.80,wide+.12*(lumps-.5))*.95*exp(-max(e-.5,0.)*.55);
    let grown=max(max(lip,joint),max(seam*.72,bed));
    let fade=(1.-smoothstep(SPAN-.9,SPAN-.1,max(abs(p.x),abs(p.y))))*smoothstep(-.075,-.02,e);
    return smoothstep(.30,.78,grown+(lumps-.5)*.62)*fade;
}
fn planted(p:vec2f)->vec2f {return p/(2.*SPAN)+.5;}

@group(0) @binding(12) var bedOut:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn plantBed(@builtin(global_invocation_id) id:vec3u){
    let p=((vec2f(id.xy)+.5)/f32(textureDimensions(bedOut).x)-.5)*2.*SPAN;
    let near=footprint(p);
    let m=deckMoss(p);
    let big=cushion(vec3f(p*5.6,.5));
    let small=cushion(vec3f(p*15.+.35*big.x,2.5));
    let dome=m*(.18+.66*big.x+.26*small.x);
    textureStore(bedOut,id.xy,vec4f(m,1.-.72*exp(-max(near,0.)*7.),dome,mix(.16,1.,big.y)*mix(.55,1.,small.y)));
}
@group(0) @binding(13) var bed:texture_2d<f32>;
@group(0) @binding(14) var shadeOut:texture_storage_2d<rgba16float,write>;
@group(0) @binding(15) var canopy:texture_2d<f32>;
fn rockShade(p:vec3f,own:u32)->f32 {
    var lit=1.;
    for(var i=0u;i<ROCKS;i++){
        if(i==own){continue;}
        let r=rock(i);
        let o=(p-r.at)/r.size;
        let d=f.sun.xyz/r.size;
        let b=max(0.,-dot(o,d)/dot(d,d));
        let soft=.05+.10*b;
        lit*=smoothstep(.97-soft,.97+soft,length(o+d*b));
    }
    return lit;
}
@compute @workgroup_size(8,8) fn castShade(@builtin(global_invocation_id) id:vec3u){
    let p=((vec2f(id.xy)+.5)/f32(textureDimensions(shadeOut).x)-.5)*2.*SPAN;
    textureStore(shadeOut,id.xy,vec4f(rockShade(vec3f(p.x,0.,p.y),99u),0.,0.,0.));
}
// Sunlight that reaches the deck or the water plane past the stones.
fn past(p:vec2f)->f32 {return textureSampleLevel(canopy,linear,planted(p),0.).r;}

struct Tuft {at:vec3f,height:f32,normal:vec3f,wet:f32,tint:f32,ao:f32,rock:u32,seed:u32}
struct Lit {body:vec3f,wet:f32,glow:vec3f,id:u32,size:vec2f,copy:u32,pad:u32}
struct Draw {vertices:u32,instances:atomic<u32>,first:u32,base:u32,start:u32,x:atomic<u32>,y:u32,z:u32,total:atomic<u32>}
@group(0) @binding(16) var<storage,read_write> tuftsOut:array<Tuft>;
@group(0) @binding(17) var<storage,read_write> draws:Draw;
@compute @workgroup_size(64) fn sow(@builtin(global_invocation_id) id:vec3u){
    let n=id.x+id.y*4096u;
    let r=random4(n+17u);
    var t:Tuft;
    t.seed=n;
    if(n<DECK){
        let side=f32(LANES);
        let cell=vec2f(f32(n%LANES),f32(n/LANES));
        let p=((cell+.5+(r.xy-.5)*.96)/side-.5)*2.*SPAN;
        if(edgeOf(p)< -.075){return;}
        let c=textureSampleLevel(bed,linear,planted(p),0.);
        if(c.r<.08+.34*r.z || footprint(p)< -.10){return;}
        let h=.011;
        let g=vec2f(textureSampleLevel(bed,linear,planted(p+vec2f(h,0)),0.).b-textureSampleLevel(bed,linear,planted(p-vec2f(h,0)),0.).b,
                    textureSampleLevel(bed,linear,planted(p+vec2f(0,h)),0.).b-textureSampleLevel(bed,linear,planted(p-vec2f(0,h)),0.).b)/(2.*h);
        t.normal=normalize(vec3f(-g.x*.075,1.,-g.y*.075));
        t.at=vec3f(p.x,c.b*.062+stoneField(p,0.).x,p.y);
        t.height=.013+.013*c.r;
        t.ao=c.a*c.g*mix(.5,1.,smoothstep(.1,.6,c.r));
        t.wet=1.-smoothstep(-.02,.20,edgeOf(p));
        t.rock=99u;
    }else{
        let m=n-DECK;
        let i=m%ROCKS;
        let s=rock(i).size;
        if(r.w>min(1.,(s.x*s.y+s.y*s.z+s.z*s.x)/1.0)){return;}
        let y=1.-1.35*r.x;
        let a=6.2831853*r.y;
        let u=vec3f(sqrt(max(0.,1.-y*y))*cos(a),y,sqrt(max(0.,1.-y*y))*sin(a));
        t.at=stoneAt(i,u);
        if(t.at.y<.004){return;}
        t.normal=stoneNormal(i,u);
        let c=stoneMoss(t.at,t.normal);
        if(c<.30+.45*r.z){return;}
        t.height=.006+.018*c;
        let big=cushion(t.at*7.);
        let small=cushion(t.at*18.);
        let crevice=noise3((u+f32(i)*7.31)*3.7);
        t.at+=t.normal*c*(.030*big.x+.010*small.x);
        t.ao=mix(.14,1.,big.y)*mix(.55,1.,small.y)*mix(.5,1.,smoothstep(.25,.62,crevice))*mix(.45,1.,smoothstep(0.,.18,t.at.y))*mix(.75,1.,c);
        t.wet=(1.-smoothstep(.03,.26,t.at.y))*(1.-smoothstep(.05,.45,edgeOf(t.at.xz)));
        t.rock=i;
    }
    t.tint=clamp(noise3(t.at*2.9+9.)*.70+noise3(t.at*13.)*.30+(r.w-.5)*.22,0.,1.);
    let slot=atomicAdd(&draws.total,1u);
    if(slot>=arrayLength(&tuftsOut)){return;}
    tuftsOut[slot]=t;
    if(slot%64u==0u){atomicAdd(&draws.x,1u);}
}

@group(0) @binding(18) var<storage,read> tufts:array<Tuft>;
@group(0) @binding(19) var<storage,read_write> litOut:array<Lit>;
struct Count {total:u32}
@group(0) @binding(20) var<uniform> sown:Count;
fn pigment(tint:f32,wet:f32)->vec3f {
    var c=mix(vec3f(.018,.066,.009),vec3f(.135,.285,.026),smoothstep(.25,.78,tint));
    c=mix(c,vec3f(.31,.37,.035),smoothstep(.62,.88,tint)*.6);
    return c*mix(vec3f(1),vec3f(.58,.74,.66),wet);
}
// Sun thrown back up by the surface, shaped by the live folds of a shallow
// caustic layer. The mirrored ray lands where the flat surface would send it.
fn shimmer(p:vec3f,n:vec3f)->vec3f {
    let s=p.xz+f.sun.xz/f.sun.y*max(p.y,0.);
    let e=edgeOf(s);
    let reach=(1.-smoothstep(-.05,.16,e))*smoothstep(-.35,.5,dot(n,normalize(vec3f(-f.sun.x,-f.sun.y,-f.sun.z)))+.55);
    if(reach<=0.){return vec3f(0);}
    var flux=vec3f(1);
    if(f.water.w>.5){flux=textureSampleLevel(light,periodic,s/6.+.5,1,0.).rgb;}
    return flux*past(s)*reach*vec3f(.19,.25,.24);
}
@compute @workgroup_size(64) fn tend(@builtin(global_invocation_id) id:vec3u){
    if(id.x>=min(sown.total,arrayLength(&tufts))){return;}
    let t=tufts[id.x];
    let d=t.at-f.eye.xyz;
    let z=dot(d,f.forward.xyz);
    let x=abs(dot(d,f.right.xyz))-.08;
    let y=abs(dot(d,f.up.xyz))-.08;
    if(z<-.05 || x>f.eye.w*f.right.w/f.up.w*(z+.1) || y>f.eye.w*(z+.1)){return;}
    // Distant tufts thin out and widen. Close ones are drawn up to three times
    // with new blades, so density follows pixels instead of metres.
    let pixel=z*f.eye.w*2./f.up.w;
    let mob=f.mobile.x>.5;
    let keep=select(clamp(.0034/pixel,.20,1.),clamp(.0009/pixel,.08,.25),mob);
    let rank=fract(f32(t.seed)*.61803399);
    if(rank>keep){return;}
    let v=normalize(d);
    let facing=-dot(t.normal,v);
    if(t.rock<ROCKS && facing<-.42){return;}
    let sunlit=rockShade(t.at+t.normal*.03,t.rock);
    let ndl=dot(t.normal,f.sun.xyz);
    let wrap=clamp((ndl+.28)/1.28,0.,1.);
    let color=pigment(t.tint,t.wet);
    let rim=pow(1.-clamp(facing,0.,1.),3.);
    let toward=max(0.,dot(v,f.sun.xyz));
    let warm=vec3f(1.46,1.35,1.17);
    let fill=vec3f(.20,.27,.31)*(.45+.55*t.normal.y)*t.ao;
    var out:Lit;
    out.body=color*(warm*wrap*wrap*sunlit*mix(.16,1.,t.ao)*1.75+fill+shimmer(t.at,t.normal)*1.7);
    // Light entering the far side of a leaf leaves it yellower and brighter.
    let through=(.14+1.5*toward*toward)*smoothstep(-.60,.20,ndl)*sunlit;
    out.glow=(color*vec3f(1.35,1.60,.50)+vec3f(.034,.072,.003))*
        (through*1.8*mix(.15,1.,t.ao)+rim*(.28+1.9*sunlit*(.35+toward))*t.ao);
    out.wet=t.wet*sunlit;
    out.id=id.x;
    let settle=smoothstep(0.,.12,keep-rank);
    out.size=vec2f(mix(.35,1.,select(settle,1.,keep>=1.)),1./sqrt(keep));
    let copies=select(clamp(u32(ceil(.0029/pixel)),1u,3u),1u,mob);
    for(var i=0u;i<copies;i++){
        let slot=atomicAdd(&draws.instances,1u);
        if(slot>=arrayLength(&litOut)){return;}
        out.copy=i;
        litOut[slot]=out;
    }
}

fn clip(p:vec3f)->vec4f {
    let d=p-f.eye.xyz;
    return vec4f(dot(d,f.right.xyz)*f.up.w/(f.right.w*f.eye.w),dot(d,f.up.xyz)/f.eye.w,.02,dot(d,f.forward.xyz));
}
fn display(rgb:vec3f)->vec4f {return vec4f(pow(1.-exp(-max(rgb,vec3f(0))*1.39),vec3f(.494)),1.);}

@group(0) @binding(21) var<storage,read> lit:array<Lit>;
struct Blade {
    @builtin(position) pos:vec4f,
    @location(0) @interpolate(perspective,centroid) body:vec3f,
    @location(1) @interpolate(perspective,centroid) glow:vec3f,
    @location(2) @interpolate(perspective,centroid) local:vec3f,
}
@vertex fn grow(@builtin(vertex_index) id:u32,@builtin(instance_index) inst:u32)->Blade {
    let l=lit[inst];
    let t=tufts[l.id];
    let b=id/5u;
    let k=id%5u;
    let key=(t.seed*3u+l.copy)*SHOOTS+b;
    let r=random4(key+911u);
    let q=random4(key+50021u);
    let side=f32(k&1u)*2.-1.;
    let h=array<f32,3>(0.,.55,1.)[k/2u];
    let a=normalize(cross(t.normal,select(vec3f(0,1,0),vec3f(1,0,0),abs(t.normal.y)>.9)));
    let c=cross(t.normal,a);
    let turn=6.2831853*(r.x+f32(b)/f32(SHOOTS));
    let out=a*cos(turn)+c*sin(turn);
    // One tuft in nine raises a thin spore stalk above the cushion.
    let stalk=b==0u && l.copy==0u && q.w>.955 && t.tint>.5 && t.wet<.4;
    let lean=select(.30+1.05*r.y,.12,stalk);
    let size=t.height*l.size.x*select(.60+.75*r.z,2.5+.9*r.z,stalk);
    let dir=normalize(t.normal+out*lean);
    let droop=vec3f(0,-1,0)*h*h*size*.20*(1.+t.wet);
    let root=t.at+out*.0105*sqrt(r.w)*l.size.y-t.normal*.004;
    var p=root+dir*size*h+droop;
    let eye=p-f.eye.xyz;
    let far=dot(eye,f.forward.xyz);
    let across=normalize(cross(dir,eye)+1e-5);
    let pixel=far*f.eye.w*2./f.up.w;
    let width=max(select(.00065+.00060*q.x,.0005,stalk)*l.size.y,pixel*select(.48,.30,stalk));
    p+=across*side*width*array<f32,3>(.85,1.,select(.10,1.5,stalk))[k/2u];
    p.y=max(p.y,.002);
    let value=.66+.62*q.y;
    var body=l.body*value;
    var glow=l.glow*(.7+.6*q.z);
    if(stalk){
        body*=mix(vec3f(2.2,.62,.8),vec3f(2.8,1.05,.9),h);
        glow*=vec3f(1.3,.5,.6);
    }
    // Wet leaves flash one at a time as the sun lines up with each face.
    let half=normalize(f.sun.xyz-normalize(eye));
    let face=normalize(t.normal+out*(.2+.9*q.w)+c*(q.x-.5)*.5);
    let flash=l.wet*(pow(max(0.,dot(face,half)),70.)*1.35+.006);
    return Blade(clip(p),body,glow,vec3f(side,h,flash));
}
@fragment fn leaf(v:Blade)->@location(0) vec4f {
    let h=clamp(v.local.y,0.,1.);
    let s=clamp(abs(v.local.x),0.,1.);
    let depth=.16+.84*h*(1.3-.3*h);
    let body=v.body*depth*(1.-.26*s*s);
    let glow=v.glow*h*h*(1.-.35*s);
    return display(body+glow+vec3f(.82,1.05,.84)*v.local.z*h*(1.-s*s));
}

fn stoneColor(p:vec3f,n:vec3f,v:vec3f,ao:f32,sunlit:f32,detail:f32)->vec3f {
    let mob=f.mobile.x>.5;
    let grain=select(noise3(p*11.)*.40+noise3(p*43.)*.30*detail+noise3(p*170.)*.30*detail, noise3(p*11.)*.65+.2, mob);
    let fleck=select(noise3(p*260.+5.), .5, mob);
    var base=mix(vec3f(.155,.165,.158),vec3f(.345,.335,.300),grain);
    base*=1.+detail*(smoothstep(.74,.86,fleck)*.55-smoothstep(.72,.90,1.-fleck)*.50);
    let crack=select(abs(noise3(p*vec3f(2.7,4.1,2.7)+17.+.10*noise3(p*14.))-.5), .1, mob);
    base*=mix(.50,1.,smoothstep(.004,.045,crack));
    let lichen=select(smoothstep(.60,.68,noise3(p*6.+31.)*.72+noise3(p*38.)*.28), 0., mob);
    base=mix(base,vec3f(.40,.44,.335)*(.75+.5*grain),lichen*.62*detail);
    let wet=(1.-smoothstep(.02,.22,p.y+.07*(noise3(p*8.)-.5)))*(1.-smoothstep(.1,.5,edgeOf(p.xz)));
    base*=1.-.55*wet;
    let moss=stoneMoss(p,n);
    base=mix(base,pigment(.30,wet)*.55,moss);
    let ndl=max(0.,dot(n,f.sun.xyz));
    let gloss=(.05+.9*wet)*(1.-moss)*pow(max(0.,dot(n,normalize(f.sun.xyz-v))),mix(18.,90.,wet));
    let fres=wet*(1.-moss)*.34*pow(1.-max(0.,-dot(n,v)),4.);
    return (base*ndl+gloss)*sunlit*vec3f(1.46,1.35,1.17)+
        base*(vec3f(.19,.25,.29)*(.5+.5*n.y)*ao+shimmer(p,n)*1.8)+vec3f(.55,.75,.82)*fres*ao;
}
struct Stone {@builtin(position) pos:vec4f,@location(0) p:vec3f,@location(1) u:vec3f,@location(2) @interpolate(flat) i:u32}
const RINGS=40u;
const SIDES=72u;
@vertex fn carve(@builtin(vertex_index) id:u32,@builtin(instance_index) i:u32)->Stone {
    let corner=array<vec2u,6>(vec2u(0,0),vec2u(1,0),vec2u(0,1),vec2u(0,1),vec2u(1,0),vec2u(1,1))[id%6u];
    let rings=select(RINGS,10u,f.mobile.x>.5);
    let sides=select(SIDES,18u,f.mobile.x>.5);
    let q=vec2u((id/6u)%sides,(id/6u)/sides)+corner;
    let a=6.2831853*f32(q.x%sides)/f32(sides);
    let b=3.14159265*f32(q.y)/f32(rings)*.78;
    let u=vec3f(sin(b)*cos(a),cos(b),sin(b)*sin(a));
    let p=stoneAt(i,u);
    return Stone(clip(p),p,u,i);
}
@fragment fn chisel(s:Stone)->@location(0) vec4f {
    if(s.p.y<0.){discard;}
    let mob=f.mobile.x>.5;
    let g=select(vec3f(noise3(s.p*34.),noise3(s.p*34.+31.),noise3(s.p*34.+77.))*.6+
        vec3f(noise3(s.p*115.),noise3(s.p*115.+31.),noise3(s.p*115.+77.))*.4-.5, vec3f(0.), mob);
    let n=normalize(stoneNormal(s.i,normalize(s.u))+.62*g);
    let crevice=select(noise3((normalize(s.u)+f32(s.i)*7.31)*3.7), .45, mob);
    let ao=mix(.45,1.,smoothstep(.25,.6,crevice))*mix(.35,1.,smoothstep(0.,.22,s.p.y));
    return display(stoneColor(s.p,n,normalize(s.p-f.eye.xyz),ao,select(rockShade(s.p,s.i),1.,mob),select(1.,0.,mob)));
}

// Rays that leave the water see the stones and the mossy lip before the sky.
fn beyond(o:vec3f,v:vec3f)->vec3f {
    if(f.mobile.x>.5){return sky(v);}
    let wall=(sign(v.xz)*3.02-o.xz)/v.xz;
    let out=min(wall.x,wall.y);
    let at=o+v*out;
    let lip=textureSampleLevel(bed,linear,planted(at.xz),0.).r;
    if(lip>.05 && at.y<lip*.085){
        let lift=clamp(at.y/max(.01,lip*.085),0.,1.);
        return pigment(.52,.5)*(.18+1.25*lift*lift*(.35+.65*past(at.xz)));
    }
    var t=100.;
    var hit=99u;
    for(var i=0u;i<ROCKS;i++){
        let r=rock(i);
        let q=(o-r.at)/r.size;
        let d=v/r.size;
        let a=dot(d,d);
        let b=dot(q,d);
        let det=b*b-a*(dot(q,q)-1.);
        if(det>0.){
            let s=(-b-sqrt(det))/a;
            if(s>0. && s<t){t=s;hit=i;}
        }
    }
    if(hit==99u){return sky(v);}
    let r=rock(hit);
    let p=o+v*t;
    let n=normalize((p-r.at)/(r.size*r.size));
    let moss=stoneMoss(p,n);
    let stone=stoneColor(p,n,v,mix(.35,1.,smoothstep(0.,.22,p.y)),1.,0.);
    let tint=noise3(p*4.6+9.)*.66+noise3(p*38.)*.34;
    let soft=pigment(tint,.2)*(vec3f(1.5,1.4,1.2)*pow(clamp((dot(n,f.sun.xyz)+.28)/1.28,0.,1.),2.)+vec3f(.16,.23,.24));
    return mix(stone,soft,moss);
}
// Metres. Height, two surface slopes and mineral colour share one filtered tap.
const SLABS=1.43;
const STONE_TOP=.012;
const TEXEL=1./(512.*SLABS);
@group(0) @binding(22) var stoneOut:texture_storage_2d<rgba16float,write>;
@group(0) @binding(23) var stoneIn:texture_2d<f32>;
@group(0) @binding(24) var relief:texture_2d<f32>;
@group(0) @binding(25) var stoneFilter:sampler;

@compute @workgroup_size(8,8) fn cutStone(@builtin(global_invocation_id) id:vec3u){
    let p=(vec2f(id.xy)+.5)*TEXEL;
    let grain=noise(p*353.);
    let grit=noise(p*153.+27.);
    let vein=noise(p*vec2f(37.,61.)+noise(p*14.)*2.);
    let flake=noise(p*18.+vein*.35);
    let pit=smoothstep(.67,.91,.55*grit+.45*grain);
    let chip=smoothstep(.53,.85,.55*vein+.45*grit);
    let d=seamOf(p)-.005-.008*chip*chip-.0015*(grain-.5);
    let lip=sqrt(max(0.,1.-pow(clamp(1.-d/.010,0.,1.),2.)));
    let face=.009+.002*(flake-.5)+.0018*(vein-.5)+.001*(grit-.5)+.0006*(grain-.5)-.002*pit;
    let h=mix(.0006*grain,face,lip);
    let mineral=.67+.20*flake+.22*vein+.17*grit+.18*grain-.33*pit;
    textureStore(stoneOut,id.xy,vec4f(h,0,0,mineral));
}
fn cutHeight(i:vec2i)->f32{return textureLoad(stoneIn,i&vec2i(1023),0).x;}
@compute @workgroup_size(8,8) fn finishStone(@builtin(global_invocation_id) id:vec3u){
    let i=vec2i(id.xy);
    let s=textureLoad(stoneIn,i,0);
    let x=vec2i(1,0);
    let slope=vec2f(cutHeight(i+x)-cutHeight(i-x),cutHeight(i+x.yx)-cutHeight(i-x.yx))/(2.*TEXEL);
    textureStore(stoneOut,i,vec4f(s.x,slope,s.w));
}
@compute @workgroup_size(8,8) fn reduceStone(@builtin(global_invocation_id) id:vec3u){
    if(any(id.xy>=textureDimensions(stoneOut))){return;}
    let i=vec2i(id.xy)*2;
    textureStore(stoneOut,id.xy,.25*(textureLoad(stoneIn,i,0)+textureLoad(stoneIn,i+vec2i(1,0),0)
        +textureLoad(stoneIn,i+vec2i(0,1),0)+textureLoad(stoneIn,i+1,0)));
}

fn stoneField(p:vec2f,lod:f32)->vec4f {
    let e=edgeOf(p);
    if(e<0.){return vec4f(0);}
    var s=textureSampleLevel(relief,stoneFilter,p*(SLABS*.5),lod);
    // Round the water-facing edge and cut the continuous coping joint.
    let d=min(e,abs(e-.19)-.005);
    if(d<.009){
        let u=clamp(d/.009,0.,1.);
        let lip=u*(2.-u);
        let axis=select(vec2f(0,1),vec2f(1,0),abs(p.x)>abs(p.y))*sign(p);
        let dir=select(sign(e-.19),1.,e<.09);
        let g=s.yz*lip+axis*(dir*s.x*2.*(1.-u)/.009)*step(0.,d);
        s=vec4f(s.x*lip,g,s.w);
    }
    return s;
}

// Start at the upper envelope, stop at the first crossing, then interpolate
// between the two bracketing samples. A miss through the rim reveals water.
fn deckHit(base:vec2f,v:vec3f,dist:f32)->vec3f {
    let slope=v.xz/(-v.y);
    let pixel=dist*(2.*f.eye.w/f.up.w);
    let lod=max(0.,log2(pixel/(TEXEL*sqrt(-v.y))));
    if(f.mobile.x>.5){return vec3f(base.x,select(-1.,lod,edgeOf(base)>=0.),base.y);}
    let weight=(1.-smoothstep(.005,.014,pixel))*(1.-smoothstep(3.,4.,lod));
    if(weight<=0.){return vec3f(base.x,select(-1.,lod,edgeOf(base)>=0.),base.y);}
    // On flat interiors the entire ray footprint misses both lips. Correct
    // the mean surface once, reserving the full march for potential occluders.
    let reach=STONE_TOP*length(slope)*weight+.024;
    let edge=edgeOf(base);
    if(min(min(edge,abs(edge-.19)),seamOf(base))>reach){
        let h=textureSampleLevel(relief,stoneFilter,(base-slope*(.009*weight))*(SLABS*.5),lod).x;
        let at=base-slope*(h*weight);
        return vec3f(at.x,lod,at.y);
    }
    let steps=ceil(mix(13.,5.,-v.y));
    let dy=STONE_TOP/steps;
    var prev=STONE_TOP;
    for(var i=1.;i<=steps;i+=1.){
        let y=dy*(steps-i);
        let q=base-slope*y*weight;
        let gap=y-stoneField(q,lod).x;
        if(gap<=0. && edgeOf(q)>=0.){
            let h=y+dy*clamp(-gap/max(.000001,prev-gap),0.,1.);
            let at=base-slope*h*weight;
            if(edgeOf(at)<0.){return vec3f(q.x,lod,q.y);}
            return vec3f(at.x,lod,at.y);
        }
        prev=gap;
    }
    return vec3f(base.x,select(-1.,lod,edgeOf(base)>=0.),base.y);
}
fn stoneSun(p:vec2f,h:f32,lod:f32)->f32 {
    if(f.mobile.x>.5 || lod>=3.5 || h+.002*f.sun.y+.00045>=STONE_TOP){return 1.;}
    var vis=1.;
    for(var i=1.;i<=6.;i+=1.){
        let t=.002*i*i;
        let y=h+.00045+t*f.sun.y;
        if(y>=STONE_TOP){break;}
        let blocker=stoneField(p+t*f.sun.xz,lod).x;
        vis=min(vis,1.-smoothstep(0.,.0007+.045*t,blocker-y));
    }
    return mix(vis,1.,smoothstep(2.5,3.5,lod));
}
fn paving(deck:vec3f,v:vec3f)->vec3f {
    let p=deck.xz;
    let lod=deck.y;
    let e=edgeOf(p);
    // At a grazing horizon even the slab grid is subpixel.
    if(lod>=9.){return vec3f(.56,.51,.43)*(.34+.87*f.sun.y);}
    let s=stoneField(p,lod);
    let face=smoothstep(.0004,.008,s.x);
    let variation=mix(hash(floor(p*SLABS)),.5,smoothstep(4.,8.,lod));
    let limestone=mix(vec3f(.49,.46,.40),vec3f(.65,.59,.48),variation);
    let tint=mix(limestone,vec3f(.69,.65,.55),1.-step(.19,e));
    let mottling=.30*(noise(p*2.)-.5)+.13*(noise(p*8.)-.5);
    let stone=tint*s.w*(1.+mottling*(1.-smoothstep(4.,8.,lod)));
    var b=vec4f(0,1,0,1);
    var wet=0.;
    var light=1.;
    if(e<SPAN-3.){
        b=textureSampleLevel(bed,linear,planted(p),0.);
        let near=clamp((1.-b.g)/.72,0.,1.);
        let soak=clamp(.16+exp(-max(e-.02,0.)*1.7)*(.38+.55*noise(p*2.9))+smoothstep(.0,.22,b.r)*.6+near*.7+smoothstep(.40,.70,noise(p*.83+11.))*.40,0.,1.);
        let seamed=exp(-seamOf(p)*22.)*.22;
        wet=smoothstep(.20,.86,soak+seamed+.34*(noise(p*9.)-.5)+.14*(noise(p*27.)-.5))*(1.-smoothstep(SPAN-1.4,SPAN,e+3.));
        light=past(p);
    }
    let n=normalize(vec3f(-s.y,1.,-s.z));
    let half=normalize(f.sun.xyz-v);
    let nl=max(0.,dot(n,f.sun.xyz));
    let nv=max(.001,-dot(n,v));
    let nh=clamp(dot(n,half),0.,1.);
    let rough=clamp(.81-.54*wet+.35*(1.-s.w)+.15*(1.-face)+.035*lod,.25,.93);
    let a2=pow(rough,4.);
    let den=1.+nh*nh*(a2-1.);
    let D=a2/(3.14159*den*den);
    let V=.5/max(.001,nl*sqrt(a2+(1.-a2)*nv*nv)+nv*sqrt(a2+(1.-a2)*nl*nl));
    let F=.035+.965*pow(1.-clamp(dot(half,-v),0.,1.),5.);
    let albedo=stone*mix(.37,1.,face)*mix(vec3f(1),vec3f(.39,.43,.42),wet);
    let cavity=mix(.48,1.,face);
    let skyFill=vec3f(.30,.36,.42)*albedo*cavity+wet*vec3f(.23,.32,.39)*pow(1.-min(nv,1.),4.)*face;
    let direct=(albedo*(1.-F)+vec3f(D*V*F))*nl*vec3f(.94,.87,.76);
    let c=skyFill+direct*light*stoneSun(p,s.x,lod);
    let humus=pigment(.34,.3)*.55*b.a*mix(vec3f(.30,.36,.42),vec3f(1),light);
    return mix(c,humus,smoothstep(.12,.42,b.r))*b.g;
}
