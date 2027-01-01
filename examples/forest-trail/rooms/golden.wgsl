// golden: outputs ambient fill, leaf transmission and air scattering.
fn base(p:vec4f)->vec3f {
    return vec3f(0.35,0.3,0.25);
}
// --- teacher ---
fn teacher(p:vec4f)->vec3f {
    let sun=p.x*p.x;
    let bounce=0.08+0.21*p.x+0.68*sun;
    let through=0.1+p.x*(0.25+0.64*p.y*p.y);
    let shaft=0.01+p.w*(0.19+0.79*p.y*p.y);
    return vec3f(bounce,through,shaft);
}
