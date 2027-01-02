// The imported Slop City car vertex and autoPaint functions use this
// camera in avenue space. Reflect the camera for the road's planar pass.
struct Camera {eye:vec4f,params:vec4f}
@group(0) @binding(0) var<uniform> c:Camera;
fn project(p:vec3f)->vec4f{
    if(f.mode==4.){
        let q=studioTurn(p-vec3f(traffic[0].pose.x,0.,traffic[0].pose.y));
        return vec4f(vec2f(q.x,q.y-.99+.115*q.z)*2.*studioScale()/f.size+vec2f(0.,.11),.5+q.z*.1,1.);
    }
    let q=p-c.eye.xyz;
    let xy=2.*focal()*vec2f(q.x*f.size.y/f.size.x,q.y*c.params.w);
    return vec4f(xy+vec2f(0.,(1.-2.*horizon)*q.z),q.z-.08,q.z);
}
@vertex fn body(@builtin(instance_index) id:u32,@location(0) center:vec3f,
    @location(1) dims:vec3f,@location(2) code:vec2u,@location(3) shape:vec3f,
    @location(4) normal:vec3f,@location(5) material:f32,@location(6) local:vec3f)->Hit{
    let world=center+turn(shape,dims.x);
    return Hit(project(world),world,turn(normal,dims.x),local,
        vec2u(u32(material),code.y),vec2f(dims.z,f32(code.x)),id);
}
// Broad overhead strips reveal discontinuities in the panels and glass.
fn studioFinish(b:Hit,n:vec3f)->vec3f{
    let N=studioTurn(n);
    let r=reflect(normalize(vec3f(0.,-.115,1.)),N);
    let strip=exp(-sq((r.y-.42-.18*r.x)/.12))+.74*exp(-sq((r.y-.83)/.085));
    let edge=pow(1.-abs(dot(N,normalize(vec3f(0.,-.115,1.)))),4.);
    let diffuse=.26+.65*max(0.,dot(N,normalize(vec3f(-.62,.72,-.44))))+.24*N.y;
    let base=array<vec3f,6>(vec3f(.17,.29,.39),vec3f(.54,.61,.68),vec3f(.18,.29,.39),
        vec3f(.082,.112,.155),vec3f(.41,.107,.068),vec3f(.235,.31,.32))[u32(f.trim[b.vehicle])];
    let paint=base*diffuse+vec3f(.34*strip+.14*edge+.14*smoothstep(.06,.24,r.y));
    let m=b.code.x;
    let p=b.local;
    if(m==101u||m==109u){
        let post=abs(p.x)>.69&&(abs(p.z+.155)<.045||
            (f.trim[b.vehicle]>=4.&&abs(p.z+1.18)<.052));
        return select(vec3f(.014,.024,.034)+vec3f(.075,.11,.14)*max(0.,r.y)+.12*strip,vec3f(.009),post);
    }
    if(m==105u){return vec3f(1.8,2.,2.3);}
    if(m==104u){return vec3f(1.,.013,.005);}
    if(m==106u){return vec3f(.58);}
    if(m==103u){return vec3f(.12+.34*strip);}
    if(m==107u){return vec3f(.009+.022*step(.77,fract(p.y*55.)));}
    if(m!=100u){return vec3f(.008+.014*diffuse+.026*strip);}
    return paint;
}
// Coordinates here precede the axle and roof warp. The shut lines
// follow the same panels on every chassis and in the reflected camera.
fn detailing(b:Hit,color:vec3f,coat:vec3f,aa:f32)->vec3f{
    let family=f.trim[b.vehicle];
    let p=b.local;
    let x=abs(p.x);
    let m=b.code.x;
    let belt=array<f32,6>(1.,.948,.948,.99,1.12,1.12)[u32(family)];
    if(family==0.){return color;}
    var rgb=color;
    if(m==100u&&x>.79){
        let t=clamp((p.y-.345)/(belt-.345),0.,1.);
        let back=-.956-.39*t*t;
        let front=.875+.084*t;
        let seam=min(abs(p.z+.155-.028*(1.-t)),min(abs(p.z-front),abs(p.z-back)));
        if(p.y>.345&&p.y<belt+.02){
            rgb*=.31+.69*smoothstep(.002,.005+aa,seam);
            let grip=min(abs(p.z-.034),abs(p.z+1.016));
            let handle=length(vec2f(max(0.,grip-.067),p.y-belt+.116));
            rgb=mix(rgb,vec3f(.015),1.-smoothstep(.012,.016+aa,handle));
            if(family>=3.&&handle<.009){rgb=vec3f(.48);}
        }
        let arch=length(vec2f(abs(p.z)-1.43,p.y-.344));
        if(family>=4.&&arch<.428){rgb=vec3f(.022,.027,.031);}
        if(abs(p.z)<.99&&abs(p.y-.365)<.009){rgb*=.34;}
    }
    if(p.z>1.85){
        if(family<=2.&&m==107u&&p.y>.39){rgb=coat;}
        let emitting=f.mode==4.||f.lighting!=2.;
        if(family==2.&&m==100u&&x<.61&&abs(p.y-.687-.028*x*x)<.013){
            rgb=select(vec3f(.015),vec3f(1.3,1.58,1.77),emitting);
        }
        if(m==105u){
            if(family==1.&&x<.49){rgb=coat;}
            if(family==4.&&p.y<.79){rgb=vec3f(.012);}
            if(family==5.&&x>.69&&fract(x*28.)<.22){rgb*=.12;}
        }
        if(family>=3.&&(m==100u||m==107u||m==102u)){
            let size=select(.475,.598,family>=4.);
            let h=select(.524,.587,family>=4.);
            let bevel=select(.20,.74,family==5.);
            let edge=max(x-size+bevel*max(0.,abs(p.y-h)-.089),abs(p.y-h)-.185);
            if(edge<.017){
                let rib=select(fract(p.y*16.),fract(x*18.),family==5.);
                let metal=select(.07,.38,family==3.);
                rgb=vec3f(select(.008+metal*smoothstep(.76,.93,rib),.38,edge>0.));
            }
        }
    }
    return rgb;
}
fn paintColorAt(b:Hit)->vec4f{
    let aa=clamp(fwidth(b.local.z)*.58,.002,.012);
    let ray=normalize(b.world-c.eye.xyz);
    let n=normalize(b.normal);
    let key=max(0.,dot(n,normalize(vec3f(.38,1.,-.66))));
    if(b.code.x==19u){
        let radius=length(vec2f(abs(b.local.z)-1.43,b.local.y-.344));
        if(radius<.232){discard;}
        let rib=exp(-sq((radius-.245)*670.))+exp(-sq((radius-.288)*500.));
        let shine=pow(1.-saturate(abs(dot(ray,n))),3.);
        let rubber=(.008+.004*rib+.018*shine)*(.79+.21*n.y);
        if(f.mode==4.){return vec4f(vec3f(.006+.008*(1.+n.y)+.018*rib),1.);}
        return vec4f(mix(vec3f(rubber)*vec3f(.79,.87,1.),vec3f(.047,.062,.088),
            1.-exp(-extinction()*length(b.world-c.eye.xyz))),1.);
    }
    let base=autoPaint(b,ray,n,key*.08,true).rgb;
    if(f.mode==4.){
        let studio=studioFinish(b,n);
        var panel=b;
        panel.code.x=100u;
        return vec4f(detailing(b,studio,studioFinish(panel,n),aa),1.);
    }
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
        if(f.mobile<.5){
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
    }
    if(f.lighting==2.&&(kind==105u||kind==104u||kind==108u)){color=base*.034;}
    if(kind==105u&&f.lighting!=2.){color=base*vec3f(11.,15.,19.);}
    if((kind==104u||kind==108u)&&f.lighting!=2.){color=base*vec3f(6.,.41,.19);}
    color=detailing(b,color,paintColor(b.code.y)*.25,aa);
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
// Depth-tested streaks, in metres. Wind, terminal speed and exposure
// define the endpoints. The leading edge stops at the road.
fn rainfall(vi:u32,id:u32)->Droplet{
    let rebound=id>=2u*96u*112u;
    let fine=id>=96u*112u&&!rebound;
    let rainIndex=id%(96u*112u);
    let tile=select(vec2f(f32(rainIndex%96u)-48.,f32(rainIndex/96u)),
        vec2f(f32(rainIndex%48u)-24.,f32(rainIndex/48u)),rebound);
    let clock=rainClock(tile+select(0.,37.2,fine));
    let event=rainEvent(tile,floor(clock)+select(1.,0.,rebound)+select(0.,81.,fine));
    let remaining=(1.-fract(clock))*rainPeriod;
    let hidden=Droplet(vec4f(0.,0.,-1.,1.),vec2f(0.),vec4f(0.));
    let z=event.y-f.cameraZ;
    if(event.z>=f.rain||z<.38){return hidden;}
    let size=hash(event.xy*11.3);
    let speed=select(4.2+4.9*size,3.7+2.8*size,fine);
    let wind=-1.42+.32*sin(.76*f.time+.31*event.y)+.42*(hash(tile+3.2)-.5);
    var velocity=vec2f(wind,-speed);
    var head=vec2f(event.x,-eye)-remaining*velocity;
    if(rebound){
        let age=fract(clock)*rainPeriod;
        let duration=.07+.09*size;
        if(age>=duration||size<.36){return hidden;}
        let cell=vec2i(event.xy*50.)+vec2i(192,0);
        if(textureLoad(puddles,cell,0).x<1.2){return hidden;}
        let drift=.68*(hash(tile+4.)-.5);
        head=vec2f(event.x+age*drift,4.905*age*(duration-age)-eye);
        velocity=vec2f(drift,4.905*(duration-2.*age));
    }
    if(head.y>z*.56||abs(head.x)>z*.5*f.size.x/(f.size.y*focal())+.05){return hidden;}
    let uv=vec2f(f32(vi&1u),f32(vi>>1u))*2.-1.;
    let scale=focal()*f.size.y/z;
    let radius=select(.00046+.00072*size,.0017,rebound)*select(1.,.66,fine);
    let width=max(.86/scale,radius+.002*(1.-smoothstep(.5,2.,z)));
    let trail=min(.011,52./(speed*scale));
    let across=select(normalize(vec2f(speed,wind)),vec2f(1.,0.),rebound);
    let xy=head-velocity*(.5+.5*uv.y)*trail+across*width*uv.x;
    let pos=2.*focal()*xy*vec2f(f.size.y/f.size.x,1.);
    let clip=vec4f(pos+vec2f(0.,(1.-2.*horizon)*z),z-.08,z);
    let at=vec3f(head,z);
    let streetLamp=exp(-.16*sq(head.x+2.7)-.025*sq(event.y-6.));
    var light=white*.73+amber*streetLamp*1.65;
    for(var i=0;i<4;i++){
        let car=vehiclePose(i);
        let lamp=emitter(i,sign(head.x-car.x));
        let d=at-lamp;
        let reach=d.z*car.z;
        if(reach<0.){continue;}
        let cone=(d.xy+vec2f(0.,.07*reach))/(vec2f(.27,.16)+reach*vec2f(.41,.17));
        light+=lightPower(i,lamp.z)*exp(-dot(cone,cone))/(1.+.06*dot(d,d));
    }
    let fade=select(smoothstep(0.,.055,fract(clock)),1.,rebound);
    let opacity=min(.62,radius/width)*exp(-extinction()*z)*smoothstep(.38,1.2,z)*fade;
    return Droplet(clip,uv,vec4f(light,opacity));
}
@vertex fn spray(@builtin(vertex_index) vi:u32,@builtin(instance_index) id:u32)->Droplet{
    if(id>=5120u){return rainfall(vi,id-5120u);}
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
    let launch=v.xy+vec2f((profile(index).x+.05)*side,profile(index).w*axle-age*speed*v.z);
    let cell=vec2i((launch+vec2f(.07*side,0.)) *50.)+vec2i(192,0);
    let depth=textureLoad(puddles,clamp(cell,vec2i(0),vec2i(383,639)),0).x;
    let wet=smoothstep(.02,1.61,depth)*(1.-smoothstep(9.,12.6,launch.y));
    // Curl-potential vortex swirl in the tire slipstream wake: u = curl(Psi) lifts & curls spray plumes.
    let swirlPhase=age*18.+a*6.2831853+f.time*4.5;
    let swirlAmp=(.18+.32*g)*age*(1.-.45*age/duration);
    let vortexXY=vec2f(side*cos(swirlPhase),sin(swirlPhase)*v.z)*swirlAmp;
    let q=launch+vec2f(side*(.4+g*1.9),v.z*(a-.6)*1.6)*age+vortexXY;
    let h=4.905*age*(duration-age)+.019+max(0.,sin(swirlPhase)*.08*age*wet);
    let xy=vec2f(q.x,eye-h);
    let z=q.y-f.cameraZ;
    let uv=vec2f(f32(vi&1u),f32(vi>>1u))*2.-1.;
    let size=mix(.0018,.014,g*g)*(.38+wet);
    let pos=2.*focal()*(xy+uv*size)*vec2f(f.size.y/f.size.x,-1.);
    let clip=vec4f(pos+vec2f(0.,(1.-2.*horizon)*z),z-.08,z);
    let c=select(vec3f(.58,.84,1.14),vec3f(1.26,.42,.28),v.z>0.);
    return Droplet(clip,uv,vec4f(c,wet*(.22+.50*a)*(1.-age/duration)));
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
    let axle=f.profiles[i].w*select(-1.,1.,(id&2u)!=0u);
    let scale=f.lamps[i].w;
    let angle=select(f.poses[i].w/(.344*scale),0.,vertex.w>=5.);
    let cs=vec2f(cos(angle),sin(angle));
    let yz=vertex.y*cs+vertex.z*vec2f(-cs.y,cs.x);
    let width=f.profiles[i].x/.807;
    let x=vertex.x*width*side;
    let pose=carData.pose;
    let p=vec3f(pose.x+x*pose.z,(.344+yz.x)*scale,pose.y+(axle+yz.y*scale)*pose.z);
    return WheelHit(project(p),p,vertex.yz,u32(vertex.w),i);
}
fn metalColorAt(w:WheelHit)->vec4f{
    let ray=select(normalize(w.world-c.eye.xyz),normalize(turn(vec3f(0.,-.115,1.),-f.steer)),f.mode==4.);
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
    if(w.material==6u){return vec4f(.004,.005,.006,1.);}
    if(w.material==5u){color=vec3f(.42,.029,.013)*(.34+light+vec3f(.42*abs(n.y)));}
    if(f.mode==4.){return vec4f(color*(.8+.5*n.y),1.);}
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
    if(w.material<5u){
        // The rotor turns with the wheel. Only the caliper stays on the axle.
        let pose=vehiclePose(i32(w.vehicle));
        let scale=f.lamps[w.vehicle].w;
        let angle=(pose.w-motion.w)/(.344*scale);
        let cs=vec2f(cos(angle),sin(angle));
        let previous=w.disc.x*cs+w.disc.y*vec2f(-cs.y,cs.x);
        let centerZ=c.eye.z-f.cameraZ+pose.y;
        delta.y+=w.world.y-(.344+previous.x)*scale;
        delta.z+=w.world.z-centerZ-sign(w.world.z-centerZ)*f.profiles[w.vehicle].w-previous.y*pose.z*scale;
    }
    return Exposure(metalColorAt(w),displacement(w.world,delta));
}
