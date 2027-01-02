// Area coverage of one shadow texel. Classify the four depths first,
// then interpolate the visible area of the unit square at the receiver.
// Source colour, normal and depth keep their original spatial resolution.
import {ShaderChunk} from 'three'
const raw=ShaderChunk.shadowmap_pars_fragment
const start=raw.lastIndexOf('float depth = texture2D( shadowMap, shadowCoord.xy ).r;')
const end=raw.indexOf('#endif',start)+6
const coverage=`
  vec2 sub=shadowCoord.xy*shadowMapSize-.5;
  ivec2 uv=ivec2(floor(sub));
  vec2 f=fract(sub);
  vec4 z=vec4(
    texelFetch(shadowMap,uv,0).r,
    texelFetch(shadowMap,uv+ivec2(1,0),0).r,
    texelFetch(shadowMap,uv+ivec2(0,1),0).r,
    texelFetch(shadowMap,uv+ivec2(1,1),0).r
  );
  vec4 lit=step(vec4(shadowCoord.z),z);
  float area=mix(mix(lit.x,lit.y,f.x),mix(lit.z,lit.w,f.x),f.y);
  vec2 border=min(sub,shadowMapSize-1.-sub);
  shadow=mix(1.,area,smoothstep(.0,27.,min(border.x,border.y)));`
export const shadowChunk=(start<0||end<=start||new URLSearchParams(location.search).get('shadow')==='raw')
  ?raw:raw.slice(0,start)+coverage+raw.slice(end)
