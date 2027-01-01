// Random walks through a slab of fibre microflakes (SGGX, Heitz et al. 2015).
// Each lane of `dirs` holds one light and view pair. `out` is BRDF x cos(light).
struct Cloth { float3x3 warp, weft; float share, depth, film; float3 warpSpec, weftSpec, warpBody, weftBody, base; };

float next(thread uint &s) {
  s = s * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return float((w >> 22u) ^ w) * 2.3283064e-10;
}
float3x3 flakes(float3 axis, float3 up, float along, float across) {
  float3 b = normalize(cross(up, axis)), n = cross(axis, b);
  float3x3 m = float3x3(axis, b, n);
  return m * float3x3(along * along, 0, 0, 0, across * across, 0, 0, 0, 1) * transpose(m);
}
Cloth velvet() {
  Cloth c;
  float3 nap = normalize(float3(0.27, 0, 1));
  c.warp = flakes(nap, float3(1, 0, 0), 0.15, 1.0);
  c.weft = flakes(normalize(float3(0.75, 0, 1)), float3(1, 0, 0), 0.45, 1.0);
  c.share = 0.94; c.depth = 2.6; c.film = 0.0;
  c.warpSpec = float3(0.490, 0.480, 0.520); c.weftSpec = float3(0.150, 0.148, 0.170);
  c.warpBody = float3(0.040, 0.038, 0.046); c.weftBody = float3(0.040, 0.038, 0.050);
  c.base = float3(0.010, 0.010, 0.013);
  return c;
}
Cloth silk() {
  Cloth c;
  c.warp = float3x3(0.17 * 0.17, 0, 0, 0, 0.44 * 0.44, 0, 0, 0, 1);
  c.weft = float3x3(0.50 * 0.50, 0, 0, 0, 0.22 * 0.22, 0, 0, 0, 1);
  c.share = 0.76; c.depth = 7.0; c.film = 1.0;
  c.warpSpec = float3(0.42, 0.098, 0.070); c.weftSpec = float3(0.28, 0.070, 0.135);
  c.warpBody = float3(0.360, 0.0055, 0.0080); c.weftBody = float3(0.220, 0.004, 0.013);
  c.base = float3(0.10, 0.003, 0.008);
  return c;
}
float area(float3 w, float3x3 s) { return sqrt(max(dot(w, s * w), 1e-9)); }
float flakeDensity(float3 m, float3x3 s) {
  float3 a = s[0], b = s[1], c = s[2];
  float3 bc = cross(b, c);
  float det = dot(a, bc);
  float q = dot(m, float3(dot(bc, m), dot(cross(c, a), m), dot(cross(a, b), m))) / det;
  return 1.0 / (M_PI_F * sqrt(det) * q * q);
}
float3 facing(float3 w, float3x3 s, float u1, float u2) {
  float3 k = normalize(abs(w.z) < 0.9 ? cross(w, float3(0, 0, 1)) : cross(w, float3(1, 0, 0))), j = cross(w, k);
  float skk = dot(k, s * k), sjj = dot(j, s * j), sii = dot(w, s * w), skj = dot(k, s * j), ski = dot(k, s * w), sji = dot(j, s * w);
  float det = max(skk * sjj * sii - skj * skj * sii - ski * ski * sjj - sji * sji * skk + 2 * skj * ski * sji, 0.0);
  float inv = 1.0 / sqrt(sii), t = sqrt(max(sjj * sii - sji * sji, 1e-12));
  float r = sqrt(u1), p = 2 * M_PI_F * u2, u = r * cos(p), v = r * sin(p), z = sqrt(max(1.0 - u1, 0.0));
  float3 m = u * float3(sqrt(det) / t, 0, 0) + v * float3(-inv * (ski * sji - skj * sii) / t, inv * t, 0) + z * inv * float3(ski, sji, sii);
  return normalize(m.x * k + m.y * j + m.z * w);
}
// A thin finish on the filaments shifts the highlight hue with angle.
float3 finish(float3 tint, float c, float amount) {
  float3 phase = 4.0 * M_PI_F * 1.42 * 310.0 * sqrt(1.0 - (1.0 - c * c) / 2.0164) / float3(640.0, 545.0, 455.0);
  return tint * (1.0 + amount * 0.38 * cos(phase));
}
float3 hemisphere(float3 m, float u1, float u2) {
  float3 k = normalize(abs(m.z) < 0.9 ? cross(m, float3(0, 0, 1)) : cross(m, float3(1, 0, 0))), j = cross(m, k);
  float r = sqrt(u1), p = 2 * M_PI_F * u2;
  return normalize(k * r * cos(p) + j * r * sin(p) + m * sqrt(1.0 - u1));
}
