@compute @workgroup_size(8,8)
fn trace(@builtin(global_invocation_id) id:vec3u){
    if(any(id.xy>=vec2u(u.size))){return;}
    var v=ray(vec2f(id.xy)+.5);
    selectView(false);
    var remote=false;
    var t=FAR;
    if(u.front.z>0. && u.gate.z<99.){
        let s=sphere();
        let along=dot(v,s.xyz);
        let offset=s.xyz-v*along;
        let disc=s.w*s.w-dot(offset,offset);
        if(along>0. && disc>0.){
            // A foreground wall can hide the gate. Stop at the near surface.
            let near=along-sqrt(disc);
            if(near>0.){t=march(eye,v,near,PRIMARY_STEPS);}
            if(t==FAR){
                remote=true;
                v=viewRay(v,-1.);
            }
        }
    }
    if(t==FAR){t=march(eye,v,FAR,PRIMARY_STEPS);}
    var n=vec3f(0);
    if(t<FAR){n=normal(eye+v*t,t);}
    surface[id.y*u32(u.size.x)+id.x]=vec4f(n,select(t,-t,remote));
}

// Packed 16→20 stem, two shared 20→20 steps, 20→4 head and five FiLM pairs.
@group(0) @binding(3) var<uniform> weights:array<vec4f,261>;
fn network(f:mat4x4f)->vec4f {
    var h:array<vec4f,5>;
    for(var i=0;i<20;i++){
        let j=4*i;
        h[i/4][i%4]=max(0.,dot(f[0],weights[j])+dot(f[1],weights[j+1])+
            dot(f[2],weights[j+2])+dot(f[3],weights[j+3])+weights[80+i/4][i%4]);
    }
    let film=211+10*i32(world);
    for(var layer=0;layer<2;layer++){
        var a:array<vec4f,5>;
        for(var i=0;i<20;i++){
            let j=85+5*i;
            var x=weights[185+i/4][i%4];
            for(var k=0;k<5;k++){x+=dot(h[k],weights[j+k]);}
            a[i/4][i%4]=x;
        }
        let flip=1.-2.*f32(layer);
        for(var k=0;k<5;k++){
            h[k]=max(vec4f(0),a[k]*(1.+flip*weights[film+k])+flip*weights[film+k+5]+h[k]*.45);
        }
    }
    var result=weights[210];
    for(var i=0;i<4;i++){
        for(var k=0;k<5;k++){result[i]+=dot(h[k],weights[190+5*i+k]);}
    }
    return result;
}
fn gridSize()->vec2u {return (vec2u(u.size)+5)/6;}
@compute @workgroup_size(8,8)
fn light(@builtin(global_invocation_id) id:vec3u){
    let dims=gridSize();
    if(any(id.xy>=dims)){return;}
    let xy=min(id.xy*6+3,vec2u(u.size)-1);
    let g=surface[xy.y*u32(u.size.x)+xy.x];
    let v=viewRay(ray(vec2f(xy)+.5),g.w);
    let t=abs(g.w);
    let flux=air(v,t,false);
    let a=network(features(local(eye+min(t,48.)*v),g.xyz,v,t,flux));
    // Relight the learned response on the grid. Preserve light from local
    // sources as the sky darkens. The teacher traces its own irradiance.
    let facing=dot(g.xyz,sun());
    var bounce=skylight()*(1.+.35*facing);
    if(world==0){bounce+=u.lamps*vec3f(.48,.26,.11);}
    if(world==1){bounce+=u.night*vec3f(.04,.18,.16);}
    if(world==3){bounce+=u.night*vec3f(.17,.35,.57);}
    if(world==4){bounce+=u.night*vec3f(.18,.53,.42);}
    lights[id.y*dims.x+id.x]=Light(vec4f(max(a.xyz,vec3f(0))*bounce,clamp(flux+a.w,0.,flux)),g.w);
}
fn indirect(xy:vec2u,t:f32)->vec4f {
    if(u.gi<.5){return vec4f(0);}
    if(u.gi==2.){return lights[xy.y*u32(u.size.x)+xy.x].value;}
    let g=(vec2f(xy)-3.)/6.;
    let dims=gridSize();
    var sum=vec4f(0);
    var norm=0.;
    for(var i=0;i<4;i++){
        let d=vec2i(i&1,i>>1);
        let c=vec2u(clamp(vec2i(floor(g))+d,vec2i(0),vec2i(dims)-1));
        let s=lights[c.y*dims.x+c.x];
        let a=1.-abs(fract(g)-vec2f(d));
        if((s.depth<0.)!=(t<0.)){continue;}
        let z=(t-s.depth)/(.25+.032*abs(t));
        let w=a.x*a.y/(1.+z*z);
        sum+=s.value*w;
        norm+=w;
    }
    return sum/max(norm,.000001);
}
