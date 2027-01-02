// Metres horizontally. Millimetres vertically so half precision retains small ripples.
// One depth and four directional volume transfers per cell. 90 steps/second.
const grid=vec2i(384,640);
const dx=.02;
const extent=vec2f(grid)*dx;
fn world(uv:vec2f)->vec2f{return (uv-vec2f(.5,0.))*extent;}
fn waterUV(q:vec2f)->vec2f{return q/extent+vec2f(.5,0.);}
@group(0) @binding(5) var pool:texture_2d<f32>;
@group(0) @binding(6) var nextPool:texture_storage_2d<rgba16float,write>;
@group(0) @binding(7) var pipes:texture_2d<f32>;
@group(0) @binding(8) var nextPipes:texture_storage_2d<rgba16float,write>;
fn cell(i:vec2i)->vec4f{return textureLoad(pool,clamp(i,vec2i(0),grid-1),0);}
fn level(i:vec2i)->f32{let s=cell(i);return s.x+s.y;}

@compute @workgroup_size(8,8)
fn seed(@builtin(global_invocation_id) id:vec3u){
    let q=world((vec2f(id.xy)+.5)/vec2f(grid));
    let tile=pavement(q);
    let crown=1.75-.85*abs(q.x+.24);
    let rut=abs(abs(abs(q.x+.24)-1.63)-.76);
    let bed=crown+3.4*(tile.z-.5)+2.6*(noise(q*2.8)-.5)+.64*(noise(q*13.)-.5)-1.05*exp(-sq(rut/.19));
    let depth=max(.0,3.45*f.rain-bed)*smoothstep(0.,.35,f.rain);
    textureStore(nextPipes,id.xy,vec4f(0.));
    textureStore(nextPool,id.xy,vec4f(depth,bed,f.rain,0.));
}
const east=vec2i(1,0);
const north=vec2i(0,1);

// Shared workgroup streamfunction tile (8x8 + 1-cell halo) for divergence-free tire-wake curl-potential u = curl(Psi).
var<workgroup> wakePsi:array<array<f32,10>,10>;

fn tireWakePsi(ci:vec2i)->f32{
    let ic=clamp(ci,vec2i(0),grid-1);
    let q=world((vec2f(ic)+.5)/vec2f(grid));
    var psi=0.;
    for(var j=0;j<4;j++){
        let car=vehiclePose(j);
        let ax=axle(j);
        let rel=q-car.xy;
        // Distance behind vehicle along its travel direction (-car.z).
        let behind=-rel.y*car.z;
        if(behind<-ax.y-.4 || behind>4.2){continue;}
        let wakeEnv=smoothstep(-ax.y-.35,.25,behind)*exp(-max(behind,0.)*.68);
        // Counter-rotating dipole streamfunction from left & right tire tracks + Karman vortex shedding.
        let shed=sin(behind*5.6-f.time*14.5+f32(j)*1.7);
        let dxL=rel.x+ax.x;
        let dxR=rel.x-ax.x;
        let sig2=.16+.055*max(behind,0.);
        psi+=wakeEnv*(exp(-dxL*dxL/sig2)*(.42+.28*shed)-exp(-dxR*dxR/sig2)*(.42-.28*shed))*.018*car.z;
    }
    return psi;
}

@compute @workgroup_size(8,8)
fn pressure(
    @builtin(global_invocation_id) id:vec3u,
    @builtin(local_invocation_id) lid:vec3u,
    @builtin(workgroup_id) wid:vec3u,
){
    // Cooperatively populate 10x10 workgroup streamfunction tile for exact discrete curl(Psi).
    let base=vec2i(wid.xy)*8-vec2i(1,1);
    let flat=lid.y*8u+lid.x;
    for(var idx=flat; idx<100u; idx+=64u){
        let ty=idx/10u;
        let tx=idx%10u;
        wakePsi[ty][tx]=tireWakePsi(base+vec2i(i32(tx),i32(ty)));
    }
    workgroupBarrier();

    let i=vec2i(id.xy);
    let s=cell(i);
    let q=world((vec2f(i)+.5)/vec2f(grid));
    let h=s.x+s.y;
    let neighbors=vec4f(level(i-east),level(i+east),level(i-north),level(i+north));
    let old=textureLoad(pipes,i,0);
    // Cancel opposing flows across the same face before applying pressure.
    let reverse=vec4f(textureLoad(pipes,max(i-east,vec2i(0)),0).y,
        textureLoad(pipes,min(i+east,grid-1),0).x,
        textureLoad(pipes,max(i-north,vec2i(0)),0).w,
        textureLoad(pipes,min(i+north,grid-1),0).z);
    let loss=mix(.75,.962,smoothstep(.0,1.5,s.x));
    let gravity=.047+.003*min(s.x,10.);
    var flow=loss*(old-reverse)+gravity*(h-neighbors);
    var kick=vec2f(0.);
    for(var j=0;j<4;j++){
        let car=vehiclePose(j);
        let local=q-car.xy;
        let d=abs(local)-axle(j);
        let tread=1.-smoothstep(.65,1.,length(d/vec2f(.132,.185)));
        kick+=vec2f(sign(d.x*local.x)*.8,car.z*.32)*tread;
    }
    // Divergence-free curl-potential tire wake velocity u = (dPsi/dy, -dPsi/dx).
    let lx=lid.x+1u; let ly=lid.y+1u;
    let dPsiDy=(wakePsi[ly+1u][lx]-wakePsi[ly-1u][lx])/(2.*dx);
    let dPsiDx=(wakePsi[ly][lx+1u]-wakePsi[ly][lx-1u])/(2.*dx);
    let uCurl=clamp(vec2f(dPsiDy,-dPsiDx),vec2f(-1.5),vec2f(1.5));
    kick+=uCurl*.55;

    let finger=q-f.poke;
    kick+=finger*5.5*exp(-dot(finger,finger)*47.);
    flow=max(vec4f(0.),flow+s.x*vec4f(-kick.x,kick.x,-kick.y,kick.y));
    if(i.x==0){flow.x=0.;}
    if(i.x==grid.x-1){flow.y=0.;}
    if(i.y==0){flow.z=0.;}
    if(i.y==grid.y-1){flow.w=0.;}
    // A cell cannot export water it doesn't own, even under a tire.
    flow*=min(1.,.89*s.x/max(.000001,dot(flow,vec4f(1.))));
    textureStore(nextPipes,i,flow);
}
@compute @workgroup_size(8,8)
fn collect(@builtin(global_invocation_id) id:vec3u){
    let i=vec2i(id.xy);
    let s=cell(i);
    let outflow=textureLoad(pipes,i,0);
    var incoming=vec4f(0.);
    if(i.x>0){incoming.x=textureLoad(pipes,i-east,0).y;}
    if(i.x<grid.x-1){incoming.y=textureLoad(pipes,i+east,0).x;}
    if(i.y>0){incoming.z=textureLoad(pipes,i-north,0).w;}
    if(i.y<grid.y-1){incoming.w=textureLoad(pipes,i+north,0).z;}
    let transfer=dot(incoming-outflow,vec4f(1.));
    let q=world((vec2f(i)+.5)/vec2f(grid));
    let rnd=hash(vec2f(i)+vec2f(f.tick%719.,floor(f.tick/719.))*vec2f(3.73,1.93));
    let drop=select(0.,1.38,rnd<.0019*sq(f.rain));
    let rain=.0048*f.rain+drop;
    let gutter=smoothstep(3.26,3.7,abs(q.x+.24));
    let drain=(.0015+.016*sq(1.-f.rain))+.00145*s.x+.034*gutter*s.x;
    let depth=max(0.,s.x+transfer+rain-drain);
    let damp=max(s.z-.0027,max(f.rain,smoothstep(0.,.42,depth)));
    textureStore(nextPool,i,vec4f(depth,s.y,damp,max(.87*s.w,abs(transfer)+drop)));
}
