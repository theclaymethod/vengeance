// Filter a periodic, additive wavefront atlas without carrying light across
// frames. Four bilinear samples give separable weights [.24, .52, .24].
// Keep the weights normalized so moving a fold does not change its energy.
fn filterCaustics(atlas:texture_2d_array<f32>,wrap:sampler,cell:vec2u,layer:i32)->vec3f{
    let texel=1./vec2f(textureDimensions(atlas));
    let uv=(vec2f(cell)+.5)*texel;
    let a=vec2f(.48,.48)*texel;
    let b=vec2f(.48,-.48)*texel;
    return .25*(textureSampleLevel(atlas,wrap,uv+a,layer,0.).rgb+
                textureSampleLevel(atlas,wrap,uv-a,layer,0.).rgb+
                textureSampleLevel(atlas,wrap,uv+b,layer,0.).rgb+
                textureSampleLevel(atlas,wrap,uv-b,layer,0.).rgb);
}
