// The imported Metropolis car vertex and autoPaint functions use this
// camera in avenue space. Reflect the camera for the road's planar pass.
struct Camera {eye:vec4f,params:vec4f}
@group(0) @binding(0) var<uniform> c:Camera;
fn project(p:vec3f)->vec4f{
    let q=p-c.eye.xyz;
    let xy=2.*focal()*vec2f(q.x*f.size.y/f.size.x,q.y*c.params.w);
    return vec4f(xy+vec2f(0.,(1.-2.*horizon)*q.z),q.z-.08,q.z);
}
fn paintColorAt(b:Hit)->vec4f{
    let ray=normalize(b.world-c.eye.xyz);
    let n=normalize(b.normal);
    let key=max(0.,dot(n,normalize(vec3f(.38,1.,-.66))));
    if(b.code.x==19u){
        let radius=length(vec2f(abs(b.local.z)-1.43,b.local.y-.344));
        if(radius<.232){discard;}
        let rib=exp(-sq((radius-.245)*670.))+exp(-sq((radius-.288)*500.));
        let shine=pow(1.-saturate(abs(dot(ray,n))),3.);
        let rubber=(.008+.004*rib+.018*shine)*(.79+.21*n.y);
        return vec4f(mix(vec3f(rubber)*vec3f(.79,.87,1.),vec3f(.047,.062,.088),
            1.-exp(-extinction()*length(b.world-c.eye.xyz))),1.);
    }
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
            if(u32(i)==b.vehicle||f.lighting==2.){continue;}
            let v=vehiclePose(i);
            let front=v.z<0.;
            let delta=emitter(i,sign(p.x-v.x))-p;
            let reach=smoothstep(.1,1.4,-v.z*delta.z)/(1.+dot(delta,delta)*.089);
            let l=normalize(delta);
            color+=select(red,white,front)*reach*(.31*max(0.,dot(l,n))+3.1*pow(max(0.,dot(r,l)),85.));
        }
    }
    if(f.lighting==2.&&(kind==105u||kind==104u||kind==108u)){color=base*.034;}
    if(kind==105u&&f.lighting!=2.){color=base*vec3f(11.,15.,19.);}
    if((kind==104u||kind==108u)&&f.lighting!=2.){color=base*vec3f(6.,.41,.19);}
    let fog=1.-exp(-extinction()*length(b.world-c.eye.xyz));
    return vec4f(mix(color,vec3f(.047,.062,.088),fog),1.);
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
    let z=q.y-f.cameraZ;
    let uv=array<vec2f,6>(vec2f(-1,-1),vec2f(-1,1),vec2f(1,1),
        vec2f(-1,-1),vec2f(1,1),vec2f(1,-1))[vi];
    let size=mix(.0035,.024,g*g)*(.38+wet);
    let pos=2.*focal()*(xy+uv*size)*vec2f(f.size.y/f.size.x,-1.);
    let clip=vec4f(pos+vec2f(0.,(1.-2.*horizon)*z),z-.08,z);
    let c=select(vec3f(.58,.84,1.14),vec3f(1.26,.42,.28),v.z>0.);
    return Droplet(clip,uv,vec4f(c,wet*(.25+.58*a)*(1.-age/duration)));
}
@fragment fn mist(d:Droplet)->@location(0) vec4f{
    return vec4f(d.color.rgb,d.color.a*max(0.,1.-dot(d.uv,d.uv)));
}

struct WheelHit {
    @builtin(position) clip:vec4f,
    @location(0) world:vec3f,
    @location(1) disc:vec2f,
    @location(2) @interpolate(flat) material:u32,
    @location(3) @interpolate(flat) vehicle:u32
}
@vertex fn wheel(@builtin(instance_index) id:u32,@location(0) vertex:vec4f)->WheelHit{
    let i=id/4u;
    let carData=traffic[i];
    let side=select(-1.,1.,(id&1u)!=0u);
    let axle=select(-1.43,1.43,(id&2u)!=0u);
    let angle=select(f.poses[i].w/.344,0.,vertex.w==5.);
    let cs=vec2f(cos(angle),sin(angle));
    let yz=vertex.y*cs+vertex.z*vec2f(-cs.y,cs.x);
    let width=1.+proportions(carData.info.x).x*.092;
    let x=vertex.x*width*side;
    let pose=carData.pose;
    let p=vec3f(pose.x+x*pose.z,.344+yz.x,pose.y+(axle+yz.y)*pose.z);
    return WheelHit(project(p),p,vertex.yz,u32(vertex.w),i);
}
fn metalColorAt(w:WheelHit)->vec4f{
    let ray=normalize(w.world-c.eye.xyz);
    let normal=normalize(cross(dpdx(w.world),dpdy(w.world)));
    let n=faceForward(normal,ray,normal);
    let r=reflect(ray,n);
    let p=w.world-c.eye.xyz;
    let radial=length(w.disc);
    let rim=w.material==1u;
    let env=lacquer(r,w.world,select(.33,.06,rim));
    let warm=normalize(vec3f(-3.8,3.6,6.)-p);
    let cool=normalize(vec3f(4.9,3.1,8.5)-p);
    let spec=amber*pow(saturate(dot(r,warm)),28.)+cyan*pow(saturate(dot(r,cool)),32.);
    let sky=vec3f(.38,.49,.64)*(.28+.72*max(0.,n.y));
    let light=sky+.86*env*env+spec*1.3;
    let occlusion=1.-.52*smoothstep(.404,.599,w.world.y);
    var color=light*select(.59,1.32,rim);
    if(w.material==2u){color=light*.115;}
    if(w.material==3u){
        let groove=.93+.07*sin(radial*1350.);
        let row=round((radial-.121)/.019);
        let angle=atan2(w.disc.y,w.disc.x)*4.775+row*.29;
        let hole=length(vec2f(radial-.121-.019*row,(fract(angle)-.5)*radial*.20944));
        let holes=select(1.,smoothstep(.002,.004,hole),row>=0. && row<=2.);
        color=vec3f(.077,.082,.09)*groove*holes*(1.-smoothstep(.15,.19,radial));
    }
    if(w.material==4u){color=vec3f(.009,.013,.019)+light*.035;}
    if(w.material==5u){color=vec3f(.42,.029,.013)*(.34+light+vec3f(.42*abs(n.y)));}
    return vec4f(mix(color*occlusion,vec3f(.047,.062,.088),1.-exp(-extinction()*length(p))),1.);
}

struct Exposure {
    @location(0) color:vec4f,
    @location(1) motion:vec4f
}
fn displacement(world:vec3f,delta:vec3f)->vec4f{
    let a=project(world);
    let b=project(world-delta);
    let speed=(a.xy/a.w-b.xy/max(.08,b.w))*vec2f(.5,-.5)*f.size;
    return vec4f(clamp(speed,vec2f(-2048.),vec2f(2048.)),a.w,1.);
}
@fragment fn paint(b:Hit)->@location(0) vec4f{return paintColorAt(b);}
@fragment fn metal(w:WheelHit)->@location(0) vec4f{return metalColorAt(w);}
@fragment fn paintMoving(b:Hit)->Exposure{
    return Exposure(paintColorAt(b),displacement(b.world,f.motion[b.vehicle].xyz));
}
@fragment fn metalMoving(w:WheelHit)->Exposure{
    let motion=f.motion[w.vehicle];
    var delta=motion.xyz;
    if(w.material!=5u){
        // The rotor turns with the wheel. Only the caliper stays on the axle.
        let pose=vehiclePose(i32(w.vehicle));
        let angle=(pose.w-motion.w)/.344;
        let cs=vec2f(cos(angle),sin(angle));
        let previous=w.disc.x*cs+w.disc.y*vec2f(-cs.y,cs.x);
        let centerZ=c.eye.z-f.cameraZ+pose.y;
        delta.y+=w.world.y-.344-previous.x;
        delta.z+=w.world.z-centerZ-sign(w.world.z-centerZ)*1.43-previous.y*pose.z;
    }
    return Exposure(metalColorAt(w),displacement(w.world,delta));
}
