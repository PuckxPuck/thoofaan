// GLSL sources for the wind simulation, plus the small WebGL2 helpers they need.

// D2Q9 lattice: index, velocity, weight, opposite, and mirror across a horizontal wall.
const D2Q9 = `
const ivec2 C[9] = ivec2[9](ivec2(0, 0), ivec2(1, 0), ivec2(0, 1), ivec2(-1, 0), ivec2(0, -1),
                            ivec2(1, 1), ivec2(-1, 1), ivec2(-1, -1), ivec2(1, -1));
const float W[9] = float[9](4.0 / 9.0, 1.0 / 9.0, 1.0 / 9.0, 1.0 / 9.0, 1.0 / 9.0,
                            1.0 / 36.0, 1.0 / 36.0, 1.0 / 36.0, 1.0 / 36.0);
const int OPP[9] = int[9](0, 3, 4, 1, 2, 7, 8, 5, 6);
const int MIRROR_Y[9] = int[9](0, 1, 4, 3, 2, 8, 7, 6, 5);

uniform sampler2D u_f0;
uniform sampler2D u_f1;
uniform sampler2D u_f2;
uniform sampler2D u_mask;

// Populations 0-3 live in u_f0, 4-7 in u_f1, 8 in u_f2.r.
float pop(int i, ivec2 p) {
  if (i < 4) return texelFetch(u_f0, p, 0)[i];
  if (i < 8) return texelFetch(u_f1, p, 0)[i - 4];
  return texelFetch(u_f2, p, 0).r;
}

bool isSolid(ivec2 p) {
  return texelFetch(u_mask, p, 0).r > 0.0;
}

float equilibrium(int i, float rho, vec2 u) {
  float cu = dot(vec2(C[i]), u);
  return W[i] * rho * (1.0 + 3.0 * cu + 4.5 * cu * cu - 1.5 * dot(u, u));
}
`;

export const FULLSCREEN_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const LBM_OUTPUTS = `
layout(location = 0) out vec4 o_f0;
layout(location = 1) out vec4 o_f1;
layout(location = 2) out vec4 o_f2;

void writeAll(float f[9]) {
  o_f0 = vec4(f[0], f[1], f[2], f[3]);
  o_f1 = vec4(f[4], f[5], f[6], f[7]);
  o_f2 = vec4(f[8], 0.0, 0.0, 0.0);
}

void writeEquilibrium(float rho, vec2 u) {
  float f[9];
  for (int i = 0; i < 9; i++) f[i] = equilibrium(i, rho, u);
  writeAll(f);
}
`;

export const LBM_INIT_FS = `#version 300 es
precision highp float;
precision highp int;
${D2Q9}
${LBM_OUTPUTS}
uniform float u_u0;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  writeEquilibrium(1.0, isSolid(p) && p.x > 0 ? vec2(0.0) : vec2(u_u0, 0.0));
}`;

// Pull streaming fused with BGK collision. Boundaries: x = 0 equilibrium inflow, x = nx - 1 zero-gradient
// outflow (clamped pull), y edges free-slip (specular reflection), solid cells full-way bounce-back.
export const LBM_STEP_FS = `#version 300 es
precision highp float;
precision highp int;
${D2Q9}
${LBM_OUTPUTS}
uniform float u_u0;
uniform float u_tau0;
uniform float u_smagorinsky;
uniform float u_maxSpeed;

const float RHO_MIN = 0.2;
const float RHO_MAX = 5.0;
const float INLET_RHO_MIN = 0.9;
const float INLET_RHO_MAX = 1.1;

void main() {
  ivec2 size = textureSize(u_f0, 0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (p.x == 0) {
    // Density taken from the next cell so back-pressure from the buildings cannot drain the inflow;
    // bounded so a near-blocked domain settles instead of piling up mass.
    float rhoNext = 0.0;
    for (int i = 0; i < 9; i++) rhoNext += pop(i, ivec2(1, p.y));
    float rhoIn = rhoNext > INLET_RHO_MAX ? INLET_RHO_MAX : (rhoNext > INLET_RHO_MIN ? rhoNext : INLET_RHO_MIN);
    writeEquilibrium(rhoIn, vec2(u_u0, 0.0));
    return;
  }

  float f[9];
  for (int i = 0; i < 9; i++) {
    ivec2 src = p - C[i];
    int k = i;
    if (src.y < 0 || src.y >= size.y) {
      src.y = p.y;
      k = MIRROR_Y[i];
    }
    src.x = clamp(src.x, 0, size.x - 1);
    f[i] = pop(k, src);
  }

  if (isSolid(p)) {
    float bounced[9];
    for (int i = 0; i < 9; i++) bounced[i] = f[OPP[i]];
    writeAll(bounced);
    return;
  }

  float rho = 0.0;
  vec2 mom = vec2(0.0);
  for (int i = 0; i < 9; i++) {
    rho += f[i];
    mom += f[i] * vec2(C[i]);
  }
  // Written so that NaN fails the test too.
  if (!(rho > RHO_MIN && rho < RHO_MAX)) {
    writeEquilibrium(1.0, vec2(0.0));
    return;
  }
  vec2 u = mom / rho;
  float speed = length(u);
  if (!(speed <= u_maxSpeed)) u = speed > 0.0 ? u * (u_maxSpeed / speed) : vec2(0.0);

  float feq[9];
  float pxx = 0.0;
  float pyy = 0.0;
  float pxy = 0.0;
  for (int i = 0; i < 9; i++) {
    feq[i] = equilibrium(i, rho, u);
    float neq = f[i] - feq[i];
    vec2 c = vec2(C[i]);
    pxx += c.x * c.x * neq;
    pyy += c.y * c.y * neq;
    pxy += c.x * c.y * neq;
  }
  // Smagorinsky: tau = (tau0 + sqrt(tau0^2 + 18 sqrt(2) Cs^2 |Pi_neq| / rho)) / 2 (Hou et al. 1996).
  float q = sqrt(pxx * pxx + pyy * pyy + 2.0 * pxy * pxy);
  float tau = 0.5 * (u_tau0 + sqrt(u_tau0 * u_tau0 + u_smagorinsky * q / rho));

  float post[9];
  for (int i = 0; i < 9; i++) post[i] = f[i] - (f[i] - feq[i]) / tau;
  writeAll(post);
}`;

// RG = ux, uy in lattice units, B = 1 inside buildings.
export const LBM_VELOCITY_FS = `#version 300 es
precision highp float;
precision highp int;
${D2Q9}
uniform float u_u0;
out vec4 o_velocity;

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (p.x == 0) {
    o_velocity = vec4(u_u0, 0.0, 0.0, 0.0);
    return;
  }
  if (isSolid(p)) {
    o_velocity = vec4(0.0, 0.0, 1.0, 0.0);
    return;
  }
  float rho = 0.0;
  vec2 mom = vec2(0.0);
  for (int i = 0; i < 9; i++) {
    float fi = pop(i, p);
    rho += fi;
    mom += fi * vec2(C[i]);
  }
  o_velocity = vec4(rho > 0.0 ? mom / rho : vec2(0.0), 0.0, 0.0);
}`;

const HASH = `
float hash(uint x) {
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  return float(x) / 4294967295.0;
}
`;

// Particle state: xy = position in cells, z = age in seconds, w = lifetime in seconds.
export const PARTICLE_UPDATE_VS = `#version 300 es
precision highp float;
precision highp int;
${HASH}
in vec4 a_state;
uniform sampler2D u_velocity;
uniform vec2 u_size;
uniform float u_advect;
uniform float u_dt;
uniform uint u_seed;
uniform vec2 u_life;
out vec4 v_state;

vec4 spawn(uint id) {
  uint base = id * 4u + u_seed * 7919u;
  vec2 pos = vec2(hash(base), hash(base + 1u)) * u_size;
  float life = mix(u_life.x, u_life.y, hash(base + 2u));
  return vec4(pos, 0.0, life);
}

void main() {
  vec4 s = a_state;
  vec4 vel = texture(u_velocity, s.xy / u_size);
  s.xy += vel.xy * u_advect;
  s.z += u_dt;
  bool outside = any(lessThan(s.xy, vec2(0.0))) || any(greaterThanEqual(s.xy, u_size));
  bool solid = !outside && texelFetch(u_velocity, ivec2(s.xy), 0).b > 0.5;
  if (outside || solid || s.z > s.w) s = spawn(uint(gl_VertexID));
  v_state = s;
}`;

export const DISCARD_FS = `#version 300 es
precision mediump float;
out vec4 o_color;
void main() {
  o_color = vec4(0.0);
}`;

// One instanced quad per particle, from its previous to its new position, in trail texture pixels.
export const PARTICLE_DRAW_VS = `#version 300 es
precision highp float;
in vec4 a_from;
in vec4 a_to;
uniform vec2 u_size;
uniform vec2 u_trailSize;
uniform float u_halfWidth;
out float v_alpha;

const float FADE_IN_S = 0.3;
const float FADE_OUT_S = 0.6;

void main() {
  vec2 scale = u_trailSize / u_size;
  vec2 a = a_from.xy * scale;
  vec2 b = a_to.xy * scale;
  vec2 d = b - a;
  float len = length(d);
  vec2 dir = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);
  float along = float(gl_VertexID & 1);
  float side = gl_VertexID < 2 ? -1.0 : 1.0;
  vec2 pos = mix(a, b, along) + dir * (along * 2.0 - 1.0) * u_halfWidth + nrm * side * u_halfWidth;
  bool respawned = a_to.z < a_from.z;
  gl_Position = respawned ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(pos / u_trailSize * 2.0 - 1.0, 0.0, 1.0);
  v_alpha = smoothstep(0.0, FADE_IN_S, a_to.z) * (1.0 - smoothstep(a_to.w - FADE_OUT_S, a_to.w, a_to.z));
}`;

export const PARTICLE_DRAW_FS = `#version 300 es
precision mediump float;
in float v_alpha;
uniform vec4 u_color;
out vec4 o_color;
void main() {
  o_color = u_color * v_alpha;
}`;

// Premultiplied trails; the floor term stops 8-bit rounding from leaving permanent ghosts.
export const TRAIL_FADE_FS = `#version 300 es
precision mediump float;
uniform sampler2D u_prev;
uniform float u_fade;
const float FLOOR = 1.5 / 255.0;
out vec4 o_color;
void main() {
  vec4 prev = texelFetch(u_prev, ivec2(gl_FragCoord.xy), 0);
  o_color = max(prev * u_fade - FLOOR, vec4(0.0));
}`;

export const FIELD_VS = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
out vec2 v_uv;
void main() {
  vec2 uv = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  v_uv = uv;
  gl_Position = u_matrix * vec4(uv, 0.0, 1.0);
}`;

// Output is premultiplied, as MapLibre blends custom layers with ONE, ONE_MINUS_SRC_ALPHA.
export const FIELD_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_velocity;
uniform sampler2D u_trail;
uniform sampler2D u_density;
uniform float u_denseAt;
uniform vec3 u_neutral;
uniform float u_ratioPerLattice;
uniform vec4 u_edges;
uniform vec3 u_ramp[4];
uniform float u_opacity;
uniform bool u_showTrail;
out vec4 o_color;

const float FADE_IN_RATIO = 0.05;
// The open-sea band is the bulk of the domain, so it is drawn lighter to let sheltered and funnelled streets stand out.
const float OPEN_SEA_ALPHA = 0.6;
// Fraction of the domain on each side over which the overlay fades out, so it has no hard rectangle edge.
const float FEATHER = 0.08;
// Built-up areas denser than u_denseAt are drawn neutral: lanes narrower than a cell and walls of solid blocks make the
// 2D slice read far calmer than the street is, which would look safe.
const float DENSE_ALPHA = 0.5;
const float DENSE_BLEND = 0.04;

void main() {
  vec4 vel = texture(u_velocity, v_uv);
  float ratio = length(vel.xy) * u_ratioPerLattice;
  int band = ratio >= u_edges.w ? 3 : ratio >= u_edges.z ? 2 : ratio >= u_edges.y ? 1 : 0;
  float alpha = u_opacity * smoothstep(u_edges.x, u_edges.x + FADE_IN_RATIO, ratio) * (1.0 - clamp(vel.b, 0.0, 1.0));
  if (band == 2) alpha *= OPEN_SEA_ALPHA;
  vec4 field = vec4(u_ramp[band] * alpha, alpha);
  float dense = smoothstep(u_denseAt - DENSE_BLEND, u_denseAt + DENSE_BLEND, texture(u_density, v_uv).r);
  float neutralAlpha = u_opacity * DENSE_ALPHA * (1.0 - clamp(vel.b, 0.0, 1.0));
  field = mix(field, vec4(u_neutral * neutralAlpha, neutralAlpha), dense);
  vec4 trail = u_showTrail ? texture(u_trail, v_uv) : vec4(0.0);
  float edge = min(min(v_uv.x, 1.0 - v_uv.x), min(v_uv.y, 1.0 - v_uv.y));
  o_color = (trail + field * (1.0 - trail.a)) * smoothstep(0.0, FEATHER, edge);
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("windSim: createShader failed");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`windSim: shader compile failed: ${log}`);
  }
  return shader;
}

export type Program = { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null> };

export function createProgram(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
  feedbackVaryings: string[] = [],
): Program {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  if (feedbackVaryings.length > 0) gl.transformFeedbackVaryings(program, feedbackVaryings, gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`windSim: program link failed: ${log}`);
  }
  const uniforms: Program["uniforms"] = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    if (!info) continue;
    const name = info.name.replace(/\[0\]$/, "");
    uniforms[name] = gl.getUniformLocation(program, info.name);
  }
  return { program, uniforms };
}

export const TEXTURE_UNITS_USED = 4;

export type GlStateSnapshot = {
  drawFramebuffer: WebGLFramebuffer | null;
  readFramebuffer: WebGLFramebuffer | null;
  program: WebGLProgram | null;
  activeTexture: number;
  textures: (WebGLTexture | null)[];
  viewport: Int32Array;
  blend: boolean;
  blendSrcRgb: number;
  blendDstRgb: number;
  blendSrcAlpha: number;
  blendDstAlpha: number;
  blendEqRgb: number;
  blendEqAlpha: number;
  vertexArray: WebGLVertexArrayObject | null;
  arrayBuffer: WebGLBuffer | null;
  depthTest: boolean;
  stencilTest: boolean;
  scissorTest: boolean;
  cullFace: boolean;
  rasterizerDiscard: boolean;
  colorMask: boolean[];
  clearColor: Float32Array;
  transformFeedback: WebGLTransformFeedback | null;
  transformFeedbackBuffer: WebGLBuffer | null;
  unpackAlignment: number;
  unpackFlipY: boolean;
  unpackPremultiply: boolean;
  packAlignment: number;
};

export function saveGlState(gl: WebGL2RenderingContext): GlStateSnapshot {
  const activeTexture = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  const textures: (WebGLTexture | null)[] = [];
  for (let unit = 0; unit < TEXTURE_UNITS_USED; unit++) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    textures.push(gl.getParameter(gl.TEXTURE_BINDING_2D));
  }
  gl.activeTexture(activeTexture);
  return {
    drawFramebuffer: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
    readFramebuffer: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
    program: gl.getParameter(gl.CURRENT_PROGRAM),
    activeTexture,
    textures,
    viewport: gl.getParameter(gl.VIEWPORT),
    blend: gl.isEnabled(gl.BLEND),
    blendSrcRgb: gl.getParameter(gl.BLEND_SRC_RGB),
    blendDstRgb: gl.getParameter(gl.BLEND_DST_RGB),
    blendSrcAlpha: gl.getParameter(gl.BLEND_SRC_ALPHA),
    blendDstAlpha: gl.getParameter(gl.BLEND_DST_ALPHA),
    blendEqRgb: gl.getParameter(gl.BLEND_EQUATION_RGB),
    blendEqAlpha: gl.getParameter(gl.BLEND_EQUATION_ALPHA),
    vertexArray: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    depthTest: gl.isEnabled(gl.DEPTH_TEST),
    stencilTest: gl.isEnabled(gl.STENCIL_TEST),
    scissorTest: gl.isEnabled(gl.SCISSOR_TEST),
    cullFace: gl.isEnabled(gl.CULL_FACE),
    rasterizerDiscard: gl.isEnabled(gl.RASTERIZER_DISCARD),
    colorMask: gl.getParameter(gl.COLOR_WRITEMASK),
    clearColor: gl.getParameter(gl.COLOR_CLEAR_VALUE),
    transformFeedback: gl.getParameter(gl.TRANSFORM_FEEDBACK_BINDING),
    transformFeedbackBuffer: gl.getParameter(gl.TRANSFORM_FEEDBACK_BUFFER_BINDING),
    unpackAlignment: gl.getParameter(gl.UNPACK_ALIGNMENT),
    unpackFlipY: gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),
    unpackPremultiply: gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL),
    packAlignment: gl.getParameter(gl.PACK_ALIGNMENT),
  };
}

function setEnabled(gl: WebGL2RenderingContext, cap: number, on: boolean) {
  if (on) gl.enable(cap);
  else gl.disable(cap);
}

export function restoreGlState(gl: WebGL2RenderingContext, s: GlStateSnapshot) {
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, s.drawFramebuffer);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, s.readFramebuffer);
  gl.useProgram(s.program);
  for (let unit = 0; unit < TEXTURE_UNITS_USED; unit++) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, s.textures[unit]);
  }
  gl.activeTexture(s.activeTexture);
  gl.viewport(s.viewport[0], s.viewport[1], s.viewport[2], s.viewport[3]);
  setEnabled(gl, gl.BLEND, s.blend);
  gl.blendFuncSeparate(s.blendSrcRgb, s.blendDstRgb, s.blendSrcAlpha, s.blendDstAlpha);
  gl.blendEquationSeparate(s.blendEqRgb, s.blendEqAlpha);
  gl.bindVertexArray(s.vertexArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, s.arrayBuffer);
  setEnabled(gl, gl.DEPTH_TEST, s.depthTest);
  setEnabled(gl, gl.STENCIL_TEST, s.stencilTest);
  setEnabled(gl, gl.SCISSOR_TEST, s.scissorTest);
  setEnabled(gl, gl.CULL_FACE, s.cullFace);
  setEnabled(gl, gl.RASTERIZER_DISCARD, s.rasterizerDiscard);
  gl.colorMask(s.colorMask[0], s.colorMask[1], s.colorMask[2], s.colorMask[3]);
  gl.clearColor(s.clearColor[0], s.clearColor[1], s.clearColor[2], s.clearColor[3]);
  gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, s.transformFeedback);
  gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, s.transformFeedbackBuffer);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, s.unpackAlignment);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, s.unpackFlipY);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, s.unpackPremultiply);
  gl.pixelStorei(gl.PACK_ALIGNMENT, s.packAlignment);
}

// State our offscreen passes assume, set after saving.
export function setOffscreenDefaults(gl: WebGL2RenderingContext) {
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.STENCIL_TEST);
  gl.disable(gl.SCISSOR_TEST);
  gl.disable(gl.CULL_FACE);
  gl.disable(gl.RASTERIZER_DISCARD);
  gl.colorMask(true, true, true, true);
}
