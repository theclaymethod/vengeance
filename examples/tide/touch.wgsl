// Finger ripples and plankton light in a fine grid around the reachable water.
// The finger's volume-conserving hollow, bow wave and the flash / afterglow /
// reserve model are adapted from Glowing Plankton, MIT, (c) 2027 Lumaris.
// See GLOWING-PLANKTON-LICENSE.
struct Finger { path:vec4f, shape:vec4f }
struct Touch { fingers:array<Finger,2>, dt:f32, time:f32 }
@group(0) @binding(2) var coast:texture_2d<f32>;
@group(0) @binding(3) var linear:sampler;
@group(0) @binding(4) var<uniform> touch:Touch;
@group(0) @binding(5) var wave:texture_2d<f32>;
@group(0) @binding(6) var light:texture_2d<f32>;
@group(0) @binding(7) var nextWave:texture_storage_2d<rgba16float,write>;
@group(0) @binding(8) var nextLight:texture_storage_2d<rgba16float,write>;
@group(0) @binding(9) var<storage, read> netW:array<TideVec4>;

const origin = vec2f(-4,1);
const span = vec2f(8,5);
const cell = 1./64.;

// Shared workgroup streamfunction tile (8x8 + 1-cell halo) for exact discrete curl-potential u = (dPsi/dy, -dPsi/dx).
var<workgroup> psiTile:array<array<f32,10>,10>;

fn height(i:vec2i)->f32 {
    return textureLoad(wave,clamp(i,vec2i(0),vec2i(textureDimensions(wave))-1),0).x;
}
fn dent(d:vec2f,r:f32)->f32 {
    let q=dot(d,d)/(r*r);
    return select((1.-q)*exp(-q),0.,q>9.);
}
fn streamPotential(ci:vec2i)->f32 {
    let dims=vec2i(textureDimensions(wave));
    let ic=clamp(ci,vec2i(0),dims-1);
    let p=origin+(vec2f(ic)+.5)*cell;
    let bedH=textureSampleLevel(coast,linear,uv(p),0).x;
    // Enforce no-penetration boundary: streamfunction smoothly vanishes at shore/rocks.
    let wetMask=smoothstep(0.,-.14,bedH);
    if(wetMask<=0.001) { return 0.; }
    let t=touch.time;
    let e0=n(p*1.65+vec2f(.06,-.045)*t);
    let e1=n(p*4.1+e0.xy*.45+vec2f(-.08,.07)*t);
    let w=textureLoad(wave,ic,0);
    let l=textureLoad(light,ic,0);
    // Compact f16 neural eddy-response weighting of streamfunction scales.
    let x=TideVec4(vec4f(e0.x-.5,e1.y-.5,w.x*14.,(l.x+.5*l.y)*.25));
    let psiNet=f32(dot(netW[0],x))*0.0115+f32(dot(netW[1],TideVec4(vec4f(e0.z-.5,e1.w-.5,w.y*1.2,0.))))*0.0045;
    // Dipole vortex streamfunction injected by moving fingers.
    var fingerPsi=0.;
    for(var k=0;k<2;k++) {
        let finger=touch.fingers[k];
        let after=finger.shape.y;
        if(after<=0.) { continue; }
        let swipe=finger.path.zw-finger.path.xy;
        let dist=length(swipe);
        if(dist>1e-5) {
            let e=p-finger.path.zw;
            let r=max(finger.shape.z,.035);
            let crossZ=e.x*swipe.y-e.y*swipe.x;
            fingerPsi+=crossZ*exp(-dot(e,e)/(r*r*3.2))*after*0.85;
        }
    }
    return (psiNet+fingerPsi)*wetMask;
}
@compute @workgroup_size(8,8)
fn step(
    @builtin(global_invocation_id) id:vec3u,
    @builtin(local_invocation_id) lid:vec3u,
    @builtin(workgroup_id) wid:vec3u,
) {
    // Cooperatively populate 10x10 workgroup streamfunction tile (interior + 1-cell halo).
    let base=vec2i(wid.xy)*8-vec2i(1,1);
    let flat=lid.y*8u+lid.x;
    for(var idx=flat; idx<100u; idx+=64u) {
        let ty=idx/10u;
        let tx=idx%10u;
        psiTile[ty][tx]=streamPotential(base+vec2i(i32(tx),i32(ty)));
    }
    workgroupBarrier();

    let i=vec2i(id.xy);
    let p=origin+(vec2f(i)+.5)*cell;
    if(textureSampleLevel(coast,linear,uv(p),0).x>=0.) {
        textureStore(nextWave,i,vec4f(0));
        textureStore(nextLight,i,vec4f(0));
        return;
    }
    let dt=touch.dt;
    let here=textureLoad(wave,i,0);
    let l=height(i-vec2i(1,0)); let r=height(i+vec2i(1,0));
    let d=height(i-vec2i(0,1)); let u=height(i+vec2i(0,1));
    let corners=height(i+vec2i(1,1))+height(i+vec2i(-1,1))+height(i+vec2i(1,-1))+height(i+vec2i(-1,-1));
    let lap=(4.*(l+r+d+u)+corners-20.*here.x)/(6.*cell*cell);
    var v=(here.y+.36*lap*dt)*exp(-1.5*dt);
    var h=mix(here.x,(l+r+d+u)*.25,.012)+v*dt;

    var shearing=0.;
    var drag=vec2f(0.);
    for(var k=0;k<2;k++) {
        let finger=touch.fingers[k];
        let before=finger.shape.x;
        let after=finger.shape.y;
        if(before+after<=0.) { continue; }
        let radius=finger.shape.z;
        let swipe=finger.path.zw-finger.path.xy;
        let dist=length(swipe);
        let dir=select(vec2f(1,0),swipe/max(dist,1e-5),dist>1e-4);
        let side=vec2f(-dir.y,dir.x);
        let stretch=vec2f(1./(1.+min(dist*14.,.9)),1.);
        let e0=p-finger.path.xy;
        let e1=p-finger.path.zw;
        h+=.017*(before*dent(vec2f(dot(e0,dir),dot(e0,side))*stretch,radius)
            -after*dent(vec2f(dot(e1,dir),dot(e1,side))*stretch,radius));
        let bow=e1-dir*radius*1.1;
        h+=min(dist,.05)*.07*after*exp(-dot(bow,bow)/(radius*radius*.8));
        let s=e0-swipe*clamp(dot(e0,swipe)/max(dist*dist,1e-6),0.,1.);
        let core=radius*.75;
        let near=exp(-dot(s,s)/(core*core));
        shearing+=finger.shape.w*near;
        drag+=swipe*exp(-dot(s,s)/(radius*radius*4.))*after;
    }
    h=clamp(h,-.05,.05);
    v=clamp(v,-1.,1.);

    // Divergence-free curl-potential velocity u = (dPsi/dy, -dPsi/dx) from shared workgroup tile.
    let lx=lid.x+1u; let ly=lid.y+1u;
    let dPsiDy=(psiTile[ly+1u][lx]-psiTile[ly-1u][lx])/(2.*cell);
    let dPsiDx=(psiTile[ly][lx+1u]-psiTile[ly][lx-1u])/(2.*cell);
    let uCurl=clamp(vec2f(dPsiDy,-dPsiDx),vec2f(-1.2),vec2f(1.2));
    let current=uCurl*dt+drag*.52;
    let back=(p-current-origin)/span;
    let old=textureSampleLevel(light,linear,back,0);

    // Filaments with dark gaps, so a stroke breaks into threads instead of a sheet.
    let warp=n(p*3.1).xy*1.6+n(p*9.).zw*.5;
    let ridge=1.-abs(2.*n(p*vec2f(6.,7.5)+warp).x);
    let fine=1.-abs(2.*n(p*17.+warp*2.).y);
    let density=.16+1.7*pow(max(ridge,0.),5.)+.9*pow(max(fine,0.),8.);

    let slope=length(vec2f(r-l,u-d))/(2.*cell);
    let swirl=length(uCurl);
    // Persistent coastal vortex shear gently sustains glowing plankton filaments.
    let excite=min(11.,shearing+max(slope-.13,0.)*5.+smoothstep(.16,.65,swirl)*0.32);
    let f=excite*density*(.15+.85*(1.-old.z));
    let flash=min(6.,old.x*exp(-dt/.21)+f*dt*30.);
    let after=min(3.,old.y*exp(-dt/1.35)+f*dt*6.);
    let spent=clamp(old.z*(1.-dt/7.)+f*dt*.4,0.,1.);

    let margin=min(vec2f(i),vec2f(textureDimensions(wave))-1.-vec2f(i));
    let edge=smoothstep(0.,24.,min(margin.x,margin.y));
    textureStore(nextWave,i,vec4f(h*mix(.92,1.,edge),v*mix(.92,1.,edge),0,0));
    textureStore(nextLight,i,vec4f(vec3f(flash,after,spent)*edge,0));
}
