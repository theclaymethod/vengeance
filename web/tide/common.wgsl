// World units are metres. Camera at (0,1,0), looking down the positive z axis.
const grid = vec2f(576,384);
const extent = vec2f(12,8);
const horizon = .238;
fn uv(p:vec2f)->vec2f { return p/extent + vec2f(.5,0); }
fn world(st:vec2f)->vec2f { return (st-vec2f(.5,0))*extent; }
fn sq(a:f32)->f32 { return a*a; }
fn hash(p:vec2f)->f32 {
    var q=fract(p.xyx*vec3f(.1031,.103,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
}
@group(0) @binding(0) var lattice:texture_3d<f32>;
@group(0) @binding(1) var periodic:sampler;
fn n(p:vec2f)->vec4f {
    return textureSampleLevel(lattice,periodic,vec3f(p,12.5)/128.,0)-.5;
}
