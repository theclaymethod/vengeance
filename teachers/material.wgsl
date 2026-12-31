// Banded travertine with a fibrous anisotropic specular lobe.
fn base(p:vec4f)->vec3f {
    let vein=p.y+0.15*sin(6.0*p.x+3.0*p.y)+0.06*cos(11.0*p.x-4.0*p.y);
    let a=0.5+0.5*sin(24.0*vein);
    return mix(vec3f(0.18,0.075,0.06),vec3f(0.81,0.52,0.28),a)*(0.69+0.28*cos(2.8*p.w-1.4));
}
// --- teacher ---
fn teacher(p:vec4f)->vec3f {
    let eye=normalize(vec3f(2.0*p.z-1.0,0.24,0.8));
    let l=normalize(vec3f(2.6*p.w-1.3,-0.27,0.83));
    let h=normalize(eye+l);
    var subsurface=vec3f(0.0);
    for (var i=0u;i<144u;i++) {
        let u=(f32(i)+0.5)/144.0;
        let a=f32(i)*2.39996;
        let q=p.xy+0.064*sqrt(u)*vec2f(cos(a),sin(a));
        var f=8.0;
        var slope=vec2f(0.0);
        var fiber=0.0;
        for (var j=0u;j<9u;j++) {
            let phase=q.y*f+sin(q.x*f*0.63+f*0.9)*2.3+fiber;
            slope+=vec2f(cos(q.x*f*0.63+f*0.9),1.0)*cos(phase)*2.2/f;
            fiber+=sin(phase)*5.0/f;
            f*=1.91;
        }
        let n=normalize(vec3f(slope,1.0));
        let nh=max(0.0,dot(n,h));
        let d=0.035/pow(1.0-0.965*nh*nh,2.0);
        let fresnel=0.04+0.96*pow(1.0-dot(eye,h),5.0);
        let scatter=exp(-vec3f(0.9,2.3,5.8)*u)*(0.6+0.35*fiber);
        subsurface+=vec3f(d*fresnel*0.22)+scatter*max(dot(n,l)+0.3,0.0)*vec3f(0.52,0.32,0.21);
    }
    return clamp(base(p)+subsurface/144.0,vec3f(0.0),vec3f(1.0));
}
