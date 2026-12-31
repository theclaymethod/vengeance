// Per-layer shutter resolve for premultiplied color. Motion stores the
// exposure displacement in pixels, positive view depth and MSAA coverage.
// No preceding image is read. A disoccluded pixel keeps its current color.
fn shutterLayer(layer:texture_2d<f32>, motion:texture_2d<f32>, edge:sampler,
                uv:vec2f, enabled:bool)->vec4f{
    let center=textureSampleLevel(layer,edge,uv,0.);
    if(!enabled||center.a<.995){return center;}
    let size=vec2f(textureDimensions(layer));
    let p=uv*size;
    let v=textureLoad(motion,vec2i(p),0);
    let speed=length(v.xy);
    if(v.w<.995||speed<.75){return center;}
    let stride=v.xy*min(1.,32./speed)/8.;
    var total=center;
    var weight=1.;
    for(var i=-4;i<=4;i++){
        if(i==0){continue;}
        let at=p+f32(i)*stride;
        if(any(at<vec2f(.5))||any(at>=size-.5)){continue;}
        let tap=textureLoad(motion,vec2i(at),0);
        if(tap.w<.995||abs(tap.z-v.z)>max(.055,v.z*.045)||dot(v.xy,tap.xy)<=0.){continue;}
        let sampleColor=textureSampleLevel(layer,edge,at/size,0.);
        if(sampleColor.a<.995){continue;}
        total+=sampleColor;
        weight+=1.;
    }
    return total/weight;
}
