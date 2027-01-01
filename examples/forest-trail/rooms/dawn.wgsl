// dawn: outputs ambient fill, leaf transmission and air scattering.
fn base(p:vec4f)->vec3f {
    return vec3f(0.35,0.3,0.25);
}
// --- teacher ---
fn teacher(p:vec4f)->vec3f {
    let low=(1.0-p.z)*(1.0-p.z)*(1.0-p.z);
    let bounce=0.22+0.28*p.x+0.30*p.x*p.x;
    let through=0.1+p.x*(0.22+0.40*p.y*p.y);
    let shaft=0.02+p.w*(0.28+0.50*p.y*p.y)+0.30*low*(0.4+0.6*p.w);
    return vec3f(bounce,through,shaft);
}
