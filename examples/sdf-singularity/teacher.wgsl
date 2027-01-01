// Offline only. Cosine paths in the same spline and SDF used in the browser.
struct Label { input:mat4x4f, irradiance:vec4f }
@group(0) @binding(6) var<storage,read_write> labels:array<Label>;
var<private> state:u32;
fn random()->f32{
    state=1664525u*state+1013904223u;
    var a=((state>>((state>>28u)+4u))^state)*277803737u;
    return f32((a>>22u)^a)/4294967296.;
}
fn cosine(n:vec3f)->vec3f{
    let a=random()*6.2831853; let r=random();
    let t=normalize(cross(n,select(vec3f(0,1,0),vec3f(1,0,0),abs(n.y)>.85)));
    return n*sqrt(1.-r)+sqrt(r)*(cos(a)*t+sin(a)*cross(n,t));
}
fn solve(k:u32,v:vec3f,t:f32,n:vec3f,spp:f32)->Label{
    var record:Label;
    state=k+u32(distanceZ*5331.);
    let p=eye+t*v;
    let q=local(eye+min(t,48.)*v);
    record.input=features(q,n,v,t,air(v,t,false));
    record.irradiance.w=air(v,t,true);
    if(t==FAR){return record;}
    var sum=vec4f(0);
    for(var j=0;j<i32(spp);j++){
        var origin=p+n*.045; var dir=cosine(n);
        var throughput=vec3f(1.);
        for(var b=0;b<3;b++){
            let hit=march(origin,dir,38.,54);
            if(b==0){sum.w+=min(1.,hit*.36);}
            if(hit==FAR){
                sum+=vec4f(throughput*min(vec3f(3),sky(dir))*.72,0);
                break;
            }
            let pos=origin+dir*hit;let m=normal(pos,hit);let l=local(pos);
            var light=pigment(l)*incident(l,m);
            if(pool(l)){light+=vec3f(.023,1.09,.96);}
            if(world==0){
                let lamp=lampSpace(l);
                let intensity=16.*u.lamps/(.8+dot(lamp,lamp));
                light+=pigment(l)*vec3f(1.,.29,.046)*intensity;
                if(length(lamp)<.56){light+=u.lamps*vec3f(16.,4.,.96);}
            }
            sum+=vec4f(throughput*light,0);
            throughput*=pigment(l);
            origin=pos+m*.045;dir=cosine(m);
        }
    }
    var value=sum/spp;
    record.irradiance=vec4f(value.xyz*(.42+.58*value.w)/(1.+value.xyz),record.irradiance.w);
    return record;
}
@compute @workgroup_size(8,8)
fn teach(@builtin(global_invocation_id) id:vec3u){
    if(any(id.xy>=vec2u(u.size))){return;}
    selectView(false);
    let k=id.y*u32(u.size.x)+id.x;
    let v=ray(vec2f(id.xy)+.5);
    let t=march(eye,v,FAR,PRIMARY_STEPS);
    var n=vec3f(0);
    if(t<FAR){n=normal(eye+t*v,t);}
    let a=solve(k,v,t,n,u.entry);
    labels[k]=Label(a.input,vec4f(a.irradiance.xyz,a.irradiance.w-a.input[3].w));
}
override paths:f32=48.;
@compute @workgroup_size(8,8)
fn integrate(@builtin(global_invocation_id) id:vec3u){
    if(any(id.xy>=vec2u(u.size))){return;}
    let k=id.y*u32(u.size.x)+id.x;
    let g=surface[k];
    let v=viewRay(ray(vec2f(id.xy)+.5),g.w);
    let a=solve(k,v,abs(g.w),g.xyz,paths);
    lights[k]=Light(a.irradiance,g.w);
}
