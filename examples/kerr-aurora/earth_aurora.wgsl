// Planetary Polar Aurora from Low Orbit (WebGPU + Relic Mode 2 INT8 Neural Field)
// Inspired by EarthOrbitRecipe in https://github.com/bcjordan/astro-sim (MIT License).
// Renders curved nightside Earth with pinpoint warm city-light clusters, ocean specular glint,
// thin electric-blue Rayleigh atmospheric limb halo, deep-space starfield, and
// multi-altitude geomagnetic polar aurora curtains (427.8 nm violet, 557.7 nm emerald,
// 630.0 nm crimson) modulated by the 3,848 B Relic Mode 2 INT8 neural LUT.

const PI: f32 = 3.14159265358979323846;
const TWO_PI: f32 = 6.28318530718;

// Planetary radii in megameters (1 unit = 1,000 km)
const R_EARTH: f32 = 6.371;
const R_ATM: f32 = 6.530;
const R_AUR_MIN: f32 = 6.470; // ~100 km lower aurora border
const R_AUR_MAX: f32 = 6.890; // ~100-520 km artistic orbital curtain height (peaked 110-350 km)

struct EarthParams {
  eye_fovx: vec4<f32>,    // eye.xyz, sx
  cam_right: vec4<f32>,   // right.xyz, sy
  cam_up: vec4<f32>,      // up.xyz, time
  cam_fwd: vec4<f32>,     // fwd.xyz, aurora_gain
  sun_dir: vec4<f32>,     // sun.xyz (normalized), earth_rot
  dims: vec4<u32>,        // W, H, flags, pad
};

@group(0) @binding(0) var<uniform> E: EarthParams;
@group(0) @binding(1) var<storage, read> bb_lut: array<vec4<f32>>;
@group(0) @binding(2) var neural_lut: texture_3d<f32>;
@group(0) @binding(3) var lut_samp: sampler;
@group(0) @binding(4) var out_rad_tex: texture_storage_2d<rgba16float, write>;

fn ss(a: f32, b: f32, x: f32) -> f32 {
  let t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn h1(x_in: u32) -> u32 {
  var x = x_in ^ (x_in >> 16u);
  x = x * 0x7feb352du;
  x = x ^ (x >> 15u);
  x = x * 0x846ca68bu;
  return x ^ (x >> 16u);
}

fn h4(x: i32, y: i32, z: i32, w: i32) -> u32 {
  let hx = bitcast<u32>(x) * 0x8da6b343u;
  let hy = bitcast<u32>(y) * 0xd8163841u;
  let hz = bitcast<u32>(z) * 0xcb1ab31fu;
  let hw = bitcast<u32>(w) * 0x165667b1u;
  return h1(hx ^ h1(hy ^ h1(hz ^ hw)));
}

fn hash3f(p: vec3<i32>) -> f32 {
  return f32(h4(p.x, p.y, p.z, 31) & 0xffffffu) * (1.0 / 16777216.0);
}

fn vnoise3(p: vec3<f32>) -> f32 {
  let i = vec3<i32>(floor(p));
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let n000 = hash3f(i + vec3<i32>(0, 0, 0));
  let n100 = hash3f(i + vec3<i32>(1, 0, 0));
  let n010 = hash3f(i + vec3<i32>(0, 1, 0));
  let n110 = hash3f(i + vec3<i32>(1, 1, 0));
  let n001 = hash3f(i + vec3<i32>(0, 0, 1));
  let n101 = hash3f(i + vec3<i32>(1, 0, 1));
  let n011 = hash3f(i + vec3<i32>(0, 1, 1));
  let n111 = hash3f(i + vec3<i32>(1, 1, 1));
  let nx00 = mix(n000, n100, u.x);
  let nx10 = mix(n010, n110, u.x);
  let nx01 = mix(n001, n101, u.x);
  let nx11 = mix(n011, n111, u.x);
  let nxy0 = mix(nx00, nx10, u.y);
  let nxy1 = mix(nx01, nx11, u.y);
  return mix(nxy0, nxy1, u.z);
}

fn fbm3(p_in: vec3<f32>, octaves: i32) -> f32 {
  var p = p_in;
  var a: f32 = 0.5;
  var s: f32 = 0.0;
  for (var i: i32 = 0; i < octaves; i = i + 1) {
    s = s + a * vnoise3(p);
    p = p * 2.04 + vec3<f32>(13.7, 5.3, 9.1);
    a = a * 0.5;
  }
  return s;
}

fn bb_sample(T: f32) -> vec3<f32> {
  let u = clamp(log(max(T, 1.0) / 1000.0) / 3.6888795, 0.0, 1.0) * 255.0;
  let i = min(u32(u), 254u);
  return mix(bb_lut[i].rgb, bb_lut[i + 1u].rgb, u - f32(i));
}

fn rot_z(v: vec3<f32>, ang: f32) -> vec3<f32> {
  let c = cos(ang);
  let s = sin(ang);
  return vec3<f32>(c * v.x - s * v.y, s * v.x + c * v.y, v.z);
}

fn sphere_hit(ro: vec3<f32>, rd: vec3<f32>, rad: f32) -> vec2<f32> {
  let b = dot(ro, rd);
  let c = dot(ro, ro) - rad * rad;
  let h = b * b - c;
  if (h < 0.0) { return vec2<f32>(-1.0, -1.0); }
  let sh = sqrt(h);
  return vec2<f32>(-b - sh, -b + sh);
}

// Sample the 3,848 B Relic Mode 2 INT8 neural LUT for planetary aurora scattering & limb residual
fn sample_neural_planet(u_alt: f32, u_lat: f32, phi: f32) -> vec4<f32> {
  let u_r = clamp(u_alt, 0.0, 1.0);
  let u_th = clamp(u_lat, 0.0, 1.0);
  let u_ph = fract(phi / TWO_PI);
  return textureSampleLevel(neural_lut, lut_samp, vec3<f32>(u_r, u_th, u_ph), 0.0);
}

// Deep-space starfield with subtle Milky Way dust lane
fn starfield_bg(d: vec3<f32>) -> vec3<f32> {
  let gl = abs(dot(d, normalize(vec3<f32>(0.28, -0.52, 0.81))));
  var col = vec3<f32>(0.11, 0.19, 0.40) * (exp(-gl * gl * 18.0) * 0.014);

  // Layer 1: bright crisp stars
  let cf1 = d * 175.0;
  let cell1 = vec3<i32>(floor(cf1));
  let hh1 = h4(cell1.x, cell1.y, cell1.z, 913);
  let u1 = f32(hh1 & 0xffffffu) * (1.0 / 16777216.0);
  if (u1 > 0.986) {
    let jit = (vec3<f32>(f32((hh1 >> 3u) & 255u), f32((hh1 >> 11u) & 255u), f32((hh1 >> 19u) & 255u)) / 255.0 - 0.5) * 0.62;
    let f = fract(cf1) - 0.5 - jit;
    let core = exp(-dot(f, f) * 60.0);
    let mag = pow((u1 - 0.986) / 0.014, 2.2) * 6.5;
    col = col + bb_sample(mix(3600.0, 20000.0, f32((hh1 >> 5u) & 255u) / 255.0)) * (mag * core);
  }

  // Layer 2: fainter dense background star field
  let cf2 = d * 320.0;
  let cell2 = vec3<i32>(floor(cf2));
  let hh2 = h4(cell2.x, cell2.y, cell2.z, 211);
  let u2 = f32(hh2 & 0xffffffu) * (1.0 / 16777216.0);
  if (u2 > 0.988) {
    let jit = (vec3<f32>(f32((hh2 >> 2u) & 255u), f32((hh2 >> 10u) & 255u), f32((hh2 >> 18u) & 255u)) / 255.0 - 0.5) * 0.58;
    let f = fract(cf2) - 0.5 - jit;
    let core = exp(-dot(f, f) * 68.0);
    let mag = pow((u2 - 0.988) / 0.012, 1.9) * 1.8;
    col = col + bb_sample(mix(4200.0, 15000.0, f32((hh2 >> 6u) & 255u) / 255.0)) * (mag * core);
  }

  return col;
}

// Convert unit vector to geomagnetic frame (magnetic north pole tilted ~9 deg)
fn to_geomag(n: vec3<f32>) -> vec3<f32> {
  let c = 0.98768834; // cos(9 deg)
  let s = 0.15643447; // sin(9 deg)
  return vec3<f32>(n.x * c + n.z * s, n.y, -n.x * s + n.z * c);
}

// Multi-altitude polar aurora emission (100 - 350+ km altitude above Earth's polar limb)
// N2+ 427.8 nm violet-blue lower fringe, OI 557.7 nm vivid emerald core, OI 630.0 nm crimson upper veil
fn eval_planetary_aurora(pos: vec3<f32>, r: f32, time: f32) -> vec3<f32> {
  let alt = (r - R_AUR_MIN) / (R_AUR_MAX - R_AUR_MIN);
  if (alt < 0.0 || alt > 1.0) { return vec3<f32>(0.0); }

  let n = pos / max(r, 1e-4);
  let gm = to_geomag(n);
  let abs_sin_lat = abs(gm.z);

  // Polar auroral oval ~58°..82° geomagnetic latitude
  if (abs_sin_lat < 0.80 || abs_sin_lat > 0.996) { return vec3<f32>(0.0); }

  let lat_deg = asin(clamp(abs_sin_lat, 0.0, 1.0)) * (180.0 / PI);
  let phi = atan2(gm.y, gm.x);
  let t = time * 0.22;

  // Sample Relic Mode 2 INT8 neural LUT for aurora scattering envelope & phase modulation
  let u_lat = clamp((lat_deg - 56.0) / 28.0, 0.0, 1.0);
  let nf = sample_neural_planet(alt, u_lat, phi);

  // Subtle geomagnetic field-line tilt with altitude
  let ph_field = phi + 0.025 * alt + (nf.y - 0.5) * 0.10;

  // Three razor-thin folded curtain sheets dancing around the polar oval
  let wave1 = 3.1 * sin(2.0 * ph_field - t * 0.58)
            + 1.65 * sin(5.0 * ph_field + t * 0.92)
            + 0.78 * sin(11.0 * ph_field - t * 1.45);
  let wave2 = 2.6 * cos(3.0 * ph_field + t * 0.48 + 0.8)
            + 1.35 * sin(7.0 * ph_field - t * 0.86)
            + 0.62 * cos(13.0 * ph_field + t * 1.38);
  let wave3 = 2.1 * sin(4.0 * ph_field - t * 0.72 + 1.9)
            + 0.95 * cos(9.0 * ph_field + t * 1.15);

  let d1 = (lat_deg - (68.2 + wave1)) / 0.44;
  let d2 = (lat_deg - (72.4 + wave2)) / 0.48;
  let d3 = (lat_deg - (64.4 + wave3)) / 0.40;

  let c1 = exp(-0.5 * d1 * d1);
  let c2 = exp(-0.5 * d2 * d2) * 0.86;
  let c3 = exp(-0.5 * d3 * d3) * 0.68;
  let curtain = c1 + c2 + c3;
  if (curtain < 0.01) { return vec3<f32>(0.0); }

  // Crisp vertical geomagnetic field-line striations (shimmering vertical pillars)
  let r_ray1 = 0.5 + 0.5 * sin(44.0 * ph_field + 3.2 * sin(6.0 * ph_field - t * 0.55) - t * 1.65);
  let r_ray2 = 0.5 + 0.5 * sin(89.0 * ph_field - 2.1 * cos(9.0 * ph_field + t * 0.75) + t * 2.25);
  let r_ray3 = 0.5 + 0.5 * sin(157.0 * ph_field - t * 2.8);
  let stria = (0.20 + 0.80 * pow(r_ray1, 2.2))
            * (0.35 + 0.65 * pow(r_ray2, 1.5))
            * (0.65 + 0.35 * r_ray3);

  // Curtain height varies organically along the ribbon so pillars rise & fall gracefully
  let pillar_h = 0.72 + 0.38 * sin(17.0 * ph_field - t * 0.9) * cos(7.0 * ph_field + t * 0.5);
  let alt_scaled = alt / max(pillar_h, 0.52);
  if (alt_scaled > 1.08) { return vec3<f32>(0.0); }

  // Multi-altitude atomic emission profiles (crisp violet lower fringe, vivid emerald pillars, gossamer crimson tips)
  let lower_edge = ss(0.0, 0.055, alt_scaled);
  let upper_fade = 1.0 - ss(0.60, 1.04, alt_scaled);

  let p_violet = exp(-pow((alt_scaled - 0.055) / 0.052, 2.0)) * lower_edge;
  let p_green  = exp(-pow((alt_scaled - 0.24) / 0.23, 2.0)) * lower_edge;
  let p_cyan   = exp(-pow((alt_scaled - 0.42) / 0.20, 2.0)) * lower_edge;
  let p_red    = exp(-pow((alt_scaled - 0.72) / 0.22, 2.0)) * upper_fade;

  let col_violet  = vec3<f32>(0.62, 0.16, 2.25); // N2+ 427.8 nm electric violet-blue lower fringe
  let col_emerald = vec3<f32>(0.04, 1.95, 0.56); // OI 557.7 nm vivid emerald core
  let col_cyan    = vec3<f32>(0.05, 1.35, 1.12); // transitional teal-cyan
  let col_crimson = vec3<f32>(1.45, 0.09, 0.26); // OI 630.0 nm delicate high-altitude crimson veil

  let spec = col_violet * (1.55 * p_violet)
           + col_emerald * (1.85 * p_green)
           + col_cyan * (0.42 * p_cyan)
           + col_crimson * (0.58 * p_red);

  // Nightside & twilight visibility
  let sun_mu = dot(n, E.sun_dir.xyz);
  let night_mask = 1.0 - ss(-0.06, 0.24, sun_mu);

  // Relic Mode 2 neural field scattering modulation
  let neural_mod = 0.55 + 1.20 * nf.x;
  return spec * (curtain * stria * night_mask * neural_mod);
}

// Evaluate Earth surface (pinpoint warm city lights, ocean specular glint, continents, clouds, aurora bounce)
fn eval_earth_surface(p: vec3<f32>, rd: vec3<f32>, time: f32) -> vec3<f32> {
  let n = normalize(p);
  let sun = E.sun_dir.xyz;
  let sun_mu = dot(n, sun);
  let nr = rot_z(n, E.sun_dir.w);

  // Procedural continents with crisp coastlines
  let cont_warp = vec3<f32>(
    fbm3(nr * 2.2 + vec3<f32>(4.2, 1.3, 2.7), 3),
    fbm3(nr * 2.2 + vec3<f32>(9.1, 6.4, 3.2), 3),
    fbm3(nr * 2.2 + vec3<f32>(2.4, 8.7, 5.1), 3)
  ) * 0.42;
  let elev = fbm3(nr * 2.65 + cont_warp, 5);
  let land = ss(0.495, 0.530, elev);
  let coast = exp(-pow((elev - 0.525) / 0.045, 2.0));

  // Swirling cloud deck
  let cloud_p = rot_z(nr, time * 0.0022);
  let cw = vec3<f32>(
    fbm3(cloud_p * 3.6 + vec3<f32>(1.1, 7.2, 3.4), 3),
    fbm3(cloud_p * 3.6 + vec3<f32>(6.3, 2.1, 8.5), 3),
    0.0
  ) * 0.52;
  let cloud_raw = fbm3(cloud_p * 5.6 + cw, 4);
  let clouds = ss(0.52, 0.75, cloud_raw) * 0.85;

  // Day & grazing terminator illumination
  let term_band = exp(-pow((sun_mu + 0.01) / 0.12, 2.0));
  let sun_col = mix(vec3<f32>(1.0, 0.95, 0.88), vec3<f32>(1.20, 0.48, 0.18), term_band * 0.80);

  let polar_ice = ss(0.78, 0.91, abs(n.z) + (elev - 0.5) * 0.22);
  let ocean_albedo = vec3<f32>(0.012, 0.036, 0.095);
  let land_albedo = mix(vec3<f32>(0.034, 0.055, 0.038), vec3<f32>(0.19, 0.22, 0.26), polar_ice);
  var surf = mix(ocean_albedo, land_albedo, land);
  surf = mix(surf, vec3<f32>(0.74, 0.78, 0.84), clouds);

  var col = surf * sun_col * (max(sun_mu, 0.0) * 1.25 + term_band * 0.10);

  // Crisp ocean specular glint along terminator / sunlit water
  if (land < 0.75 && sun_mu > -0.14) {
    let view_dir = -rd;
    let half_v = normalize(sun + view_dir);
    let ndh = max(dot(n, half_v), 0.0);
    let fres = pow(1.0 - max(dot(n, view_dir), 0.0), 4.0);
    let glint = (pow(ndh, 110.0) * 1.85 + pow(ndh, 20.0) * 0.24) * (1.0 - land) * (1.0 - clouds * 0.82);
    let glint_fade = ss(-0.12, 0.08, sun_mu);
    col = col + mix(vec3<f32>(1.0, 0.90, 0.74), vec3<f32>(1.0, 0.56, 0.26), term_band) * (glint * (0.48 + 0.52 * fres) * glint_fade);
  }

  // Nightside ambient (subtle starlight + soft emerald auroral reflection under polar oval)
  let night = 1.0 - ss(-0.12, 0.12, sun_mu);
  let gm = to_geomag(n);
  let lat_deg = asin(clamp(abs(gm.z), 0.0, 1.0)) * (180.0 / PI);
  let aur_under = exp(-pow((lat_deg - 69.0) / 7.5, 2.0)) * night;
  let night_ambient = mix(vec3<f32>(0.0022, 0.0052, 0.014), vec3<f32>(0.0038, 0.0068, 0.012), land);
  col = col + (night_ambient + vec3<f32>(0.006, 0.055, 0.028) * (aur_under * (0.45 + 0.95 * clouds)));

  // Pinpoint warm glowing city-light clusters & highway filaments on nightside land
  if (night > 0.01 && land > 0.35) {
    let lat_pop = ss(0.15, 0.42, abs(n.z)) * (1.0 - ss(0.84, 0.94, abs(n.z)));
    let region = fbm3(nr * 12.0 + vec3<f32>(3.1, 7.4, 2.2), 3);
    let reg_mask = ss(0.46, 0.74, region) * (0.55 + 0.75 * coast);

    // High-frequency pinpoint city nodes + delicate golden highway web
    let web_raw = abs(vnoise3(nr * 68.0 + vec3<f32>(1.7, 5.2, 8.9)) - 0.5);
    let web = exp(-web_raw * 26.0) * ss(0.50, 0.72, vnoise3(nr * 28.0));

    let grid_p = nr * 240.0;
    let cell = vec3<i32>(floor(grid_p));
    let hh = h4(cell.x, cell.y, cell.z, 709);
    let u = f32(hh & 0xffffffu) * (1.0 / 16777216.0);
    var pinpoints: f32 = 0.0;
    if (u > 0.80) {
      let jit = (vec3<f32>(f32((hh >> 3u) & 255u), f32((hh >> 11u) & 255u), f32((hh >> 19u) & 255u)) / 255.0 - 0.5) * 0.55;
      let f = fract(grid_p) - 0.5 - jit;
      pinpoints = exp(-dot(f, f) * 24.0) * pow((u - 0.80) / 0.20, 1.8) * 3.8;
    }

    let fine_sparks = pow(ss(0.68, 0.96, vnoise3(nr * 135.0)), 2.2) * 1.45;
    let city_intensity = (pinpoints + fine_sparks + web * 0.42) * reg_mask * land * lat_pop * night * (1.0 - clouds * 0.68);
    let city_tint = mix(vec3<f32>(1.0, 0.50, 0.14), vec3<f32>(1.0, 0.84, 0.52), clamp(pinpoints * 0.45, 0.0, 1.0));
    col = col + city_tint * (city_intensity * 1.45);
  }

  return col;
}

// Thin electric-blue Rayleigh atmospheric scattering halo + warm terminator + subtle night airglow
fn eval_atmosphere(ro: vec3<f32>, rd: vec3<f32>, t_start: f32, t_end: f32, hits_earth: bool) -> vec4<f32> {
  let steps: i32 = 12;
  let dt = (t_end - t_start) / f32(steps);
  if (dt <= 0.0) { return vec4<f32>(0.0, 0.0, 0.0, 1.0); }

  let sun = E.sun_dir.xyz;
  let mu = dot(rd, sun);
  let phase_r = 0.059683 * (1.0 + mu * mu);
  let g_m = 0.76;
  let phase_m = 0.079577 * ((1.0 - g_m * g_m) / pow(max(1.0 + g_m * g_m - 2.0 * g_m * mu, 0.04), 1.5));

  // Crisp electric-blue Rayleigh scattering coefficients
  let beta_r = vec3<f32>(0.24, 0.88, 2.55);
  let beta_m = vec3<f32>(0.68, 0.55, 0.40);
  let h_r = 0.024;
  let h_m = 0.010;

  var scatter = vec3<f32>(0.0);
  var od_r: f32 = 0.0;
  var od_m: f32 = 0.0;

  for (var i: i32 = 0; i < steps; i = i + 1) {
    let t = t_start + (f32(i) + 0.5) * dt;
    let p = ro + rd * t;
    let r = length(p);
    let h = max(r - R_EARTH, 0.0);

    let dens_r = exp(-h / h_r);
    let dens_m = exp(-h / h_m);
    od_r = od_r + dens_r * dt;
    od_m = od_m + dens_m * dt;

    let n = p / max(r, 1e-4);
    let sun_mu = dot(n, sun);

    let sun_vis = ss(-0.24, 0.16, sun_mu);
    let sunset = exp(-pow((sun_mu + 0.04) / 0.14, 2.0));
    let sun_atten = mix(vec3<f32>(1.0, 0.97, 0.95), vec3<f32>(1.28, 0.48, 0.16), sunset * 0.70);
    let trans = exp(-(beta_r * od_r * 0.40 + beta_m * od_m * 0.24));

    let ray_in = beta_r * (dens_r * (0.50 + 4.2 * phase_r)) * sun_vis * sun_atten;
    let mie_in = beta_m * (dens_m * (0.35 + 1.9 * phase_m)) * sun_vis * sun_atten * 0.30;

    // Electric-blue moonlight Rayleigh limb + delicate 90 km mesospheric airglow driven by neural LUT
    let nf_limb = sample_neural_planet(clamp(h / (R_ATM - R_EARTH), 0.0, 1.0), clamp(n.z * 0.5 + 0.5, 0.0, 1.0), atan2(n.y, n.x));
    let night_limb = vec3<f32>(0.04, 0.22, 0.68) * (dens_r * (0.38 + 0.42 * nf_limb.w));
    let airglow_band = exp(-pow((h - 0.088) / 0.013, 2.0));
    let airglow = vec3<f32>(0.05, 0.42, 0.26) * (airglow_band * (1.0 - sun_vis * 0.85) * 0.42);

    scatter = scatter + trans * (ray_in + mie_in + night_limb + airglow) * dt;
  }

  let total_trans = exp(-(od_r * 0.36 + od_m * 0.20));
  let boost = select(2.85, 1.40, hits_earth);
  return vec4<f32>(scatter * boost, clamp(total_trans, 0.08, 1.0));
}

override AUR_SEG1: i32 = 56;
override AUR_SEG2: i32 = 48;
override AUR_FULL: i32 = 84;

// March a single sub-interval strictly inside the aurora shell [R_AUR_MIN, R_AUR_MAX]
fn march_aurora_seg(
  ro: vec3<f32>,
  rd: vec3<f32>,
  t0: f32,
  t1: f32,
  steps: i32,
  bayer: f32,
  time: f32,
  aurora_gain: f32,
  acc: ptr<function, vec3<f32>>,
  trans: ptr<function, f32>
) {
  if (t1 <= t0 || *trans < 0.02) { return; }
  let dt = (t1 - t0) / f32(steps);
  for (var i: i32 = 0; i < steps; i = i + 1) {
    let t = t0 + (f32(i) + 0.25 + 0.5 * bayer) * dt;
    let p = ro + rd * t;
    let r = length(p);
    let em = eval_planetary_aurora(p, r, time);
    if (em.r + em.g + em.b > 0.0004) {
      let d_aur = em * (aurora_gain * dt * 0.85);
      *acc = *acc + d_aur * (*trans);
      let op = clamp((d_aur.r + d_aur.g + d_aur.b) * 0.042, 0.0, 0.14);
      *trans = *trans * (1.0 - op);
      if (*trans < 0.02) { break; }
    }
  }
}

fn trace_planetary_ray(px: u32, py: u32) -> vec4<f32> {
  let ax = E.eye_fovx.w * (2.0 * (f32(px) + 0.5) / f32(E.dims.x) - 1.0);
  let ay = E.cam_right.w * (1.0 - 2.0 * (f32(py) + 0.5) / f32(E.dims.y));
  let ro = E.eye_fovx.xyz;
  let rd = normalize(E.cam_fwd.xyz + ax * E.cam_right.xyz + ay * E.cam_up.xyz);
  let time = E.cam_up.w;
  let aurora_gain = E.cam_fwd.w;

  let hit_e = sphere_hit(ro, rd, R_EARTH);
  let hits_earth = hit_e.x > 0.0;
  let t_surf = select(1e6, hit_e.x, hits_earth);

  // 1) Base background: Earth surface or deep-space starfield
  var col = vec3<f32>(0.0);
  if (hits_earth) {
    let p_surf = ro + rd * t_surf;
    col = eval_earth_surface(p_surf, rd, time);
  } else {
    col = starfield_bg(rd);
  }

  // 2) Thin electric-blue Rayleigh atmospheric limb halo
  let hit_atm = sphere_hit(ro, rd, R_ATM);
  if (hit_atm.y > 0.0) {
    let ta0 = max(hit_atm.x, 0.0);
    let ta1 = min(hit_atm.y, t_surf);
    if (ta1 > ta0) {
      let atm = eval_atmosphere(ro, rd, ta0, ta1, hits_earth);
      col = col * atm.w + atm.rgb;
    }
  }

  // 3) Shell-focused volumetric multi-altitude polar aurora curtains (100 - 350+ km)
  let hit_out = sphere_hit(ro, rd, R_AUR_MAX);
  if (aurora_gain > 0.0 && hit_out.y > 0.0) {
    let t_out0 = max(hit_out.x, 0.0);
    let t_out1 = min(hit_out.y, t_surf);
    if (t_out1 > t_out0) {
      // Interleaved gradient noise dither + dense shell-focused steps for silky-smooth aurora curtains
      let ign = fract(52.9829189 * fract(0.06711056 * f32(px) + 0.00583715 * f32(py)));
      let hit_in = sphere_hit(ro, rd, R_AUR_MIN);
      var aur_acc = vec3<f32>(0.0);
      var trans: f32 = 1.0;

      if (hit_in.y > 0.0 && hit_in.x < t_out1 && hit_in.y > t_out0) {
        let seg1_end = min(max(hit_in.x, t_out0), t_out1);
        march_aurora_seg(ro, rd, t_out0, seg1_end, AUR_SEG1, ign, time, aurora_gain, &aur_acc, &trans);
        if (!hits_earth && hit_in.y < t_out1) {
          let seg2_start = max(hit_in.y, t_out0);
          march_aurora_seg(ro, rd, seg2_start, t_out1, AUR_SEG2, ign, time, aurora_gain, &aur_acc, &trans);
        }
      } else {
        march_aurora_seg(ro, rd, t_out0, t_out1, AUR_FULL, ign, time, aurora_gain, &aur_acc, &trans);
      }
      col = col * trans + aur_acc;
    }
  }

  return vec4<f32>(col, 1.0);
}

@compute @workgroup_size(8, 8)
fn trace_planetary(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= E.dims.x || gid.y >= E.dims.y) { return; }
  let res = trace_planetary_ray(gid.x, gid.y);
  textureStore(out_rad_tex, vec2<i32>(i32(gid.x), i32(gid.y)), res);
}
