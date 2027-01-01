// dusk: outputs ambient fill, leaf transmission and air scattering.
fn base(p:vec4f)->vec3f {
    return vec3f(0.35,0.3,0.25);
}
// --- teacher ---
fn teacher(p:vec4f)->vec3f {
    let rim=p.y*p.y*p.y*p.y;
    let bounce=0.05+0.12*p.x+0.34*p.x*p.x*p.x;
    let through=0.04+p.x*(0.10+0.74*rim);
    let shaft=0.01+p.w*(0.08+0.86*rim*p.y*p.y);
    return vec3f(bounce,through,shaft);
}
