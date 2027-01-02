// Track space follows a cubic spline. Each metre stores centre and bank basis.
struct View {
    size: vec2f, time: f32, world: u32,
    eye: vec3f, distance: f32,
    right: vec3f, lean: f32,
    up: vec3f, boost: f32,
    front: vec3f, focal: f32,
    gate: vec3f, gi: f32,
    ship: vec3f, entry: f32,
    course: array<vec4f, 512>,
    previousEye:vec4f, previousRight:vec4f, previousUp:vec4f, previousFront:vec4f,
    previousPickup:vec4f, lens:vec4f,
    rivals:array<vec4f,5>, bank:array<vec4f,6>, motion: vec4f,
    ghost: vec4f,
    dusk:f32, gold:f32, night:f32, lamps:f32,
    pickup:vec4f, power:vec4f
}
@group(0) @binding(0) var<uniform> u: View;
// Invocation-local state. A negative stored depth names a destination hit.
var<private> world:u32;
var<private> distanceZ:f32;
var<private> baseIndex:u32;
var<private> eye:vec3f;
fn selectView(remote:bool) {
    world=select(u.world,(u.world+1)%5,remote);
    distanceZ=select(u.distance,u.entry,remote);
    baseIndex=select(0u,256u,remote);
    eye=u.eye;
    if(remote && u.gate.z>11.72){
        eye=mix(eye,vec3f(0,3.48,0),smoothstep(11.72,32.,u.gate.z));
    }
}
// The forward spline ends at z=191. Leave room for normal samples.
const FAR = 188.;
// Grazing rays can spend hundreds of tiny steps over a crest. Most exit early.
const PRIMARY_STEPS = 1536;
fn ray(pixel: vec2f) -> vec3f {
    let uv = (pixel-.5*u.size)/u.size.y;
    return normalize(u.front*u.focal + u.right*uv.x - u.up*uv.y);
}
fn local(p: vec3f) -> vec3f {
    let z = clamp(p.z + 64.,0.,254.99);
    let i = baseIndex + u32(z);
    let c = mix(u.course[i],u.course[i+1],fract(z));
    let d = p.xy-c.xy;
    return vec3f(dot(d,c.zw)/1.33,dot(d,vec2f(-c.w,c.z)),p.z+distanceZ);
}
fn hash(p:vec2f)->f32 {
    var a=fract(p.xyx*vec3f(.1031,.103,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
}
fn noise(p:vec2f)->f32 {
    let i=floor(p); let a=fract(p); let s=a*a*(3.-2.*a);
    return mix(mix(hash(i),hash(i+vec2f(1,0)),s.x),
               mix(hash(i+vec2f(0,1)),hash(i+1.),s.x),s.y);
}
fn rep(x:f32,s:f32)->f32 {return abs(x-s*round(x/s));}
fn smin(a:f32,b:f32,k:f32)->f32 {
    let h=max(k-abs(a-b),0.);
    return min(a,b)-.25*h*h/k;
}
// Suspended paper lamps, with a second row on the low parapet.
fn lampSpace(q:vec3f)->vec3f {
    let high=q.y>2.8;
    return vec3f(abs(q.x)-select(5.74,4.34,high),q.y-select(1.29,5.45,high),
                 rep(q.z,select(12.,24.,high)));
}
fn env(q:vec3f)->f32 {
    let x=abs(q.x); let y=q.y; let z=rep(q.z,24.);
    // Inside the clear racing corridor the deck (or grotto water) wins.
    // Skip every prop and terrain evaluation during long grazing approaches.
    if(x<3. && y>=0. && y<1.5){return y-select(0.,.018,world==1);}
    let deck=max(x-6.,abs(y+.36)-.36);
    let height=select(.26,.047,world==1);
    let rail=max(abs(x-5.86)-.15,abs(y-height)-height)-.045;
    var d=min(deck,rail);
    if(world==0){
        // No torii or cliff reaches above the 27-unit ridge envelope.
        if(y>28.){return y-27.;}
        // The widest torii spans ±.69 along the course. Even the
        // intermediate lanterns fit inside that slab every 12 metres.
        // Skip straight to the closest possible slab or terrain boundary.
        let terrainBound=min(10.+.12*y-x,y+4.);
        let propBound=rep(q.z,12.)-.69;
        if(d<=min(propBound,terrainBound)){return d;}
        if(x<=4.&&y>=0.&&y<=1.){return d;}
        // Lacquered torii with swept cap, lintel, inset feet and central tablet.
        let a=x-.042*y;
        let col=length(vec2f(a-6.95,z));
        let post=max(col-.46,y-9.04);
        let cap=max(max(abs(y-8.37-.014*x*x)-.34,z-.53),x-10.7);
        let bar=max(max(abs(y-6.76)-.23,z-.26),x-8.8);
        let plate=max(max(x-.57,z-.22),abs(y-7.58)-.78);
        d=min(d,min(min(post,max(col-.64,y-1.05)),min(cap,min(bar,plate))));
        let l=lampSpace(q);
        let radius=length(l.xz);
        let lamp=max(radius-.31+.59*l.y*l.y,abs(l.y)-.48);
        let collar=max(radius-.19,abs(l.y)-.56);
        let stem=max(radius-.037,abs(l.y-select(-.54,.54,q.y>2.8))-.59);
        d=min(d,min(lamp,min(collar,stem)));
        let crown=max(max(abs(y-8.84-.014*x*x)-.17,z-.69),x-10.93);
        d=min(d,crown);
        if(d<=terrainBound){return d;}
        // Faceted, sloping outcrops in front of a higher, broken ridgeline.
        let j=floor(q.z/5.+.5);
        let h=fract(j*.618+sign(q.x)*.27);
        let face=11.+3.7*h+.12*y-x+.72*sin(.9*y+.42*q.z);
        let cliff=max(face+.18*smoothstep(2.24,2.5,rep(q.z,5.)),y-8.-17.*h);
        // Bound steps near cell boundaries where the neighbouring cliff may be taller.
        let cellBound=max(2.5-rep(q.z,5.),max(10.+.12*y-x,y-25.));
        // Bound the steep skyline separately from the vertical cliff face.
        let crest=y-18.-6.*sin(.25*q.z);
        let ridge=max(19.-x+.28*y,max(y-27.,max(.51*(crest-3.),.16*(crest-3.*sin(1.7*q.z)))));
        d=min(d,min(min(cliff,max(.13,cellBound)),min(ridge,y+4.)));
    }else if(world==1){
        let v=vec2f(x,y-3.);
        let strata=.21*sin(y*3.2+q.z*.91)+.17*sin(q.z*2.5+x*2.+y);
        let cave=10.9+1.42*sin(q.z*.35+v.y*.34)+.83*sin(x*.84+q.z*.54)-length(v)+strata;
        let cut=length(vec2f(x-1.,z)) - 5.1;
        let shell=-smin(-cave, cut,1.8);
        let fang=length(vec2f(x-8.75,z-6.)) - 1.06 - min(3.,.032*(y-3.)*(y-3.));
        d=min(d,min(y-.018,smin(shell,fang+strata,2.7)));
    }else if(world==2){
        let arch=length(vec2f(x,max(y-4.2,0.)))-7.45;
        let rib=max(abs(arch)-.54,z-.78);
        let lip=max(abs(arch+.37)-.12,z-1.05);
        let span=length(vec2f(12.-z,max(y-4.,0.)))-9.45;
        let wall=max(abs(x-9.)-1.16,max(-span,y-16.));
        let roof=max(abs(y-15.)-.76,8.9-length(vec2f(x,z-11.)));
        let band=max(abs(x-8.)-.65,abs(y-12.85)-.52);
        let pier=max(abs(x-8.45)-1.74,z-1.54);
        d=min(d,min(min(rib,lip),min(smin(pier,wall,.65),min(roof,band))));
        d=min(d,min(y+3.,max(25.-x,y-20.)));
    }else if(world==3){
        // Wind-carved strata sweep across the slot above the racing line.
        let h=smoothstep(3.,17.,y);
        let twist=sin(.28*q.z+.29*y)+.54*sin(.58*y-.34*q.z);
        let cut=abs(q.x-2.7*h*twist);
        // A worn rib every 12 units gives the smooth walls a passing beat.
        let fold=1.46*sin(.53*y+.24*q.z+sign(q.x)*1.62)+.58*sin(.86*y-.47*q.z)
            -.42*(1.-smoothstep(.2,1.5,rep(q.z,12.)));
        let face=9.-5.7*h+fold-cut;
        let crest=20.+3.2*sin(.24*q.z+sign(q.x));
        d=min(d,min(y+.35,max(.59*face,y-crest)));
    }else{
        // Pointed portals eroded from a shelf, beyond banks of broken seracs.
        let pitch=rep(q.z,24.);
        let fray=.21*sin(1.42*y+.6*q.z)+.12*sin(1.8*q.z+q.x);
        let vault=length(vec2f(x+4.,max(y-4.,0.)*.76))-12.5;
        let ice=-smin(1.14-abs(vault),2.43-pitch,.48)+fray;
        let drift=sin(q.z*.31+sign(q.x)*1.6);
        let bank=max(9.2+1.58*drift+.19*y-x+fray,y-5.-3.*drift);
        let notch=rep(q.z+sign(q.x)*4.+.18*y,12.);
        let edge=14.+.23*y-x+1.88*drift+.44*fray;
        // A full vertical step can jump through a peak. Bound the slow
        // envelope and its shorter ripples by their respective slopes.
        let crest=y-17.-4.7*drift+.4*notch;
        let peak=max(.48*(crest-1.65),.27*(crest-1.65*sin(q.z*.95)));
        let spire=max(max(edge,notch+.14*y-4.31+.4*fray),peak);
        d=min(d,min(y+.06,min(ice,smin(bank,spire,1.3))));
    }
    return d;
}
fn field(p:vec3f)->f32 {return env(local(p));}
fn march(o:vec3f,v:vec3f,limit:f32,steps:i32)->f32 {
    var t=.018;
    for(var i=0;i<steps;i++){
        let p=o+t*v;
        let h=field(p);
        if(h<.002+.00065*t){return t;}
        t+=h*.82;
        if(t>limit){break;}
    }
    return FAR;
}
fn normal(p:vec3f,t:f32)->vec3f {
    let e=vec2f(1,-1)*(.003+.00032*t);
    let g=e.xyy*field(p+e.xyy)+e.yyx*field(p+e.yyx)+
          e.yxy*field(p+e.yxy)+e.xxx*field(p+e.xxx);
    return g*inverseSqrt(max(1e-15,dot(g,g)));
}
// Each opening faces a different direction. Keep the projected light
// above the roof plane, then hand the key to cool skylight at dusk.
fn sun()->vec3f {
    let t=u.dusk;
    var d=vec3f(.24-1.06*t,1.38-1.53*t,.32+.61*t);
    if(world==1){d=vec3f(.12-.59*t,1.-.43*t,.08+.48*t);}
    if(world==2){d=vec3f(.56+.36*t,1.2-1.27*t,-.28+1.1*t);}
    if(world==3){d=vec3f(.08-.61*t,1.-.46*t,.19+.59*t);}
    if(world==4){d.x=.19+.6*t;}
    d.y+=.62*u.night;
    return normalize(d);
}
fn daylight()->vec3f {
    return vec3f(1.,.97,.92)+u.gold*vec3f(.82,-.97,-1.52)
        -u.night*vec3f(.94,.845,.64);
}
fn solar()->vec3f {
    let power=array<f32,5>(2.32,3.67,3.85,4.8,1.78)[world];
    return daylight()*power;
}
fn skylight()->vec3f {
    return vec3f(.93,1.,1.08)+u.gold*vec3f(.6,-.45,-.73)
        -u.night*vec3f(.84,.8,.66);
}
fn aurora(v:vec3f)->vec3f {
    let x=atan2(v.x,v.z);
    let a=3.8*x+u.time*.19;
    let h=v.y-.34-.134*sin(a)-.078*sin(2.35*a+.54*sin(a));
    let strands=.47+.53*noise(vec2f(93.*x+u.time*.71,v.y*2.));
    let green=exp(-abs(h)*select(34.,5.,h>0.));
    let violet=exp(-12.*abs(h-.24-.08*cos(8.*x)));
    return u.night*strands*(vec3f(.034,1.49,.68)*green+vec3f(.64,.146,1.18)*violet);
}
fn sky(v:vec3f)->vec3f {
    let h=clamp(v.y,0.,1.);
    let horizon=vec3f(1.15,1.48,1.76)+u.gold*vec3f(2.8,-1.39,-2.6);
    var c=mix(horizon,vec3f(.084,.36,.89),sqrt(h));
    if(world==1){c*=vec3f(1.1,1.43,1.52);}
    if(world==3){c*=vec3f(1.74,1.,.74);}
    c=mix(c,mix(vec3f(.071,.14,.32),vec3f(.004,.012,.055),smoothstep(0.,.37,h)),u.night);
    if(world==4){
        c+=aurora(v)+smoothstep(.997,1.,hash(floor(v.xy*612.)))*.66*u.night;
    }
    let a=max(0.,dot(v,sun()));
    return c+solar()*select(1.,.32,world==0)*(.43*pow(a,8.)+2.*pow(a,86.)+7.*smoothstep(.9993,.9997,a));
}
fn deck(q:vec3f)->bool {return abs(q.x)<5.67 && abs(q.y)<.15;}
fn rail(q:vec3f)->bool {return abs(abs(q.x)-5.86)<.29 && q.y<.85 && q.y>-.2;}
fn torii(q:vec3f)->bool {return abs(q.x)<10.86 && rep(q.z,24.)<.82 && q.y>-.6;}
fn pigment(q:vec3f)->vec3f {
    if(deck(q)){
        if(world==3){return vec3f(.23,.146,.103);}
        if(world==4){return vec3f(.012,.033,.062);}
        if(world==2){return vec3f(.43,.355,.265);}
        return select(vec3f(.048,.054,.062),vec3f(.055,.22,.18),world==1);
    }
    if(rail(q)){return vec3f(.23,.24,.25);}
    if(world==0){
        if(torii(q) && q.y>1.05 && q.y<8.5+.014*q.x*q.x){return vec3f(.41,.065,.026);}
        return vec3f(.092,.112,.15);
    }
    if(world==1){return vec3f(.49,.456,.39);}
    if(world==3){return vec3f(.71,.266,.127);}
    if(world==4){return vec3f(.42,.75,.93);}
    return vec3f(.64,.578,.49);
}
fn pool(q:vec3f)->bool {return world==1 && q.y<.065 && !rail(q);}
fn waves(q:vec3f)->f32 {
    let p=q.xz+q.y*vec2f(.66,.41);
    let a=p*2.3+vec2f(.43,-.35)*u.time;
    let b=a+1.25*sin(a.yx*1.2+cos(a*.71+u.time));
    let c=abs(sin(b.x+.56*sin(b.y))+cos(b.y*.91));
    return exp(-10.*c)*(.58+.42*cos(a.x-a.y));
}
fn incident(q:vec3f,n:vec3f)->vec3f {
    let s=sun();
    let a=q+(max(0.,select(9.,14.,world==1)-q.y)/s.y)*s;
    var visibility=.12+.88*smoothstep(.7,1.45,rep(a.z,24.));
    if(world==1){visibility=.025+.975*(1.-smoothstep(3.4,6.5,length(vec2f(a.x,rep(a.z,24.)))));}
    if(world==2){
        let h=rep(q.z+(8.-q.x)*s.z/s.x+12.,24.);
        let penumbra=.11+.061*abs(8.-q.x);
        visibility=.016+.984*(1.-smoothstep(9.24-penumbra,9.24+penumbra,length(vec2f(h,max(0.,q.y+(8.-q.x)*s.y/s.x-4.)))));
    }
    if(world==3){
        let roof=q+s*max(0.,18.-q.y)/s.y;
        visibility=.012+.988*(1.-smoothstep(1.,3.4,abs(roof.x-2.4*sin(.28*roof.z+5.22))));
    }
    if(world==4){visibility=.18+.82*smoothstep(2.,5.,rep(a.z,24.));}
    return solar()*(visibility*max(0.,dot(n,s))) + vec3f(.061,.078,.096)*skylight();
}
// Close the last gap to tangency smoothly before the sector rolls over.
fn sphere()->vec4f {
    let d=u.gate.z-5.72;
    // A spherical mouth subtends atan(radius / distance) on approach.
    let d2=d*smoothstep(1.,9.,d);
    let center=vec3f(u.gate.xy,sqrt(5.72*5.72+d2*d2));
    return vec4f(center-u.eye,5.72*(1.-smoothstep(56.,99.,u.gate.z)));
}
fn portalRay(v:vec3f)->vec3f {
    if(u.gate.z<=9.72){return v;}
    let s=sphere();
    let axis=normalize(s.xyz);
    let radial=(v-dot(v,axis)*axis)*length(s.xyz)/max(.001,s.w);
    // Rays close to the throat spend longer near the critical orbit.
    // Extend the destination view into the rim without turning the road backwards.
    let b2=min(.9999,dot(radial,radial));
    let bend=1.+.26*b2-.14*log(1.-b2);
    let remote=normalize(vec3f(radial.xy*bend,1.-.25*b2));
    return normalize(mix(v,remote,smoothstep(9.72,23.,u.gate.z)));
}
fn viewRay(v:vec3f,depth:f32)->vec3f {
    selectView(depth<0.);
    if(depth<0.){return portalRay(v);}
    return v;
}
struct Light { value:vec4f, depth:f32 }
@group(0) @binding(1) var<storage, read_write> surface:array<vec4f>;
@group(0) @binding(2) var<storage, read_write> lights:array<Light>;

// The fourth channel integrates in-scattered radiance up to the first hit.
// In the teacher we additionally test visibility from each sample to its source.
fn lampVector(q:vec3f)->vec3f {
    let side=sign(q.x);
    let low=vec3f(side*5.74,1.29,12.*round(q.z/12.))-q;
    let high=vec3f(side*4.34,5.45,24.*round(q.z/24.))-q;
    return select(low,high,dot(high,high)<dot(low,low));
}
fn mistSample(q:vec3f)->vec4f {
    if(world==0){
        let d=lampVector(q);
        let r2=dot(d,d);
        let cone=max(0.,d.y);
        let width=.28+.27*cone;
        let beam=exp(-dot(d.xz,d.xz)/(width*width)-.65*cone)*smoothstep(0.,.6,cone);
        return vec4f(d,.34*exp(-.78*r2)+.58*beam+.134*exp(-.22*r2));
    }
    let s=sun();
    if(world==3){
        let d=(18.-q.y)/s.y;
        let p=q+d*s;
        let gap=p.x-2.4*sin(.28*p.z+5.22);
        return vec4f(s*d,exp(-gap*gap*.64));
    }
    if(world==4){
        let a=q.z+.39*q.y;
        return vec4f(0.,16.,0.,exp(-.14*abs(q.y))*(.3+.27*sin(.31*a)));
    }
    let d=select((9.-q.x)/s.x,(14.-q.y)/s.y,world==1);
    let a=q+s*d;
    if(world==1){
        let p=vec2f(a.x,rep(a.z,24.));
        let uv=p+vec2f(.6,.35);
        let shafts=.088+.912*pow(.5+.5*sin(4.*uv.x+1.4*uv.y),4.);
        let edge=1.-smoothstep(2.7,4.7,length(p));
        return vec4f(d*s,edge*(shafts+.81*exp(-.63*dot(uv,uv))));
    }
    let h=vec2f(rep(a.z+12.,24.),max(0.,a.y-4.));
    let rim=1.-smoothstep(8.55,9.48,length(h));
    let slits=exp(-1.38*pow(abs(h.x-6.7),2.))+.36*exp(-.35*h.x*h.x);
    return vec4f(d*s,rim*(.026+slits));
}
override AIR_STEPS: i32 = 48;
fn air(v:vec3f,t:f32,shadows:bool)->f32 {
    let steps=AIR_STEPS;
    let ds=min(t,48.)/f32(steps);
    var flux=0.;
    for(var j=0;j<steps;j++){
        let r=(f32(j)+.5)*ds;
        let p=eye+v*r;
        let q=local(p);
        let m=mistSample(q);
        if(shadows && m.w>.001){
            let len=length(m.xyz);
            if(len>.65){
                let targetZ=clamp(p.z+m.z+64.,0.,254.99);
                let i=baseIndex+u32(targetZ);
                let b=mix(u.course[i],u.course[i+1],fract(targetZ));
                let a=q.xy+m.xy;
                let d=vec3f(b.xy+a.x*b.zw+a.y*vec2f(-b.w,b.z)-p.xy,m.z);
                if(march(p,normalize(d),length(d)-.6,36)<FAR){continue;}
            }
        }
        flux+=m.w*exp(-.044*r);
    }
    return flux*ds*array<f32,5>(.64,.126,.14,.14,.083)[world];
}
fn features(q:vec3f,n:vec3f,v:vec3f,t:f32,flux:f32)->mat4x4f {
    let x=q.x/10.; let y=q.y/10.;
    let a=q.z*.261799388;
    return mat4x4f(vec4f(x,y,abs(x),sin(a)),vec4f(n,cos(a)),
        vec4f(f32(deck(q)),f32(rail(q)),exp(-rep(q.z,24.)*.54),exp(-abs(y))),
        vec4f(v.xy,min(t/40.,1.),flux));
}
