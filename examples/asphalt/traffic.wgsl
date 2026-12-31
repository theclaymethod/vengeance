// The imported Metropolis car vertex and autoPaint functions use this
// camera in avenue space. Reflect the camera for the road's planar pass.
struct Camera {eye:vec4f,params:vec4f}
@group(0) @binding(0) var<uniform> c:Camera;
fn project(p:vec3f)->vec4f{
    let q=p-c.eye.xyz;
    let xy=2.*focal()*vec2f(q.x*f.size.y/f.size.x,q.y*c.params.w);
    return vec4f(xy+vec2f(0.,(1.-2.*horizon)*q.z),q.z-.08,q.z);
}
@fragment fn paint(b:Hit)->@location(0) vec4f{
    let ray=normalize(b.world-c.eye.xyz);
    let n=normalize(b.normal);
    let key=max(0.,dot(n,normalize(vec3f(.38,1.,-.66))));
    let base=autoPaint(b,ray,n,key*.08,true).rgb;
    // Night probes carry the storefronts. Keep direct lights sharp and
    // camera-dependent, with reflections stretched along the lamp heads.
    let kind=b.code.x;
    var color=base*base*vec3f(.86,.93,1.);
    if(kind==100u||kind==101u||kind==109u||kind==103u){
        let r=reflect(ray,n);
        let p=b.world-c.eye.xyz;
        let warm=normalize(vec3f(-3.8,3.6,6.)-p);
        let cool=normalize(vec3f(4.9,3.1,8.5)-p);
        let wa=(r-warm)*vec3f(5.8,17.,6.);
        let cb=(r-cool)*vec3f(6.2,18.,6.);
        color+=amber*(1.42*exp(-dot(wa,wa))+.26*pow(max(0.,dot(r,warm)),22.));
        color+=cyan*(1.17*exp(-dot(cb,cb))+.19*pow(max(0.,dot(r,cool)),23.));
        color+=base*vec3f(.041,.068,.092);
        // Moving lights from the other lane pass over the clear coat.
        for(var i=0;i<4;i++){
            if(u32(i)==b.vehicle){continue;}
            let v=vehiclePose(i);
            let front=v.z<0.;
            let delta=vec3f(v.x,.68,v.y+v.z*profile(i).z)-p;
            let reach=smoothstep(.1,1.4,-v.z*delta.z)/(1.+dot(delta,delta)*.089);
            let l=normalize(delta);
            color+=select(red,white,front)*reach*(.31*max(0.,dot(l,n))+3.1*pow(max(0.,dot(r,l)),85.));
        }
    }
    if(kind==105u){color=base*vec3f(11.,15.,19.);}
    if(kind==104u||kind==108u){color=base*vec3f(6.,.41,.19);}
    let fog=smoothstep(4.,32.,b.world.z-c.eye.z);
    return vec4f(mix(color,vec3f(.047,.062,.088),fog*.75),1.);
}

// Droplets emerge from the path of each contact patch. Read the wet
// surface just outside the rut. Ballistic mist is visual only.
@group(0) @binding(5) var puddles:texture_2d<f32>;
struct Droplet {
    @builtin(position) clip:vec4f,
    @location(0) uv:vec2f,
    @location(1) color:vec4f
}
@vertex fn spray(@builtin(vertex_index) vi:u32,@builtin(instance_index) id:u32)->Droplet{
    let index=i32(id%4u);
    let v=vehiclePose(index);
    let side=select(-1.,1.,(id&4u)!=0u);
    let axle=select(-1.,1.,(id&8u)!=0u);
    let u=vec2f(f32(id%119u),f32(id/119u));
    let a=hash(u);
    let b=hash(u+52.);
    let g=hash(u+97.);
    let duration=.067+.364*b*b;
    let age=fract(f.time/duration+a)*duration;
    let speed=select(5.2,4.65,v.z>0.);
    let launch=v.xy+vec2f((profile(index).x+.05)*side,1.43*axle-age*speed*v.z);
    let cell=vec2i((launch+vec2f(.07*side,0.)) *50.)+vec2i(192,0);
    let depth=textureLoad(puddles,clamp(cell,vec2i(0),vec2i(383,639)),0).x;
    let wet=smoothstep(.02,1.61,depth)*(1.-smoothstep(9.,12.6,launch.y));
    let q=launch+vec2f(side*(.4+g*1.9),v.z*(a-.6)*1.6)*age;
    let h=4.905*age*(duration-age)+.019;
    let xy=vec2f(q.x,eye-h);
    let uv=array<vec2f,6>(vec2f(-1,-1),vec2f(-1,1),vec2f(1,1),
        vec2f(-1,-1),vec2f(1,1),vec2f(1,-1))[vi];
    let size=mix(.0035,.024,g*g)*(.38+wet);
    let pos=2.*focal()*(xy+uv*size)*vec2f(f.size.y/f.size.x,-1.);
    let clip=vec4f(pos+vec2f(0.,(1.-2.*horizon)*q.y),q.y-.08,q.y);
    let c=select(vec3f(.58,.84,1.14),vec3f(1.26,.42,.28),v.z>0.);
    return Droplet(clip,uv,vec4f(c,wet*(.25+.58*a)*(1.-age/duration)));
}
@fragment fn mist(d:Droplet)->@location(0) vec4f{
    return vec4f(d.color.rgb,d.color.a*max(0.,1.-dot(d.uv,d.uv)));
}
