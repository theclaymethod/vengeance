// The two layers share a grid, filters and lighting. Only the source changes.
@group(0) @binding(1) var<storage,read> reference:array<vec4f>;
@group(0) @binding(2) var atlas:texture_storage_2d_array<rgba16float,write>;

fn predict(uv:vec2f) -> vec4f {
    let p = neural(Patch(uv));
    return vec4f(p.tilt,p.height,p.roughness);
}

// Split the endpoint mismatch equally between edges. Evaluate only inside
// the border, and apply the same U correction to both V endpoints at corners.
fn wrapU(uv:vec2f, weight:f32) -> vec4f {
    let p = predict(uv);
    if (weight == 0.0) { return p; }
    return p + weight*(predict(vec2f(1,uv.y))-predict(vec2f(0,uv.y)));
}

fn periodic(uv:vec2f) -> vec4f {
    let w = 0.5*sign(0.5-uv)*(1.0-smoothstep(vec2f(0),vec2f(0.03125),min(uv,1.0-uv)));
    let p = wrapU(uv,w.x);
    if (w.y == 0.0) { return p; }
    return p + w.y*(wrapU(vec2f(uv.x,1),w.x)-wrapU(vec2f(uv.x,0),w.x));
}

@compute @workgroup_size(8,8)
fn bake(@builtin(global_invocation_id) id:vec3u) {
    let size = textureDimensions(atlas);
    let uv = (vec2f(id.xy)+0.5)/vec2f(size);
    textureStore(atlas,id.xy,0,reference[id.y*size.x+id.x]);
    textureStore(atlas,id.xy,1,periodic(uv));
}

@group(0) @binding(3) var maps:texture_2d_array<f32>;
@group(0) @binding(4) var lin:sampler;
@group(0) @binding(5) var<uniform> light:vec4f; // unit direction, repeat count

struct Vertex {
    @builtin(position) pos:vec4f,
    @location(0) uv:vec2f,
    @location(1) @interpolate(flat) mode:u32
}

@vertex fn vertex(@builtin(vertex_index) i:u32, @builtin(instance_index) mode:u32) -> Vertex {
    let uv = array<vec2f,3>(vec2f(0,0),vec2f(2,0),vec2f(0,2))[i];
    return Vertex(vec4f(2.0*uv-1.0,0,1),uv,mode);
}

fn normal(p:vec4f) -> vec3f {
    return normalize(vec3f(4.0*p.xy-2.0,1.0));
}

// The glaze, strip reflection and fine clay grain are shared shading,
// separate from the learned height, slopes and roughness.
fn glaze(p:vec4f, uv:vec2f) -> vec3f {
    let n = normal(p);
    let l = light.xyz;
    let h = normalize(l+vec3f(0,0,1));
    let diffuse = max(0.0,dot(n,l));
    let gloss = 14.0/(p.w*p.w);
    let shine = pow(max(0.0,dot(n,h)),gloss)*(gloss*0.045);
    let reflected = reflect(vec3f(0,0,-1),n);
    let band = abs(dot(reflected,vec3f(0.92,-0.35,0.18))+0.08);
    let edge = 0.45*(1.0-smoothstep(0.0,0.006+0.24*p.w*p.w,band));
    let sky = pow(max(0.0,reflected.y),4.0);
    let grain = fract(52.982*fract(dot(floor(uv*vec2f(1000,620)),vec2f(0.06711,0.005837))));
    let clay = mix(vec3f(0.004,0.023,0.032),vec3f(0.12,0.74,0.55),p.z*p.z);
    let spot = 1.0-0.75*distance(uv,vec2f(0.5)+0.26*l.xy);
    let key = vec3f(1.0,0.8,0.51)*spot*spot;
    let color = clay*(0.16+3.0*diffuse*key)+shine*key+vec3f(0.32,0.67,0.9)*sky*(edge+0.14);
    return pow(color/(1.0+color),vec3f(1.0/2.2))*(0.955+0.09*grain);
}

@fragment fn fragment(v:Vertex) -> @location(0) vec4f {
    let pixel = fwidth(v.uv);
    let uv = (v.uv-0.5)*vec2f(1.0,pixel.x/pixel.y)*light.w+0.5;
    let exact = textureSample(maps,lin,uv,0);
    let p = textureSample(maps,lin,uv,1);
    switch v.mode {
        case 0u: { return vec4f(glaze(exact,v.uv),1); }
        case 1u: { return vec4f(glaze(p,v.uv),1); }
        case 2u: { return vec4f(normal(p)*0.5+0.5,1); }
        case 3u: { return vec4f(vec3f(p.z),1); }
        case 4u: { return vec4f(vec3f(p.w),1); }
        default: {
            let error = 2.0*degrees(asin(0.5*distance(normal(p),normal(exact))));
            return vec4f(mix(vec3f(0.067,0.133,0.212),vec3f(1,0.69,0.278),saturate(error/3.0)),1);
        }
    }
}
