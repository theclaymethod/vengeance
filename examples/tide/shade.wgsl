@group(0) @binding(2) var coast:texture_2d<f32>;
@group(0) @binding(3) var linear:sampler;
@group(0) @binding(4) var surface:texture_2d<f32>;
@group(0) @binding(5) var<uniform> f:Frame;
@group(0) @binding(6) var film:texture_2d<f32>;
@group(0) @binding(7) var touchWave:texture_2d<f32>;
@group(0) @binding(8) var touchLight:texture_2d<f32>;
@group(0) @binding(9) var<storage, read> netW:array<TideVec4>;
@vertex fn quad(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
    return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.,1,1);
}
fn bed(p:vec2f)->vec4f {
    return textureSampleLevel(coast,linear,uv(p),0);
}
fn water(p:vec2f)->vec4f {
    return textureSampleLevel(surface,linear,uv(p),0);
}
fn touchUv(p:vec2f)->vec2f { return (p-vec2f(-4,1))/vec2f(8,5); }
fn touchHeight(p:vec2f)->f32 { return textureSampleLevel(touchWave,linear,touchUv(p),0).x; }
fn planktonLight(p:vec2f)->f32 {
    let l=textureSampleLevel(touchLight,linear,touchUv(p),0);
    return l.x+.55*l.y;
}
// The solver's tracer saturates under a finger, so compress it into a soft underlight.
fn soft(w:f32)->f32 { return w/(1.+1.7*w); }
fn glow(p:vec2f)->f32 { return .5*soft(water(p).w)+.3*soft(planktonLight(p)); }
fn aces(x:vec3f)->vec3f { return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),vec3f(0),vec3f(1)); }
// Deep blue through azure to ice, with a filmic shoulder and f16 neural spectral residual.
fn emission(g:f32)->vec3f {
    let base=vec3f(.004,.2,.9)*g*.8+vec3f(.01,.34,.74)*g*g*.42+vec3f(.5,.8,1.)*g*g*g*.13;
    let gh=TideScalar(clamp(g,0.,3.));
    let feat=TideVec4(gh,gh*gh,gh*gh*gh,TideScalar(1.));
    let res=vec3f(f32(dot(netW[4],feat)),f32(dot(netW[5],feat)),f32(dot(netW[6],feat)))*0.035*smoothstep(.15,1.2,g);
    return base+max(res,vec3f(0.));
}
fn dist(p:vec2f)->f32 { return sqrt(dot(p,p)); }
const gold=vec3f(1.,.77,.48);
const lights=array<f32,7>(-.735,-.522,-.474,-.187,.152,.417,.69);
fn harbor(p:vec2f)->vec3f {
    var rgb=vec3f(0.);
    let step=select(1,2,f.mobile>.5);
    for (var i=0;i<7;i+=step) {
        let d=dist(p-vec2f(lights[i],-.006));
        rgb+=gold*(1.8*exp(-sq(630.*d))+.4*exp(-d*176.)+.083*exp(-d*42.));
    }
    return rgb;
}
fn sky(p:vec2f)->vec3f {
    let x=p.x;
    let y=-p.y;
    let t=f.time;
    let mob=f.mobile>.5;
    let a=n(p*vec2f(5,14)+t*.006);
    let b=n(p*vec2f(14,36)+.7*a.xy);
    let cloud=select(.74*a.x+.44*b.y+.26*n(p*vec2f(44,100)+b.zw).z+.11*n(p*vec2f(130,350)).y,.82*a.x+.52*b.y,mob);
    let dusk=exp(-sq((x+.29)*2.4));
    let duskBreath=1.+.08*sin(t*.18);
    let rose=vec3f(.57,.296,.181)*dusk*duskBreath*exp(-y*13.);
    var rgb=mix(vec3f(.28,.34,.455),vec3f(.046,.099,.21),smoothstep(-.093,.278,y))+rose;
    rgb+=cloud*vec3f(.11,.11,.125)-smoothstep(.06,.41,cloud)*.066;
    let star=hash(floor(p*510.));
    let starBreath=.78+.22*sin(t*(1.1+2.3*star)+star*97.);
    rgb+=smoothstep(.9989,1.,star)*.37*starBreath*smoothstep(.03,.16,y);
    let ridge=.003+.031*exp(-sq((x+.52)*3.))+.024*exp(-sq((x-.73)*4.));
    let detail=n(vec2f(x*13.,.5)).x*.012+n(vec2f(x*78.,.5)).z*.004+n(vec2f(x*366.,.5)).x*.0017;
    let land=smoothstep(-.001,.001,ridge+detail-y);
    rgb=mix(rgb,vec3f(.036,.056,.092)+vec3f(.128,.065,.05)*dusk+.03*a.x,land);
    return rgb+harbor(p);
}
// Intersect the view ray with the bed, stopping at the displaced waterline.
fn rockHit(p:vec2f,h:f32)->f32 {
    if(p.y>select(11.,7.5,f.mobile>.5) || p.y<1.42 || abs(p.x)>6.) {return -1.;}
    let high=min(.57,1.-1.39/p.y);
    let steps=select(96,4,f.mobile>.5);
    let refine=select(5,1,f.mobile>.5);
    let inv=1./f32(steps);
    for(var i=0;i<=steps;i++) {
        var y=mix(high,h,f32(i)*inv);
        if(bed(p*(1.-y)).x>y) {
            var stride=(high-h)*inv;
            for(var k=0;k<refine;k++) {
                stride*=.5;
                if(bed(p*(1.-y-stride)).x>y+stride){y+=stride;}
            }
            return y;
        }
    }
    return -1.;
}
fn rock(q:vec2f,y:f32)->vec3f {
    let dx=vec2f(.009,0.);
    let g=vec2f(bed(q-dx).x-bed(q+dx).x,bed(q-dx.yx).x-bed(q+dx.yx).x);
    let b=bed(q);
    let norm=normalize(vec3f(g,.018)+.009*n(q*290.).xyz);
    let key=max(0.,dot(norm,normalize(vec3f(-.46,.65,.52))));
    let gloss=pow(max(0.,dot(norm,normalize(vec3f(-.26,.085,1.)))),16.);
    let mineral=.86+.51*b.z+.55*b.w;
    let edge=q+norm.xy*.065;
    let heightAbove=max(y-water(edge).x,0.);
    let waterlineWet=exp(-heightAbove*6.5);
    let sprayWet=.42*exp(-heightAbove*2.3)*(.65+.35*b.w);
    let wet=clamp(waterlineWet+sprayWet,0.,1.);
    let top=vec3f(.098,.119,.166)*key+vec3f(.154,.132,.154)*gloss;
    let bounced=wet*(.56*glow(edge)+.31*glow(q+norm.xy*.15)+.13*glow(q+norm.xy*.25));
    let view=normalize(vec3f(-q,1.-y));
    let ndv=clamp(dot(norm,view),0.,1.);
    let fresnel=(.04+.96*pow(1.-ndv,4.0))*wet;
    let reflDir=reflect(-view,norm);
    let duskRefl=exp(-sq((reflDir.x+.29)*2.0));
    let skyRefl=mix(vec3f(.08,.15,.25),vec3f(.30,.40,.56),smoothstep(-.15,.55,reflDir.z))
        +vec3f(.26,.14,.10)*duskRefl*smoothstep(-.1,.25,reflDir.z);
    let wetSpec=pow(max(0.,dot(norm,normalize(vec3f(-.28,-.22,.93)))),38.)*wet;
    let underFace=clamp(.65-.55*norm.z,0.,1.);
    let cyanMask=(.4+.6*b.w)*(.45+.55*smoothstep(.05,.45,fresnel+key*.4));
    let cyanBounce=vec3f(.015,.46,.92)*bounced
        +vec3f(.02,.46,.82)*underFace*exp(-heightAbove*8.5)*(.028+.11*wet)*cyanMask;
    return (vec3f(.032,.038,.055)+top)*(mineral*(1.-.26*wet))+cyanBounce
        +skyRefl*fresnel*(.55+.45*key)+vec3f(.30,.40,.56)*wetSpec;
}
// Rare single cells blinking on their own in still water.
fn twinkle(p:vec2f,t:f32)->f32 {
    let g=p*vec2f(17,13);
    let cell=floor(g);
    let pick=hash(cell);
    if(pick<.9) { return 0.; }
    let at=vec2f(hash(cell+7.3),hash(cell+13.1))*.6+.2;
    let beat=fract(t*(.09+.11*hash(cell+3.7))+pick*31.);
    let pulse=sq(max(0.,1.-abs(beat-.5)*7.));
    let d=fract(g)-at;
    return pulse*(exp(-dot(d,d)*150.)+.18*exp(-dot(d,d)*22.));
}
fn reflections(p:vec2f,ripple:vec2f,rough:f32)->vec3f {
    let y=p.y;
    let organic=select(n(vec2f(p.x*9.+f.time*.02,log(max(1./max(.002,y),1.))*3.4-f.time*.07)).xy, vec2f(0.), f.mobile>.5);
    let sweep=p.x+ripple.x*(.008+.103*y)+organic.x*(.005+.012*exp(-y*8.));
    var col=vec3f(0.);
    let step=select(1,2,f.mobile>.5);
    for(var j=0;j<7;j+=step) {
        let x=lights[j];
        let w=.0024+y*.036;
        let dx=(sweep-x)/w;
        let glint=exp(-dx*dx)*smoothstep(.25,.69,rough+.15+organic.y*.18);
        let strength=exp(-y*(5.+1.3*sin(x*27.)));
        col+=strength*(gold*(.236*exp(-abs(dx)*.62)+glint*2.12)+vec3f(.43,.48,.52)*glint);
    }
    return col*select(1.,1.65,f.mobile>.5);
}
fn sea(p:vec2f)->vec3f {
    let t=f.time;
    let z=1./max(.001,p.y);
    let ray=vec2f(p.x,1.)*z;
    let inside=(1.-smoothstep(6.,7.4,z))*(1.-smoothstep(5.,5.86,abs(ray.x)));
    let h=water(ray).x*inside;
    let hit=rockHit(ray,h);
    if(hit>-.1) { return rock(ray*(1.-hit),hit); }
    let q=ray*(1.-h);
    let s=water(q)*inside;
    let dx=vec2f(.021,0);
    let mob=f.mobile>.5;
    var slope:vec2f;
    var touched:vec2f;
    if(mob){
        let a=water(q+dx).x; let c=water(q+dx.yx).x;
        slope=vec2f(a-s.x,c-s.x)*inside/.021;
        let tx=vec2f(.018,0);
        let t0=touchHeight(q);
        touched=vec2f(touchHeight(q+tx)-t0,touchHeight(q+tx.yx)-t0)*inside/.018;
    }else{
        let a=water(q+dx); let b=water(q-dx);
        let c=water(q+dx.yx); let d=water(q-dx.yx);
        slope=vec2f(a.x-b.x,c.x-d.x)*inside/.042;
        let tx=vec2f(.018,0);
        touched=vec2f(touchHeight(q+tx)-touchHeight(q-tx),touchHeight(q+tx.yx)-touchHeight(q-tx.yx))*inside/.036;
    }
    let drift=vec2f(-.39,.78)*t;
    let far=exp(-p.y*7.0);
    let logz=log(max(z,1.));
    let organicWarp=select(n(vec2f(p.x*5.5+logz*1.15+t*.018,logz*2.1-p.x*1.4-t*.05)).xy*.65+n(vec2f(p.x*14.-logz*1.9-t*.028,logz*4.6+p.x*2.8+t*.075)).zw*.35, vec2f(0.), mob);
    let qw=q+organicWarp*vec2f(.42,.68)*(.25+1.35*far);
    let chopFade=smoothstep(.008,.085,p.y);
    let fineFade=smoothstep(.022,.16,p.y);
    let broad=n(qw*vec2f(1.6,3.9)+drift);
    let wind=n(qw*vec2f(5.6,13.)+broad.xy*.74+drift*1.87);
    let chop=select(n(qw*vec2f(13.,31.)+wind.zw+drift*2.45)*chopFade,wind*chopFade,mob);
    let fine=select(n(qw*vec2f(36,69)+chop.xy+drift*3.)*fineFade,chop*.5,mob);
    let farRipple=organicWarp*far*.62;
    let ripple=(broad.xy*(.45+.55*chopFade)+wind.yz*.55*(.3+.7*chopFade)+chop.xy*.31+fine.zw*.16+farRipple)*(.46+.46*f.drive)+slope*3.6+touched*1.5;
    // Directional gravity waves perturb the reflected sky under the capillary ripples.
    let swell=sin(dot(qw,vec2f(2.32,13.4))+t*10.4+1.4*broad.x)
        +.56*sin(dot(qw,vec2f(-5.5,22.1))+t*14.7+1.6*wind.z);
    let facets=clamp(.5+ripple.y+.14*swell*smoothstep(.085,.38,p.y)+organicWarp.y*.16*far,0.,1.);
    let pyOrg=max(.001,p.y+organicWarp.y*.009*far);
    let facing=exp(-pyOrg*4.7);
    let dusk=exp(-sq((p.x+.29)*2.45));
    let tint=vec3f(.166,.236,.359)+vec3f(.309,.116,.058)*dusk;
    let mirror=mix(vec3f(.048,.085,.133),tint,facing);
    let surfaceLight=mirror*(.47+.78*facets)+vec3f(.17,.185,.24)*sq(facets)*(.22+facing);
    let reflected=mix(mirror*.83,surfaceLight,smoothstep(.002,.083,pyOrg));
    var seaColor=reflected+reflections(p,ripple,wind.z+chop.x*.68+broad.y*.28+fine.y*.34);
    if(z<7.) {
        // Probe a reflected ray above the horizon for dark outcrop silhouettes.
        let reflectionDir=vec2f(p.x,1.)+ripple*.133;
        var shadow=0.;
        let sSteps=select(12,2,mob);
        let sStep=select(.143,.75,mob);
        for(var i=1;i<=sSteps;i++) {
            let r=f32(i)*sStep;
            let y=bed(q+r*reflectionDir).x-h-r*max(.04,p.y+.112*ripple.y);
            shadow=max(shadow,smoothstep(-.037,.012,y));
        }
        seaColor*=1.-.77*shadow;
        // Reflect the dusk sky at grazing angles. Follow the transmitted ray
        // through the surface to a depth estimate from the same seabed.
        let normal=normalize(vec3f(-slope-touched*.7-.095*ripple-vec2f(.004,.024)*swell,1.));
        let incident=normalize(vec3f(p.x,1.,-p.y));
        let mu=clamp(-dot(normal,incident),0.,1.);
        let fresnel=.0204+.9796*pow(1.-mu,5.);
        let through=refract(incident,normal,1./1.333);
        let below=q+through.xy*clamp(h-bed(q).x,0.,.14)/max(.25,-through.z);
        let stone=bed(below);
        let gravel=(.18+stone.y*2.35+.29*stone.z+.27*stone.w);
        let base=vec3f(.025,.057,.087)*gravel;
        let transmission=(1.-fresnel)*smoothstep(.13,.68,p.y);
        seaColor=mix(seaColor,base,transmission*.79);
        seaColor+=fresnel*vec3f(.28,.39,.58)*smoothstep(.1,.36,p.y)*(.28+1.3*facets)*(1.-shadow);
        // Face-on water reveals gravel. Tilted facets catch a narrow band
        // of warm horizon and break it into highlights over the wake.
        let reflectedRay=reflect(incident,normal);
        let horizonLight=exp(-sq((reflectedRay.z-.09)*9.));
        let glint=smoothstep(.09,.36,p.y)*(1.-shadow)*horizonLight;
        seaColor+=mix(vec3f(.33,.52,.77),vec3f(1.,.73,.56),dusk)*glint*(.19+.74*fresnel);
        // Light the near and far faces of the finger's ripples so the hollow reads.
        let facing3=dot(touched,vec2f(-.35,.94));
        seaColor*=1.+clamp(facing3*.9,-.38,.4);
        seaColor+=vec3f(.2,.34,.55)*smoothstep(.08,.5,facing3)*.22;

        // Emissive plankton: a soft underlight from the solver, sharp light where fingers shear.
        let halo=select((glow(q+.11*dx/.021)+glow(q-.11*dx/.021)+glow(q+.11*dx.yx/.021)+glow(q-.11*dx.yx/.021))*.25, glow(q), mob);
        let spread=select(glow(q+vec2f(.17,.12))+glow(q-vec2f(.17,.12))
            +glow(q+vec2f(.12,-.17))+glow(q-vec2f(.12,-.17)), halo*4., mob);
        let pattern=q+ripple*.008+.006*wind.xy+drift*.029;
        let cloud=n(pattern*22.+broad.xy*2.);
        let cells=select(n(pattern*89.+cloud.xy*1.36),cloud,mob);
        let dust=select(n(pattern*vec2f(227,158)+cells.yz*.44),cells,mob);
        let specks=pattern*vec2f(54,39);
        let point=hash(floor(specks));
        let mote=fract(specks)-.22-.56*vec2f(fract(point*13.),fract(point*27.));
        let radius=dot(mote,mote);
        let spark=smoothstep(.72,1.,point)*(exp(-radius*75.)+4.*exp(-radius*560.));
        let grain=max(0.,.28+cloud.z*.9+cells.w*1.3+dust.y*.9);
        let crest=clamp(length(slope)*3.3,0.,1.);
        let broadLight=soft(s.w)*(.4+crest);
        let struck=planktonLight(q);
        let motes=pow(max(0.,dust.z+.5),10.)*9.+spark*7.;
        let energy=broadLight*(.42*grain+.5*motes)+struck*(.34+.75*grain+.6*motes);
        // Still water keeps a faint life: lapping at the rocks and stray blinks.
        let shallows=exp(-max(0.,h-bed(q).x)*38.);
        let patch_=smoothstep(.02,.34,select(n(q*2.6+vec2f(t*.035,0)).x, broad.x, mob));
        let lap=shallows*patch_*sq(sq(max(0.,sin(t*.9+q.x*4.3+q.y*6.7+broad.x*14.))));
        let driftWake=exp(-sq((q.y-(2.15+.42*sin(t*.31+q.x*.42)))*1.45))*(.5+.5*sin(q.x*1.8-t*.52))*smoothstep(.04,.34,patch_);
        let idle=twinkle(q+.01*wind.xy,t)*1.5+lap*(.07+.22*motes)+driftWake*(.06+.18*motes);
        let g=1.35*(1.-exp(-(energy+idle)*.72));
        var light=emission(g)+vec3f(.002,.09,.34)*(.34*halo+.08*spread+.18*soft(struck))
            +vec3f(.55,.8,1.)*spark*min(1.,struck*.8+soft(s.w)*.6);
        light+=vec3f(.004,.12,.34)*gravel*(halo*.5+.2*soft(struck));
        let shown=pow(aces(light*1.05),vec3f(1./2.2));
        seaColor=1.-(1.-clamp(seaColor,vec3f(0),vec3f(1)))*(1.-shown*.96);
        let scatter=.3*halo+.24*soft(s.w)+.12*soft(struck);

        // Shred the transported bubble field into thin films and small holes.
        let foam=textureSampleLevel(film,linear,uv(q+.009*wind.xy+.004*cells.zw),0).x;
        let froth=foam*(.86+cloud.w*.57+cells.x*.84+dust.w*.62);
        let threads=smoothstep(.125,.34,froth)*(1.-.78*smoothstep(.46,.82,froth));
        let lace=smoothstep(.08,.23,foam)*smoothstep(.1,.35,cells.z+dust.x*.68);
        let leadingEdge=smoothstep(.002,.007,s.x)*smoothstep(.08,.27,length(slope));
        let cover=clamp((.49*threads+.52*lace)*(.67+.85*leadingEdge),0.,.86);
        let skylight=vec3f(.36,.49,.66)*(.72+.32*facets+.46*dust.w);
        let white=skylight+vec3f(.18,.42,.8)*sqrt(scatter);
        seaColor=mix(seaColor,white,cover);
    }
    return seaColor;
}
@fragment fn shade(@builtin(position) pixel:vec4f)->@location(0) vec4f {
    let st=pixel.xy/f.size;
    let p=(st-vec2f(.5,horizon))*vec2f(max(.84,f.size.x/f.size.y),1.);
    var rgb=vec3f(0.);
    if(p.y<0.) {rgb=sky(p);} else {rgb=sea(p);}
    let vignette=1.-.57*dot(st-.5,st-.5);
    return vec4f(rgb*vignette+.015*(hash(pixel.xy)-.5),1.);
}
