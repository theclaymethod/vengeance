// Decode the Vengeance relief once. This supplies broad undulations below
// the aggregate. Surface gradients come from the evolving water depth.
@group(0) @binding(1) var atlas:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn bake(@builtin(global_invocation_id) id:vec3u){
    let r=neural(Patch((vec2f(id.xy)+.5)/256.));
    textureStore(atlas,id.xy,vec4f(r.tilt,r.height,r.roughness));
}
@group(0) @binding(9) var cars:texture_2d<f32>;
@group(0) @binding(10) var mirrored:texture_2d<f32>;
@group(0) @binding(11) var edgeSampler:sampler;
@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
    return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.,1,1);
}
fn circle(p:vec2f,r:f32)->f32{
    return 1.-smoothstep(.64*r,1.28*r,length(p));
}
fn lens(d:vec2f,r:f32)->f32{
    let t=length(d)/r;
    return .56*circle(d,r)+.19*exp(-sq((t-.86)*6.))+.33*exp(-t*.74)+.04*exp(-t*.18);
}
struct Lamp {pos:vec2f,r:f32,c:vec3f}
fn lamp(i:i32,aspect:f32)->Lamp {
    let k=min(aspect,1.46);
    let side=f32(i%2)*2.-1.;
    if(i<4||i>=16){
        let index=select(i/2,2+(i-16)/2,i>=16);
        let car=vehiclePose(index);
        let z=car.y-profile(index).z;
        let a=focal()/max(.25,z);
        let back=i%4>=2;
        let h=select(.69,profile(index).w-.16,back);
        let visibility=smoothstep(.28,1.05,z)*(1.-smoothstep(14.,33.,z)*.81);
        return Lamp(vec2f(car.x+side*.69*profile(index).y,eye-h)*a,.005+min(.054,.068*a),
            select(white*3.4,red*2.34,back)*visibility);
    }
    if(i==4){return Lamp(vec2f(-.335*k,-.174),.017,amber*3.2);}
    if(i==5){return Lamp(vec2f(.383*k,-.116),.012,cyan*1.35);}
    if(i==6){return Lamp(vec2f(.044*k,-.085),.009,amber*1.5);}
    if(i==7){return Lamp(vec2f(-.019*k,-.054),.007,red*2.2);}
    let depth=1./(1.+floor(f32(i-8)*.5)*.7);
    return Lamp(vec2f(side*.29*k,-.123)*depth,.009*depth+.002,amber*1.3);
}
fn city(p:vec2f,aspect:f32)->vec3f{
    let k=min(aspect,1.46);
    let sky=vec3f(.034,.068,.115)*exp(p.y*4.);
    var c=sky;
    for(var i=0;i<3;i++){
        let x=p.x*(21.-f32(i)*5.)+f32(i*7);
        let h=(.045+.28*hash(vec2f(floor(x),f32(i))))*mix(.38,1.,smoothstep(.04,.38,abs(p.x)));
        let wall=smoothstep(-h-.014,-h+.014,p.y);
        let st=p*vec2f(58.,83.)+f32(i)*.31;
        let choice=hash(floor(st)+f32(i));
        let lit=smoothstep(.81,.995,choice);
        let light=mix(amber,white,hash(floor(st)+12.));
        c=mix(c,vec3f(.004,.007,.012)+light*lit*.078*circle(fract(st)-.5,.59),wall*.87);
    }
    // Haze near the vanishing point and soft, out-of-focus windows.
    c+=vec3f(.044,.047,.064)*exp(-abs(p.x)*3.+p.y*10.);
    for(var i=0;i<64;i++){
        let j=f32(i);
        let a=hash(vec2f(j,8.));
        let b=hash(vec2f(j,6.));
        let t=hash(vec2f(j,4.));
        let q=vec2f((a-.5)*1.35*k,-.014-b*b*(.06+.16*abs(a-.5)));
        let color=select(mix(amber,white,t*t),cyan,t>.94);
        c+=color*lens(p-q,.003+.008*t)*(.085+.61*sq(b));
    }
    return c;
}
fn readings(q:vec2f,s:vec4f)->vec3f{
    let flow=textureSampleLevel(pipes,edgeSampler,waterUV(q),0.);
    let v=flow.yw-flow.xz;
    let speed=length(v);
    var c=vec3f(.018,.027,.046);
    if(f.mode==1.){
        c+=mix(vec3f(0.,.14,.48),vec3f(.075,.88,.98),smoothstep(.1,5.,s.x))*smoothstep(.0,.29,s.x);
        c+=vec3f(.08,.16,.21)*fract(s.x*2.)*smoothstep(0.,.31,s.x);
    }else if(f.mode==2.){
        let spacing=vec2f(.29,.46);
        let mid=(floor(q/spacing)+.5)*spacing;
        var avg=vec2f(0.);
        for(var k=-1;k<=1;k++){
            for(var j=-1;j<=1;j++){
                let flux=textureSampleLevel(pipes,edgeSampler,waterUV(mid+vec2f(f32(k),f32(j))*.036),0.);
                avg+=flux.yw-flux.xz;
            }
        }
        let dir=normalize(avg+vec2f(1e-7));
        let u=(q-mid)/spacing;
        let along=dot(u,dir);
        let side=abs(dot(u,vec2f(dir.y,-dir.x)));
        let line=max(side-.022,abs(along)-.28);
        let tip=max(abs(side-(.29-along)*.83)-.029,abs(along-.206)-.09);
        let arrow=(1.-smoothstep(0.,.025,min(line,tip)))*smoothstep(.002,.047,length(avg));
        c+=vec3f(.006,.25,.53)*min(1.,speed*5.)+vec3f(.07,.36,.31)*smoothstep(.11,.5,speed);
        c+=vec3f(.72,.93,.93)*arrow;
    }else{
        let tile=textureSampleLevel(relief,lin,q*.47+.18,0.);
        let slope=vec2f(.5)-tile.xy;
        let b=smoothstep(-2.8,4.,s.y);
        c+=mix(vec3f(.014,.033,.07),vec3f(.92,.61,.25),b)*(.78+slope.x);
        c+=.084*smoothstep(.89,1.,fract(s.y*2.));
    }
    for(var j=0;j<4;j++){
        let car=vehiclePose(j);
        let relative=abs(q-car.xy);
        let outline=max(relative.x-profile(j).y,relative.y-profile(j).z);
        c=mix(c,vec3f(.002,.009,.021),.42*(1.-smoothstep(-.02,.02,outline)));
        c+=vec3f(.53,.64,.67)*(1.-smoothstep(.003,.02,abs(outline)));
        let tread=abs(abs(q-car.xy)-axle(j));
        let stamp=(1.-smoothstep(.72,1.,length(tread/vec2f(.132,.185))));
        c=mix(c,vec3f(1.,.98,.92),stamp);
    }
    return c;
}
@fragment fn street(@builtin(position) pixel:vec4f)->@location(0) vec4f {
    let uv=pixel.xy/f.size;
    let aspect=f.size.x/f.size.y;
    let p=(uv-vec2f(.5,horizon))*vec2f(aspect,1.);
    let grain=hash(pixel.xy);
    let y=max(p.y,.001);
    let q=vec2f(p.x,focal())*(eye/y);
    if(f.mode>0.){
        let top=vec2f((uv.x-.5)*min(7.5,12.*aspect),(1.-uv.y)*12.);
        let sample=textureSampleLevel(pool,edgeSampler,waterUV(top),0.);
        return vec4f(readings(top,sample),1.);
    }
    let block=textureSampleLevel(relief,lin,q*.47+.18,0.);
    var c=vec3f(0.);
    if(p.y<.046){c=city(vec2f(p.x,min(0.,p.y)),aspect);}
    if(p.y>0.){
        let coarse=noise(q*vec2f(3.6,4.6));
        let mid=noise(q*13.);
        let grit=noise(q*66.);
        let stone=noise(q*137.);
        let sand=noise(q*302.);
        let aggregate=.29*grit+.46*stone+.25*sand;
        let coord=waterUV(q);
        let near=(1.-smoothstep(10.,12.7,q.y))*(1.-smoothstep(3.38,3.8,abs(q.x)));
        let state=textureSampleLevel(pool,edgeSampler,coord,0.);
        let depth=mix(f.rain*3.,state.x,near);
        let wet=mix(f.rain,state.z,near);
        let h=depth-(1.28*aggregate+.36*mid+.55*grit);
        let puddle=smoothstep(-.25,.45,h);
        let dry=1.-wet;
        let edge=abs(h)*.09;
        let water=wet*(.48+.52*puddle);
        let fleck=smoothstep(.37,.72,aggregate);
        let irregularity=(grit-.5)*.009+(stone-.5)*.005+(coarse-.5)*.016;
        let paintX=q.x+.24+irregularity;
        let stripe=abs(abs(paintX)-.046);
        let paint=(1.-smoothstep(.029,.032+.001/y,stripe))
                 *smoothstep(.22,.44,aggregate+.14*(mid-.5));
        let road=vec3f(.062,.076,.094)*(.21+.95*fleck+.33*mid);
        let yellow=vec3f(.98,.51,.095)*(.27+.84*aggregate);
        let diffuse=mix(road,yellow,paint)*(.78+.42*coarse);
        let tint=vec3f(.43,.56,.76)+amber*.26*(1.-uv.x);
        var ground=diffuse*tint*(.94-.76*water)*(.33+.67*grain);
        let step=1./vec2f(grid);
        let a=textureSampleLevel(pool,edgeSampler,coord-vec2f(step.x,0.),0.);
        let b=textureSampleLevel(pool,edgeSampler,coord+vec2f(step.x,0.),0.);
        let d=textureSampleLevel(pool,edgeSampler,coord-vec2f(0.,step.y),0.);
        let e=textureSampleLevel(pool,edgeSampler,coord+vec2f(0.,step.y),0.);
        let ripple=clamp(vec2f(a.x+a.y-b.x-b.y,d.x+d.y-e.x-e.y)*near,vec2f(-1.),vec2f(1.));
        let normal=(block.xy-.5)*.098+(vec2f(mid,coarse)-.5)*.084;
        let facets=vec2f(stone+grit-1.,sand+grain-1.);
        let slope=normal*(1.-puddle*.88)+facets*mix(.121,.009,puddle)+ripple*puddle*.099;
        let rough=mix(.041+.036*block.w,.005,puddle)+.085*dry;
        let facing=pow(1.-min(1.,y),3.);
        ground+=water*(.023+.18*facing)*vec3f(.21,.39,.64)*(.34+.74*puddle);
        let focus=smoothstep(.01,.23,y);
        let breakup=mix(.57,mix(.031+1.65*sq(fleck)*grain,.84+.23*grain,puddle),focus);
        ground=mix(vec3f(.016,.019,.029)+paint*.016,ground,focus*.84+.16);
        let offset=slope*vec2f(.55/aspect,1.)*(.13+y);
        let mirror=textureSampleLevel(mirrored,edgeSampler,uv+offset,0.);
        ground+=(mirror.rgb*.48-ground*mirror.a)*water*(.21+.68*puddle);
        for(var i=0;i<20;i++){
            let l=lamp(i,aspect);
            var power=1.;
            var pos=l.pos;
            if(i<4||i>=16){
                let index=select(i/2,2+(i-16)/2,i>=16);
                let z=vehiclePose(index).y-profile(index).z;
                pos.y=-focal()*(eye+select(.69,profile(index).w-.16,i%4>=2))/max(.25,z);
                power=smoothstep(-.02,.05,y+focal()*(.04-eye)/max(.25,z));
            }
            let dx=p.x-l.pos.x;
            let dy=y+pos.y;
            let w=l.r+rough*(.48+1.45*y)+.018*(1.-focus);
            let shift=slope.x*(.54+1.69*y)*mix(.05,1.,focus);
            let along=dy+slope.y*(.38+2.*y)*mix(.05,1.,focus);
            let spread=exp(-sq((dx+shift)/w));
            let shine=exp(-sq(along/(l.r+rough*1.9)));
            let trail=exp(-abs(along)*mix(4.9,7.8,puddle));
            let beam=spread*(shine*1.6+trail*(.34+.55*grain));
            let halo=exp(-abs(dx+shift*.41)/(w*2.8)-y*5.);
            ground+=power*l.c*((beam*breakup+.055*halo)*water+(.009+.012*grain*focus)*halo*dry);
        }
        ground+=vec3f(.095,.136,.186)*wet*exp(-edge*175.)*grain;
        for(var i=0;i<4;i++){
            let delta=abs(q-vehiclePose(i).xy);
            ground*=1.-.91*(1.-smoothstep(.71,1.22,max(delta.x/profile(i).y,delta.y/profile(i).z)));
        }
        ground+=min(1.,state.w)*near*vec3f(.22,.32,.43)*grain;
        c=mix(c,ground,smoothstep(0.,.046,p.y));
    }
    var car=textureSampleLevel(cars,edgeSampler,uv,0.);
    if(p.y<.4){
        let px=vec2f(.91,0.)/f.size;
        let py=vec2f(0.,.91)/f.size;
        let blur=textureSampleLevel(cars,edgeSampler,uv+px,0.)+textureSampleLevel(cars,edgeSampler,uv-px,0.)
                +textureSampleLevel(cars,edgeSampler,uv+py,0.)+textureSampleLevel(cars,edgeSampler,uv-py,0.);
        car=mix(car,blur*.25,.48);
    }
    c=c*(1.-car.a)+car.rgb;
    if(p.y<.2){
        for(var i=0;i<20;i++){
            let l=lamp(i,aspect);
            let d=p-l.pos;
            var glow=1.-car.a;
            if(i<4||i>=16){
                let own=vehiclePose(select(i/2,2+(i-16)/2,i>=16));
                let other=vehiclePose(select(2+i/2,(i-16)/2,i>=16));
                let occluded=own.y>other.y&&other.y>1.4;
                glow=.48*select(1.,1.-car.a,occluded);
            }
            c+=l.c*glow*(lens(d,l.r)+.072*exp(-abs(d.y)*305.-abs(d.x)*13.));
            if(i<2||i==16||i==17){
                let cone=1.-smoothstep(.0,.066+.73*max(.0,d.y),abs(d.x));
                c+=l.c*glow*f.rain*.086*cone*exp(-abs(d.y)*11.)*smoothstep(-.01,.034,d.y);
            }
        }
    }
    // Short exposure, with brighter rain in the headlight beams.
    for(var j=0;j<2;j++){
        let k=f32(j);
        let t=p+vec2f(.16*p.y,0.);
        let a=t*vec2f(116.+k*51.,8.+k*6.);
        let col=floor(a.x);
        let b=a-vec2f(0.,f.time*(9.+4.*hash(vec2f(col,2.)))+hash(vec2f(col,8.))*28.);
        let id=floor(b);
        let diff=fract(b)-.5;
        let dx=diff.x+.7*(hash(id)-.5);
        let streak=exp(-sq(dx*18.)-sq(diff.y*5.));
        let lit=min(1.,.078+dot(c,vec3f(.38,.49,.13)));
        c+=white*lit*streak*smoothstep(1.-.32*f.rain,1.0001,hash(id+31.))*.58;
    }
    let vignette=1.-.91*dot(uv-.5,uv-.5);
    c*=vignette*1.15;
    c=pow(c/(1.+c),vec3f(.49));
    return vec4f(c+.016*(grain-.5),1.);
}
