struct Lens { focus:f32, aperture:f32, threshold:f32, intensity:f32 }
@group(0) @binding(0) var scene:texture_2d<f32>;
@group(0) @binding(1) var linear:sampler;
@group(0) @binding(2) var<uniform> lens:Lens;
@group(0) @binding(3) var glow:texture_2d<f32>;

@vertex fn fullscreen(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
    let uv=vec2f(f32((i<<1u)&2u),f32(i&2u));
    return vec4f(uv*2.-1.,0.,1.);
}

// Four bilinear footprints cover a 4x4 block. Luminance-weighted depth
// survives linear filtering even across lamps of different colours.
const luma=vec3f(.2126,.7152,.0722);
fn isolate(uv:vec2f)->vec4f{
    let s=textureSampleLevel(scene,linear,uv,0.);
    let peak=max(s.r,max(s.g,s.b));
    let excess=max(0.,peak-lens.threshold);
    let power=excess*excess/(excess+.12);
    let bright=s.rgb*(power/max(.0001,peak));
    return vec4f(bright,s.a*dot(bright,luma));
}
@fragment fn highlights(@builtin(position) pixel:vec4f)->@location(0) vec4f{
    let texel=1./vec2f(textureDimensions(scene));
    let uv=pixel.xy*4.*texel;
    let d=texel*vec2f(1.,-1.);
    return .25*(isolate(uv-texel)+isolate(uv+texel)+isolate(uv-d)+isolate(uv+d));
}

// Keep the centre's depth sheet on both sides of a silhouette. A fixed
// pattern stays attached to the image when animation is paused.
fn defocus(s:vec4f,uv:vec2f,size:vec2f)->vec3f{
    let z=max(.08,s.a);
    let coc=clamp(1.-lens.focus/z,-1.,1.);
    let radius=min(16.,abs(coc)*lens.aperture*size.y/72.);
    if(radius<.5){return s.rgb;}
    var color=s.rgb;
    var weight=1.;
    var axis=vec2f(1.,0.);
    for(var i=0;i<16;i++){
        let offset=axis*sqrt((f32(i)+.5)/16.)*radius;
        let a=textureSampleLevel(scene,linear,uv+offset/size,0.);
        let depthGap=abs(a.a-z)/max(.08,min(a.a,z));
        let w=1.-smoothstep(.045,.22,depthGap);
        color+=a.rgb*w;
        weight+=w;
        axis=vec2f(-.73736888*axis.x-.67549029*axis.y,.67549029*axis.x-.73736888*axis.y);
    }
    return mix(s.rgb,color/weight,smoothstep(.5,1.4,radius));
}
fn bloom(uv:vec2f,z:f32)->vec3f{
    let texel=1./vec2f(textureDimensions(glow));
    var sum=vec3f(0.);
    for(var y=-1;y<=1;y++){
        for(var x=-1;x<=1;x++){
            let g=textureSampleLevel(glow,linear,uv+vec2f(f32(x),f32(y))*texel*1.35,0.);
            let power=max(.0001,dot(g.rgb,luma));
            let emitter=g.a/power;
            // Suppress distant lights bleeding across a nearer car.
            let visible=1.-smoothstep(.2,.65,(emitter-z)/max(z,.08));
            let w=select(1.,2.,x==0)*select(1.,2.,y==0);
            sum+=g.rgb*(w*visible);
        }
    }
    return sum/16.;
}
fn hash(p:vec2f)->f32{
    var a=fract(p.xyx*vec3f(.1031,.103,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
}
@fragment fn photograph(@builtin(position) pixel:vec4f)->@location(0) vec4f{
    let size=vec2f(textureDimensions(scene));
    let uv=pixel.xy/size;
    let s=textureLoad(scene,vec2i(pixel.xy),0);
    var c=s.rgb;
    if(lens.aperture>0.){c=defocus(s,uv,size);}
    if(lens.intensity>0.){c+=lens.intensity*bloom(uv,s.a);}
    let grain=hash(pixel.xy);
    let vignette=1.-.91*dot(uv-.5,uv-.5);
    c*=vignette*1.15;
    c=pow(c/(1.+c),vec3f(.49));
    return vec4f(c+.016*(grain-.5),1.);
}
