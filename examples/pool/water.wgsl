struct State {
    eye:vec4f, forward:vec4f, right:vec4f, up:vec4f,
    sun:vec4f, // xyz toward light, w flat refracted slope
    water:vec4f, // depth, amplitude, inverse clarity, mode
    touch:vec4f, // xz in metres, impulse, simulation step
}
@group(0) @binding(0) var<uniform> f: State;
@group(0) @binding(1) var<storage,read> wave:array<vec2f>;
@group(0) @binding(2) var<storage,read_write> next:array<vec2f>;
fn index(p:vec2i)->u32 {
    let k=(p+320)%160;
    return u32(k.y*160+k.x);
}
fn height(p:vec2i)->f32 {return wave[index(p)].x;}
@compute @workgroup_size(8,8) fn stepWave(@builtin(global_invocation_id) id:vec3u){
    let p=vec2i(id.xy);
    let i=index(p);
    let h=wave[i];
    let lap=height(p+vec2i(1,0))+height(p-vec2i(1,0))+
            height(p+vec2i(0,1))+height(p-vec2i(0,1))-4.*h.x;
    // A periodic zero-sum kick avoids pumping the mean height on long drags.
    let r=vec2f(p)*(6./160.)-3.-f.touch.xy;
    let delta=r-6.*round(r/6.);
    let radius=dot(delta,delta)*102.;
    let impulse=f.touch.z*(1.-radius)*exp(-radius);
    // Preserve the wind sea while dissipating short waves.
    let wind=sin(dot(vec2f(p),vec2f(.23561945,.19634954))-.12225*f.touch.w);
    next[i]=vec2f(h.x+.99997*(h.x-h.y)+.16*lap+impulse+.00000026*wind,h.x);
}

@group(0) @binding(3) var<storage,read> w:array<vec4f>;
struct Result {a:vec4f,b:vec4f,c:vec4f}
fn infer(a:vec4f,b:vec4f,heads:u32)->Result {
    var x:array<vec4f,8>;
    x[0]=a; x[1]=b;
    var base=0u;
    for(var l=0u;l<2u;l++){
        let count=select(8u,2u,l==0u);
        let bias=base+count*32u;
        var y:array<vec4f,8>;
        for(var i=0u;i<8u;i++){
            var v=w[bias+i];
            for(var j=0u;j<count;j++){
                let k=base+j*32u+i;
                v+=x[j].x*w[k]+x[j].y*w[k+8]+x[j].z*w[k+16]+x[j].w*w[k+24];
            }
            y[i]=tanh(v);
        }
        base=bias+8u;
        x=y;
    }
    var out:array<vec4f,3>;
    for(var i=0u;i<heads;i++){
        var v=w[base+32u*heads+i];
        for(var j=0u;j<8u;j++){
            let k=base+j*4u*heads+i;
            v+=x[j].x*w[k]+x[j].y*w[k+heads]+x[j].z*w[k+2*heads]+x[j].w*w[k+3*heads];
        }
        out[i]=v;
    }
    return Result(out[0],out[1],out[2]);
}

@group(0) @binding(4) var lut:texture_storage_2d_array<rgba16float,write>;
@compute @workgroup_size(8,8) fn medium(@builtin(global_invocation_id) id:vec3u){
    let d=10.*f32(id.x)/127.;
    let z=4.*f32(id.y)/127.;
    let k=f.water.z;
    let val=infer(vec4f(d*.2-1.,z*.5-1.,k-1.,(f.sun.y-.73)*4.),
                  vec4f(k*d*.1,k*z*.25,exp(-d),exp(-z)),3);
    textureStore(lut,id.xy,0,vec4f(val.a.xyz,1));
    textureStore(lut,id.xy,1,vec4f(val.a.w,val.b.xy,1));
    textureStore(lut,id.xy,2,vec4f(val.b.zw,val.c.x,1));
}
struct Facet {red:vec2f,green:vec2f,blue:vec2f,h:f32,flux:f32}
@group(0) @binding(5) var<storage,read_write> result:array<Facet>;
@group(0) @binding(6) var<storage,read> mesh:array<Facet>;
fn axis()->vec2f {return -normalize(f.sun.xz);}
fn rotate(d:vec2f)->vec2f {
    let u=axis();
    return u*d.x+vec2f(-u.y,u.x)*d.y;
}
fn slope(i:vec2i)->vec2f {
    return vec2f(height(i+vec2i(1,0))-height(i-vec2i(1,0)),
                 height(i+vec2i(0,1))-height(i-vec2i(0,1)))*(160./12.)*f.water.y;
}
@compute @workgroup_size(8,8) fn beam(@builtin(global_invocation_id) id:vec3u){
    let i=vec2i(id.xy);
    let s=slope(i);
    let a=axis();
    let p=clamp(dot(s,a),-.56,.56);
    let q=clamp(dot(s,vec2f(-a.y,a.x)),-.56,.56);
    let c=f.sun.y;
    let val=infer(vec4f(3.*p,3.*q,(c-.73)*4.,3.*p*c),
                  vec4f(3.*q*c,12.*p*q,10.*p*p,10.*q*q),2);
    let g=rotate(val.a.xy*.1);
    result[index(i)]=Facet(g+rotate(val.a.zw/130.),g,g+rotate(val.b.xy/130.),
        height(i)*f.water.y,max(0.,1.+p*length(f.sun.xz)/c));
}
struct Vertex {
    @builtin(position) pos:vec4f, @location(0) uv:vec2f, @location(1) power:vec3f
}
@vertex fn project(@builtin(vertex_index) id:u32,@builtin(instance_index) inst:u32)->Vertex{
    let p=vec2i(i32(id%197u),i32(id/197u))-18;
    let face=mesh[index(p)];
    let band=inst%3u;
    let d=f.water.x*f32(inst/3u+1u)*.2;
    let delta=select(select(face.red,face.green,band==1u),face.blue,band==2u);
    let origin=vec2f(p)/160.;
    let uv=origin+(delta*(d+face.h)+axis()*f.sun.w*face.h)/6.;
    let rgb=vec3f(vec3u(0,1,2)==vec3u(band));
    return Vertex(vec4f((uv*2.-1.)*vec2f(1,-1),0,1),origin,face.flux*rgb);
}
@fragment fn density(v:Vertex)->@location(0) vec4f {
    let a=dpdx(v.uv)*384.;
    let b=dpdy(v.uv)*384.;
    let magnification=abs(a.x*b.y-a.y*b.x);
    return vec4f(v.power*min(17.,magnification),0.);
}

@group(0) @binding(7) var light:texture_2d_array<f32>;
@group(0) @binding(8) var paths:texture_2d_array<f32>;
@group(0) @binding(9) var linear:sampler;
@group(0) @binding(10) var periodic:sampler;

fn hash(p:vec2f)->f32 {
    var k=fract(vec3f(p.xyx)*vec3f(.1031,.1030,.0973));
    k+=dot(k,k.yzx+33.33);
    return fract((k.x+k.y)*k.z);
}
fn noise(x:vec2f)->f32 {
    let i=floor(x);
    let t=smoothstep(vec2f(0),vec2f(1),fract(x));
    return mix(mix(hash(i),hash(i+vec2f(1,0)),t.x),
               mix(hash(i+vec2f(0,1)),hash(i+1.),t.x),t.y);
}
fn sky(d:vec3f)->vec3f {
    let along=dot(d,f.sun.xyz);
    let horizon=pow(1.-clamp(d.y,0.,1.),3.);
    var col=mix(vec3f(.13,.51,.96),vec3f(1.38,1.77,1.83),horizon);
    let p=d.xz/max(.07,d.y);
    let cloud=noise(p*1.7)+.37*noise(4.*p)+.14*noise(11.*p);
    col=mix(col,vec3f(2.4,2.35,2.18),smoothstep(.82,1.2,cloud)*.82);
    let m=noise(d.xz*4.)*.18+noise(d.xz*18.)*.055;
    if(d.y<m){col=vec3f(.14,.31,.38)+.12*noise(d.xz*50.);}
    if(d.y<.07+noise(d.xz*27.)*.06){col=vec3f(.025,.12,.097)+vec3f(.15,.17,.04)*noise(d.xz*60.);}
    return col+vec3f(1.,.84,.55)*(pow(max(0.,along),24.)*2.+pow(max(0.,along),850.)*28.+smoothstep(.99978,.99992,along)*180.);
}
fn normal(q:vec2f)->vec3f{
    let st=(q+3.)*(160./6.);
    let i=vec2i(floor(st));
    let t=fract(st);
    let s=mix(mix(slope(i),slope(i+vec2i(1,0)),t.x),
                mix(slope(i+vec2i(0,1)),slope(i+1),t.x),t.y);
    return normalize(vec3f(-s.x,1.,-s.y));
}
// A four-tap bilinear reconstruction approximates the photon map filter.
@group(0) @binding(11) var filtered:texture_storage_2d_array<rgba16float,write>;
@compute @workgroup_size(8,8) fn smoothFlux(@builtin(global_invocation_id) id:vec3u){
    let uv=(vec2f(id.xy)+.5)/384.;
    let k=i32(id.z);
    let a=vec2f(.385,.385)/384.;
    let b=vec2f(.385,-.385)/384.;
    let value=textureSampleLevel(light,periodic,uv+a,k,0.)+
        textureSampleLevel(light,periodic,uv-a,k,0.)+
        textureSampleLevel(light,periodic,uv+b,k,0.)+
        textureSampleLevel(light,periodic,uv-b,k,0.);
    textureStore(filtered,id.xy,k,value*.25);
}
fn focused(p:vec3f)->vec3f {
    let z=max(0.,-p.y);
    let uv=(p.xz-axis()*f.sun.w*z)/6.+.5;
    let count=select(5,10,f.water.w==2.);
    let t=clamp(z/f.water.x,0.,1.)*f32(count);
    let k=i32(floor(t));
    let lo=textureSampleLevel(light,periodic,uv,max(0,k-1),0.).rgb;
    let hi=textureSampleLevel(light,periodic,uv,min(count-1,k),0.).rgb;
    return mix(select(lo,vec3f(1),k==0),hi,fract(t));
}
fn transport(d:f32,z:f32,kind:i32)->vec3f {
    let uv=(vec2f(d*.1,z*.25)*127.+.5)/128.;
    return max(vec3f(0),textureSampleLevel(paths,linear,uv,kind,0.).rgb);
}
fn sphere(i:i32)->vec4f{
    if(i==0){return vec4f(-.85,.86-f.water.x,.04,.86);}
    return vec4f(.91,.48-f.water.x,-.75,.48);
}
fn visibility(p:vec3f)->f32 {
    let source=p.xz+p.y*f.sun.w*axis();
    var lit=1.-smoothstep(2.86,3.06,max(abs(source.x),abs(source.y)));
    let sun=normalize(vec3f(-axis().x*f.sun.w,1.,-axis().y*f.sun.w));
    for(var i=0;i<2;i++){
        let s=sphere(i);
        let v=s.xyz-p;
        let t=dot(v,sun);
        lit*=mix(1.,smoothstep(s.w-.065,s.w+.065,length(v-sun*t)),smoothstep(.04,.24,t));
    }
    return lit;
}
fn tiles(uv:vec2f,wall:bool,dist:f32)->vec3f {
    let x=uv*5.;
    let ij=floor(x);
    let r=hash(ij);
    var color=mix(vec3f(.36,.68,.76),vec3f(.69,.89,.91),r);
    if(wall && (ij.y==1. || ij.y==3. || (ij.y==2. && (ij.x%2.)==0.))){
        color=mix(vec3f(.018,.12,.28),vec3f(.02,.32,.56),r);
    }
    let t=abs(fract(x)-.5);
    let edge=max(t.x,t.y);
    color*=.95+.06*noise(x*3.)+.05*hash(floor(uv*550.));
    color+=vec3f(.12)*smoothstep(.438,.48,edge);
    let width=clamp(dist*3.5/f.up.w,.012,.13);
    let grout=smoothstep(.482-width,.482+width,edge)-smoothstep(.518-width,.518+width,edge);
    return mix(color,vec3f(.155,.29,.31),grout);
}
struct Hit {d:f32,col:vec3f}
fn basin(o:vec3f,v:vec3f)->Hit {
    let dist=(sign(v.xz)*3.-o.xz)/v.xz;
    let floorD=select(100.,(-f.water.x-o.y)/v.y,v.y<-.00001);
    var t=min(floorD,min(dist.x,dist.y));
    let wall=t!=floorD;
    var n=select(vec3f(0,1,0),select(vec3f(0,0,-sign(v.z)),vec3f(-sign(v.x),0,0),t==dist.x),wall);
    var obj=-1;
    for(var i=0;i<2;i++){
        let s=sphere(i);
        let q=o-s.xyz;
        let b=dot(q,v);
        let det=b*b-dot(q,q)+s.w*s.w;
        if(det>0. && -b-sqrt(det)>.001 && -b-sqrt(det)<t){
            t=-b-sqrt(det); obj=i; n=normalize(q+v*t);
        }
    }
    let p=o+v*t;
    let uv=select(p.xz,vec2f(select(p.x,p.z,t==dist.x),-p.y),wall);
    var base=tiles(uv,wall,t+abs(o.y-f.eye.y));
    if(obj==0){base=vec3f(.92,.858,.713);}
    if(obj==1){base=vec3f(1.45,.244,.04);}
    let sun=normalize(vec3f(-axis().x*f.sun.w,1.,-axis().y*f.sun.w));
    let ndl=max(0.,dot(sun,n));
    let shadow=visibility(p);
    let side=max(0.,3.-max(abs(p.x),abs(p.z)));
    var ao=(.5+.5*smoothstep(0.,.42,side+select(0.,1.,wall)))*
           (.55+.45*smoothstep(0.,.46,p.y+f.water.x+select(1.,0.,wall)));
    for(var i=0;i<2;i++){
        if(i!=obj){
            let s=sphere(i);
            ao*=1.-.8*exp(-max(0.,length(p-s.xyz)-s.w)*4.);
        }
    }
    var flux=vec3f(1);
    var bounce=vec3f(.058,.15,.18);
    let z=max(-p.y,0.);
    var attenuation=exp(-vec3f(.55,.24,.165)*z*f.water.z/sun.y);
    if(f.water.w>.5){
        flux=focused(p);
        attenuation=transport(0.,z,1)/f.water.z;
        bounce=transport(min(side,p.y+f.water.x+.15),z,2)*.46;
    }
    let gloss=select(.08,.45,obj>=0)*pow(max(0.,dot(n,normalize(sun-v))),95.);
    let direct=(base*ndl+gloss)*shadow*attenuation*flux*vec3f(1.46,1.35,1.17);
    let indirect=base*(vec3f(.03,.075,.11)+bounce*(.72+.28*n.y))*ao;
    return Hit(t,direct*ao+indirect);
}
fn water(o:vec3f,v:vec3f,d:f32,col:vec3f)->vec3f {
    if(f.water.w<.5){
        let tr=exp(-vec3f(.55,.24,.165)*d*f.water.z);
        return col*tr+vec3f(.015,.22,.29)*(1.-tr);
    }
    let tr=min(vec3f(1),transport(d,0.,0));
    var scatter=vec3f(0);
    let sun=normalize(vec3f(-axis().x*f.sun.w,1.,-axis().y*f.sun.w));
    let phase=.40+3.2*pow(max(0.,dot(v,sun)),8.);
    let jitter=.38+.24*hash(floor((v.xy+1.)*1300.));
    let steps=select(28,96,f.water.w==2.);
    for(var i=0;i<steps;i++){
        let s=d*(f32(i)+jitter)/f32(steps);
        let p=o+s*v;
        let lightPower=focused(p)*visibility(p);
        scatter+=transport(s,-p.y,1)*(.14+phase*lightPower);
    }
    return col*tr+scatter*vec3f(.042,.127,.143)*d/f32(steps);
}
fn fresnel(c:f32,t:f32,ratio:f32)->f32 {
    let rs=(ratio*c-t)/(ratio*c+t);
    let rp=(c-ratio*t)/(c+ratio*t);
    return .5*(rs*rs+rp*rp);
}
fn scene(o:vec3f,v:vec3f)->vec3f{
    let hit= -o.y/v.y;
    let p=o+hit*v;
    let inside=max(abs(p.x),abs(p.z))<3.;
    if(o.y<0.){
        let h=basin(o,v);
        if(v.y<=0. || h.d<hit || !inside){return water(o,v,h.d,h.col);}
        let n=-normal(p.xz);
        let rd=reflect(v,n);
        let r=normalize(vec3f(rd.x,-max(.001,abs(rd.y)),rd.z));
        let b=basin(p,r);
        let reflected=water(p,r,b.d,b.col);
        let a=refract(v,n,1.335);
        var col=reflected;
        if(a.y>0.){
            let F=fresnel(abs(dot(v,n)),abs(dot(a,n)),1.335);
            col=mix(sky(a),reflected,F);
        }
        return water(o,v,hit,col);
    }
    if(v.y>=0.){return sky(v);}
    if(!inside){
        let edge=max(abs(p.x),abs(p.z))-3.;
        let uv=p.xz*1.43;
        let seam=max(abs(fract(uv.x)-.5),abs(fract(uv.y)-.5));
        var stone=vec3f(1.04,.935,.748)*(.81+.13*noise(uv*6.)+.06*hash(floor(uv*380.)));
        stone*=1.-.38*smoothstep(.493,.5,seam);
        if(edge<.19){stone=vec3f(1.12,1.04,.87)*(.85+.13*noise(p.xz*63.));}
        return stone*(.74+.26*smoothstep(0.,.038,edge));
    }
    let n=normal(p.xz);
    let r=reflect(v,n);
    let a=refract(v,n,1./1.335);
    let h=basin(p,a);
    let F=fresnel(max(.001,-dot(v,n)),abs(dot(a,n)),1./1.335);
    return mix(water(p,a,h.d,h.col),sky(r),F);
}
@vertex fn screen(@builtin(vertex_index) id:u32)->@builtin(position) vec4f {
    return vec4f(f32((id<<1u)&2u)*2.-1.,f32(id&2u)*2.-1.,0.,1.);
}
@fragment fn shade(@builtin(position) pos:vec4f)->@location(0) vec4f {
    let uv=(pos.xy/vec2f(f.right.w,f.up.w)-.5)*vec2f(2.,-2.);
    let v=normalize(f.forward.xyz+f.eye.w*(uv.x*f.right.xyz*f.right.w/f.up.w+uv.y*f.up.xyz));
    let rgb=max(vec3f(0),scene(f.eye.xyz,v));
    let color=1.-exp(-rgb*1.39);
    return vec4f(pow(color,vec3f(.494)),1.);
}
