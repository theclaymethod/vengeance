@group(0) @binding(2) var coast:texture_2d<f32>;
@group(0) @binding(3) var linear:sampler;
@group(0) @binding(4) var surface:texture_2d<f32>;
@group(0) @binding(5) var<uniform> f:Frame;
@group(0) @binding(6) var film:texture_2d<f32>;
@vertex fn quad(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
    return vec4f(vec2f(f32((i<<1u)&2u),f32(i&2u))*2.-1.,1,1);
}
fn bed(p:vec2f)->vec4f {
    return textureSampleLevel(coast,linear,uv(p),0);
}
fn water(p:vec2f)->vec4f {
    return textureSampleLevel(surface,linear,uv(p),0);
}
fn glow(p:vec2f)->f32 { return water(p).w; }
fn dist(p:vec2f)->f32 { return sqrt(dot(p,p)); }
const gold=vec3f(1.,.77,.48);
const lights=array<f32,7>(-.735,-.522,-.474,-.187,.152,.417,.69);
fn harbor(p:vec2f)->vec3f {
    var rgb=vec3f(0.);
    for (var i=0;i<7;i++) {
        let d=dist(p-vec2f(lights[i],-.006));
        rgb+=gold*(1.8*exp(-sq(630.*d))+.4*exp(-d*176.)+.083*exp(-d*42.));
    }
    return rgb;
}
fn sky(p:vec2f)->vec3f {
    let x=p.x;
    let y=-p.y;
    let t=f.time;
    let a=n(p*vec2f(5,14)+t*.006);
    let b=n(p*vec2f(14,36)+.7*a.xy);
    let c=n(p*vec2f(44,100)+b.zw);
    let cloud=.74*a.x+.44*b.y+.26*c.z+.11*n(p*vec2f(130,350)).y;
    let dusk=exp(-sq((x+.29)*2.4));
    let rose=vec3f(.57,.296,.181)*dusk*exp(-y*13.);
    var rgb=mix(vec3f(.28,.34,.455),vec3f(.046,.099,.21),smoothstep(-.093,.278,y))+rose;
    rgb+=cloud*vec3f(.11,.11,.125)-smoothstep(.06,.41,cloud)*.066;
    let star=hash(floor(p*510.));
    rgb+=smoothstep(.9989,1.,star)*.37*smoothstep(.03,.16,y);
    let ridge=.003+.031*exp(-sq((x+.52)*3.))+.024*exp(-sq((x-.73)*4.));
    let detail=n(vec2f(x*13.,.5)).x*.012+n(vec2f(x*78.,.5)).z*.004+n(vec2f(x*366.,.5)).x*.0017;
    let land=smoothstep(-.001,.001,ridge+detail-y);
    rgb=mix(rgb,vec3f(.036,.056,.092)+vec3f(.128,.065,.05)*dusk+.03*a.x,land);
    return rgb+harbor(p);
}
// Intersect the view ray with the bed, stopping at the displaced waterline.
fn rockHit(p:vec2f,h:f32)->f32 {
    if(p.y>11. || p.y<1.42 || abs(p.x)>6.) {return -1.;}
    let high=min(.57,1.-1.39/p.y);
    for(var i=0;i<=96;i++) {
        var y=mix(high,h,f32(i)/96.);
        if(bed(p*(1.-y)).x>y) {
            var stride=(high-h)/96.;
            for(var k=0;k<5;k++) {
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
    let wet=exp(-max(y-water(edge).x,0.)*14.);
    let top=vec3f(.098,.119,.166)*key+vec3f(.154,.132,.154)*gloss;
    let bounced=wet*(.56*glow(edge)+.31*glow(q+norm.xy*.15)+.13*glow(q+norm.xy*.25));
    let view=normalize(vec3f(-q,1.-y));
    let sheen=pow(1.-clamp(dot(norm,view),0.,1.),4.)*wet;
    return (vec3f(.032,.038,.055)+top)*(mineral*(1.-.28*wet))+vec3f(.022,.63,1.)*bounced
        +vec3f(.195,.26,.39)*sheen*(.3+.7*key);
}
fn reflections(p:vec2f,ripple:vec2f,rough:f32)->vec3f {
    let y=p.y;
    let sweep=p.x+ripple.x*(.008+.103*y);
    var col=vec3f(0.);
    for(var j=0;j<7;j++) {
        let x=lights[j];
        let w=.0024+y*.036;
        let dx=(sweep-x)/w;
        let glint=exp(-dx*dx)*smoothstep(.25,.69,rough+.15);
        let strength=exp(-y*(5.+1.3*sin(x*27.)));
        col+=strength*(gold*(.236*exp(-abs(dx)*.62)+glint*2.12)+vec3f(.43,.48,.52)*glint);
    }
    return col;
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
    let a=water(q+dx); let b=water(q-dx);
    let c=water(q+dx.yx); let d=water(q-dx.yx);
    let slope=vec2f(a.x-b.x,c.x-d.x)*inside/.042;
    let drift=vec2f(-.39,.78)*t;
    let broad=n(q*vec2f(1.6,3.9)+drift);
    let wind=n(q*vec2f(5.6,13.)+broad.xy*.74+drift*1.87);
    let chop=n(q*vec2f(13.,31.)+wind.zw+drift*2.45);
    let fine=n(q*vec2f(36,69)+chop.xy+drift*3.);
    let ripple=(broad.xy+wind.yz*.55+chop.xy*.31+fine.zw*.16)*(.46+.46*f.drive)+slope*3.6;
    // Directional gravity waves perturb the reflected sky under the capillary ripples.
    let swell=sin(dot(q,vec2f(2.32,13.4))+t*10.4+1.4*broad.x)
        +.56*sin(dot(q,vec2f(-5.5,22.1))+t*14.7+1.6*wind.z);
    let facets=clamp(.5+ripple.y+.14*swell*smoothstep(.085,.38,p.y),0.,1.);
    let facing=exp(-p.y*4.7);
    let dusk=exp(-sq((p.x+.29)*2.45));
    let tint=vec3f(.166,.236,.359)+vec3f(.309,.116,.058)*dusk;
    let mirror=mix(vec3f(.048,.085,.133),tint,facing);
    let surfaceLight=mirror*(.47+.78*facets)+vec3f(.17,.185,.24)*sq(facets)*(.22+facing);
    let reflected=mix(mirror*.83,surfaceLight,smoothstep(.002,.083,p.y));
    var seaColor=reflected+reflections(p,ripple,wind.z+chop.x*.68+broad.y*.28+fine.y*.34);
    if(z<7.) {
        // Probe a reflected ray above the horizon for dark outcrop silhouettes.
        let reflectionDir=vec2f(p.x,1.)+ripple*.133;
        var shadow=0.;
        for(var i=1;i<=12;i++) {
            let r=f32(i)*.143;
            let y=bed(q+r*reflectionDir).x-h-r*max(.04,p.y+.112*ripple.y);
            shadow=max(shadow,smoothstep(-.037,.012,y));
        }
        seaColor*=1.-.77*shadow;
        // Reflect the dusk sky at grazing angles. Follow the transmitted ray
        // through the surface to a depth estimate from the same seabed.
        let normal=normalize(vec3f(-slope-.095*ripple-vec2f(.004,.024)*swell,1.));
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
        // Emissive plankton illuminate the refracted bottom as well as the surface.
        let halo=(glow(q+.11*dx/.021)+glow(q-.11*dx/.021)+glow(q+.11*dx.yx/.021)+glow(q-.11*dx.yx/.021))*.25;
        let scatter=.46*halo+.38*s.w+.16*glow(below);
        let pattern=q+ripple*.008+.006*wind.xy+drift*.029;
        let cloud=n(pattern*22.+broad.xy*2.);
        let cells=n(pattern*89.+cloud.xy*1.36);
        let dust=n(pattern*vec2f(227,158)+cells.yz*.44);
        let specks=pattern*vec2f(54,39);
        let point=hash(floor(specks));
        let mote=fract(specks)-.22-.56*vec2f(fract(point*13.),fract(point*27.));
        let radius=dot(mote,mote);
        let spark=smoothstep(.76,1.,point)*(exp(-radius*75.)+4.*exp(-radius*560.));
        let density=max(.03,.66+cloud.z+cells.w*.81+dust.y*.57);
        let sparks=pow(max(0.,dust.z+.51),10.)*14.+pow(max(0.,cells.y+.5),12.)*5.+spark*16.;
        let light=s.w*density;
        let crest=clamp(length(slope)*3.3,0.,1.);
        let energy=(light*(.67+crest*1.67+sparks)+.14*halo);
        let spread=glow(q+vec2f(.17,.12))+glow(q-vec2f(.17,.12))
            +glow(q+vec2f(.12,-.17))+glow(q-vec2f(.12,-.17));
        seaColor+=vec3f(.006,.052,.142)*sqrt(.25*spread+scatter);
        seaColor+=vec3f(.008,.256,.48)*gravel*sqrt(scatter);
        seaColor+=vec3f(.009,.38,.72)*(1.-exp(-energy*2.8));
        seaColor+=vec3f(.025,.76,.62)*(1.-exp(-energy*.89));
        seaColor+=vec3f(.82,1.,1.)*(1.-exp(-sq(energy*.358)));
        seaColor+=vec3f(.61,.79,1.)*spark*min(1.,s.w*4.);

        // Shred the transported bubble field into thin films and small holes.
        let foam=textureSampleLevel(film,linear,uv(q+.009*wind.xy+.004*cells.zw),0).x;
        let froth=foam*(.86+cloud.w*.57+cells.x*.84+dust.w*.62);
        let threads=smoothstep(.125,.34,froth)*(1.-.78*smoothstep(.46,.82,froth));
        let lace=smoothstep(.08,.23,foam)*smoothstep(.1,.35,cells.z+dust.x*.68);
        let leadingEdge=smoothstep(.002,.007,s.x)*smoothstep(.08,.27,length(slope));
        let cover=clamp((.49*threads+.52*lace)*(.67+.85*leadingEdge),0.,.86);
        let skylight=vec3f(.36,.49,.66)*(.72+.32*facets+.46*dust.w);
        let white=skylight+vec3f(.5,.86,1.)*sqrt(scatter);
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
