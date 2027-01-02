struct Post { texel: vec2f, time: f32, glow: f32 }

@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var bloom: texture_2d<f32>;
@group(0) @binding(3) var<uniform> P: Post;

struct V { @builtin(position) clip: vec4f, @location(0) uv: vec2f }

@vertex fn vert(@builtin(vertex_index) i: u32) -> V {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return V(vec4f(p * 2.0 - 1.0, 0.0, 1.0), vec2f(p.x, 1.0 - p.y));
}

@fragment fn copyFrag(v: V) -> @location(0) vec4f { return textureSampleLevel(src, samp, v.uv, 0.0); }

@fragment fn downFrag(v: V) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(src));
  var c = vec3f(0.0);
  var w = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let s = min(textureSampleLevel(src, samp, v.uv + vec2f(f32(x), f32(y)) * t * 1.5, 0.0).rgb, vec3f(24.0));
      let k = 1.0 / (1.0 + max(s.r, max(s.g, s.b)));
      c += s * k;
      w += k;
    }
  }
  return vec4f(c / w, 1.0);
}

@fragment fn upFrag(v: V) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(src));
  var c = textureSampleLevel(src, samp, v.uv, 0.0).rgb * 4.0;
  for (var k = 0; k < 4; k++) {
    let a = f32(k) * 1.5707963;
    c += textureSampleLevel(src, samp, v.uv + vec2f(cos(a), sin(a)) * t, 0.0).rgb * 2.0;
    c += textureSampleLevel(src, samp, v.uv + vec2f(cos(a + 0.785), sin(a + 0.785)) * t * 1.414, 0.0).rgb;
  }
  return vec4f(c / 16.0, 1.0);
}

fn agx(x: vec3f) -> vec3f {
  let m = mat3x3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
                  0.0784335999999992, 0.878468636469772, 0.0784336,
                  0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  let inv = mat3x3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                    -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
                    -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  var v = clamp((log2(max(m * x, vec3f(1e-10))) + 12.47393) / 16.5, vec3f(0.0), vec3f(1.0));
  let v2 = v * v;
  let v4 = v2 * v2;
  v = 15.5 * v4 * v2 - 40.14 * v4 * v + 31.96 * v4 - 6.868 * v2 * v + 0.4298 * v2 + 0.1191 * v - 0.00232;
  v = pow(max(v, vec3f(0.0)), vec3f(1.24));
  v += (v - dot(v, vec3f(0.2126, 0.7152, 0.0722))) * 0.28;
  return clamp(inv * v, vec3f(0.0), vec3f(1.0));
}

fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }

@fragment fn finishFrag(v: V) -> @location(0) vec4f {
  var c = textureSampleLevel(src, samp, v.uv, 0.0).rgb;
  c = mix(c, textureSampleLevel(bloom, samp, v.uv, 0.0).rgb, P.glow);
  let q = v.uv - 0.5;
  c *= 1.0 - 0.55 * dot(q, q);
  c = agx(c);
  c += (hash(v.uv * 1571.0 + P.time) - 0.5) * 0.014;
  return vec4f(c, 1.0);
}
