// Rainforest Ravine unified multi-bounce radiative transfer field:
//   p.w in [0.0..0.35]: Mossy cliff & backlit tropical fern chlorophyll multi-bounce SSS/GI
//   p.w in [0.35..0.68]: Waterfall mist & sunlit canopy volumetric Mie god-ray scattering
//   p.w in [0.68..1.00]: Emerald lagoon & underwater Petzold caustic volume scattering
// Inputs p in [0,1]^4:
//   p.x = normalized optical depth / foliage thickness / water depth
//   p.y = 0.5 * dot(V, L) + 0.5 (1 = forward scatter / backlit translucency / sunbeam cone)
//   p.z = 0.5 * dot(N, L) + 0.5 (or vertical canyon elevation 0=pool, 1=sunlit canopy crown)
//   p.w = continuous medium regime (drives FiLM +-r.w across foliage -> mist -> emerald water)

fn ravineSunColor(elev:f32)->vec3f {
    let canopyGold=vec3f(1.00,0.92,0.70);
    let zenithWarm=vec3f(1.00,0.98,0.90);
    return mix(canopyGold,zenithWarm,smoothstep(0.0,1.0,elev));
}

fn ravineAmbientTint(h:f32,regime:f32)->vec3f {
    let mossAmb=mix(vec3f(0.04,0.09,0.04),vec3f(0.24,0.40,0.13),h);
    let mistAmb=mix(vec3f(0.12,0.22,0.18),vec3f(0.46,0.58,0.50),h);
    let waterAmb=mix(vec3f(0.015,0.095,0.085),vec3f(0.07,0.27,0.22),h);
    let wMist=smoothstep(0.18,0.52,regime)*(1.0-smoothstep(0.56,0.86,regime));
    let wWater=smoothstep(0.54,0.88,regime);
    let wMoss=max(0.0,1.0-wMist-wWater);
    return mossAmb*wMoss+mistAmb*wMist+waterAmb*wWater;
}

fn base(p:vec4f)->vec3f {
    let tau=4.4*p.x*p.x+0.72*p.x;
    let h=p.z;
    let regime=p.w;
    let sun=ravineSunColor(h);
    let amb=ravineAmbientTint(h,regime);
    let beer=exp(-tau*0.85);
    let wMist=smoothstep(0.18,0.52,regime)*(1.0-smoothstep(0.56,0.86,regime));
    let wWater=smoothstep(0.54,0.88,regime);
    let wMoss=max(0.0,1.0-wMist-wWater);

    let mossBase=vec3f(0.20,0.34,0.08)*sun*beer*(0.24+0.46*h)+amb*0.42;
    let mistBase=sun*beer*0.30+amb*(0.30+0.34*h);
    let waterBase=mix(vec3f(0.012,0.068,0.056),vec3f(0.045,0.22,0.16),exp(-tau*0.55))*(0.42+0.58*h);

    let rad=mossBase*wMoss+mistBase*wMist+waterBase*wWater;
    return clamp(rad/(vec3f(1.0)+0.40*rad),vec3f(0.0),vec3f(1.0));
}
// --- teacher ---
fn hgRavine(cosTheta:f32,g:f32)->f32 {
    let g2=g*g;
    let denom=max(0.045,1.0+g2-2.0*g*cosTheta);
    return (1.0-g2)/(4.0*3.14159265*pow(denom,1.5));
}

fn evalFoliageGI(tau:f32,x:f32,cosTheta:f32,h:f32,sun:vec3f)->vec3f {
    // 40-path 4-bounce chlorophyll subsurface & mossy canyon indirect GI
    let sigmaA=vec3f(0.68,0.19,0.86);
    let sigmaS=vec3f(0.32,0.62,0.15);
    let sigmaT=sigmaA+sigmaS;
    let albedo=sigmaS/sigmaT;
    let leafThick=0.14+2.10*x*x;
    let fwdGlow=smoothstep(-0.2,0.95,cosTheta);
    var acc=vec3f(0.0);
    let paths=40u;
    for (var i=0u;i<paths;i++) {
        let fi=f32(i);
        let u0=fract(fi*0.61803399+0.11);
        let u1=fract(fi*0.75487767+0.37);
        let u2=fract(fi*0.56984029+0.73);
        var zPos=0.04+0.32*u0*leafThick;
        var dirCos=cosTheta;
        var weight=sun*(0.48+0.56*h);
        for (var b=0u;b<4u;b++) {
            let fb=f32(b);
            let r1=fract(u0*1.73205+fb*0.381966+u2*0.41421);
            let r2=fract(u1*2.23606+fb*0.618034+u0*0.29289);
            let stepLen=-log(max(0.05,1.0-0.88*r1))/max(0.42,dot(sigmaT,vec3f(0.3333)));
            zPos=clamp(zPos+stepLen*(0.30+0.60*r2),0.02,leafThick);
            weight*=albedo*exp(-sigmaT*stepLen*0.48);
            let exitDist=max(0.04,leafThick-zPos);
            let trans=exp(-sigmaA*(zPos*0.52+exitDist*0.72));
            let phase=0.26+1.10*hgRavine(dirCos,0.52);
            let canopyBounce=vec3f(0.18,0.34,0.09)*(0.25+0.75*h)*exp(-tau*0.28);
            acc+=weight*trans*phase*(0.34+0.88*fwdGlow)+canopyBounce*0.09;
            dirCos=clamp(dirCos*0.62+(r2*2.0-1.0)*0.55,-0.96,0.96);
        }
    }
    let directTrans=sun*vec3f(0.56,0.94,0.20)*exp(-tau*0.72)*(0.14+0.72*pow(max(0.0,cosTheta*0.5+0.5),3.2))*(0.28+0.72*h);
    let velMossRim=vec3f(0.38,0.56,0.10)*sun*exp(-tau*0.45)*pow(max(0.0,1.0-abs(h*2.0-1.0)),1.5)*0.32;
    let amb=ravineAmbientTint(h,0.10)*(0.38+0.44*h)*exp(-tau*0.18);
    return acc*(0.52/f32(paths))+directTrans+velMossRim+amb;
}

fn evalMistScatter(tau:f32,x:f32,cosTheta:f32,h:f32,sun:vec3f)->vec3f {
    // 8-order Wrenninge multi-scattering + Mie waterfall mist god-ray aureole
    let amb=ravineAmbientTint(h,0.50);
    let humidTint=vec3f(0.76,0.92,0.84);
    var multi=vec3f(0.0);
    var amp=1.0;
    var ext=1.0;
    var ecc=1.0;
    for (var oct=0u;oct<8u;oct++) {
        let fo=f32(oct);
        let beerOct=exp(-tau*ext);
        let fwd=hgRavine(cosTheta,0.78*ecc);
        let back=hgRavine(cosTheta,-0.24*ecc);
        let aureole=hgRavine(cosTheta,0.90)*0.18*exp(-fo*0.90)*(0.40+0.60*(1.0-x));
        let phase=mix(back,fwd,0.76)+aureole;
        let tint=mix(vec3f(1.0),humidTint,clamp(fo*0.12,0.0,0.80));
        multi+=sun*tint*(amp*beerOct*phase);
        amp*=0.54;
        ext*=0.48;
        ecc*=0.58;
    }
    let sunShaft=sun*exp(-tau*0.58)*pow(max(0.0,cosTheta*0.5+0.5),5.5)*(0.26+0.74*h)*0.58;
    let skyFill=amb*(0.30+0.56*h)*exp(-tau*0.16);
    return multi*0.72+sunShaft+skyFill;
}

fn evalLagoonScatter(tau:f32,x:f32,cosTheta:f32,h:f32,sun:vec3f)->vec3f {
    // 40-path 4-bounce emerald freshwater absorption & Petzold underwater caustic scattering
    let sigmaA=vec3f(0.48,0.105,0.175);
    let silt=0.14+0.55*(1.0-x);
    let sigmaS=vec3f(0.11,0.34,0.24)+vec3f(0.16,0.24,0.14)*silt;
    let sigmaT=sigmaA+sigmaS;
    let albedo=sigmaS/sigmaT;
    let waterDepth=0.22+3.60*x*x;
    var acc=vec3f(0.0);
    let paths=40u;
    for (var i=0u;i<paths;i++) {
        let fi=f32(i);
        let u0=fract(fi*0.61803399+0.17);
        let u1=fract(fi*0.75487767+0.43);
        let u2=fract(fi*0.56984029+0.69);
        var dPos=0.05+0.30*u0*waterDepth;
        var dirCos=cosTheta;
        var weight=sun*(0.46+0.58*h);
        for (var b=0u;b<4u;b++) {
            let fb=f32(b);
            let r1=fract(u0*1.73205+fb*0.381966+u2*0.41421);
            let r2=fract(u1*2.23606+fb*0.618034+u0*0.29289);
            let stepLen=-log(max(0.05,1.0-0.90*r1))/max(0.38,dot(sigmaT,vec3f(0.3333)));
            dPos=clamp(dPos+stepLen*(0.35+0.55*r2),0.03,waterDepth);
            weight*=albedo*exp(-sigmaT*stepLen*0.52);
            let trans=exp(-sigmaA*(dPos*0.70+waterDepth*0.28));
            let petzold=0.16+1.45*hgRavine(dirCos,0.72);
            acc+=weight*trans*petzold;
            dirCos=clamp(dirCos*0.68+(r2*2.0-1.0)*0.48,-0.96,0.96);
        }
    }
    let shallowSand=vec3f(0.46,0.44,0.18)*exp(-tau*1.15)*(0.25+0.75*h)*0.42;
    let causticShaft=sun*vec3f(0.34,0.88,0.72)*exp(-tau*0.62)*pow(max(0.0,cosTheta*0.5+0.5),4.5)*(0.22+0.78*h)*0.46;
    let deepBody=ravineAmbientTint(h,0.90)*(0.45+0.55*exp(-tau*0.35));
    return acc*(0.50/f32(paths))+shallowSand+causticShaft+deepBody;
}

fn teacher(p:vec4f)->vec3f {
    let tau=4.4*p.x*p.x+0.72*p.x;
    let cosTheta=p.y*2.0-1.0;
    let h=p.z;
    let regime=p.w;
    let sun=ravineSunColor(h);

    let wMist=smoothstep(0.18,0.52,regime)*(1.0-smoothstep(0.56,0.86,regime));
    let wWater=smoothstep(0.54,0.88,regime);
    let wMoss=max(0.0,1.0-wMist-wWater);

    let cMoss=evalFoliageGI(tau,p.x,cosTheta,h,sun);
    let cMist=evalMistScatter(tau,p.x,cosTheta,h,sun);
    let cWater=evalLagoonScatter(tau,p.x,cosTheta,h,sun);

    let totalRad=cMoss*wMoss+cMist*wMist+cWater*wWater;
    return clamp(totalRad/(vec3f(1.0)+0.40*totalRad),vec3f(0.0),vec3f(1.0));
}
