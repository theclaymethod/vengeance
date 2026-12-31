// A periodic lattice for sub-grid spray, weave and density fluctuations.
@group(0) @binding(0) var lattice: texture_storage_3d<rgba8unorm,write>;
@compute @workgroup_size(4,4,4)
fn seed(@builtin(global_invocation_id) i: vec3u) {
    var a = vec4u(dot(i, vec3u(1,128,16384))) + vec4u(1,66889,919547,2347831);
    a = (a ^ (a >> vec4u(16))) * 0x7feb352du;
    a = (a ^ (a >> vec4u(15))) * 0x846ca68bu;
    a = a ^ (a >> vec4u(16));
    textureStore(lattice, i, vec4f(a & vec4u(255)) / 255.);
}
