// A receiver on the floor of a kinetic sculpture. z controls suspension height.
fn base(p:vec4f)->vec3f {
    let q = (p.xy-0.5)*2.0;
    let s = (p.w-0.5)*2.6;
    let r = q-vec2f(0.48*sin(s),0.32*cos(s));
    return vec3f(0.09,0.15,0.24)+vec3f(0.85,0.57,0.26)*exp(-1.7*dot(r,r));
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
