// Shared GLSL snippets for procedural materials.

export const NOISE_GLSL = /* glsl */ `
float ht_hash13(vec3 p3) {
  p3 = fract(p3 * .1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 ht_hash33(vec3 p) {
  p = fract(p * vec3(.1031, .1030, .0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float ht_vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(ht_hash13(i), ht_hash13(i + vec3(1,0,0)), f.x),
        mix(ht_hash13(i + vec3(0,1,0)), ht_hash13(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(ht_hash13(i + vec3(0,0,1)), ht_hash13(i + vec3(1,0,1)), f.x),
        mix(ht_hash13(i + vec3(0,1,1)), ht_hash13(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float ht_fbm(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int o = 0; o < 5; o++) { s += a * ht_vnoise(p); p = p * 2.03 + 1.7; a *= 0.5; }
  return s;
}
// F1, F2 cellular distances
vec2 ht_cellular(vec3 P) {
  vec3 Pi = floor(P);
  vec3 Pf = fract(P);
  float F1 = 8.0;
  float F2 = 8.0;
  for (int i = -1; i <= 1; i++)
  for (int j = -1; j <= 1; j++)
  for (int k = -1; k <= 1; k++) {
    vec3 g = vec3(float(i), float(j), float(k));
    vec3 r = g + ht_hash33(Pi + g) - Pf;
    float d = dot(r, r);
    if (d < F1) { F2 = F1; F1 = d; } else if (d < F2) { F2 = d; }
  }
  return sqrt(vec2(F1, F2));
}
// Bump mapping from a procedural height (Mikkelsen, unnormalised derivatives,
// so the height is in the same units as the surface position).
vec3 ht_bump(vec3 surfPos, vec3 surfNorm, float h) {
  vec3 dpdx = dFdx(surfPos);
  vec3 dpdy = dFdy(surfPos);
  float dhdx = dFdx(h);
  float dhdy = dFdy(h);
  vec3 r1 = cross(dpdy, surfNorm);
  vec3 r2 = cross(surfNorm, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (dhdx * r1 + dhdy * r2);
  return normalize(abs(det) * surfNorm - grad);
}
`;
