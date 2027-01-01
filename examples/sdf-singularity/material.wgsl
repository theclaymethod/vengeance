@group(0) @binding(4) var<storage,read_write> hdr:array<vec2u>;
// Half precision for radiance and film only. Keep signed depth in f32.
fn radiance(k:u32)->vec4f{
    let h=hdr[k];
    return vec4f(unpack2x16float(h.x),unpack2x16float(h.y));
}

// Trowel marks, open pores, broken bedding and discoloured aggregate.
fn stone(st:vec2f,grain:f32,limestone:bool)->vec4f{
    let a=noise(st*.47);
    let b=noise(st*1.72+.41*a);
    let c=noise(st*6.35+.67*b);
    let d=noise(st*23.);
    let f=.47*a+.28*b+.17*c+.08*d;
    let uv=st+vec2f(.37,.61)*(f-.5)+.08*vec2f(c,b);
    let bedding=noise(uv*vec2f(.76,12.));
    let fissure=min(rep(uv.y+.17*uv.x+.2*a,1.53),rep(uv.x-.49*uv.y,3.73));
    let pore=smoothstep(.71,.91,d+grain*.25);
    let cracks=(1.-smoothstep(.008,.072,fissure))*(1.-smoothstep(.53,.7,b));
    let value=.05+f*f*2.12+.34*bedding+.25*grain-.31*pore;
    return vec4f(b-c,d-bedding,c-a,value*(1.-select(.09,.74,limestone)*cracks));
}
// Trowbridge-Reitz distribution and correlated Smith visibility.
fn specular(n:vec3f,v:vec3f,l:vec3f,rough:f32,f0:f32)->f32{
    let h=normalize(l-v);
    let nv=max(.001,dot(n,-v));let nl=max(.001,dot(n,l));
    let nh=clamp(dot(n,h),0.,1.);
    let a2=rough*rough*rough*rough;
    let d=1.+nh*nh*(a2-1.);
    let vis=nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2);
    let fresnel=f0+(1.-f0)*pow(1.-clamp(dot(l,h),0.,1.),5.);
    return min(8.,fresnel*a2/(6.28318*d*d*vis));
}
const AMBER=vec3f(1.,.37,.082);
fn lanterns(q:vec3f,n:vec3f,v:vec3f,rough:f32)->vec3f{
    var light=vec3f(0);
    for(var i=0;i<2;i++){
        let period=select(12.,24.,i==1);
        let pos=vec3f(sign(q.x)*select(5.74,4.34,i==1),select(1.29,5.45,i==1),period*round(q.z/period));
        let d=pos-q;let l=normalize(d);
        let power=select(2.7,7.4,i==1)/(.67+dot(d,d));
        light+=AMBER*power*max(0.,dot(n,l))*(.69+specular(n,v,l,max(.24,rough),.05));
    }
    return light;
}
// Split the thin refracted wavefront into wavelength-dependent crests.
// A shallow water column returns successively greener scattered light.
fn spectrum(q:vec3f)->vec3f {
    let offset=vec3f(.026+.0025*abs(q.y),0.,.012);
    return vec3f(waves(q-offset),waves(q),waves(q+offset));
}
fn secondary(q:vec3f,n:vec3f,gi:vec3f)->vec3f{
    if(world==0){
        let lamp=lampVector(q);
        let wash=exp(-.18*length(lamp))+.4*exp(-.22*rep(q.z,24.));
        let d=q-vec3f(local(u.ship).x,1.,distanceZ+5.1);
        let r=vec3f(abs(d.x)-.87,d.y,d.z*.69);
        let glow=(.53+.95*u.boost)*(1.+.06*sin(42.*u.time));
        let blue=vec3f(.48,.74,2.9)/(1.+dot(r,r));
        let amber=vec3f(1.83,.36,.043)/(1.+dot(d,d));
        return gi*(vec3f(.64,.61,.74)+wash*u.lamps*vec3f(2.9,.69,.18))+
            glow*(blue+amber)*(1.+2.*gi);
    }
    if(world==1){
        let depth=max(0.,q.y);
        let transmit=exp(-vec3f(.13,.038,.044)*depth);
        let water=vec3f(.052,.68,.64);
        let scatter=water*(1.+water*(.56+.32*water));
        let caustic=spectrum(q*.76)*vec3f(1.46,3.9,4.1);
        return gi*(vec3f(.54,.72,.77)+transmit*(scatter+caustic)*(1.-.47*n.y));
    }
    if(world==3){
        let warm=1.-smoothstep(3.,17.,q.y);
        return gi*mix(vec3f(1.5,1.27,1.12),vec3f(1.69,1.3,1.63),warm);
    }
    if(world==4){return gi*vec3f(.52,.94,1.53);}
    let vault=smoothstep(-.2,.8,-n.y);
    return gi*mix(vec3f(1.17,.7,.48),vec3f(2.12,.86,.38),vault);
}
fn powerTint(kind:f32)->vec3f {
    if(kind==1.){return vec3f(.025,1.42,2.1);}
    if(kind==2.){return vec3f(1.12,.17,2.3);}
    return vec3f(2.45,.65,.042);
}
fn paint(q:vec3f,n:vec3f,v:vec3f,t:f32,gi:vec3f)->vec4f{
    let x=abs(q.x);
    let z=rep(q.z,24.);
    let st=vec2f(q.z+.64*q.x,q.y+.23*q.x);
    let r=q.xz;
    let grain=(hash(floor((st+q.xz)*105.))-.5)/(1.+.045*t);
    var m=n;
    var albedo=pigment(q);
    var emission=vec3f(0);
    var rough=.66;
    var wet=0.;
    var bounce=vec3f(0);
    if(u.gi>.5){bounce=secondary(q,n,gi);}
    var occlusion=1.;
    if(deck(q) || pool(q)){
        let patches=noise(r*vec2f(.93,.48))*.69+.31*noise(r*2.8);
        let footprint=t/(u.size.y*u.focal);
        let span=min(.22,footprint/max(.08,abs(dot(n,v))));
        let puddle=smoothstep(.41-.4*span,.56+.4*span,patches);
        let aggregate=mix(noise(r*22.),.5,smoothstep(.014,.09,span));
        let ripple=noise(r*vec2f(6.,38.)+u.time*.7);
        var bump=vec2f(aggregate-.5,ripple-.5)+grain*.48;
        if(world==0){
            wet=.24+.72*puddle;
            rough=mix(.48,.15,puddle);
            albedo*=(.46+.68*aggregate+.24*grain)*(1.-.46*puddle);
            bump*=.21-.18*puddle;
            // Intersect the mirrored floor projection with each lantern row.
            let eye=local(eye);
            for(var i=0;i<2;i++){
                let height=select(1.29,5.45,i==1);
                let reflected=r+(r-eye.xz)*(height/eye.y);
                let streak=rep(reflected.y+1.27*(ripple-.5),select(12.,24.,i==1));
                let dx=abs(reflected.x)-select(5.74,4.34,i==1)+.14*(aggregate-.5);
                let falloff=exp(-abs(dx)*5.6-streak*.94);
                emission+=vec3f(5.,1.43,.166)*u.lamps*falloff*(.27+.73*wet);
            }
        }else if(world==1){
            wet=.8;
            rough=.19;
            bump=vec2f(noise(r*vec2f(2.,5.)+u.time*.36)-.5,.5-ripple)*.16+.018*bump;
            let depth=noise(r*.32);
            albedo=mix(vec3f(.011,.126,.129),vec3f(.056,.46,.36),depth);
            albedo*=.57;
            if(u.gi>.5){
                let caustic=spectrum(q+vec3f(bump.x,-1.7,bump.y));
                emission+=gi*vec3f(.025,.37,.43)*(.56+3.4*caustic);
            }
        }else if(world==4){
            wet=.98;
            rough=.13;
            bump*=.036;
            let reflected=reflect(v,n);
            let fracture=rep(r.x+1.17*r.y+.3*noise(r*3.),3.7);
            emission+=vec3f(.17,.48,.62)*(1.-smoothstep(.002,.016,fracture))*aggregate;
            emission+=aurora(reflected)*(.11+.24*gi.b);
        }else if(world==3){
            let drift=noise(r*vec2f(.63,.17));
            albedo*=.36+.68*drift+.4*aggregate+.18*grain;
            bump*=.12;
        }else{
            let slab=stone(r.yx,grain,false);
            let seam=min(rep(q.z,4.8),rep(x+1.85,3.7));
            albedo*=max(.15,.52+.56*slab.w+.23*grain)*(.35+.65*smoothstep(.008,.038,seam));
            bump=slab.xy*.09;
            rough=.57;
        }
        // Coarse wear stays readable at speed after fine grit blurs away.
        albedo*=.8+.4*smoothstep(.24,.76,noise(r*vec2f(2.3,.84)))*(.7+.6*aggregate);
        m=normalize(n+vec3f(bump.x,0.,bump.y)/(1.+.044*t));
        let paintWear=smoothstep(.08,.43,aggregate+.44*grain);
        let stripe=abs(x-5.14)<.079 || abs(x-4.94)<.019 || (abs(x-2.74)<.046 && rep(q.z,4.5)<.84);
        let zone=rep(q.z+6.,48.);
        let mark=round((q.z-42.)/48.)*48.+28.;
        let dx=abs(1.33*q.x-2.214*sin((f32(world)*432.+mark)*.064));
        let arrow=rep(q.z+dx*.73,1.9);
        let pad=dx<1.75 && zone<2.9 && arrow<.24;
        if(zone<3.4 && dx<2.1){
            let edge=(1.-smoothstep(.03,.105,abs(dx-1.76)))*.8;
            let line=(1.-smoothstep(.16,.29,arrow))*(1.-smoothstep(1.44,1.7,dx));
            emission+=AMBER*(edge+line*(1.7+.68*sin(q.z*1.31-9.*u.time)))*(1.-smoothstep(2.8,3.4,zone));
        }
        if(u.pickup.w>0. && baseIndex==0u){
            let offset=q.xz-local(u.pickup.xyz).xz;
            emission+=powerTint(u.pickup.w)*exp(-dot(offset,offset)*.66)*.53;
        }
        if((stripe || pad) && (!pool(q) || x<5.55)){
            let paint=select(vec3f(.59,.56,.47),vec3f(.89,.44,.105),pad);
            albedo=mix(albedo,paint,paintWear*select(.76,.5,world==1));
        }
        let ship=q.xz-vec2f(local(u.ship).x,distanceZ+u.ship.z);
        let shadow=length((ship+sun().xz/(sun().y+.28))*vec2f(.84,.49));
        occlusion=(.19+.81*smoothstep(.32,1.37,shadow))*(.56+.44*smoothstep(0.,.75,abs(x-5.65)));
    }else if(rail(q)){
        rough=.34;
        albedo*=.25+.36*noise(vec2f(q.y*126.,q.z*.66));
        if(rep(q.z,3.)<.045 || abs(q.y-.31)<.035){albedo*=.18;}
        if(rep(q.z,6.)<.16 && q.y>.34){emission=AMBER*(.32+1.43*u.lamps);}
    }else if(world==0 && length(lampSpace(q).xz)<.37 && abs(lampSpace(q).y)<1.23){
        let l=lampSpace(q);
        let ribs=smoothstep(.003,.013,rep(l.y,.067));
        let paper=(.62+.38*ribs)*(1.-2.8*l.y*l.y)*(.95+grain*.16);
        albedo=vec3f(.035,.022,.017);
        if(abs(l.y)<.46){emission=vec3f(11.,3.3,.48)*paper*u.lamps;}
    }else if(world==0 && torii(q)){
        let y=q.y-.014*x*x;
        let timber=select(vec2f(q.y,q.x+.51*q.z),vec2f(q.x,q.y-.012*x*x),q.y>6.53);
        let wood=noise(timber*vec2f(.89,34.)+noise(timber*3.2));
        let wear=noise(timber*vec2f(.61,4.))+.14*grain;
        albedo=mix(vec3f(.063,.029,.014),albedo,smoothstep(.17,.37,wear));
        albedo*=.55+.8*wood+.35*grain;
        rough=.26+.23*wood;
        if(y>8.63 || q.y<1.14 || (x<.63 && q.y>7. && q.y<8.1)){albedo=vec3f(.028,.022,.019);}
        if(abs(y-8.58)<.044 || abs(q.y-1.18)<.064){albedo=vec3f(.58,.31,.087);}
        m=normalize(n+.057*vec3f(wood-.5,grain,wear-.5));
    }else if(world==3){
        // Thin beds run around each broad wind-eroded lobe.
        let h=q.y+.44*q.x+1.3*sin(.32*q.z+.13*q.x)+.42*noise(st*.48);
        let beds=noise(vec2f(st.x*.42,h*3.6));
        let sand=noise(vec2f(st.x*2.1,h*32.));
        let stripe=.5+.5*sin(4.*h+.48*beds);
        albedo*=mix(vec3f(.62,.36,.45),vec3f(1.14,1.54,1.64),beds);
        albedo*=.55+.32*stripe+.29*sand+.12*grain;
        // Pale mineral veins fall midway between the carved ribs.
        let vein=rep(q.z+.16*q.y+.7*beds+6.,12.);
        albedo*=1.-.34*(1.-smoothstep(.2,.8,vein));
        albedo+=vec3f(.42,.27,.17)*(1.-smoothstep(.07,.2,vein));
        m=normalize(n+vec3f(.044*grain,.15*(sand-.5),.09*(beds-.5)));
    }else if(world==4){
        let ice=stone(st,grain,false);
        let crack=rep(st.x*.67+.57*st.y+noise(st*.62)*.51,1.91);
        let vein=1.-smoothstep(.006,.046,crack);
        m=normalize(n+ice.xyz*.14);
        let fresnel=pow(1.-clamp(-dot(m,v),0.,1.),3.);
        let frost=clamp(.13*ice.w+.32*vein+.74*smoothstep(.04,.93,m.y),0.,1.);
        rough=.15+.42*frost;
        albedo*=mix(vec3f(.074,.23,.31),vec3f(.88,.97,1.),frost);
        let thin=exp(-.34*rep(q.z,24.));
        emission+=gi*vec3f(.09,.71,.97)*(.17+.73*thin+.65*fresnel)*(.78+.61*ice.w);
        emission+=aurora(reflect(v,m))*(.16+.53*fresnel);
    }else{
        let s=stone(st,grain,world<2);
        let relief=select(.54,.082,world==2);
        m=normalize(n+s.xyz*relief/(1.+t*.019));
        albedo*=max(.13,mix(s.w,.84,select(.0,.54,world==2)));
        if(world==0){
            albedo*=vec3f(.46,.54,.62)*(.36+.96*noise(st*vec2f(.62,.13)));
            rough=.39;
        }else if(world==1){
            let dry=smoothstep(1.1,6.7,q.y+s.w*1.38);
            rough=.26+.55*dry;
            albedo*=mix(vec3f(.28,.37,.33),vec3f(1.12,1.07,1.),dry);
            bounce*=mix(vec3f(.44,1.,.96),vec3f(.94,.87,.81),dry);
        }else{
            let uv=vec2f(q.z+q.x,q.y+min(0.,n.y)*q.x);
            let joint=min(rep(uv.y,1.65),rep(uv.x,3.3));
            let width=clamp(t/(u.size.y*u.focal),.006,.08);
            let board=noise(uv*vec2f(.92,32.)+s.x*.15);
            let tie=length(vec2f(rep(uv.x+.41,.825),rep(uv.y+.41,.825)));
            albedo*=(.83+.18*board)*(.37+.63*smoothstep(.008,.035+width,joint));
            albedo*=1.+.16*exp(-abs(joint-.052)*85.);
            albedo*=.28+.72*smoothstep(.022,.036,tie);
            occlusion=.53+.47*smoothstep(.01,.12,z);
        }
    }
    let l=sun();
    let direct=incident(q,m);
    var c=albedo*(direct+bounce)+emission;
    // Pools of light below the amber markers stay visible after sunset.
    let marker=vec2f(x-5.86,rep(q.z,6.));
    if(world!=1){c+=AMBER*u.lamps*.25*exp(-1.4*dot(marker,marker)-abs(q.y-.45));}
    c+=direct*specular(m,v,l,rough,.042);
    if(world==0){
        c+=u.lamps*lanterns(q,m,v,rough)*(.14+albedo);
        c+=bounce*(.039+.047*wet);
    }
    if(world==1 && pool(q)){c+=vec3f(.016,.094,.092)*gi;}
    return vec4f(c*occlusion,wet);
}
fn haze(v:vec3f)->vec3f{
    if(world==0){return vec3f(.078,.13,.21)+vec3f(.14,.12,.11)*max(v.y,0.);}
    if(world==1){return vec3f(.034,.17,.201);}
    if(world==3){return mix(vec3f(.34,.077,.041),vec3f(.42,.37,.44),u.night);}
    if(world==4){return vec3f(.026,.07,.17);}
    return vec3f(.48,.29,.19);
}
@compute @workgroup_size(8,8)
fn shade(@builtin(global_invocation_id) id:vec3u){
    if(any(id.xy>=vec2u(u.size))){return;}
    let k=id.y*u32(u.size.x)+id.x;
    let g=surface[k];let t=abs(g.w);
    let v=viewRay(ray(vec2f(id.xy)+.5),g.w);
    var c=sky(v);
    var wet=0.;
    let gi=indirect(id.xy,g.w);
    if(t<FAR){
        let q=local(eye+t*v);
        let result=paint(q,g.xyz,v,t,gi.rgb);
        c=result.rgb;
        wet=result.w;
    }
    let density=array<f32,5>(.016,.016,.008,.013,.009)[world];
    let fog=1.-exp(-density*max(0.,t-3.));
    if(t==FAR && world==0){
        let clouds=noise(v.xz*4.6+v.y*2.8)+.42*noise(v.xz*13.+v.y*7.);
        c*=.49+.41*clouds;
    }
    let mist=select(.31,1.13,world==1 && v.y<.52);
    let glow=pow(max(0.,dot(v,sun())),6.);
    let airlight=haze(v)*skylight()+(.08+.44*glow)*daylight();
    c=mix(c,airlight,min(1.,fog*select(.94,mist,t==FAR)));
    let shafts=array<vec3f,5>(vec3f(.76,.218,.038),vec3f(.64,1.21,1.32),vec3f(1.65,.83,.29),vec3f(1.48,.41,.117),vec3f(.027,.14,.29));
    let phase=max(0.,dot(v,sun()));
    c+=select(daylight(),vec3f(u.lamps),world==0 || world==4)*shafts[world]*gi.w*(.72+.76*phase*phase);
    hdr[k]=vec2u(pack2x16float(c.rg),pack2x16float(vec2f(c.b,wet)));
}
