// GLSL for the swell solver. State texel: r = eta now, g = eta one step earlier, b = local amplitude, a = 1 on land.
// eta is in units of the open-sea swell amplitude, so the incident wave is sin(k x - w t).

const WAVE_COMMON = `
uniform sampler2D u_land;
uniform float u_k;

bool isLand(ivec2 p) {
  return texelFetch(u_land, p, 0).r > 0.0;
}

float incident(ivec2 p, float phase) {
  return sin(u_k * (float(p.x) + 0.5) - phase);
}
`;

export const WAVE_INIT_FS = `#version 300 es
precision highp float;
precision highp int;
${WAVE_COMMON}
uniform float u_phaseStep;
out vec4 o_state;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (isLand(p)) {
    o_state = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  // Starts from the open-sea wave everywhere; the island's effect then spreads out from its shore.
  o_state = vec4(incident(p, 0.0), incident(p, -u_phaseStep), 1.0, 0.0);
}`;

// Leapfrog for eta_tt = c^2 lap(eta). Land is a reflecting wall: a land neighbour takes the cell's own value, which is
// zero normal gradient (full reflection without phase change), not eta = 0. In the outer band the scattered part
// u = eta - incident obeys u_tt + gamma u_t = c^2 lap(u), gamma ramping up quadratically to the edge, and the edge ring is
// the incident wave itself: the swell enters at the upwave edge, passes the side edges, and what the island scatters is
// absorbed on all four (under 1% reflected at normal incidence; a plain multiplicative sponge reflected 38%).
export const WAVE_STEP_FS = `#version 300 es
precision highp float;
precision highp int;
${WAVE_COMMON}
uniform sampler2D u_state;
uniform float u_courant2;
uniform float u_phase;
uniform float u_phaseStep;
uniform float u_sponge;
uniform float u_dampMax;
uniform vec2 u_quadrature;
uniform float u_keep;
out vec4 o_state;

float neighbour(ivec2 q, float self) {
  return isLand(q) ? self : texelFetch(u_state, q, 0).r;
}

void main() {
  ivec2 size = textureSize(u_state, 0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (isLand(p)) {
    o_state = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec4 s = texelFetch(u_state, p, 0);
  float target = incident(p, u_phase);
  int edge = min(min(p.x, p.y), min(size.x - 1 - p.x, size.y - 1 - p.y));
  float next;
  if (edge == 0) {
    next = target;
  } else {
    float lap = neighbour(p + ivec2(1, 0), s.r) + neighbour(p - ivec2(1, 0), s.r)
              + neighbour(p + ivec2(0, 1), s.r) + neighbour(p - ivec2(0, 1), s.r) - 4.0 * s.r;
    next = 2.0 * s.r - s.g + u_courant2 * lap;
    float depth = max(0.0, 1.0 - float(edge) / u_sponge);
    if (depth > 0.0) {
      float damp = u_dampMax * depth * depth;
      float before = s.g - incident(p, u_phase - 2.0 * u_phaseStep);
      next = target + (next - target + damp * before) / (1.0 + damp);
    }
  }
  // Written so that NaN fails the test too: a blown-up cell restarts from the incident wave.
  if (!(abs(next) < 1e3)) next = target;
  // Local amplitude from two successive steps: exact for a field oscillating at the one swell period, so it reads 1 in
  // open sea at every step. Smoothed in time so the transient after a reset fades instead of flickering.
  float amplitude = length(vec2((next + s.r) * u_quadrature.x, (next - s.r) * u_quadrature.y));
  o_state = vec4(next, s.r, mix(amplitude, s.b, u_keep), 0.0);
}`;

// Output is premultiplied, as MapLibre blends custom layers with ONE, ONE_MINUS_SRC_ALPHA.
export const SWELL_FIELD_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_state;
uniform vec4 u_edges;
uniform vec3 u_ramp[4];
uniform float u_opacity;
uniform vec4 u_crest;
out vec4 o_color;

// Same open-sea lightening and feathered edge as the wind field.
const float OPEN_SEA_ALPHA = 0.6;
const float FEATHER = 0.08;
const vec2 CREST_BAND = vec2(0.2, 0.9);

void main() {
  vec4 s = texture(u_state, v_uv);
  float water = 1.0 - clamp(s.a, 0.0, 1.0);
  float ratio = s.b;
  int band = ratio >= u_edges.w ? 3 : ratio >= u_edges.z ? 2 : ratio >= u_edges.y ? 1 : 0;
  float alpha = u_opacity * water;
  if (band == 2) alpha *= OPEN_SEA_ALPHA;
  vec4 field = vec4(u_ramp[band] * alpha, alpha);
  vec4 crest = u_crest * smoothstep(CREST_BAND.x, CREST_BAND.y, s.r) * water;
  float edge = min(min(v_uv.x, 1.0 - v_uv.x), min(v_uv.y, 1.0 - v_uv.y));
  o_color = (crest + field * (1.0 - crest.a)) * smoothstep(0.0, FEATHER, edge);
}`;
