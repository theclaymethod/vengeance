// One tire imprint. xy spans the track, z and w sweep light and eye independently.
// Keep wetness and pigment editable. Only the wide scattering integral is distilled.
// relic: hdr
// relic: tile-residual
fn wetness(p:vec4f)->f32 {
    return 0.72;
}
fn pigment(p:vec4f)->f32 {
    return 0.48;
}
fn compression(q:vec2f)->f32 {
    let x=abs(q.x-0.5+0.014*sin(q.y*7.3)+0.002*sin(q.y*104.0));
    let shoulder=smoothstep(0.205,0.23,x);
    let ribs=smoothstep(0.0,0.014,abs(x-0.207));
    let stripe=abs(fract(q.y*5.0-x*2.4+0.32*shoulder+0.014*sin(115.0*x+q.y*49.0))-0.5);
    let tread=(1.0-smoothstep(0.19,0.25,stripe))*smoothstep(0.015,0.048,x);
    return (1.0-smoothstep(0.29,0.34,x))*(0.36+0.64*tread*ribs);
}
fn pores(q:vec2f)->vec2f {
    let a=fract(vec3f(q.x,q.y,q.x)*vec3f(0.1031,0.1030,0.0973));
    let b=a+dot(a,a.yzx+33.33);
    return fract((b.xx+b.yz)*b.zy)*2.0-1.0;
}
fn clayNoise(q:vec2f)->vec2f {
    let cell=floor(q);
    let t=smoothstep(vec2f(0.0),vec2f(1.0),fract(q));
    return mix(mix(pores(cell),pores(cell+vec2f(1.0,0.0)),t.x),
               mix(pores(cell+vec2f(0.0,1.0)),pores(cell+vec2f(1.0)),t.x),t.y);
}
fn base(p:vec4f)->vec3f {
    let depth=compression(p.xy);
    let dx=compression(p.xy+vec2f(0.004,0.0))-compression(p.xy-vec2f(0.004,0.0));
    let dy=compression(p.xy+vec2f(0.0,0.004))-compression(p.xy-vec2f(0.0,0.004));
    let uv=fract(p.xy);
    let grain=clayNoise(uv*19.0)+0.62*clayNoise(uv*65.0)+0.43*clayNoise(uv*241.0);
    let slope=grain*(0.31-0.23*depth*wetness(p));
    let n=normalize(vec3f(vec2f(1.8*dx,1.8*dy)+slope,1.0));
    let l=normalize(vec3f(3.6*p.z-1.8,0.35,1.0));
    let v=normalize(vec3f(3.6*p.w-1.8,-0.35,1.0));
    let h=normalize(l+v);
    let nl=max(dot(n,l),0.0);
    let nv=max(dot(n,v),0.0);
    let nh=max(dot(n,h),0.0);
    let film=wetness(p)*(0.19+0.71*depth+0.048*grain.x);
    let alpha=mix(0.42,0.028,film);
    let a2=alpha*alpha;
    let den=1.0+(a2-1.0)*nh*nh;
    let d=a2/(3.141593*den*den);
    let f=0.025+0.975*pow(max(0.0,1.0-dot(v,h)),5.0);
    let k=alpha*0.5;
    let spec=d*f*nl/(4.0*mix(nl,1.0,k)*mix(nv,1.0,k));
    let clay=vec3f(pigment(p),0.147,0.066)*(0.75-0.5*film+0.1*grain.y);
    return clay*(0.12+0.88*nl)+vec3f(4.0*spec);
}
// --- teacher ---
fn teacher(p:vec4f)->vec3f {
    var scatter=vec3f(0.0);
    for(var i=0u;i<96u;i++){
        let u=(f32(i)+0.5)/96.0;
        let theta=f32(i)*2.399963;
        let q=p.xy+0.11*sqrt(u)*vec2f(cos(theta),sin(theta));
        let packing=compression(q);
        let energy=(1.0-0.48*packing)*(0.52+0.48*cos(2.6*p.z-1.3));
        scatter+=exp(-vec3f(1.3,2.8,4.6)*u)*energy;
    }
    return base(p)+vec3f(pigment(p),0.19,0.09)*(0.25+0.5*wetness(p))*scatter/96.0;
}
