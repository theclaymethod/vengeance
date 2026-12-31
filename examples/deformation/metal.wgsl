struct Settings {
  size: vec2f, time: f32, light: f32,
  cursor: vec2f, pad: vec2f,
  flex: array<vec4f, 8>,
}
@group(0) @binding(0) var<uniform> u: Settings;

const halfSize = vec2f(1.18, .73);
const floorY = -.32;
const right = vec3f(.976, 0, -.218);
const toward = vec3f(.218, 0, .976);
const eye = .768375 * toward + vec3f(0, .64, 0);
const up = vec3f(0, .768375, 0) - .64 * toward;

fn scale() -> vec2f {
  let aspect = u.size.x / u.size.y;
  return min(.88, .696 * aspect) * vec2f(1. / aspect, 1.);
}

fn project(p: vec3f) -> vec4f {
  return vec4f(vec2f(dot(p, right), dot(p, up)) * scale(), .5 - .24 * dot(p, eye), 1.);
}

fn node(i: i32) -> f32 {
  let k = u32(clamp(i, 0, 31));
  return u.flex[k / 4u][k % 4u];
}

// Cubic interpolation keeps the reflected strip lights continuous across springs.
fn displacement(x: f32) -> f32 {
  let s = saturate(.5 + .5 * x / halfSize.x) * 31.;
  let i = i32(s);
  let t = fract(s);
  let a = node(i - 1);
  let b = node(i);
  let c = node(i + 1);
  let d = node(i + 2);
  let m = .5 * (c - a);
  let n = .5 * (d - b);
  return b + t * (m + t * (3. * (c - b) - 2. * m - n + t * (2. * (b - c) + m + n)));
}

fn height(q: vec2f) -> f32 {
  let x = q.x;
  let z = q.y;
  let bow = -.146 * sin(3.9 * x + .38 * z) + .058 * x * x;
  let y = bow + .085 * x * z + .026 * z * z + displacement(x);
  // Ease into the table without flattening the crest of a lifted wave.
  let gap = y - floorY - .02;
  return floorY + .02 + .5 * (gap + sqrt(gap * gap + .0025));
}

fn grid(id: u32) -> vec2f {
  return vec2f(f32(id % 129u) / 128., f32(id / 129u) / 64.);
}

fn point(st: vec2f) -> vec3f {
  let q = (st * 2. - 1.) * halfSize * vec2f(1, -1);
  // Roll the outermost row down into a narrow machined edge.
  let border = max(abs(q.x) / halfSize.x, abs(q.y) / halfSize.y);
  return vec3f(q.x, height(q) - .016 * smoothstep(.985, 1., border), q.y);
}

fn hash(p: vec2f) -> f32 {
  var h = fract(p.xyx * vec3f(.1031, .1030, .0973));
  h += dot(h, h.yzx + 33.33);
  return fract((h.x + h.y) * h.z);
}

fn gaussian(x: f32) -> f32 {
  return exp(-x * x);
}

@vertex fn vs(@builtin(vertex_index) id: u32) -> @builtin(position) vec4f {
  let xy = vec2f(f32((id << 1u) & 2u), f32(id & 2u));
  return vec4f(xy * 2. - 1., .995, 1.);
}

@fragment fn fs(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let ndc = pixel.xy / u.size * vec2f(2, -2) + vec2f(-1, 1);
  let plane = ndc / scale();
  let q = right.xz * plane.x + toward.xz * ((floorY * up.y - plane.y) / eye.y);
  let pool = (q - vec2f(.62 * u.light - .65, -1.15)) * vec2f(.48, .54);
  var slate = vec3f(.057, .067, .084) + vec3f(.147, .163, .187) * exp(-dot(pool, pool));
  slate += vec3f(.053, .038, .023) * gaussian(.79 * q.x - 1.28 - .34 * u.light + .3 * q.y);
  let local = clamp(q, -halfSize, halfSize);
  let gap = height(local) - floorY;
  let drift = vec2f(.15 - .29 * u.light, .39);
  let delta = abs(q - drift * gap) - halfSize;
  let dist = length(max(delta, vec2f(0))) + min(max(delta.x, delta.y), 0.);
  let blur = .036 + .62 * gap;
  let shadow = 1. - smoothstep(-blur, blur, dist);
  let contact = exp(-6. * gap - 12. * length(q - local));
  slate *= (1. - .69 * shadow) * (1. - .74 * contact);
  slate += .018 * (hash(pixel.xy) - .5);
  return vec4f(slate, 1.);
}

struct Sheet {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) slope: vec2f,
  @location(2) st: vec2f,
}

@vertex fn sheetVS(@builtin(vertex_index) id: u32) -> Sheet {
  let st = grid(id);
  let p = point(st);
  let dx = vec2f(.008, 0);
  let dz = dx.yx;
  let grad = vec2f(height(p.xz + dx) - height(p.xz - dx),
                   height(p.xz + dz) - height(p.xz - dz)) / .016;
  return Sheet(project(p), p, grad, st);
}

// Stagger the ends of the hairlines and fade subpixel grooves at grazing angles.
fn grain(q: vec2f, footprint: f32, rate: f32) -> f32 {
  let row = floor(q.y * rate);
  let s = q.x * 4. + hash(vec2f(row, 17.));
  let a = hash(vec2f(floor(s), row));
  let b = hash(vec2f(floor(s) + 1., row));
  return (mix(a, b, smoothstep(0., 1., fract(s))) - .5)
       * (1. - smoothstep(.65, 2.2, rate * footprint));
}

// An elongated half-vector lobe, narrow along the grain and wide across it.
fn strip(v: vec3f, t: vec3f, b: vec3f, l: vec3f, width: f32, spread: f32) -> f32 {
  let h = normalize(v + normalize(l));
  let along = dot(h, t) / width;
  let across = dot(h, b) / spread;
  return gaussian(along) * gaussian(across);
}

@fragment fn sheetFS(s: Sheet) -> @location(0) vec4f {
  let p = s.world;
  let foot = fwidth(p.z);
  let brushed = grain(p.xz, foot, 193.) * .104 + grain(p.xz, foot, 457.) * .155
              + grain(p.xz, foot, 971.) * .19;
  let edgeDist = min(s.st, 1. - s.st) * 2. * halfSize;
  let edge = min(edgeDist.x, edgeDist.y);
  let aa = max(.0004, fwidth(edge));
  let rim = 1. - smoothstep(.002, .002 + aa, edge);
  let bevel = 1. - smoothstep(.001, .014 + aa, edge);
  let outward = sign(p.xz) * (1. - smoothstep(vec2f(0), vec2f(.016), edgeDist));
  let slope = s.slope - .72 * outward;
  let v = normalize(eye * 5.6 - p);
  let normal = normalize(vec3f(-slope.x, 1., -slope.y));
  let underside = dot(normal, eye) < 0.;
  let n = select(normal, -normal, underside);
  let t = normalize(vec3f(1., slope.x, 0.));
  let b = cross(n, t);
  let r = reflect(-v, n);
  let yaw = .91 * u.light;
  let cool = vec3f(-.87 + yaw, .95, -1.05) - .34 * p;
  let warm = vec3f(.93 + yaw, .77, -.61) - .29 * p;
  let key = strip(v, t, b, cool, .159, .52);
  let silk = strip(v, t, b, cool, .047, .38);
  let bounce = strip(v, t, b, warm, .205, .58);
  let filament = strip(v, t, b, warm, .063, .47);
  let horizon = smoothstep(-.13, .51, r.y);
  let grazing = pow(1. - saturate(dot(n, v)), 3.);
  var rgb = mix(vec3f(.115, .132, .159), vec3f(.41, .44, .475), horizon);
  rgb *= .79 + .21 * smoothstep(-.6, .68, r.z - .41 * r.x);
  rgb += vec3f(.78, .913, 1.) * (.485 * key + .235 * silk);
  rgb += vec3f(1., .814, .606) * (.465 * bounce + .254 * filament);
  rgb += vec3f(.62, .76, .94) * .39 * gaussian((r.x + .94 - .17 * yaw) / .115);
  rgb += vec3f(.39, .43, .49) * grazing;
  if (underside) {
    rgb = rgb * .39 + vec3f(.085, .063, .049) + .21 * grazing;
  }
  rgb *= .77 + .23 * smoothstep(.0, .32, p.y - floorY);
  rgb *= 1. + brushed + .043 * (hash(s.clip.xy) - .5);
  rgb = mix(rgb, .49 * rgb + vec3f(.063, .065, .07), .69 * bevel);
  rgb += vec3f(.87, .91, .98) * rim * (.27 + .42 * abs(r.x));
  rgb = min(rgb, vec3f(.86)) + .14 * (1. - exp(-max(rgb - .86, vec3f(0)) / .14));
  return vec4f(rgb, 1.);
}

struct Pick {
  @builtin(position) clip: vec4f,
  @location(0) x: f32,
}

@vertex fn pickVS(@builtin(vertex_index) id: u32) -> Pick {
  let st = grid(id);
  let clip = project(point(st));
  return Pick(vec4f((clip.xy - u.cursor) * u.size, clip.zw), st.x);
}

@fragment fn pickFS(p: Pick) -> @location(0) vec4u {
  return vec4u(1u + u32(floor(saturate(p.x) * 31. + .5)), 0u, 0u, 0u);
}
