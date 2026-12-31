// Each outcrop contributes a fractured height profile to the same bed the solver sees.
fn outcrop(p:vec2f,center:vec2f,r:vec2f,h:f32,skew:f32)->f32 {
    let d=p-center;
    let q=abs(vec2f(d.x+skew*d.y,d.y-skew*d.x)/r);
    let plane=max(.73*q.x+.64*q.y,max(q.y,q.x));
    return h*(1.-.47*dot(q,q)-.54*pow(plane,6.)-skew*d.x);
}
fn bed(p:vec2f)->f32 {
    let a=n(p*4.7);
    let b=n(p*14.+a.xy);
    let c=n(p*45.);
    let d=n(p*131.);
    let q=p+.091*a.xy+.025*b.zw+.009*c.yz;
    var h=-.14;
    h=max(h,outcrop(q,vec2f(-1.22,4.6),vec2f(.82,.66),.46,.18));
    h=max(h,outcrop(q,vec2f(-.51,4.52),vec2f(.49,.46),.255,-.35));
    h=max(h,outcrop(q,vec2f(.06,4.77),vec2f(.52,.53),.32,-.14));
    h=max(h,outcrop(q,vec2f(.7,4.61),vec2f(.27,.39),.144,.2));
    h=max(h,outcrop(q,vec2f(-2.51,3.11),vec2f(.52,.39),.29,-.39));
    h=max(h,outcrop(q,vec2f(2.63,4.1),vec2f(.7,.38),.44,.3));
    h=max(h,outcrop(q,vec2f(2.,3.95),vec2f(.4,.3),.17,-.22));
    h=max(h,outcrop(q,vec2f(.79,2.24),vec2f(.31,.29),.134,-.37));
    h=max(h,outcrop(q,vec2f(.55,2.19),vec2f(.19,.15),.079,.21));
    h=max(h,outcrop(q,vec2f(-.46,1.84),vec2f(.17,.14),.049,.24)-.095);
    h=max(h,outcrop(q,vec2f(-1.46,1.78),vec2f(.34,.3),.19,.09));
    return max(h+.089*a.z+.051*b.x+.018*c.x+.008*d.y,
        -.13+.061*(1.-smoothstep(1.2,3.3,p.y))+.034*a.w+.014*c.w);
}
// Cache multiscale gravel. Jittered ellipsoids with a dark contact edge,
// a sloping face and mineral variation, scattered over finer sediment.
fn gravel(p:vec2f)->vec2f {
    let cell=floor(p);
    var best=vec2f(0);
    for(var j=-1;j<=1;j++) { for(var i=-1;i<=1;i++) {
        let id=cell+vec2f(f32(i),f32(j));
        let seed=n(id+.5)+.5;
        let v=p-id-.1-.8*seed.xy;
        let q=vec2f(v.x+v.y*(seed.w-.5),v.y*1.24)/(.23+.38*seed.z);
        let h=1.-dot(q,q);
        if(h>best.y) {
            let face=clamp(.5+.37*q.y-.23*q.x+.13*h,.04,1.);
            best=vec2f(face*(.33+seed.w)*smoothstep(0.,.18,h),h);
        }
    }}
    return best;
}
@group(0) @binding(2) var coast:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn bake(@builtin(global_invocation_id) i:vec3u) {
    let st=(vec2f(i.xy)+.5)/vec2f(textureDimensions(coast));
    let p=world(st);
    let grain=n(p*124.);
    let q=p+.006*grain.xy;
    let fine=gravel(q*27.);
    let broad=gravel(q*12.5);
    let sand=.14+.18*grain.x;
    let gravelColor=mix(mix(sand,fine.x,smoothstep(0.,.09,fine.y)),broad.x,smoothstep(0.,.08,broad.y));
    textureStore(coast,i.xy,vec4f(bed(p),gravelColor,grain.w,n(p*28.).x));
}
