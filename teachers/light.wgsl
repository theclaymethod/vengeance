// A receiver on the floor of a kinetic sculpture. z controls suspension height.
fn base(p:vec4f)->vec3f {
    let q = (p.xy-0.5)*2.0;
    let s = (p.w-0.5)*2.6;
    let r = q-vec2f(0.48*sin(s),0.32*cos(s));
    return vec3f(0.09,0.15,0.24)+vec3f(0.85,0.57,0.26)*exp(-1.7*dot(r,r));
}
// --- residual ---
// Estimate the visible fraction of the sun cone. The network learns the
// remaining penumbra and indirect lighting against the unchanged path tracer.
fn occluder(k:u32,h:f32)->vec4f {
    let a = 2.094395*f32(k)+0.4;
    return vec4f(0.54*cos(a),0.48*sin(a),0.32+0.19*h,0.24+0.025*f32(k));
}

fn sunVisibility(p:vec4f)->f32 {
    let a=(p.w-0.5)*2.6;
    let sun=normalize(vec3f(sin(a),cos(a)*0.55,1.0));
    let origin=vec3f((p.xy-0.5)*2.0,0.002);
    let ball0=occluder(0u,p.z);
    let ball1=occluder(1u,p.z);
    let ball2=occluder(2u,p.z);
    let u0=ball0.xyz-origin;
    let u1=ball1.xyz-origin;
    let u2=ball2.xyz-origin;
    let radii=vec3f(ball0.w,ball1.w,ball2.w);
    let lengths2=vec3f(dot(u0,u0),dot(u1,u1),dot(u2,u2));
    let axial=max(vec3f(0.0),vec3f(dot(u0,sun),dot(u1,sun),dot(u2,sun)));
    let distanceToRay=sqrt(max(vec3f(0.0),lengths2-axial*axial));
    // The angular radius of the source has sine at most 0.38. Only
    // receivers near a silhouette need to integrate partial coverage.
    let spread=0.38*sqrt(lengths2);
    if (all(distanceToRay>radii+spread)) { return 1.0; }
    if (any(distanceToRay+spread<radii)) { return 0.0; }

    // One component per sphere. At fixed x on the sun disk, solve
    // dot(v,d)^2 = (dot(v,v)-r^2)*dot(d,d) for the two tangent y values.
    // All three spheres sit above the floor, so q stays positive.
    let tangent=sqrt(lengths2-radii*radii);
    let vx=vec3f(u0.x,u1.x,u2.x);
    let vy=vec3f(u0.y,u1.y,u2.y);
    let vz=vec3f(u0.z,u1.z,u2.z);
    let q=lengths2-radii*radii-vy*vy;
    let inv=1.0/q;
    var blocked=0.0;
    var area=0.0;
    for (var j=0u;j<16u;j++) {
        let offset=(f32(j)+0.5)*(0.76/16.0)-0.38;
        let x=sun.x+offset;
        let halfWidth=sqrt(0.1444-offset*offset);
        let b=vx*x+vz*sun.z;
        let center=(b*vy)*inv-sun.y;
        let span=tangent*sqrt(max(vec3f(0.0),b*b-q*(x*x+sun.z*sun.z)))*inv;
        let extent=vec3f(halfWidth);
        let lo=clamp(center-span,-extent,extent);
        let hi=clamp(center+span,-extent,extent);
        // Union the three clipped intervals without counting overlaps twice.
        let pair=max(vec3f(0.0),min(hi,hi.yzx)-max(lo,lo.yzx));
        let triple=max(0.0,min(hi.x,min(hi.y,hi.z))-max(lo.x,max(lo.y,lo.z)));
        blocked+=dot(hi-lo-pair,vec3f(1.0))+triple;
        area+=2.0*halfWidth;
    }
    return clamp(1.0-blocked/area,0.0,1.0);
}

fn residualBase(p:vec4f)->vec3f {
    let origin=vec3f((p.xy-0.5)*2.0,0.002);
    let sky=vec3f(0.09,0.14,0.21);
    // Projected solid angle weights the sky replaced by each sphere.
    // The residual learns the remaining colored bounce light.
    var indirect=sky;
    for (var k=0u;k<3u;k++) {
        let ball=occluder(k,p.z);
        let v=ball.xyz-origin;
        let inv=1.0/length(v);
        let radius=ball.w*inv;
        let fraction=radius*radius*v.z*inv;
        let tint=mix(vec3f(0.21,0.49,0.81),vec3f(0.97,0.31,0.08),smoothstep(-0.25,0.25,ball.x));
        indirect+=fraction*(tint*(sky*0.6)-sky);
    }
    let visibility=sunVisibility(p);
    return originalBase(p)*visibility+0.55*indirect;
}
// --- teacher ---
fn sphere(k:u32,h:f32)->vec4f {
    let a = 2.094395*f32(k)+0.4;
    return vec4f(0.54*cos(a),0.48*sin(a),0.32+0.19*h,0.24+0.025*f32(k));
}
fn hit(o:vec3f,d:vec3f,h:f32)->vec4f {
    var result = vec4f(0.0,0.0,0.0,99.0);
    if (d.z < -0.001) { result=vec4f(0.0,0.0,1.0,-o.z/d.z); }
    for (var k=0u;k<3u;k++) {
        let ball=sphere(k,h);
        let v=o-ball.xyz;
        let b=dot(v,d);
        let det=b*b-dot(v,v)+ball.w*ball.w;
        if (det>0.0) {
            let t = -b-sqrt(det);
            if (t>0.001 && t<result.w) { result=vec4f(normalize(v+t*d),t); }
        }
    }
    return result;
}
fn teacher(p:vec4f)->vec3f {
    let a=(p.w-0.5)*2.6;
    let sun=normalize(vec3f(sin(a),cos(a)*0.55,1.0));
    let direct=base(p);
    var sum=vec3f(0.0);
    for (var j=0u;j<128u;j++) {
        let u=(f32(j)+0.5)/128.0;
        let phi=f32(j)*2.399963;
        let disk=sqrt(u)*vec2f(cos(phi),sin(phi));
        let l=normalize(sun+vec3f(0.38*disk,0.0));
        var o=vec3f((p.xy-0.5)*2.0,0.002);
        var d=vec3f(disk,sqrt(1.0-u));
        var throughput=vec3f(0.55);
        if (hit(o,l,p.z).w>90.0) { sum+=direct; }
        for (var bounce=0u;bounce<3u;bounce++) {
            let m=hit(o,d,p.z);
            if (m.w>90.0) { sum+=throughput*vec3f(0.09,0.14,0.21); break; }
            let n=m.xyz;
            o+=d*m.w+n*0.002;
            throughput*=mix(vec3f(0.21,0.49,0.81),vec3f(0.97,0.31,0.08),smoothstep(-0.25,0.25,o.x));
            if (hit(o,l,p.z).w>90.0) { sum+=throughput*max(0.0,dot(n,l)); }
            let theta=phi*7.37+f32(bounce)*2.9;
            let z=2.0*fract(u*37.0+f32(bounce)*0.77)-1.0;
            d=normalize(n+vec3f(cos(theta)*sqrt(1.0-z*z),sin(theta)*sqrt(1.0-z*z),z));
        }
    }
    return clamp(sum/128.0,vec3f(0.0),vec3f(1.0));
}
