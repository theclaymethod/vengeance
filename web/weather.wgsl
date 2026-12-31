// Single scattering by a homogeneous medium, per unit lamp intensity.
// t is signed distance along a unit view ray, b is perpendicular distance.
// A 0.4 m effective source radius bounds the response inside a lamp.
// With a = atan((s-t)/r), ds/((s-t)^2+r^2) = da/r. The two attenuated
// legs have total length t + r*tan(pi/4 + a/2). Absorb phase into intensity.
fn weatherScatter(t:f32,b:f32,lengthM:f32,extinction:f32,learned:bool)->f32 {
    let r=sqrt(b*b+.16);
    let start=atan(-t/r);
    let span=atan((max(0.,lengthM)-t)/r)-start;
    let a=.7853981634+.5*start;
    let h=.5*span;
    let scale=extinction*span/r;
    if(learned){
        // Four locations and weights fitted jointly by weather-fit.py.
        let x=vec4f(.154012244,.584006317,.882888472,.984637425);
        let w=vec4f(.363063346,.410526562,.183274556,.0431355363);
        let path=t+r*tan(a+h*x);
        return scale*dot(w,exp(-extinction*path));
    }
    // Sixteen-point Gauss-Legendre quadrature on the same angular interval.
    const nodes=array<vec4f,4>(
        vec4f(.0052995325,.0277124885,.0671843988,.122297796),
        vec4f(.191061878,.270991611,.359198225,.452493745),
        vec4f(.547506255,.640801775,.729008389,.808938122),
        vec4f(.877702204,.932815601,.972287512,.994700467));
    const weights=array<vec4f,2>(
        vec4f(.0135762297,.031126762,.0475792558,.0623144856),
        vec4f(.0747979944,.0845782597,.0913017075,.0947253052));
    var sum=0.;
    for(var i=0;i<4;i++){
        let path=t+r*tan(a+h*nodes[i]);
        let w=weights[min(i,3-i)];
        sum+=dot(select(w,w.wzyx,i>=2),exp(-extinction*path));
    }
    return scale*sum;
}
