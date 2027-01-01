// mist: outputs ambient fill, leaf transmission and air scattering.
fn base(p:vec4f)->vec3f {
    return vec3f(0.35,0.3,0.25);
}
// --- teacher ---
fn teacher(p:vec4f)->vec3f {
    let bounce=0.56+0.22*p.x-0.10*p.z*p.z;
    let through=0.18+0.16*p.x+0.05*p.y*p.y;
    let shaft=0.015+p.w*0.14+0.10*(1.0-p.z)*(1.0-p.z);
    return vec3f(bounce,through,shaft);
}
