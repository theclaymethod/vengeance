// Decode the Relic relief once. This supplies broad undulations below
// the aggregate. Surface gradients come from the evolving water depth.
@group(0) @binding(1) var atlas:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn bake(@builtin(global_invocation_id) id:vec3u){
    let r=neural(Patch((vec2f(id.xy)+.5)/256.));
    textureStore(atlas,id.xy,vec4f(r.tilt,r.height,r.roughness));
}
// One continuous world patch. At 16:9 the visible 6 m disc reaches x = ±3.99 m.
// Store height in [-12,4] mm, reflectance, second height moment and grit.
@group(0) @binding(14) var stones:texture_2d<f32>;
@group(0) @binding(15) var crushed:texture_storage_2d<rgba8unorm,write>;
@group(0) @binding(16) var stoneSampler:sampler;
fn stoneUV(q:vec2f)->vec2f{return q/8.192+vec2f(.5,0.);}
@compute @workgroup_size(8,8)
fn crush(@builtin(global_invocation_id) id:vec3u){
    let q=(vec2f(id.xy)+.5)*.002-vec2f(4.096,0.);
    let reliefPatch=pavement(q);
    // Jittered, tilted fragments. Distance to the runner-up cuts polygonal
    // edges into the crowns and exposes bitumen between neighbouring chips.
    let grit=hash(vec2f(id.xy));
    let p=q*103.+.13*(grit-.5);
    var first=4.;
    var second=4.;
    var key=0.;
    var delta=vec2f(0.);
    for(var j=-1;j<=1;j++){
        for(var i=-1;i<=1;i++){
            let cell=floor(p)+vec2f(f32(i),f32(j));
            let v=p-cell-.12-.76*vec2f(hash(cell+7.),hash(cell+93.));
            let d=dot(v,v);
            if(d<first){
                second=first;first=d;key=hash(cell+51.);delta=v;
            }else{second=min(second,d);}
        }
    }
    let chip=smoothstep(.015,.29,second-first)*(1.-smoothstep(.13,.37,first));
    let tilt=dot(delta,vec2f(fract(17.*key),fract(31.*key))-.5);
    let pore=smoothstep(.68,.91,noise(q*182.+19.))*(1.-chip);
    let binder=.48+.46*grit+.5*(reliefPatch.z-.5)-1.85*pore;
    let size=fract(13.*key);
    // Keep the mean close to the original 1.1 mm puddle threshold.
    // Only the tallest broken faces reach through deeper standing water.
    let crown=1.02+.86*size+1.97*pow(size,14.)+tilt-.9*first+.38*(grit-.5);
    // Fracture a warped contour only where the surface has weathered.
    let warp=.044*noise(q*9.)+.012*noise(q*36.)+.003*grit;
    let fracture=(q+vec2f(warp,-warp))*1.43+17.;
    let field=noise(fracture);
    let gradient=vec2f(noise(fracture+vec2f(.01,0.)),noise(fracture+vec2f(0.,.01)))-field;
    let seam=.01*abs(field-.49)/max(.001,length(gradient));
    let weather=smoothstep(.52,.72,noise(q*1.81+9.));
    let crack=(1.-smoothstep(.0015,.008,seam))*weather;
    let h=clamp(mix(mix(binder,crown,chip),-12.,crack),-12.,4.);
    let tone=mix(.18+.15*grit,.32+.53*key+.12*grit,chip)*(1.-.84*pore)*(1.-.94*crack);
    textureStore(crushed,id.xy,vec4f((h+12.)/16.,tone,sq(h/4.),grit));
}
@compute @workgroup_size(8,8)
fn filterStone(@builtin(global_invocation_id) id:vec3u){
    let p=vec2i(id.xy)*2;
    textureStore(crushed,id.xy,.25*(textureLoad(stones,p,0)+textureLoad(stones,p+vec2i(1,0),0)
        +textureLoad(stones,p+vec2i(0,1),0)+textureLoad(stones,p+1,0)));
}
fn fragmentAt(q:vec2f,lod:f32)->vec4f{
    return textureSampleLevel(stones,stoneSampler,stoneUV(q),lod);
}
fn heightAt(q:vec2f,lod:f32)->f32{return fragmentAt(q,lod).x*16.-12.;}

// Descend from the tallest crown to the first crossing. At shallow angles
// even a millimetre moves the hit several texels. Refine the bracket once.
fn traceStone(q:vec2f,ray:vec2f,lod:f32,waterline:f32)->vec2f{
    if(waterline>=4.){return q-ray*waterline;}
    var z=4.;
    var gap=4.-max(waterline,heightAt(q-ray*z,lod));
    let steps=select(11,4,f.mobile>.5);
    let split=select(5,2,f.mobile>.5);
    let dzLo=select(.8,2.,f.mobile>.5);
    let dzHi=select(2.,4.,f.mobile>.5);
    for(var i=0;i<steps;i++){
        let dz=select(dzLo,dzHi,i>=split);
        z-=dz;
        let next=z-max(waterline,heightAt(q-ray*max(z,waterline),lod));
        if(next<=0.){
            z+=dz*(-next)/max(.0001,gap-next);
            break;
        }
        gap=next;
    }
    return q-ray*max(z,waterline);
}
fn obstruction(q:vec2f,h:f32,L:vec3f,lod:f32)->f32{
    var occlusion=0.;
    let steps=select(4,2,f.mobile>.5);
    let scale=select(1.,2.,f.mobile>.5);
    for(var i=1;i<=steps;i++){
        let fi=f32(i)*scale;
        let t=fi*(.0017+.00085*fi);
        let rise=heightAt(q+L.xz*t,lod)-h-1000.*L.y*t;
        occlusion=max(occlusion,smoothstep(.14,1.25,rise));
    }
    return 1.-.88*occlusion;
}

// Dielectric GGX, with the unresolved height variance folded into alpha.
fn directStone(n:vec3f,V:vec3f,light:vec3f,
               intensity:vec3f,albedo:vec3f,alpha:f32)->vec3f{
    let L=normalize(light);
    let H=normalize(V+L);
    let nl=max(0.,dot(n,L));
    let nv=max(.02,dot(n,V));
    let nh=max(0.,dot(n,H));
    let a2=alpha*alpha;
    let D=a2/(3.14159*sq(1.+(a2-1.)*nh*nh));
    let F=.04+.96*pow(1.-clamp(dot(V,H),0.,1.),5.);
    let G=.5/(nl*sqrt(a2+(1.-a2)*nv*nv)+nv*sqrt(a2+(1.-a2)*nl*nl));
    return intensity*nl*((1.-F)*albedo/3.14159+D*F*G);
}

@group(0) @binding(9) var cars:texture_2d<f32>;
@group(0) @binding(10) var mirrored:texture_2d<f32>;
@group(0) @binding(11) var edgeSampler:sampler;
@group(0) @binding(12) var carMotion:texture_2d<f32>;
@group(0) @binding(13) var reflectedMotion:texture_2d<f32>;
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
fn carIndex(i:i32)->i32{return select(i/2,2+(i-16)/2,i>=16);}
fn source(i:i32)->vec3f{return emitter(carIndex(i),select(-1.,1.,i%2==1));}
// Exposure displacement in screen-height units. Reflect the source before
// projection for specular streaks. The wave slopes remain instantaneous.
fn lampTravel(i:i32,reflected:bool)->vec2f{
    let pos=source(i);
    let prior=pos-f.motion[carIndex(i)].xyz;
    let signY=select(-1.,1.,reflected);
    let shift=select(0.,2.*eye,reflected);
    let a=vec2f(pos.x,pos.y*signY+shift)/max(.25,pos.z);
    let b=vec2f(prior.x,prior.y*signY+shift)/max(.25,prior.z);
    return clamp((a-b)*focal(),vec2f(-.06),vec2f(.06));
}
fn lamp(i:i32,aspect:f32)->Lamp {
    let k=min(aspect,1.46);
    if(i<4||i>=16){
        let pos=source(i);
        let a=focal()/max(.25,pos.z);
        let power=lightPower(carIndex(i),pos.z);
        return Lamp(vec2f(pos.x,-pos.y)*a,.005+min(.054,.068*a),power);
    }
    let side=f32(i%2)*2.-1.;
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
    let bokehN=select(64,12,f.mobile>.5);
    for(var i=0;i<bokehN;i++){
        let j=f32(i);
        let a=hash(vec2f(j,8.));
        let t=hash(vec2f(j,4.));
        let radius=.003+.008*t;
        let x=(a-.5)*1.35*k;
        // The flare tail is invisible past 36 radii.
        if(abs(p.x-x)>36.*radius){continue;}
        let b=hash(vec2f(j,6.));
        let q=vec2f(x,-.014-b*b*(.06+.16*abs(a-.5)));
        let color=select(mix(amber,white,t*t),cyan,t>.94);
        c+=color*lens(p-q,radius)*(.085+.61*sq(b));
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
        let tile=pavement(q);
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
// Short capillary waves below the 2 cm water grid resolution. Perturb
// the reflection normal without injecting extra volume into the solver.
fn rainWaves(q:vec2f)->vec2f{
    let base=floor(q/rainPitch-.5);
    var slope=vec2f(0.);
    for(var j=0;j<4;j++){
        let tile=base+vec2f(f32(j%2),f32(j/2));
        let clock=rainClock(tile);
        let age=fract(clock)*rainPeriod;
        if(age>.24){continue;}
        let event=rainEvent(tile,floor(clock));
        if(event.z>=f.rain){continue;}
        let delta=q-event.xy;
        let r=length(delta);
        let x=(r-.29*age)/(.004+.018*age);
        let wave=x*exp(-x*x)-.38*(x+2.1)*exp(-sq(x+2.1));
        slope+=delta/max(.001,r)*wave*(1.-smoothstep(.025,.24,age));
    }
    return slope;
}
@fragment fn street(@builtin(position) pixel:vec4f)->@location(0) vec4f {
    let uv=pixel.xy/f.size;
    let aspect=f.size.x/f.size.y;
    let p=(uv-vec2f(.5,horizon))*vec2f(aspect,1.);
    let y=max(p.y,.001);
    let q=vec2f(p.x,focal())*(eye/y)+vec2f(0.,f.cameraZ);
    if(f.mode==4.){
        let xy=(uv-vec2f(.5,.445))*f.size/studioScale();
        let local=vec2f(xy.x,(.99-xy.y)/.115);
        let q=vec2f(local.x*cos(f.steer)-local.y*sin(f.steer),
                    local.y*cos(f.steer)+local.x*sin(f.steer));
        let body=textureLoad(cars,vec2i(pixel.xy),0);
        let tire=length((abs(q)-axle(0))/vec2f(.18,.24));
        let shadow=exp(-dot(q/vec2f(1.04,2.55),q/vec2f(1.04,2.55))*1.6);
        let fill=.22+.68*smoothstep(.08,.66,uv.y)-.15*uv.y;
        let ground=vec3f(.76,.82,.88)*fill*(1.-.88*shadow)*(1.-.94*exp(-tire*tire));
        let rgb=max(vec3f(0.),ground*(1.-body.a)+body.rgb);
        return vec4f(pow(rgb/(1.+rgb),vec3f(.4545)),1.);
    }
    if(f.mode>0.){
        let top=vec2f((uv.x-.5)*min(7.5,12.*aspect),(1.-uv.y)*12.);
        let sample=textureSampleLevel(pool,edgeSampler,waterUV(top),0.);
        return vec4f(readings(top,sample),1.);
    }
    var car=shutterLayer(cars,carMotion,edgeSampler,uv,f.blur>0.);
    if(p.y<.4&&f.mobile<.5){
        let px=vec2f(.91,0.)/f.size;
        let py=vec2f(0.,.91)/f.size;
        let blur=textureSampleLevel(cars,edgeSampler,uv+px,0.)+textureSampleLevel(cars,edgeSampler,uv-px,0.)
                +textureSampleLevel(cars,edgeSampler,uv+py,0.)+textureSampleLevel(cars,edgeSampler,uv-py,0.);
        car=mix(car,blur*.25,.48);
    }
    // Skip the background wherever a car hides it completely.
    let exposed=car.a<.999;
    var c=vec3f(0.);
    if(exposed&&p.y<.046){c=city(vec2f(p.x,min(0.,p.y)),aspect);}
    if(exposed&&p.y>0.){
        let reach=vec2f(q.x,q.y-f.cameraZ);
        let detail=(1.-smoothstep(3.,6.,length(reach)))*(1.-smoothstep(3.4,4.,abs(q.x)));
        let span=eye/(y*f.size.y)*max(1.,focal()/y);
        let lod=clamp(log2(span/.002),0.,6.);
        let coord=waterUV(q);
        let near=(1.-smoothstep(10.,12.7,q.y))*(1.-smoothstep(3.38,3.8,abs(q.x)));
        let state=textureSampleLevel(pool,edgeSampler,coord,0.);
        let depth=mix(f.rain*3.,state.x,near);
        let wet=mix(f.rain,state.z,near);
        var hit=q;
        var sampleRock=vec4f(.82,.42,.14,.5);
        if(detail>0.){
            if(f.mobile>.5){
                sampleRock=fragmentAt(q,lod);
            }else{
                let waterline=select(-12.,depth,depth>.001);
                hit=traceStone(q,reach*(.001*detail/eye),lod,waterline);
                sampleRock=fragmentAt(hit,lod);
            }
        }
        let rockHeight=sampleRock.x*16.-12.;
        let block=pavement(hit);
        let coarse=noise(hit*vec2f(3.6,4.6));
        let mid=noise(hit*13.);
        let grit=noise(hit*66.);
        let stone=noise(hit*137.);
        let sand=noise(hit*302.);
        let grain=mix(.5,sampleRock.w,detail*(1.-smoothstep(.7,2.8,depth)));
        let aggregate=.29*grit+.46*stone+.25*sand;
        let h=depth-mix(1.28*aggregate+.36*mid+.55*grit,rockHeight,detail);
        let puddle=smoothstep(-.25,.45,h)*smoothstep(0.,.12,depth);
        let dry=1.-wet;
        let edge=abs(h)*.09;
        let water=wet*(.48+.52*puddle);
        let fleck=smoothstep(.37,.72,aggregate);
        let irregularity=(grit-.5)*.009+(stone-.5)*.005+(coarse-.5)*.016;
        let paintX=hit.x+.24+irregularity;
        let stripe=abs(abs(paintX)-.046);
        let paint=(1.-smoothstep(.029,.032+.001/y,stripe))
                 *smoothstep(.22,.44,aggregate+.14*(mid-.5));
        let mineral=sampleRock.y;
        let road=vec3f(.062,.076,.094)*mix(.21+.95*fleck+.33*mid,
            (.13+1.72*mineral)*(.55+.85*mid)*(.54+.46*fleck),detail);
        let yellow=vec3f(.98,.51,.095)*(.27+.84*aggregate);
        let diffuse=mix(road,yellow,paint)*(.78+.42*coarse);
        let tint=vec3f(.43,.56,.76)+amber*.26*(1.-uv.x);
        var ground=diffuse*tint*(.94-.76*water)*(.33+.67*grain);
        let step=1./vec2f(grid);
        var ripple:vec2f;
        if(f.mobile>.5){
            let b=textureSampleLevel(pool,edgeSampler,coord+vec2f(step.x,0.),0.);
            let e=textureSampleLevel(pool,edgeSampler,coord+vec2f(0.,step.y),0.);
            ripple=clamp(vec2f(state.x+state.y-b.x-b.y,state.x+state.y-e.x-e.y)*2.*near,vec2f(-1.),vec2f(1.));
        }else{
            let a=textureSampleLevel(pool,edgeSampler,coord-vec2f(step.x,0.),0.);
            let b=textureSampleLevel(pool,edgeSampler,coord+vec2f(step.x,0.),0.);
            let d=textureSampleLevel(pool,edgeSampler,coord-vec2f(0.,step.y),0.);
            let e=textureSampleLevel(pool,edgeSampler,coord+vec2f(0.,step.y),0.);
            ripple=clamp(vec2f(a.x+a.y-b.x-b.y,d.x+d.y-e.x-e.y)*near,vec2f(-1.),vec2f(1.));
        }
        let normal=(block.xy-.5)*.098+(vec2f(mid,coarse)-.5)*.084;
        let exposedStone=detail*(1.-puddle);
        var micro=vec2f(0.);
        var variance=0.;
        if(exposedStone>0.&&f.mobile<.5){
            let radius=.002*exp2(lod);
            let u=vec2f(radius,0.);
            micro=vec2f(heightAt(hit-u,lod)-heightAt(hit+u,lod),
                        heightAt(hit-u.yx,lod)-heightAt(hit+u.yx,lod))*(.0005/radius);
            // The moment clips deep cracks at 4 mm. Convert the residual
            // to slope variance over a 2 mm texel before widening the lobe.
            variance=clamp((16.*sampleRock.z-sq(rockHeight))*.25,0.,.3);
        }
        let facets=vec2f(stone+grit-1.,sand+grain-1.);
        var slope=normal*(1.-puddle*.88)+mix(facets*.121,micro*.22,detail)*(1.-puddle)+facets*.009*puddle+ripple*puddle*.099;
        var glint=0.;
        if(f.rain>0.&&puddle>.01&&q.y-f.cameraZ<select(5.,2.5,f.mobile>.5)){
            let fade=1.-smoothstep(1.6,5.,q.y-f.cameraZ);
            let rings=rainWaves(q)*puddle*fade;
            slope+=rings*.11;
            glint=rings.y*fade;
        }
        let rough=mix(.041+.036*block.w,.005,puddle)+.085*dry+.09*variance*exposedStone;
        // Rings tilt the sky reflection, so they stay visible in dark water.
        // The 2 cm solver waves are too coarse here and read as grey smears.
        let facing=pow(1.-clamp(y+1.1*glint,0.,1.),3.);
        ground+=water*(.023+.18*facing)*vec3f(.21,.39,.64)*(.34+.74*puddle);
        let focus=smoothstep(.01,.23,y);
        let breakup=mix(.57,mix(.031+1.65*sq(fleck)*grain,.84+.23*grain,puddle),focus);
        ground=mix(vec3f(.016,.019,.029)+paint*.016,ground,focus*.84+.16);
        let offset=slope*vec2f(.55/aspect,1.)*(.13+y);
        if(water>0.){
            let mirror=shutterLayer(mirrored,reflectedMotion,edgeSampler,uv+offset,f.blur>0.);
            ground+=(mirror.rgb*.48-ground*mirror.a)*water*(.21+.68*puddle);
        }
        // Reconstruct the amber street lamp at an assumed 2.4 m height.
        let streetLamp=lamp(4,aspect);
        let lampZ=(2.4-eye)*focal()/(-streetLamp.pos.y);
        let point=vec3f(hit.x,rockHeight*.001-eye,hit.y-f.cameraZ);
        var best=vec3f(streetLamp.pos.x*lampZ/focal(),2.4-eye,lampZ)-point;
        let n=normalize(vec3f(micro.x,1.,micro.y));
        let V=normalize(-point);
        let alpha=clamp(.67-.32*mineral-.24*wet+variance,.16,.9);
        let albedo=diffuse*(1.-.6*wet);
        let radiance=streetLamp.c*9./(5.+dot(best,best));
        var strength=radiance.x;
        var runnerUp=0.;
        var strongest=directStone(n,V,best,radiance,albedo,alpha);
        var direct=strongest;
        for(var i=0;i<20;i++){
            if(f.mobile>.5&&i>=6&&i<16){continue;}
            let l=lamp(i,aspect);
            var power=1.;
            var pos=l.pos;
            var travel=vec2f(0.);
            if(i<4||i>=16){
                let light=source(i);
                let z=max(.25,light.z);
                pos.y=-focal()*(2.*eye+light.y)/z;
                if(f.blur>0.){travel=lampTravel(i,true);}
                if(exposedStone>0.&&vehiclePose(carIndex(i)).z<0.){
                    let toLight=light-point;
                    let cone=smoothstep(.64,.97,normalize(toLight).z);
                    let score=cone*l.c.z*4.8/(1.+dot(toLight,toLight));
                    if(score>0.){
                        let contribution=directStone(n,V,toLight,white*score,albedo,alpha);
                        direct+=contribution;
                        runnerUp=max(runnerUp,min(strength,score));
                        if(score>strength){
                            strength=score;
                            best=toLight;
                            strongest=contribution;
                        }
                    }
                }
                let path=distance(vec3f(q.x,-eye,q.y-f.cameraZ),light);
                power=smoothstep(-.02,.05,y+focal()*(.04-eye)/z)*exp(-extinction()*path);
            }
            let dx=p.x-l.pos.x;
            let dy=y+pos.y;
            let width=l.r+rough*(.48+1.45*y)+.018*(1.-focus);
            let height=l.r+rough*1.9;
            // Add the variance of a uniform shutter to each Gaussian lobe.
            let footprint=sqrt(vec2f(width*width,height*height)+travel*travel/6.);
            let w=footprint.x;
            let shift=slope.x*(.54+1.69*y)*mix(.05,1.,focus);
            // Both lobes are below e^-7 here, under one 8-bit step.
            if(abs(dx)-abs(shift)>19.6*w){continue;}
            let halo=exp(-abs(dx+shift*.41)/(w*2.8)-y*5.);
            ground+=power*l.c*halo*(.055*water+(.009+.012*grain*focus)*dry);
            if(water<=0.||abs(dx+shift)>3.5*w){continue;}
            let along=dy+slope.y*(.38+2.*y)*mix(.05,1.,focus);
            let spread=exp(-sq((dx+shift)/w));
            let shine=exp(-sq(along/footprint.y))*height/footprint.y;
            let trail=exp(-abs(along)*mix(4.9,7.8,puddle));
            let beam=spread*width/w*(shine*1.6+trail*(.34+.55*grain));
            ground+=power*l.c*beam*breakup*water;
        }
        if(exposedStone>0.){
            // Fade the single shadow at ties so switching lamps cannot draw a seam.
            let weight=1.-smoothstep(.78,1.,runnerUp/strength);
            let visibility=select(obstruction(hit,rockHeight,normalize(best),lod),1.,f.mobile>.5);
            ground+=exposedStone*(direct-weight*(1.-visibility)*strongest);
        }
        ground+=vec3f(.095,.136,.186)*wet*smoothstep(0.,.12,depth)*exp(-edge*175.)*grain*.3;
        for(var i=0;i<4;i++){
            let delta=abs(q-vehiclePose(i).xy);
            ground*=1.-.91*(1.-smoothstep(.71,1.22,max(delta.x/profile(i).y,delta.y/profile(i).z)));
        }
        c=mix(c,ground,smoothstep(0.,.046,p.y));
    }
    c=c*(1.-car.a)+car.rgb;
    let ray=normalize(vec3f(p.x,-p.y,focal()));
    let segment=min(35.,eye/max(.001,-ray.y));
    let sigma=extinction();
    let transmission=exp(-sigma*segment);
    // Vehicle fragments already carry depth fog. Apply the road/sky path
    // only to uncovered samples, then add in-scattering in front of them.
    c=mix(c,vec3f(.044,.065,.101),(1.-transmission)*(1.-car.a));
    for(var i=0;i<20;i++){
        if(f.mobile>.5&&i>=6&&i<16){continue;}
        let moving=i<4||i>=16;
        if(!moving&&p.y>=.2){continue;}
        let l=lamp(i,aspect);
        let d=p-l.pos;
        var glow=1.-car.a;
        if(moving){
            let index=carIndex(i);
            let light=source(i);
            if(light.z<=.2||light.z>=33.||f.lighting==2.){continue;}
            let other=vehiclePose((index+2)%4);
            let occluded=vehiclePose(index).y>other.y&&other.y>1.4;
            let visible=select(1.,1.-car.a,occluded);
            glow=.48*visible*exp(-sigma*length(light));
            let travel=select(vec2f(0.),lampTravel(i,false),f.blur>0.);
            let radius=l.r*vec2f(1.75,.63);
            let width=sqrt(radius*radius+travel*travel/6.);
            let halo=d/width;
            c+=l.c*glow*(.69*exp(-dot(halo,halo))*radius.x*radius.y/(width.x*width.y)+
                .16*exp(-.56*length(halo))+.082*exp(-abs(d.y)*305.-abs(d.x)*13.));
            // A headlight's principal lobe points down the road toward the
            // camera. Project its spread onto a plane in front of the lens.
            let front=vehiclePose(index).z<0.;
            let reach=min(light.z*.55,4.);
            let delta=ray.xy*((light.z-reach)/ray.z)-light.xy;
            let aperture=vec2f(.24,.13)+reach*vec2f(.40,.135);
            let beam=(delta+vec2f(0.,.072*reach))/aperture;
            let cone=select(.19,.11+.89*exp(-dot(beam,beam)),front);
            let t=dot(ray,light);
            let b=length(light-t*ray);
            let power=l.c*visible*cone;
            if(sigma>0.){
                if(f.mobile>.5){
                    if(front){
                        let scatter=exp(-b*b*1.6)*exp(-sigma*max(0.,t))*.42;
                        c+=power*scatter*.62;
                    }
                }else{
                    let scatter=weatherScatter(t,b,min(segment,length(light)),sigma,f.lighting==0.);
                    c+=power*scatter*.62;
                }
            }
        }else if(p.y<.2){
            c+=l.c*glow*(lens(d,l.r)+.072*exp(-abs(d.y)*305.-abs(d.x)*13.));
        }
    }
    if(f.optics>0.){
        // Use the road surface as the focus plane for reflected highlights.
        let m=textureLoad(carMotion,vec2i(pixel.xy),0);
        let depth=select(min(35.,eye/y),m.z/max(.001,m.w),m.w>.5);
        return vec4f(c,depth);
    }
    let vignette=1.-.91*dot(uv-.5,uv-.5);
    c*=vignette*1.15;
    c=pow(c/(1.+c),vec3f(.49));
    // One 8-bit step of dither hides banding in the fog.
    return vec4f(c+(hash(pixel.xy)-.5)/255.,1.);
}
