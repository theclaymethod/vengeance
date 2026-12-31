// Encoded XYZ velocity. Remove the 0.5 bias for signed components.
fn base(p:vec4f)->vec3f {
    let q=p.xyz*2.0-1.0;
    return vec3f(0.53+0.28*cos(2.0*q.y+q.z),0.44+0.19*sin(3.0*q.x-4.0*p.w),0.48+0.21*q.y);
}
// --- teacher ---
fn flow(q:vec3f,t:f32)->vec3f {
    var v=vec3f(0.28,0.0,0.0);
    for (var k=0u;k<8u;k++) {
        let j=f32(k);
        let signum=1.0-2.0*f32(k%2u);
        let x=j*0.43-2.1+t*0.92;
        let r=q-vec3f(x,signum*0.23+0.09*sin(3.0*q.z+t*4.0+j),0.24*cos(j+t));
        let axis=normalize(vec3f(0.24*sin(t+j),0.23*cos(j),1.0));
        let radius=dot(r.xy,r.xy)+0.18*r.z*r.z;
        v+=signum*cross(axis,r)*(0.19/(0.055+radius));
    }
    // Curl of a cyclic sine potential at six spatial scales.
    var f=3.0;
    for (var i=0u;i<6u;i++) {
        v+=cos(q.yzx*f+vec3f(t,-t,t*0.7))*0.19/f;
        f*=1.93;
    }
    return v;
}
fn teacher(p:vec4f)->vec3f {
    var q=(p.xyz-0.5)*vec3f(2.8,2.1,1.7);
    var v=vec3f(0.0);
    for (var k=0u;k<72u;k++) {
        let t=p.w-f32(k)*0.006;
        let a=flow(q,t);
        let b=flow(q-a*0.003,t-0.003);
        q-=b*0.006;
        v+=b;
    }
    return clamp(base(p)+vec3f(0.52,0.62,0.85)*(v/72.0-vec3f(0.28,0.0,0.0)),vec3f(0.0),vec3f(1.0));
}
