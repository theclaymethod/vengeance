uint i = thread_position_in_grid.x;
float3 wi = float3(dirs[i * 6], dirs[i * 6 + 1], dirs[i * 6 + 2]), wo = float3(dirs[i * 6 + 3], dirs[i * 6 + 4], dirs[i * 6 + 5]);
Cloth c = kind[0] == 0 ? velvet() : silk();
uint seed = (i + 1) * 9781u + uint(salt[0]) * 26699u;
float woA = area(wo, c.warp) * c.share, woB = area(wo, c.weft) * (1.0 - c.share), woS = woA + woB;
float3 first = 0, rest = 0;
for (uint n = 0; n < uint(walks[0]); n++) {
  float3 w = -wi, through = 1;
  float depth = 0;
  for (int bounce = 0; bounce < 24; bounce++) {
    float a = area(w, c.warp) * c.share, b = area(w, c.weft) * (1.0 - c.share), s = a + b;
    depth -= w.z * -log(max(next(seed), 1e-9)) / s;
    if (depth <= 0) break;
    if (depth >= c.depth) {
      depth = c.depth;
      through *= c.base;
      rest += through * exp(-woS * depth / wo.z) * M_1_PI_F * wi.z;
      w = hemisphere(float3(0, 0, 1), next(seed), next(seed));
      continue;
    }
    bool warp = next(seed) * s < a;
    float3x3 m = warp ? c.warp : c.weft;
    float3 h = normalize(wo - w);
    float3 tint = warp ? c.warpSpec : c.weftSpec, body = warp ? c.warpBody : c.weftBody;
    float escape = exp(-woS * depth / wo.z) * wi.z / wo.z;
    float3 glint = finish(tint, abs(dot(h, wo)), c.film) * 0.25 * flakeDensity(h, m) / area(w, m);
    float3 flake = facing(-w, m, next(seed), next(seed));
    float3 soft = body * saturate(dot(flake, wo)) * M_1_PI_F;
    if (bounce == 0) { first += through * glint * escape; rest += through * soft * escape; }
    else rest += through * (glint + soft) * escape;
    float pick = max3(tint.x, tint.y, tint.z), full = max3(body.x, body.y, body.z), chance = pick / (pick + full);
    if (next(seed) < chance) {
      float3 to = normalize(w - 2.0 * dot(w, flake) * flake);
      through *= finish(tint, abs(dot(w, flake)), c.film) / chance;
      w = to;
    } else {
      through *= body / (1.0 - chance);
      w = hemisphere(flake, next(seed), next(seed));
    }
    float keep = min(max3(through.x, through.y, through.z), 1.0);
    if (bounce > 2) { if (next(seed) > keep) break; through /= keep; }
  }
}
for (int k = 0; k < 3; k++) { out[i * 6 + k] = first[k] / walks[0]; out[i * 6 + 3 + k] = rest[k] / walks[0]; }
