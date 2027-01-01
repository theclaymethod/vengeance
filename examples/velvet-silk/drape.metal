#include <metal_stdlib>
using namespace metal;

struct World { float dt, damping, gust, time; uint count, hashSize; float cell, plinthRadius, plinthHeight; uint apart; };
struct Link { uint offset, cols, rows, wrap; int du, dv; uint axis, parity, span; float restU, restV, compliance, squash; };
struct Sheet { uint offset, count; float gap, friction; };

float ellipsoid(float3 p, float3 c, float3 r, float tilt) {
  p -= c;
  p = float3(cos(tilt) * p.x - sin(tilt) * p.z, p.y, sin(tilt) * p.x + cos(tilt) * p.z);
  float a = length(p / r), b = length(p / (r * r));
  return a * (a - 1.0) / max(b, 1e-5);
}
float limb(float3 p, float3 a, float3 b, float ra, float rb) {
  float3 d = b - a;
  float t = saturate(dot(p - a, d) / dot(d, d));
  return length(p - a - d * t) - mix(ra, rb, t);
}
float blend(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
// An armless contrapposto figure. Only the cloth over it is ever drawn.
float figure(float3 p) {
  float d = ellipsoid(p, float3(0.035, 0.012, 0.985), float3(0.178, 0.130, 0.150), 0.17);
  d = blend(d, ellipsoid(p, float3(0.012, 0.0, 1.17), float3(0.112, 0.090, 0.17), 0.0), 0.07);
  d = blend(d, ellipsoid(p, float3(-0.022, 0.0, 1.345), float3(0.152, 0.110, 0.165), -0.13), 0.07);
  d = blend(d, ellipsoid(p, float3(-0.024, 0.010, 1.462), float3(0.190, 0.078, 0.060), -0.14), 0.07);
  d = blend(d, ellipsoid(p, float3(-0.092, -0.080, 1.352), float3(0.070, 0.064, 0.068), 0.0), 0.035);
  d = blend(d, ellipsoid(p, float3(0.046, -0.080, 1.334), float3(0.070, 0.064, 0.068), 0.0), 0.035);
  d = blend(d, limb(p, float3(-0.024, 0.012, 1.44), float3(-0.034, 0.0, 1.64), 0.074, 0.052), 0.06);
  d = blend(d, limb(p, float3(0.110, 0.0, 0.95), float3(0.10, 0.02, 0.05), 0.095, 0.05), 0.05);
  d = blend(d, limb(p, float3(-0.058, -0.02, 0.95), float3(-0.125, -0.19, 0.53), 0.097, 0.066), 0.05);
  return blend(d, limb(p, float3(-0.125, -0.19, 0.53), float3(-0.14, -0.02, 0.05), 0.064, 0.045), 0.03);
}
float3 figureNormal(float3 p) {
  const float2 e = float2(0.001, -0.001);
  return normalize(e.xyy * figure(p + e.xyy) + e.yyx * figure(p + e.yyx) + e.yxy * figure(p + e.yxy) + e.xxx * figure(p + e.xxx));
}

kernel void outline(device float4 *points [[buffer(0)]], uint i [[thread_position_in_grid]]) {
  float4 q = points[i];
  float2 d = float2(cos(q.x), sin(q.x));
  float r = 0.7;
  for (int k = 0; k < 90; k++) r -= figure(float3(d * r, q.z)) * 0.7;
  points[i].w = max(r, 0.02);
}

// Seat each point at height w above the figure, along its own normal.
kernel void seat(device float4 *points [[buffer(0)]], uint i [[thread_position_in_grid]]) {
  float4 q = points[i];
  for (int k = 0; k < 24; k++) q.xyz += figureNormal(q.xyz) * (q.w - figure(q.xyz)) * 0.8;
  points[i] = q;
}

kernel void predict(device float4 *pos [[buffer(0)]], device float4 *prev [[buffer(1)]], device float4 *vel [[buffer(2)]],
                    constant World &w [[buffer(3)]], uint i [[thread_position_in_grid]]) {
  prev[i] = pos[i];
  if (pos[i].w == 0.0) return;
  float3 v = vel[i].xyz;
  v.z -= 9.81 * w.dt;
  float3 p = pos[i].xyz;
  v += w.gust * w.dt * float3(sin(9.0 * p.z + 5.0 * p.x + w.time * 3.0), cos(8.0 * p.x - 6.0 * p.z + w.time * 2.3), 0.0);
  v *= exp(-w.damping * w.dt);
  float speed = length(v);
  v *= min(1.0, 3.0 / max(speed, 1e-5));
  pos[i].xyz = p + v * w.dt;
}

// Every colour touches each particle once, so the writes never race.
kernel void stretch(device float4 *pos [[buffer(0)]], constant Link &l [[buffer(1)]], constant World &w [[buffer(2)]],
                    uint2 g [[thread_position_in_grid]]) {
  uint c = l.axis == 0 ? g.x : g.y;
  if (((c / l.span) & 1) != l.parity) return;
  int u = int(g.x) + l.du, v = int(g.y) + l.dv;
  if (v >= int(l.rows) || v < 0) return;
  if (l.wrap) u = (u + int(l.cols)) % int(l.cols);
  else if (u < 0 || u >= int(l.cols)) return;
  uint i = l.offset + g.y * l.cols + g.x, j = l.offset + uint(v) * l.cols + uint(u);
  float4 a = pos[i], b = pos[j];
  float weight = a.w + b.w;
  if (weight == 0.0) return;
  float rest = length(float2(l.du, l.dv) * float2(l.restU, l.restV));
  float3 d = b.xyz - a.xyz;
  float len = max(length(d), 1e-6);
  float soft = l.compliance * (len < rest ? l.squash : 1.0) / (w.dt * w.dt);
  float3 push = d / len * (len - rest) / (weight + soft);
  pos[i].xyz += push * a.w;
  pos[j].xyz -= push * b.w;
}

// The gown has its own rest length on every row because the skirt flares.
kernel void stretchRow(device float4 *pos [[buffer(0)]], constant Link &l [[buffer(1)]], constant World &w [[buffer(2)]],
                       device const float2 *rows [[buffer(3)]], uint2 g [[thread_position_in_grid]]) {
  uint c = l.axis == 0 ? g.x : g.y;
  if (((c / l.span) & 1) != l.parity) return;
  int u = int(g.x) + l.du, v = int(g.y) + l.dv;
  if (v >= int(l.rows) || v < 0) return;
  u = (u + int(l.cols)) % int(l.cols);
  uint i = l.offset + g.y * l.cols + g.x, j = l.offset + uint(v) * l.cols + uint(u);
  float4 a = pos[i], b = pos[j];
  float weight = a.w + b.w;
  if (weight == 0.0) return;
  float2 r = 0.5 * (rows[g.y] + rows[v]);
  float rest = length(float2(l.du, l.dv) * r);
  float3 d = b.xyz - a.xyz;
  float len = max(length(d), 1e-6);
  float soft = l.compliance * (len < rest ? l.squash : 1.0) / (w.dt * w.dt);
  float3 push = d / len * (len - rest) / (weight + soft);
  pos[i].xyz += push * a.w;
  pos[j].xyz -= push * b.w;
}

uint cellKey(int3 c, uint size) { return (uint(c.x) * 73856093u ^ uint(c.y) * 19349663u ^ uint(c.z) * 83492791u) % size; }

kernel void clearCells(device atomic_uint *count [[buffer(0)]], uint i [[thread_position_in_grid]]) {
  atomic_store_explicit(&count[i], 0, memory_order_relaxed);
}
// Fixed twelve-slot buckets. A full bucket drops a contact for one substep.
kernel void fill(device const float4 *pos [[buffer(0)]], device atomic_uint *count [[buffer(1)]], device uint *slots [[buffer(2)]],
                 constant World &w [[buffer(3)]], uint i [[thread_position_in_grid]]) {
  uint k = cellKey(int3(floor(pos[i].xyz / w.cell)), w.hashSize);
  uint n = atomic_fetch_add_explicit(&count[k], 1, memory_order_relaxed);
  if (n < 12) slots[k * 12 + n] = i;
}
kernel void contact(device const float4 *pos [[buffer(0)]], device const uint *count [[buffer(1)]], device const uint *slots [[buffer(2)]],
                    constant World &w [[buffer(3)]], device const float4 *rest [[buffer(4)]], device float4 *shift [[buffer(5)]],
                    constant Sheet *sheets [[buffer(6)]], device const float4 *prev [[buffer(7)]], uint i [[thread_position_in_grid]]) {
  float4 a = pos[i];
  shift[i] = 0;
  if (a.w == 0.0) return;
  uint mine = i >= sheets[1].offset ? 1 : 0;
  int3 c = int3(floor(a.xyz / w.cell));
  float3 sum = 0;
  float hits = 0;
  float3 va = a.xyz - prev[i].xyz;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    uint k = cellKey(c + int3(x, y, z), w.hashSize);
    uint n = min(count[k], 12u);
    for (uint s = 0; s < n; s++) {
      uint j = slots[k * 12 + s];
      if (j == i) continue;
      uint other = j >= sheets[1].offset ? 1 : 0;
      if (w.apart && mine != other) continue;
      float gap = mine == other ? sheets[mine].gap : 0.0105;
      if (mine == other) gap = min(gap, distance(rest[i].xyz, rest[j].xyz));
      float3 d = a.xyz - pos[j].xyz;
      float len = length(d);
      if (len >= gap || len < 1e-7) continue;
      float share = a.w / (a.w + pos[j].w);
      sum += d / len * (gap - len) * share;
      float3 slip = va - (pos[j].xyz - prev[j].xyz);
      sum -= slip * 0.35 * share;
      hits += 1;
    }
  }
  if (hits > 0) shift[i].xyz = sum / max(1.0, hits * 0.5);
}

void rub(thread float3 &p, float3 from, float3 n, float depth, float mu) {
  p += n * depth;
  float3 slip = p - from;
  slip -= n * dot(slip, n);
  float len = length(slip);
  p -= slip * min(1.0, mu * depth / max(len, 1e-7));
}
kernel void settle(device float4 *pos [[buffer(0)]], device const float4 *prev [[buffer(1)]], device float4 *vel [[buffer(2)]],
                   constant World &w [[buffer(3)]], device const float4 *shift [[buffer(4)]], constant Sheet *sheets [[buffer(5)]],
                   uint i [[thread_position_in_grid]]) {
  float4 a = pos[i];
  if (a.w == 0.0) return;
  float3 p = a.xyz + shift[i].xyz;
  uint mine = i >= sheets[1].offset ? 1 : 0;
  float skin = mine == 1 ? 0.016 : 0.006, mu = sheets[mine].friction;
  float d = figure(p) - skin;
  if (d < 0.0) rub(p, prev[i].xyz, figureNormal(p), -d, mu);
  float r = length(p.xy);
  float2 q = float2(r - w.plinthRadius, p.z) - float2(-0.014);
  float e = min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - 0.014 - 0.004;
  if (e < 0.0 && p.z > -w.plinthHeight) {
    float2 m = max(q.x, q.y) > 0.0 ? normalize(max(q, 1e-6)) : (q.x > q.y ? float2(1, 0) : float2(0, 1));
    rub(p, prev[i].xyz, float3(p.xy / max(r, 1e-5) * m.x, m.y), -e, mu * 1.5);
  }
  float f = p.z + w.plinthHeight - 0.004;
  if (f < 0.0) rub(p, prev[i].xyz, float3(0, 0, 1), -f, mu * 1.5);
  pos[i].xyz = p;
  vel[i].xyz = (p - prev[i].xyz) / w.dt;
}
