struct Step { path:array<vec4f,2>, force:vec2f, time:f32, drive:f32, learned:f32 }
@group(0) @binding(2) var coast:texture_2d<f32>;
@group(0) @binding(3) var linear:sampler;
@group(0) @binding(4) var<uniform> step:Step;
@group(0) @binding(5) var src:texture_2d<f32>;
@group(0) @binding(6) var dst:texture_storage_2d<rgba16float,write>;

@group(0) @binding(7) var film:texture_2d<f32>;
@group(0) @binding(8) var nextFilm:texture_storage_2d<rgba16float,write>;

// Staggered face discharges store transported height per tick. Min depth
// closes both faces against dry cells, even for the learned operator.
fn flux(q:f32, slope:f32, depth:f32)->f32 {
    if(depth<=0.) { return 0.; }
    let d=clamp(depth,.008,.13);
    if(step.learned<.5) {
        return (.996*q-9.81*sq(48./90.)*d*slope)/(1.+.24*abs(q)/d);
    }
    let speed=min(abs(q)/d,3.25);
    var coeff=weights[0];
    for(var i=0;i<9;i++) {
        coeff+=weights[i+1]*max(0.,speed-knots[i]);
    }
    // Preserve damping and the stable wave-speed bound at extrapolation.
    return clamp(coeff.x,0.,.996)*q+clamp(coeff.y*d,-.37,0.)*slope;
}
fn depth(st:vec2f)->f32 { return -textureSampleLevel(coast,linear,st,0).x; }
fn read(i:vec2i)->vec4f { return textureLoad(src,i,0); }
@compute @workgroup_size(8,8)
fn momentum(@builtin(global_invocation_id) id:vec3u) {
    let i=vec2i(id.xy);
    let st=(vec2f(i)+.5)/grid;
    let a=read(i);
    let d=depth(st);
    let x=flux(a.y,read(i+vec2i(1,0)).x-a.x,min(d,depth(st+vec2f(1,0)/grid)));
    let z=flux(a.z,read(i+vec2i(0,1)).x-a.x,min(d,depth(st+vec2f(0,1)/grid)));
    textureStore(dst,i,vec4f(a.x,x,z,a.w));
}
// Luminous wake and signed displacement from a swept contact.
fn contact(p:vec2f, path:vec4f, force:f32)->vec2f {
    let ab=path.zw-path.xy;
    let delta=p-path.xy-clamp(dot(p-path.xy,ab)/max(.000001,dot(ab,ab)),0.,1.)*ab;
    let r2=dot(delta,delta);
    let wake=force*exp(-r2*154.);
    return vec2f(wake,wake*.007*(1.-r2*225.));
}
@compute @workgroup_size(8,8)
fn transport(@builtin(global_invocation_id) id:vec3u) {
    let i=vec2i(id.xy);
    let st=(vec2f(i)+.5)/grid;
    let d=depth(st);
    if(d<=0.) {
        textureStore(dst,i,vec4f(0));
        textureStore(nextFilm,i,vec4f(0));
        return;
    }
    let p=world(st);
    let a=read(i);
    let l=read(i-vec2i(1,0));
    let b=read(i-vec2i(0,1));
    let div=a.y-l.y+a.z-b.z;
    let t=step.time;
    let stir=n(p*7.+vec2f(.25,.5)*t);
    var stirForce=vec2f(0.);
    if(step.force.x>0.) { stirForce=contact(p,step.path[0],step.force.x); }
    if(step.force.y>0.) { stirForce+=contact(p,step.path[1],step.force.y); }
    let edge=min(st,1.-st)*grid;
    let absorb=.998-.18*(1.-smoothstep(1.,28.,min(edge.x,edge.y)));
    let swell=(sin(t*4.1+p.x*1.8)+.63*sin(t*5.7-p.x*3.4))*(.00036+.0011*step.drive);
    let tide=select(0.,swell,step.drive>0.)*exp(-sq((p.y-6.65+.24*sin(p.x*2.1))*7.));
    let h=(a.x-div+tide+stirForce.y)*absorb;
    let velocity=(a.yz+vec2f(l.y,b.z))*.5/max(.03,d);
    // Semi-Lagrangian transport, lateral mixing and finite emission lifetime.
    let current=vec2f(.022,-.035)+stir.xy*(.061+.17*a.w);
    let back=st-(velocity*2.8+current)/grid;
    let advected=textureSampleLevel(src,linear,back,0).w;
    let spread=(l.w+b.w+read(i+vec2i(1,0)).w+read(i+vec2i(0,1)).w)*.25;
    let agitation=abs(div)+.16*length(a.yz);
    let flash=smoothstep(.00048,.0048,agitation)*.038*(1.-smoothstep(4.98,5.98,p.y));
    let fleck=clamp(.68+stir.z*.88+n(p*26.+t*.23).w*.87,.06,1.4);
    let bloom=mix(advected,spread,.115)*.986+fleck*(flash+stirForce.x*.235);
    // Trapped air forms on the compressing side of a crest and in shallow
    // run-up. Backtrace with the local discharge, then let the bubbles burst.
    let dx=vec2f(1.,0.)/grid;
    let bank=vec2f(depth(st-dx)-depth(st+dx),depth(st-dx.yx)-depth(st+dx.yx));
    let shallow=(1.-smoothstep(.012,.073,d))*smoothstep(.009,.05,length(bank));
    let compression=smoothstep(.00022,.00195,-div);
    let whitecap=compression*smoothstep(.00025,.004,h);
    let wash=shallow*smoothstep(.00019,.0022,h+.07*length(velocity));
    let source=(.38*whitecap+.048*wash)*fleck*(1.-smoothstep(5.9,6.4,p.y));
    let bubbles=textureSampleLevel(film,linear,st-(velocity+current*.54)/grid,0).x;
    let foam=min(1.,bubbles*.948+source);
    textureStore(nextFilm,i,vec4f(foam,0.,0.,0.));
    textureStore(dst,i,vec4f(clamp(h,-.05,.05),a.yz*absorb,min(1.5,bloom)));
}
