// A rounded pod between split nose forks and two faceted plasma engines, on
// swept wings with upright tips. Flaps hinged on the cowls are the airbrakes.
var<private> flare:f32;
const ENGINE=.87;
const NOZZLE=-1.7;
const HINGE=vec2f(.3,-.52);
fn nacelle(p:vec3f)->vec2f{return vec2f(abs(p.x)-ENGINE,p.y+.02);}
// The flap on the inside of the turn opens fully and its twin trims.
fn flap(side:f32)->f32{return 1.05*min(1.,abs(flare))*select(.34,1.,side*flare>0.);}
// Panel space: across, out of the face, and back from the hinge.
fn panel(p:vec3f,a:f32)->vec3f{
    let d=p.yz-HINGE;
    return vec3f(abs(p.x)-ENGINE,d.x*cos(a)+d.y*sin(a),d.x*sin(a)-d.y*cos(a));
}
fn body(p:vec3f)->vec2f{
    let z=p.z;let y=p.y;let x=abs(p.x);
    let far=max(x-1.62,max(abs(y-.2)-.84,abs(z-.5)-2.34));
    if(far>.3){return vec2f(far,0.);}
    let s=clamp(.345*(z+1.5),0.,1.);
    let waist=1.-.3*smoothstep(-.7,-1.5,z);
    let b=(.28-.13*s*s)*waist;
    var e=vec2f(x/((.5-.27*s*s)*waist),(y-.01)/b);
    e*=e;
    let pod=max(max((sqrt(sqrt(dot(e,e)))-1.)*b,-z-1.5),z-1.24);
    // Each fork leans in toward its tip and keeps a knife edge on top.
    let reach=clamp(.5*(z-.62),0.,1.);
    let q=vec2f(abs(x-.48+.07*reach),abs(y+.05+.04*reach));
    let fork=max(max(.8*q.x+.5*q.y-.15+.115*reach,q.y-.17+.1*reach),abs(z-1.5)-1.22)-.012;
    var h=vec2f(smin(pod,fork,.1),1.);
    let dz=z-.18;
    let narrow=.265+.1*min(0.,dz);
    let canopy=(length(vec3f(x/narrow,(y-.17)/.29,dz*select(.78,1.18,dz>0.)))-1.)*min(narrow,.25);
    if(canopy<h.x){h=vec2f(canopy,2.);}
    let wing=max(max(z-.86+.72*x,-z-1.3+.12*x),max(abs(y+.05*x)-.055+.018*x,x-1.5))*.85-.01;
    if(wing<h.x){h=vec2f(wing,3.);}
    let c=nacelle(p);let a=abs(c);let r=length(c);
    let girth=.275-.15*smoothstep(-.35,1.15,z)-.035*smoothstep(-1.2,-1.75,z);
    let cowl=max(max(max(a.x,a.y),.74*(a.x+a.y))-girth,abs(z+.3)-1.38);
    let engine=max(cowl,min(.215-r,-z-1.36))-.02;
    if(engine<h.x){h=vec2f(engine,4.);}
    let rise=max(0.,y);
    let tip=max(max(abs(x-1.47-.2*y)-.026,abs(y-.14)-.4),max(z+.18+.95*rise-.35*min(0.,y),-z-1.52-.42*y))*.8-.008;
    if(tip<h.x){h=vec2f(tip,5.);}
    let ring=max(abs(r-.196)-.02,abs(z+1.6)-.1)-.006;
    if(ring<h.x){h=vec2f(ring,6.);}
    let open=flap(sign(p.x));
    let f=panel(p,open);
    let plate=max(max(abs(f.x)-.25+.06*f.z,abs(f.z-.35)-.35),abs(f.y)-.018)-.008;
    if(plate<h.x){h=vec2f(plate,7.);}
    if(open>.02){
        let foot=vec2f(.2,-1.12);
        let head=HINGE+.42*vec2f(sin(open),-cos(open));
        let m=p.yz-foot;let l=head-foot;
        let strut=max(length(m-l*clamp(dot(m,l)/dot(l,l),0.,1.))-.022,abs(a.x-.13)-.022);
        if(strut<h.x){h=vec2f(strut,8.);}
    }
    return h;
}
fn shipPoint(p:vec3f)->vec3f{
    return vec3f(dot(u.right,p),dot(u.up,p),dot(u.front,p));
}
fn roll(p:vec3f)->vec3f{
    let a=.32*u.lean+.36*u.bank[5].w+.09*u.bank[5].z;
    return vec3f(cos(a)*p.x-sin(a)*p.y,sin(a)*p.x+cos(a)*p.y-.145*p.z,p.z+.145*p.y);
}
override SHIP_STEPS: i32 = 56;
override RIVAL_STEPS: i32 = 34;

fn pixelSize()->f32{return 1./(u.size.y*u.focal);}
// Hit distance (or -1), then the closest silhouette passed on the way with its
// coverage. Blending the two antialiases outlines without extra rays.
fn skim(o:vec3f,v:vec3f,start:f32,end:f32)->vec3f{
    let size=pixelSize();
    var t=start;var last=9.;var prior=t;var edge=vec2f(0.,1.);
    for(var i=0;i<SHIP_STEPS && t<end;i++){
        let d=body(o+v*t).x;
        if(d<.003){return vec3f(t,edge.x,1.-edge.y);}
        let miss=d/(t*size);
        if(miss>last && last<edge.y){edge=vec2f(prior,last);}
        last=miss;prior=t;
        t+=max(d*.8,t*size*.6);
    }
    return vec3f(-1.,edge.x,1.-edge.y);
}
// Cruise to boost, with more thrust on the outside of a turn.
fn thrust(side:f32)->f32{
    return clamp(.36+.64*u.boost-.2*u.lean*side,.2,1.)*(1.+.035*sin(u.time*47.+side));
}
fn seam(d:f32,width:f32,w:f32)->f32{return smoothstep(width-w,width+w,d);}
const VIOLET=vec3f(.3,.16,1.);
const PLASMA=vec3f(.1,.4,1.);
fn hull(p:vec3f,v:vec3f,w:f32)->vec3f{
    let b=body(p);
    let e=vec2f(.003,-.003);
    let n=normalize(e.xyy*body(p+e.xyy).x+e.yyx*body(p+e.yyx).x+e.yxy*body(p+e.yxy).x+e.xxx*body(p+e.xxx).x);
    let part=i32(b.y);
    let x=abs(p.x);
    let side=sign(p.x);
    let rv=reflect(v,n);
    let grazing=pow(1.-clamp(dot(n,-v),.14,1.),4.);
    let q=nacelle(p);
    let r=length(q);
    let power=thrust(side);
    let open=flap(side);
    let ceramic=vec3f(.56,.57,.58);
    let carbon=vec3f(.028,.032,.039)*(1.+.2*sin(130.*(p.x+p.z))*sin(130.*(p.x-p.z)));
    let titanium=vec3f(.3,.29,.275)*(.88+.24*noise(vec2f(74.*(x+.52*p.y),5.*p.z)));
    let accent=vec3f(.9,.3,.04);
    var tint=carbon;
    var metal=false;
    var gloss=1.;
    var emission=vec3f(0);
    if(part==1){
        // Ceramic shoulders over a carbon keel, split by a shadow gap.
        let belt=p.y+.015-.03*p.z;
        let inlay=x-.15-.075*smoothstep(-1.5,.2,p.z);
        tint=mix(carbon,ceramic,seam(belt,0.,w));
        if(p.z>1.2){tint=mix(tint,accent,seam(p.z+.5*x,2.3,w)*(1.-seam(p.z+.5*x,2.48,w)));}
        gloss=.22+.78*seam(abs(belt),.011,w);
        if(p.y>.08 && p.z<1.1){
            tint=mix(carbon,tint,seam(inlay,0.,w));
            tint=mix(tint,accent,1.-seam(abs(inlay-.035),.013,w));
            gloss*=.3+.7*seam(abs(p.z+.72-.5*x),.008,w)*seam(abs(p.z-.62+.9*x),.008,w);
            // Cooling slats down the spine, behind the glass.
            if(inlay<0. && p.z< -.98){gloss*=.2+.8*seam(rep(p.z,.1),.026,w);}
        }
        let inside=.48-.07*clamp(.5*(p.z-.62),0.,1.)-x;
        if(p.z>1.2 && inside>0.){
            tint=carbon;
            emission=PLASMA*2.2*(1.-seam(abs(p.y+.02),.016,w));
        }
        if(p.z< -1.47){
            // One tail light above a finned diffuser.
            let lip=seam(length(vec2f(x*.56,p.y-.01)),.158,w);
            tint=mix(carbon*(.4+.6*seam(rep(x,.09),.014,w)),ceramic*.8,lip);
            gloss=mix(.4,1.,lip);
            emission=vec3f(1.,.2,.035)*3.6*(1.-seam(abs(p.y-.05+.14*x),.016,w))*(1.-seam(x,.235,w));
        }
    }else if(part==3){
        let chevron=p.z+.72*x;
        tint=mix(carbon,ceramic,seam(chevron,.55,w));
        tint=mix(tint,accent,(1.-seam(abs(chevron-.47),.03,w))*step(1.1,x));
        gloss=.3+.7*seam(abs(p.z+.98-.12*x),.009,w);
    }else if(part==4){
        metal=q.y< -.05 || p.z< -1.22;
        tint=select(ceramic,titanium,metal);
        tint=mix(tint,carbon,1.-seam(abs(p.z+1.22),.03,w));
        gloss=.3+.7*seam(abs(p.z-.3),.009,w)*seam(abs(p.z+.45),.009,w)*seam(abs(q.y+.05),.008,w);
        if(open>.02 && q.y>.2 && abs(q.x)<.23 && p.z<HINGE.y && p.z> -1.2){
            // Louvred bay under the lifted panel.
            tint=vec3f(.02);
            gloss=.4;
            emission=vec3f(1.,.26,.03)*1.5*seam(rep(p.z,.13),.04,w)*min(1.,open);
        }
        // Bluing, then soot dragged forward from the lip in uneven tongues.
        let heat=p.z+1.7;
        tint*=mix(vec3f(1.),vec3f(.55,.62,1.05),smoothstep(.42,.2,heat)*smoothstep(.02,.2,heat));
        let tongue=.16+.46*noise(vec2f(atan2(q.y,q.x)*5.+9.*side,1.7*heat));
        tint*=1.-.88*smoothstep(tongue,.3*tongue,heat);
    }else if(part==5){
        let band=p.y+.3*p.z;
        tint=mix(ceramic,carbon,seam(band,-.13,w));
        tint=mix(tint,accent,1.-seam(abs(band+.1),.022,w));
        gloss=.35+.65*seam(abs(p.y+.07),.008,w);
        emission=vec3f(1.,.3,.05)*3.4*smoothstep(-.5,-.8,n.z)*seam(p.y,.02,w);
    }else if(part==6){
        metal=true;
        tint=titanium*mix(vec3f(.5,.42,.4),vec3f(.3,.34,.75),smoothstep(-1.69,-1.54,p.z));
        tint*=.55+.45*smoothstep(-.3,.3,cos(atan2(q.y,q.x)*18.));
    }else if(part==7){
        let f=panel(p,open);
        tint=mix(ceramic,accent,1.-seam(abs(f.z-.56),.035,w));
        gloss=.35+.65*seam(abs(abs(f.x)-.17),.008,w);
        if(f.y<0.){
            // Underside ribs glow from the bay as the panel bites the air.
            tint=carbon;
            let rib=seam(rep(f.z,.14),.03,w)*(1.-seam(abs(f.x),.19,w));
            gloss=.6;
            emission=vec3f(1.,.22,.025)*rib*min(1.,1.2*open)*(1.7-1.6*f.z);
        }
        if(f.z>.68){emission=vec3f(1.,.3,.05)*3.*min(1.,open);}
    }else if(part==8){
        metal=true;
        tint=vec3f(.5);
    }
    let glass=part==2;

    // Sample radiance behind the racer in the reflected direction.
    // Limit the footprint at the screen edge and keep the tangent view stable.
    let rough=select(select(.34,.28,metal),.1,glass);
    let pixel=vec2i(.5*u.size+u.size.y*vec2f(rv.x,-rv.y)*.46);
    let spread=i32(rough*.045*u.size.y);
    let image=(sampleHdr(pixel+vec2i(spread,0))+sampleHdr(pixel-vec2i(spread,0))+
        sampleHdr(pixel+vec2i(0,spread))+sampleHdr(pixel-vec2i(0,spread)))*.25;
    let live=smoothstep(7.,15.,u.distance)*smoothstep(5.72,14.,u.gate.z);
    let ambient=mix(skylight()*vec3f(.38,.42,.45),image*min(1.,select(1.2,3.,glass)/max(image.x,max(image.y,max(image.z,.01)))),live);
    let occlusion=clamp(.3+.4*body(p+n*.05).x/.05+.3*body(p+n*.22).x/.22,0.,1.);
    var shade=1.;
    for(var i=1;i<5;i++){
        let h=.07*f32(i*i)+.03;
        shade=min(shade,clamp(.25+6.*body(p+n*.02+sun()*h).x/h,0.,1.));
    }
    let key=mix(daylight()*.52*max(0.,n.y),solar()*shade*max(0.,dot(n,sun())),live);
    let spec=min(1.6,specular(n,v,sun(),rough,select(.05,.57,metal)));
    let sky=skylight()*smoothstep(-.2,.9,rv.y);
    var c=tint*(.16+.24*skylight()*(1.+n.y)+key*.5+ambient*.4)*occlusion;
    c+=(ambient*(select(.05,.32,metal)+.4*grazing)+key*spec*.6*live+
        sky*(select(.03,.1,metal)+.3*grazing))*occlusion;
    c*=gloss;
    if(glass){
        // Smoked glass over a dim cabin. Follow the ray down to the seat plane.
        let frame=seam(p.y,.2-.05*p.z*step(p.z,0.),w)*seam(abs(p.z+.42),.014,w);
        let seat=p+v*clamp((.12-p.y)/min(v.y,-.08),0.,1.4);
        let dash=seat.xz-vec2f(0.,.5);
        let pilot=smoothstep(.1,.16,length((seat.xz-vec2f(0.,-.02))*vec2f(1.,.6)));
        let cabin=vec3f(.04,.24,.38)*exp(-13.*dot(dash,dash))+vec3f(.5,.15,.03)*exp(-60.*pow(abs(x-.16),2.)-4.*seat.z*seat.z)*.5;
        let film=vec3f(.004,.007,.012)+ambient*(.1+.7*grazing)+sky*(.02+.45*grazing)+key*spec*.3*live;
        c=mix(vec3f(.05,.054,.06)*(.5+skylight()),film+cabin*(.25+.75*pilot)*(1.-grazing),frame);
        if(u.distance<39. && rv.z<0.){
            let radius=5.72*(1.-smoothstep(7.,39.,u.distance));
            let offset=length(rv.xy)*(u.distance+5.72);
            c+=vec3f(.28,.37,.42)*exp(-abs(offset-radius)*2.6)*radius*.14*live*frame;
        }
    }
    // Exhaust light reaches the tips, tail and underside.
    let lamp=vec3f(q,p.z-NOZZLE+.22);
    let hot=mix(PLASMA,VIOLET,.35)*power;
    c+=hot*tint*max(0.,-dot(n,normalize(vec3f(lamp.x*side,lamp.yz))))*occlusion*.5/(.07+dot(lamp,lamp));
    if(r<.19 && p.z< -1.3){
        // Ignition rings run out along the recessed bore toward the lip.
        let depth=smoothstep(NOZZLE,-1.38,p.z);
        let beat=.5+.5*cos(p.z*46.+u.time*21.);
        c=mix(VIOLET,PLASMA,depth)*power*(.22+1.9*beat*beat*beat+.5*depth);
        if(p.z> -1.4){
            let ring=.5+.5*cos(r*82.-u.time*21.);
            let burn=mix(VIOLET*1.6,vec3f(2.6,.72,.1),smoothstep(.2,1.,u.boost)*smoothstep(.07,.15,r));
            c=burn*(.25+power)*(.3+1.5*ring*ring);
            c+=vec3f(2.,2.9,4.6)*(.35+power)*exp(-r*r*mix(420.,130.,power));
        }
    }
    return c+emission;
}
fn fly(color:vec3f,dir:vec3f)->vec3f{
    let o=roll(shipPoint(u.eye-u.ship));
    let v=roll(shipPoint(dir));
    flare=u.bank[5].w;
    let plane=o+v*(-o.z/v.z);
    var c=color;
    if(abs(plane.x)<2.68 && abs(plane.y)<1.86){
        let near=(-1.97-o.z)/v.z;
        let hit=skim(o,v,near,near+5.2);
        let size=pixelSize();
        if(hit.x>0.){c=hull(o+v*hit.x,v,hit.x*size);}
        if(hit.z>0.){c=mix(c,hull(o+v*hit.y,v,hit.y*size),hit.z);}
    }
    if(u.lens.z!=0.){
        let d=plane.x*sign(u.lens.z)-1.49;
        if(d>0. && d<2.){
            let band=(plane.y-.06)/(.15+d);
            let h=hash(vec2f(floor(band*22.),floor(u.time*48.)));
            let trail=fract(2.*d-u.time*14.+h);
            c+=vec3f(6.,2.1,.33)*abs(u.lens.z)*smoothstep(.7,1.,trail)
              *smoothstep(.6,.98,h)*exp(-abs(band)*1.7-d);
        }
    }
    let bank=u.bank[5];
    if(bank.y!=0. || bank.z!=0.){
        let tip=shipPoint(u.eye-u.ship)+shipPoint(dir)*((-1.-o.z)/v.z);
        if(bank.y!=0.){c+=sparks(tip.xy-vec2f(1.31*sign(bank.y),-.97),bank.y,true);}
        if(bank.z!=0.){c+=sparks(tip.xy-vec2f(1.49*sign(bank.z),0),bank.z,false);}
    }
    // Integrate each plume along its axis, which runs straight back from the nozzle.
    let jet=o+v*((NOZZLE-o.z)/v.z);
    let side=select(-1.,1.,jet.x>0.);
    let power=thrust(side);
    let axis=vec2f(side*ENGINE,-.02);
    let nearest=o+v*dot(axis-o.xy,v.xy)/max(dot(v.xy,v.xy),1e-5);
    let back=NOZZLE-nearest.z;
    let d=length(nearest.xy-axis);
    let along=max(0.,back);
    let width=.085+.04*power+.03*along;
    let cone=exp(-d*d/(width*width)-along/(.12+1.05*power*power))*smoothstep(-.12,.16,back);
    let shock=1.+.6*u.boost*cos(along*15.-u.time*9.)*exp(-along*.9);
    let trail=select(mix(vec3f(.07,.24,.95),vec3f(.3,.14,.95),smoothstep(0.,1.1,along)),powerTint(2.)*.48,u.power.y>0.);
    let tint=select(trail,AMBER*1.79,u.power.z>0.);
    c+=mix(tint,vec3f(.5,.85,1.5),exp(-d*d*190.))*cone*shock*(.3+power+u.power.x+u.power.z);
    let halo=length(jet.xy-axis);
    if(halo<1.3){
        // Afterburner rings leave the lip, widen and fade. Boost heats them amber.
        for(var i=0;i<3;i++){
            let age=fract((f32(i)+u.time*7.)/3.);
            let at=o+v*((NOZZLE-.06-.62*age-o.z)/v.z);
            let edge=abs(length(at.xy-axis)-.15-.05*age);
            let heat=mix(VIOLET*1.5,vec3f(2.3,.68,.12),u.boost*(1.-age));
            c+=heat*power*(1.-age)*(.7*exp(-edge*edge*5200.)+.12*exp(-edge*22.));
        }
    }
    c+=mix(PLASMA,VIOLET,.3)*power*(.5*exp(-halo*5.6)+.5*exp(-abs(jet.y-axis.y)*110.-halo*3.4));
    return c;
}

// Reuse the hull field, with a translucent cyan rim in place of materials.
fn ghost(c:vec3f, dir:vec3f, depth:f32)->vec3f{
    if(u.ghost.w<=0.){return c;}
    let o=shipPoint(u.eye-u.ghost.xyz);
    let v=shipPoint(dir);
    // Bound the whole hull, including oblique rays during a close pass.
    let closest=o-v*dot(o,v);
    if(dot(closest,closest)>9.){return c;}
    let start=max(0.,(-2.-o.z)/v.z);
    let hit=skim(o,v,start,min(start+5.2,abs(depth)));
    var a=.7*hit.z;
    var glow=1.;
    if(hit.x>=0.){
        let p=o+v*hit.x;
        let edge=clamp(1.-body(p-v*.04).x*20.,0.,1.);
        a=max(a,.34+.5*edge);
        glow=select(.48,1.6,body(p).y>4.);
    }
    return mix(c,vec3f(.15,1.28,1.75)*glow,u.ghost.w*a);
}

// Engine spacing, hull radius, wing sweep and half chord.
fn racer(p:vec3f,k:vec4f)->f32 {
    let x=abs(p.x);
    let z=p.z;
    let y=p.y;
    let taper=clamp(1.-.35*(z+.32),.12,1.);
    let hull=max(max(.82*x+.55*abs(y)-.39*taper,abs(y)-.3*taper),abs(z-.31)-1.94);
    let canopy=length(vec3f(x,y-.255,(z+.19)*.32))-.315;
    let tube=max(length(vec2f(x-k.x,y))-k.y*clamp(1.-.31*z,.12,1.),abs(z+.12)-1.61);
    let wing=max(max(abs(z+k.z*x)-k.w+.25*x,x-1.125),abs(y-.07*x)-.095+.045*x);
    let mast=k.x;
    let height=select(.81,.64,k.y>.3 || k.z<0.);
    let fin=max(max(abs(x-mast-.42*y)-.083+.046*y,abs(y-height*.5)-height*.5),abs(z+.87+.64*y)-.55+.32*y);
    return min(min(hull,canopy),min(tube,min(wing,fin)));
}
// Fan of hot slivers. Perspective spreads the trails away from the vanishing point.
fn sparks(p:vec2f,side:f32,ground:bool)->vec3f{
    let dx=p.x*sign(side);
    if(dx< -.14 || dx>2.5){return vec3f(0);}
    let slope=p.y/(.15+max(0.,dx));
    let band=slope*select(12.,22.,ground);
    let seed=hash(vec2f(floor(band),floor(u.time*32.)));
    let streak=fract(dx*(.8+seed)-u.time*12.+seed*9.);
    let heat=smoothstep(.56,.96,seed)*smoothstep(.54,.98,streak)
        *exp(-abs(slope+select(0.,.75,ground))*1.3-dx*1.4);
    let glow=exp(-length(p)*11.)*.48;
    return (vec3f(14.,3.4,.24)*(heat+glow)+vec3f(6.)*smoothstep(.18,.6,heat))*abs(side)*smoothstep(-.14,.0,dx);
}
fn banked(p:vec3f,a:f32)->vec3f{
    return vec3f(cos(a)*p.x-sin(a)*p.y,sin(a)*p.x+cos(a)*p.y,p.z);
}
fn pack(color:vec3f,dir:vec3f,depth:f32)->vec3f{
    var c=color;
    var limit=abs(depth);
    let ray=shipPoint(dir);
    for(var i=0;i<5;i++){
        let pod=u.rivals[i];
        if(pod.w<=0.){continue;}
        let origin=shipPoint(u.eye-pod.xyz);
        let t=-origin.z/ray.z;
        let plane=origin.xy+ray.xy*t;
        if(abs(plane.x)>2.9 || abs(plane.y)>2. || t>limit+3.){continue;}
        let bank=u.bank[i];
        let a=.89*bank.x+.1*bank.z;
        let o=banked(origin,a);
        let v=banked(ray,a);
        let k=array<vec4f,5>(vec4f(.85,.195,.18,.57),vec4f(.44,.22,.95,1.19),
            vec4f(.72,.395,.38,.87),vec4f(.58,.16,-.94,.59),vec4f(.27,.17,.74,.55))[i];
        let tint=array<vec3f,5>(vec3f(1,.035,.014),vec3f(.02,.96,.51),vec3f(.65,.06,1),vec3f(1,.48,.008),vec3f(.04,.38,1))[i];
        var d=max(0.,(-1.76-o.z)/v.z);
        for(var j=0;j<RIVAL_STEPS && d<limit && d<t+2.3;j++){
            let p=o+v*d;
            let h=racer(p,k);
            if(h<.004){
                limit=d;
                let light=clamp((racer(p+vec3f(.009,.018,-.012),k)-h)*44.,0.,1.);
                let stripe=abs(abs(p.x)-k.x+.07*p.z)<.085 || abs(p.z+.74+k.z*abs(p.x))<.09;
                var paint=select(tint,vec3f(1.2),stripe);
                let x=abs(p.x);
                let nozzle=length(vec2f(x-k.x,p.y));
                let steel=vec3f(.105,.14,.19);
                if(p.z< -1.37){paint=steel;}
                if(p.z< -1.56 && nozzle<k.y){paint=select(.24*steel,vec3f(.74,.79,.86),nozzle>.78*k.y);}
                if(p.y>.27 && x>k.x+.025){
                    paint=select(tint,vec3f(1.14),p.y>.55);
                    if(abs(p.y-.46)<.045){paint=steel;}
                }
                var body=paint*(.36+light)+vec3f(.055+.16*light);
                // Recessed heat vanes in the flat stern, between the nacelles.
                if(p.z< -1.6 && nozzle>k.y && x<.48){
                    let panel=max(.82*x+.55*abs(p.y)-.32,abs(p.y)-.195);
                    let slat=smoothstep(.014,.026,rep(p.y,.078));
                    body=mix(steel*(.14+.64*slat),body,smoothstep(-.01,.006,panel));
                    body+=tint*1.7*(1.-smoothstep(.009,.025,abs(p.y-.108)))*(1.-smoothstep(.19,.26,x));
                }
                let glass=vec3f(p.x,p.y-.255,(p.z+.19)*.32);
                if(p.y>.25 && length(glass)<.322){
                    let normal=normalize(glass*vec3f(1.,1.,.32));
                    let skyBand=smoothstep(-.18,1.,reflect(v,normal).y);
                    body=mix(.12*steel,vec3f(.16,.38,.58),skyBand*skyBand);
                    if(p.y<.32 || abs(p.z+.62)<.055){body=steel;}
                }
                c=mix(c,body,pod.w);
                break;
            }
            d+=h*.76;
        }
        let jet=o+v*((-1.74-o.z)/v.z);
        let r=length(vec2f(abs(jet.x)-k.x,jet.y));
        c+=pod.w*(tint*(1.85*exp(-10.*r)+.44*exp(-abs(jet.y)*65.-r*4.))+vec3f(3.*exp(-r*r*128.)));
        if(bank.y!=0.){c+=pod.w*sparks(plane-vec2f(.76*sign(bank.y),-.85),bank.y,true);}
        if(bank.z!=0.){c+=pod.w*sparks(plane-vec2f(sign(bank.z),0),bank.z,false);}
    }
    return c;
}
