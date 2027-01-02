override MOTION_TAPS: i32 = 5;
override BLOOM_TAPS: i32 = 4;

@group(0) @binding(5) var output:texture_storage_2d<rgba8unorm, write>;
// A flared tube around the two mouths, expressed in a common axial coordinate.
// Intersect the ray with r² = a² + k²(z - d)². Only the wall bends the image.
fn throat(v:vec3f, color:vec3f, depth:f32)->vec3f {
    let entrance=u.gate.z-5.72;
    let exitZ=u.distance-7.;
    let d=select(-exitZ,entrance,entrance<exitZ);
    if(abs(d)>31.){return color;}
    let axisDistance=d*.68;
    let k2=.135;
    let a2=5.72*5.72;
    let xy=vec2f(dot(v,u.right),dot(v,u.up));
    let rayZ=dot(v,u.front);
    let A=dot(xy,xy)-k2*rayZ*rayZ;
    let B=k2*rayZ*axisDistance;
    let C=a2+k2*axisDistance*axisDistance;
    let D=B*B+A*C;
    if(D<=0. || B+sqrt(D)<.001){return color;}
    let t=C/(B+sqrt(D));
    let z=t*rayZ-axisDistance;
    let alpha=(1.-smoothstep(8.,17.,abs(z)))*(1.-smoothstep(18.,31.,abs(d)));
    if(alpha<=0.){return color;}
    let angle=atan2(xy.y,xy.x);
    let twist=angle+.078*z+.045*sin(2.*angle+.32*z+u.time);
    let ray=vec2f(cos(twist),-sin(twist));
    let uv=vec2i(.5*u.size+u.size.y*ray*(.32+.16*cos(z*.31)));
    let reflected=sampleHdr(uv);
    let stream=noise(ray*43.+vec2f(.17*z,-.14*z));
    let lines=pow(abs(sin(3.*angle+.67*z)),16.);
    let rim=exp(-abs(z)*2.2);
    let light=mix(vec3f(.14,.52,1.2),vec3f(1.55,.60,.18),smoothstep(-4.,6.,z));
    let wall=reflected*(.33+.48*stream)+light*(.08+.54*lines*stream+.82*rim);
    let visibility=select(1.,smoothstep(-.32,.32,depth-t),depth>0. && d>5.);
    return mix(color,wall,alpha*.74*visibility);
}
// Coordinates in units of image height. The previous front vector stores
// its own focal length, so changes in boost and camera bank both contribute.
fn previousProjection(delta:vec3f)->vec2f{
    let z=dot(delta,u.previousFront.xyz);
    return vec2f(dot(delta,u.previousRight.xyz),-dot(delta,u.previousUp.xyz))*
        u.previousFront.w/max(.001,z);
}
// A thin lens focuses on an axial plane, not a sphere around the eye.
// The pupil diameter and focus distance are both expressed in track units.
fn lensColor(px:vec2f,v:vec3f,depth:f32,center:vec3f)->vec3f{
    if(u.lens.y<=0. || depth<=0. || depth>=FAR){return center;}
    let z=max(.01,depth*dot(v,u.front));
    let coc=.5*u.focal*u.lens.y*abs(1./z-1./u.lens.x);
    let radius=u.size.y*min(.008,coc);
    if(radius<.5){return center;}
    var sum=center;
    var count=1.;
    var offset=vec2f(1.,0.);
    for(var j=1;j<=12;j++){
        let at=px+offset*(radius*sqrt(f32(j)/12.));
        offset=mat2x2f(-.737369,.67549,-.67549,-.737369)*offset;
        if(any(at<vec2f(0.)) || any(at>=u.size)){continue;}
        let xy=vec2u(at);
        let k=xy.y*u32(u.size.x)+xy.x;
        if(abs(surface[k].w-depth)>max(.1,.1*depth)){continue;}
        sum+=radiance(k).xyz;
        count+=1.;
    }
    return mix(center,sum/count,smoothstep(.5,1.5,radius));
}
fn shutterColor(px:vec2f,v:vec3f,g:vec4f,center:vec3f)->vec3f{
    // Signed distance identifies the portal image, which has a different
    // projection. Keep that image and the distant racing line sharp.
    if(u.motion.y<=0. || g.w<=0. || g.w>=84.){return center;}
    let delta=u.eye+v*g.w-u.previousEye.xyz;
    if(dot(delta,u.previousFront.xyz)<=.01){return center;}
    let oldPx=.5*u.size+u.size.y*previousProjection(delta);
    let velocity=oldPx-px;
    let span=velocity*min(1.,.078*u.size.y/max(.001,length(velocity)))*
        u.motion.y*(1.-smoothstep(31.,84.,g.w));
    let radius=length(span);
    if(radius<.5){return center;}
    let taps=min(8,i32(ceil(radius*.65)));
    var sum=center;
    var count=1.;
    for(var j=1;j<=taps;j++){
        let at=px+span*(f32(j)/f32(taps));
        if(any(at<vec2f(0.)) || any(at>=u.size)){break;}
        let xy=vec2u(at);
        let k=xy.y*u32(u.size.x)+xy.x;
        let other=surface[k];
        // Stop at the first silhouette in either depth direction. This
        // excludes the sky, opposite portal and thin rail discontinuities.
        if(abs(other.w-g.w)>max(.08,.12*g.w) || dot(g.xyz,other.xyz)<.65){break;}
        sum+=radiance(k).xyz;
        count+=1.;
    }
    return mix(center,sum/count,smoothstep(.5,1.5,radius));
}
fn prize(v:vec3f,c:vec3f,depth:f32)->vec3f{
    let kind=u.pickup.w;
    if(kind==0.){return c;}
    let delta=u.pickup.xyz-u.eye;
    let axis=normalize(delta);
    let along=dot(v,axis);
    let t=length(delta)/max(.001,along);
    if(t>depth+.6){return c;}
    let p=t*v-delta;
    let r=length(p);
    if(r>2.1){return c;}
    let tint=powerTint(kind);
    let q=vec2f(dot(p,u.right),dot(p,u.up));
    let pixel=max(.012,t/(u.size.y*u.focal));
    let circle=abs(r-.89);
    let ring=1.-smoothstep(.028,.035+pixel,circle);
    let arc=smoothstep(-.23,.18,cos(3.*atan2(q.y,q.x)-2.7*u.time));
    var icon=abs(abs(q.y+.79*abs(q.x))-.225);
    let inside=abs(q.x)<.405;
    var glyph=select(1.,icon,inside);
    if(kind==2.){
        glyph=abs(length(vec2f(q.x,min(q.y-.14,0.)))-.332);
        if(q.y>.39){glyph=1.;}
    }
    if(kind==3.){
        let b=q*select(-1.,1.,q.y>0.);
        glyph=abs(b.x+.2-.74*b.y);
        if(b.y>.55){glyph=1.;}
        if(abs(q.x)<.21){glyph=min(glyph,abs(q.y));}
    }
    let fill=1.-smoothstep(.064,.09+pixel,glyph);
    let fade=1.-smoothstep(71.,91.,t);
    let disk=1.-smoothstep(.8,.89,r);
    var glow=.31*exp(-5.*circle)+.12*exp(-2.*r);
    // The pickup can move independently under magnet pull. Expose its glow
    // along that motion but keep the gameplay glyph and ring crisp.
    if(u.motion.y>0. && u.previousPickup.w==kind){
        let prior=u.previousPickup.xyz-u.previousEye.xyz;
        let current=vec2f(dot(delta,u.right),-dot(delta,u.up))*u.focal/max(.001,dot(delta,u.front));
        let shift=(current-previousProjection(prior))*vec2f(1.,-1.)*(t*u.motion.y/u.focal);
        for(var j=1;j<=3;j++){
            let rj=length(q+shift*(f32(j)/3.));
            glow+=.31*exp(-5.*abs(rj-.89))+.12*exp(-2.*rj);
        }
        glow*=.25;
    }
    return mix(c,c*(1.-.85*disk)+tint*(fill*1.82+ring*(.49+arc)+glow),fade);
}
fn gate(v:vec3f,c:vec3f,depth:f32)->vec3f {
    if(u.gate.z>=99. || u.gate.z<=9.72){return c;}
    let s=sphere();
    let delta=s.xyz;
    let radius=s.w;
    let axis=normalize(delta);
    let theta=dot(v,axis);
    let transverse=(v-axis*theta)*length(delta);
    let r=length(transverse)/max(radius,.01);
    let near=theta*length(delta)-sqrt(max(0.,radius*radius-dot(transverse,transverse)));
    if((depth>0. && near>depth+.3) || theta<0. || r>1.3){return c;}
    let a=atan2(dot(transverse,u.up),dot(transverse,u.right));
    let warp=.002*sin(9.*a+u.time*1.3)+.001*cos(21.*a-u.time*2.);
    let lensGain=smoothstep(9.72,14.,u.gate.z);
    let edge=abs(r-1.+warp);
    // Compress and invert an annulus of the local image at the critical curve.
    var col=c;
    if(edge<.27 && depth>0.){
        let axisUV=vec2f(dot(axis,u.right),-dot(axis,u.up))/max(.01,dot(axis,u.front));
        let viewUV=vec2f(dot(v,u.right),-dot(v,u.up))/max(.01,dot(v,u.front));
        let bend=(viewUV-axisUV)*(.055+.48*exp(-edge*28.));
        let refracted=sampleHdr(vec2i(.5*u.size+u.size.y*u.focal*(viewUV-bend)));
        col=mix(c,refracted,.68*(1.-smoothstep(.03,.22,edge))*lensGain);
    }
    let ring=vec3f(1.25,1.09,.85)*exp(-edge*119.)+vec3f(.31,.49,.68)*exp(-edge*16.);
    let filament=vec3f(.66,.78,1.)*exp(-abs(edge-.027)*220.);
    let rim=(ring+.56*filament)*(.46+.14*cos(3.*a+u.time))*lensGain;
    return mix(c,col+rim,(1.-smoothstep(81.,98.,u.gate.z)));
}
// Only the immediately preceding mouth survives. Its radius and reflected
// image on the cockpit shrink together over the first 32 track units.
fn exitRing(v:vec3f,c:vec3f,t:f32)->vec3f {
    if(distanceZ>=39.){return c;}
    let delta=u.gate-eye;
    let along=dot(delta,v);
    let radius=5.72*(1.-smoothstep(7.,39.,distanceZ));
    let impact=length(delta-v*along);
    let depth=along-sqrt(max(0.,radius*radius-impact*impact));
    if(depth>t+.15 || along<0.){return c;}
    let r=impact/max(radius,.001);
    let a=atan2(dot(v,u.up),dot(v,u.right));
    let edge=abs(r-1.+.012*sin(16.*a-u.time*5.));
    let rim=vec3f(.47,.52,.63)*(exp(-edge*9.)+5.*exp(-edge*64.));
    let core=mix(vec3f(.006,.022,.09),vec3f(.14,.24,.35),pow(min(1.,r),5.));
    return mix(c, mix(core,c,smoothstep(.98,1.02,r))+rim, min(1.,radius*2.));
}
fn sampleHdr(xy:vec2i)->vec3f{
    let p=vec2u(clamp(xy,vec2i(0),vec2i(u.size)-1));
    return radiance(p.y*u32(u.size.x)+p.x).xyz;
}
// Separate red and blue along a line while green holds the image in place.
fn split(p:vec2i,s:vec2i)->vec3f{
    return vec3f(sampleHdr(p+s).r,sampleHdr(p).g,sampleHdr(p-s).b);
}
// Dust racing past in the air, pinned to the course so it moves at true speed.
// A point at radius r on screen sits 1/r units ahead along its own ray. The
// 24-unit spacing divides the sector, so streaks run unbroken through a gate.
fn streaks(radial:vec2f)->vec3f{
    let r=length(radial);
    let a=atan2(radial.y,radial.x)*28.;
    let seed=hash(vec2f(floor(a),7.));
    let z=fract((u.distance+3.4/r)/24.+seed*9.);
    let body=smoothstep(.0,.05,z)*(1.-smoothstep(.05,.22,z));
    let width=(1.-smoothstep(.03,.03+.34*seed,abs(fract(a)-.5)))*step(.42,seed);
    let tint=array<vec3f,5>(vec3f(.62,.8,1.),vec3f(.5,1.,.92),vec3f(1.,.8,.5),vec3f(1.,.62,.38),vec3f(.6,.9,1.))[world];
    // Leave the deck in front of the racer clear.
    return tint*body*width*smoothstep(.28,.55,r)*(1.-.9*smoothstep(.02,.24,radial.y));
}
// ACES fitted curve in a reduced-saturation working space.
fn tonemap(x:vec3f)->vec3f{
    let rgb=mat3x3f(vec3f(.59719,.076,.0284),vec3f(.35458,.90834,.13383),vec3f(.04823,.01566,.83777))*x;
    let a=rgb*(rgb+.0245786)-.000090537;
    let b=rgb*(.983729*rgb+.432951)+.238081;
    let linearRGB=mat3x3f(vec3f(1.60475,-.10208,-.00327),vec3f(-.53108,1.10813,-.07276),vec3f(-.07367,-.00605,1.07602))*(a/b);
    return pow(clamp(linearRGB+.002,vec3f(0),vec3f(1)),vec3f(.4545));
}
@compute @workgroup_size(8,8)
fn finish(@builtin(global_invocation_id) id:vec3u){
    if(any(id.xy>=vec2u(u.size))){return;}
    let k=id.y*u32(u.size.x)+id.x;
    let px=vec2f(id.xy)+.5;
    let uv=(px-.5*u.size)/u.size.y;
    let v=ray(px);
    let g=surface[k];
    let scene=viewRay(v,g.w);
    // Filter radiance before applying the wet film. Both gathers read the
    // original HDR samples, never a previously blurred frame.
    let center=radiance(k);
    let film=center.w;
    var c=shutterColor(px,v,g,center.xyz);
    // Opposing taps cancel on smooth gradients. Blend only high-contrast
    // steps and corners, before compositing the cockpit and pickup glyphs.
    let xy=vec2i(id.xy);
    let horizontal=sampleHdr(xy+vec2i(1,0))+sampleHdr(xy-vec2i(1,0));
    let vertical=sampleHdr(xy+vec2i(0,1))+sampleHdr(xy-vec2i(0,1));
    let delta=.25*(horizontal+vertical)-center.rgb;
    let contrast=dot(abs(delta),vec3f(.25,.6,.15))/(.06+dot(center.rgb,vec3f(.25,.6,.15)));
    c=mix(c,center.rgb+delta,.68*smoothstep(.055,.26,contrast));
    if(u.lens.y>0.){c=lensColor(px,v,g.w,c);}
    if(film>0.){
        let q=local(eye+abs(g.w)*scene);
        let rv=reflect(v,g.xyz);
        let offset=noise(q.xz*vec2f(9.,61.)+u.time*.66)-.5;
        let sampleUV=uv+vec2f(dot(rv-v,u.right),dot(v-rv,u.up))*u.focal/max(.4,dot(v,u.front))+
            offset*vec2f(.004,.014)*(1.45-film);
        let p=vec2i(.5*u.size+sampleUV*u.size.y);
        let mirror=(sampleHdr(p)+sampleHdr(p+vec2i(1,2))+sampleHdr(p-vec2i(1,2)))/3.;
        let f=1.-clamp(dot(-v,g.xyz),0.,1.);
        let fresnel=.085+.83*f*f;
        c=mix(c,mirror,film*fresnel);
        // Project the two hot nozzles and dark underside onto the water film.
        if(u.front.z>0.){
            let d=vec2f(abs(q.x-local(u.ship).x)-.73,q.z-distanceZ-u.ship.z+2.84);
            let smear=d.y+offset*.36;
            let jet=exp(-abs(d.x)*9.-abs(smear)*1.7);
            c+=vec3f(.2,.27,.74)*jet*film;
            c+=AMBER*.28*exp(-abs(d.x+.56)*7.-abs(smear-.32)*3.)*film;
        }
    }
    var bloom=vec3f(0);
    var motion=vec3f(0);
    // Normalize each axis so the road stays clear in portrait and landscape.
    let radial=px/u.size-vec2f(.5,.43);
    let rush=smoothstep(650.,1830.,u.motion.x);
    let edge=smoothstep(.21,.58,length(radial));
    let surge=u.boost*rush;
    let fringe=vec2i(round(normalize(radial)*surge*edge*max(2.,u.size.y/540.)));
    if(u.motion.y<0.){
        let velocity=radial*u.size*(.009+.057*rush*edge);

        let mN=MOTION_TAPS;
        for(var j=1;j<=mN;j++){
            let d=vec2i(velocity*(f32(j)/f32(mN)));
            var tap=sampleHdr(xy-d);
            if(any(fringe!=vec2i(0))){tap=split(xy-d,fringe);}
            motion+=tap;
            bloom+=max(tap-1.45,vec3f(0));
            bloom+=max(sampleHdr(vec2i(id.xy)+d.yx)-1.45,vec3f(0));
        }
        c=mix(c,motion/f32(mN),.74*rush*edge)+bloom*(.105/f32(mN)*u.motion.z);
    }else{
        if(any(fringe!=vec2i(0))){c=max(vec3f(0),c+split(xy,fringe)-center.xyz);}
        // Keep bloom symmetric and independent of shutter length.
        let bN=BLOOM_TAPS;
        for(var j=0;j<bN;j++){
            let d=array<vec2i,4>(vec2i(2,0),vec2i(-2,0),vec2i(0,2),vec2i(0,-2))[j];
            bloom+=max(sampleHdr(vec2i(id.xy)+d)-1.45,vec3f(0));
        }
        c+=bloom*(.21/f32(bN)*u.motion.z);
    }
    c*=1.-.46*rush*edge*edge;
    c+=streaks(radial)*surge*.12;
    if(u.front.z<0.){
        c=exitRing(v,c,g.w);
    }else{
        c=throat(v,gate(v,c,g.w),g.w);
        c=fly(pack(ghost(prize(v,c,g.w),v,g.w),v,g.w),v);
    }
    if(world==0u){
        let r=(uv+vec2f(.093,-1.48)*u.time)*vec2f(572.,28.);
        let cell=vec2f(r.x+r.y*1.28,r.y);
        let streak=hash(floor(cell));
        c+=smoothstep(.976,1.,streak)*sin(fract(cell.y)*3.14159)*.113;
    }
    if(world==2u){
        let p=uv*(91.-11.*fract(u.time*.7))+vec2f(0,u.time*.37);
        let grain=hash(floor(p)+floor(u.time*.7));
        let mote=exp(-360.*dot(fract(p)-.5,fract(p)-.5));
        c+=vec3f(1.,.75,.44)*mote*smoothstep(.95,1.,grain)*sin(3.14159*fract(u.time*.7));
    }
    c*=max(.5,1.-.66*dot(uv,uv));
    let exposures=array<f32,5>(1.04,.89,.7,.88,1.12);
    let exposure=exposures[world];
    c=tonemap(c*exposure);
    textureStore(output,id.xy,vec4f(c+(hash(px)-.5)/255.,1.));
}
