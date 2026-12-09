import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import { LbmSolver } from "./lbm";
import type { WindDomain } from "./raster";
import {
  createProgram,
  DISCARD_FS,
  FIELD_FS,
  FIELD_VS,
  FULLSCREEN_VS,
  PARTICLE_DRAW_FS,
  PARTICLE_DRAW_VS,
  PARTICLE_UPDATE_VS,
  restoreGlState,
  saveGlState,
  setOffscreenDefaults,
  TRAIL_FADE_FS,
  type Program,
} from "./shaders";

// Bands are the local speed as a fraction of the open-sea wind, so street-level differences show at any forecast speed.
export const FIELD_EDGES_RATIO = [0, 0.4, 0.8, 1.1] as const;
export const FIELD_VARS = ["--wind-1", "--wind-2", "--wind-3", "--wind-4"] as const;
// Share of building cells in about 18 m around a cell above which the field is drawn neutral and the probe gives nothing.
// 0.3 greys out about 58% of the open cells in Male's core and 4% in Kunahandhoo's village.
export const DENSE_THRESHOLD = 0.3;
export const DENSE_VAR = "--ink-3";
const PARTICLE_VAR = "--ink";
const FALLBACK_RGB: [number, number, number] = [0.5, 0.5, 0.5];
const FIELD_OPACITY = 0.55;
const PARTICLE_OPACITY = 0.85;

const PARTICLE_COUNT = 4096;
const PARTICLE_FLOATS = 4;
const PARTICLE_LIFE_S: [number, number] = [2, 5];
// Seconds for a particle at free-stream speed to cross the domain; a display choice, not physical time.
const CROSSING_S = 10;
const TRAIL_SCALE = 2;
const TRAIL_MAX_PX = 2048;
const TRAIL_FADE_PER_60HZ_FRAME = 0.9;
const TRAIL_HALF_WIDTH_PX = 0.75;

const STEP_BUDGET_MS = 6;
// Share of the frame interval the timed solver may use, so 120 and 144 Hz screens get a smaller budget per frame.
const GPU_FRAME_SHARE = 0.35;
const MIN_STEPS = 1;
const MAX_STEPS = 48;
const MAX_STEPS_UNTIMED = 12;
const MAX_STEPS_PER_S_UNTIMED = 300;
const SLOW_FRAME_MS = 20;
const INITIAL_STEPS = 4;
const MAX_FRAME_DT_S = 1 / 20;
// Under reduced motion the solver stops once the flow has crossed the domain this many times.
const SETTLE_CROSSINGS = 1.5;

type TimerQueryExt = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };

// Solver steps per frame. With the GPU timer: a GPU-time budget per frame, limited by the refresh rate.
// Without it: halved while frames are slow, and capped in steps per second whatever the refresh rate.
export class StepBudget {
  private steps = INITIAL_STEPS;
  private ext: TimerQueryExt | null;
  private query: WebGLQuery | null = null;
  private pendingSteps = 0;
  private msPerStep: number | null = null;
  private frameEma: number | null = null;
  private frameFloor: number | null = null;
  private framesSinceChange = 0;
  private credit = INITIAL_STEPS;

  constructor(gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2") as TimerQueryExt | null;
  }

  next(gl: WebGL2RenderingContext, frameMs: number | null): number {
    if (frameMs != null) this.trackFrames(frameMs);
    if (this.ext) {
      this.collect(gl, this.ext);
      if (this.msPerStep != null) {
        const budgetMs = Math.min(STEP_BUDGET_MS, (this.frameEma ?? Infinity) * GPU_FRAME_SHARE);
        this.steps = clamp(Math.floor(budgetMs / this.msPerStep), MIN_STEPS, MAX_STEPS);
      }
      return this.steps;
    }
    if (frameMs != null) this.adaptToFrames();
    this.credit = Math.min(MAX_STEPS_UNTIMED, this.credit + (MAX_STEPS_PER_S_UNTIMED * (frameMs ?? 0)) / 1000);
    const steps = Math.min(this.steps, Math.floor(this.credit));
    this.credit -= steps;
    return steps;
  }

  begin(gl: WebGL2RenderingContext): boolean {
    if (!this.ext || this.pendingSteps > 0) return false;
    this.query ??= gl.createQuery();
    gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.query);
    return true;
  }

  end(gl: WebGL2RenderingContext, steps: number) {
    if (!this.ext) return;
    gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pendingSteps = steps;
  }

  dispose(gl: WebGL2RenderingContext) {
    if (this.query) gl.deleteQuery(this.query);
    this.query = null;
  }

  private collect(gl: WebGL2RenderingContext, ext: TimerQueryExt) {
    if (!this.query || this.pendingSteps === 0) return;
    if (!gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) return;
    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean;
    const ns = gl.getQueryParameter(this.query, gl.QUERY_RESULT) as number;
    const steps = this.pendingSteps;
    this.pendingSteps = 0;
    if (disjoint || ns <= 0) return;
    const sample = ns / 1e6 / steps;
    this.msPerStep = this.msPerStep == null ? sample : this.msPerStep * 0.8 + sample * 0.2;
  }

  private trackFrames(frameMs: number) {
    const FLOOR_DRIFT = 1.002;
    this.frameFloor = this.frameFloor == null ? frameMs : Math.min(this.frameFloor * FLOOR_DRIFT, frameMs);
    this.frameEma = this.frameEma == null ? frameMs : this.frameEma * 0.9 + frameMs * 0.1;
  }

  private adaptToFrames() {
    const ADAPT_EVERY = 15;
    if (this.frameEma == null || this.frameFloor == null || ++this.framesSinceChange < ADAPT_EVERY) return;
    this.framesSinceChange = 0;
    if (this.frameEma > SLOW_FRAME_MS) this.steps = Math.max(MIN_STEPS, Math.floor(this.steps / 2));
    else if (this.frameEma > this.frameFloor * 1.25) this.steps = Math.max(MIN_STEPS, Math.floor(this.steps * 0.7));
    else if (this.frameEma < this.frameFloor * 1.1) this.steps = Math.min(MAX_STEPS_UNTIMED, this.steps + 1);
  }
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function cssRgb(name: string): [number, number, number] {
  if (typeof document === "undefined") return FALLBACK_RGB;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  if (!hex) return FALLBACK_RGB;
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  return [0, 2, 4].map((k) => parseInt(full.slice(k, k + 2), 16) / 255) as [number, number, number];
}

export function mercator(lng: number, lat: number): [number, number] {
  const x = (lng + 180) / 360;
  const y = (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
  return [x, y];
}

// Domain uv (0..1 across the grid) to Web Mercator: origin plus two edge vectors.
export type QuadFrame = { origin: [number, number]; ax: number; ay: number; bx: number; by: number };

export function quadFrame(domain: WindDomain): QuadFrame {
  const c0 = mercator(...domain.corners[0]);
  const c1 = mercator(...domain.corners[1]);
  const c3 = mercator(...domain.corners[3]);
  return { origin: c0, ax: c1[0] - c0[0], ay: c1[1] - c0[1], bx: c3[0] - c0[0], by: c3[1] - c0[1] };
}

// mainMatrix * frame, multiplied in float64 so a street-scale quad does not jitter at high zoom.
export function quadMatrix(main: ArrayLike<number>, f: QuadFrame): Float32Array {
  const frame = [f.ax, f.ay, 0, 0, f.bx, f.by, 0, 0, 0, 0, 1, 0, f.origin[0], f.origin[1], 0, 1];
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += main[k * 4 + row] * frame[col * 4 + k];
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

export type WindLayerOptions = {
  id: string;
  domain: WindDomain;
  // Null when the chosen hour has no forecast wind: the layer stops and draws nothing.
  speedKmh: number | null;
  paused?: boolean;
  reducedMotion?: boolean;
  // Called from onAdd when the GPU cannot run the solver (no float render targets or a shader failed).
  onUnsupported?: () => void;
};

export type WindLayer = CustomLayerInterface & {
  setDomain(domain: WindDomain): void;
  setForecast(speedKmh: number | null): void;
  setPaused(paused: boolean): void;
  setReducedMotion(reduced: boolean): void;
  // Local speed as a multiple of the open-sea (inflow) wind.
  probe(lngLat: { lng: number; lat: number }): number | null;
};

type GpuResources = {
  update: Program;
  draw: Program;
  fade: Program;
  field: Program;
  emptyVao: WebGLVertexArrayObject;
  particleBuffers: [WebGLBuffer, WebGLBuffer];
  updateVaos: [WebGLVertexArrayObject, WebGLVertexArrayObject];
  drawVaos: [WebGLVertexArrayObject, WebGLVertexArrayObject];
  feedback: WebGLTransformFeedback;
  budget: StepBudget;
};

type Trails = { width: number; height: number; textures: [WebGLTexture, WebGLTexture]; framebuffers: [WebGLFramebuffer, WebGLFramebuffer] };

export function createWindLayer(opts: WindLayerOptions): WindLayer {
  let map: MapLibreMap | null = null;
  let gl: WebGL2RenderingContext | null = null;
  let gpu: GpuResources | null = null;
  let solver: LbmSolver | null = null;
  let trails: Trails | null = null;
  let domain = opts.domain;
  let frame = quadFrame(domain);
  let speedKmh = opts.speedKmh;
  let paused = opts.paused ?? false;
  let reducedMotion = opts.reducedMotion ?? false;
  let currentParticles = 0;
  let currentTrail = 0;
  let seed = 0;
  let lastFrameAt: number | null = null;
  let stepsSinceReset = 0;
  let rampRgb = new Float32Array(12);
  let neutralRgb = new Float32Array(3);
  let particleRgba = new Float32Array(4);
  let densityTexture: WebGLTexture | null = null;

  const settled = () => reducedMotion && stepsSinceReset >= (SETTLE_CROSSINGS * domain.nx) / (solver?.u0 ?? 1);
  const running = () => solver?.supported === true && !paused && speedKmh != null && !settled();
  const requestFrame = () => {
    if (running()) map?.triggerRepaint();
  };

  function readColours() {
    rampRgb = new Float32Array(FIELD_VARS.flatMap(cssRgb));
    neutralRgb = new Float32Array(cssRgb(DENSE_VAR));
    const ink = cssRgb(PARTICLE_VAR);
    particleRgba = new Float32Array([...ink.map((c) => c * PARTICLE_OPACITY), PARTICLE_OPACITY]);
  }

  function createPrograms(g: WebGL2RenderingContext) {
    const created: Program[] = [];
    const make = (vs: string, fs: string, varyings?: string[]) => {
      const program = createProgram(g, vs, fs, varyings);
      created.push(program);
      return program;
    };
    try {
      return {
        update: make(PARTICLE_UPDATE_VS, DISCARD_FS, ["v_state"]),
        draw: make(PARTICLE_DRAW_VS, PARTICLE_DRAW_FS),
        fade: make(FULLSCREEN_VS, TRAIL_FADE_FS),
        field: make(FIELD_VS, FIELD_FS),
      };
    } catch (error) {
      created.forEach((p) => g.deleteProgram(p.program));
      throw error;
    }
  }

  function createGpu(g: WebGL2RenderingContext): GpuResources {
    const { update, draw, fade, field } = createPrograms(g);
    const bytes = PARTICLE_COUNT * PARTICLE_FLOATS * 4;
    const particleBuffers = [0, 1].map(() => {
      const buffer = g.createBuffer();
      g.bindBuffer(g.ARRAY_BUFFER, buffer);
      g.bufferData(g.ARRAY_BUFFER, bytes, g.DYNAMIC_COPY);
      return buffer;
    }) as [WebGLBuffer, WebGLBuffer];

    const stateLoc = g.getAttribLocation(update.program, "a_state");
    const fromLoc = g.getAttribLocation(draw.program, "a_from");
    const toLoc = g.getAttribLocation(draw.program, "a_to");
    const stride = PARTICLE_FLOATS * 4;
    const attach = (buffer: WebGLBuffer, loc: number, divisor: number) => {
      g.bindBuffer(g.ARRAY_BUFFER, buffer);
      g.enableVertexAttribArray(loc);
      g.vertexAttribPointer(loc, PARTICLE_FLOATS, g.FLOAT, false, stride, 0);
      g.vertexAttribDivisor(loc, divisor);
    };
    const updateVaos = particleBuffers.map((buffer) => {
      const vao = g.createVertexArray();
      g.bindVertexArray(vao);
      attach(buffer, stateLoc, 0);
      return vao;
    }) as [WebGLVertexArrayObject, WebGLVertexArrayObject];
    const drawVaos = [0, 1].map((k) => {
      const vao = g.createVertexArray();
      g.bindVertexArray(vao);
      attach(particleBuffers[k], fromLoc, 1);
      attach(particleBuffers[1 - k], toLoc, 1);
      return vao;
    }) as [WebGLVertexArrayObject, WebGLVertexArrayObject];
    g.bindVertexArray(null);

    return {
      update,
      draw,
      fade,
      field,
      emptyVao: g.createVertexArray(),
      particleBuffers,
      updateVaos,
      drawVaos,
      feedback: g.createTransformFeedback(),
      budget: new StepBudget(g),
    };
  }

  function seedParticles(g: WebGL2RenderingContext, res: GpuResources) {
    const data = new Float32Array(PARTICLE_COUNT * PARTICLE_FLOATS);
    for (let p = 0; p < PARTICLE_COUNT; p++) {
      const life = PARTICLE_LIFE_S[0] + Math.random() * (PARTICLE_LIFE_S[1] - PARTICLE_LIFE_S[0]);
      data.set([Math.random() * domain.nx, Math.random() * domain.ny, Math.random() * life, life], p * PARTICLE_FLOATS);
    }
    for (const buffer of res.particleBuffers) {
      g.bindBuffer(g.ARRAY_BUFFER, buffer);
      g.bufferSubData(g.ARRAY_BUFFER, 0, data);
    }
    currentParticles = 0;
  }

  function disposeTrails(g: WebGL2RenderingContext) {
    if (!trails) return;
    trails.textures.forEach((t) => g.deleteTexture(t));
    trails.framebuffers.forEach((f) => g.deleteFramebuffer(f));
    trails = null;
  }

  function createTrails(g: WebGL2RenderingContext) {
    const maxSize = Math.min(TRAIL_MAX_PX, g.getParameter(g.MAX_TEXTURE_SIZE) as number);
    const scale = Math.min(TRAIL_SCALE, maxSize / domain.nx, maxSize / domain.ny);
    const width = Math.max(1, Math.round(domain.nx * scale));
    const height = Math.max(1, Math.round(domain.ny * scale));
    g.clearColor(0, 0, 0, 0);
    if (trails && trails.width === width && trails.height === height) {
      for (const framebuffer of trails.framebuffers) {
        g.bindFramebuffer(g.FRAMEBUFFER, framebuffer);
        g.clear(g.COLOR_BUFFER_BIT);
      }
      currentTrail = 0;
      return;
    }
    disposeTrails(g);
    const textures: WebGLTexture[] = [];
    const framebuffers: WebGLFramebuffer[] = [];
    for (let k = 0; k < 2; k++) {
      const texture = g.createTexture();
      g.activeTexture(g.TEXTURE0);
      g.bindTexture(g.TEXTURE_2D, texture);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      g.texStorage2D(g.TEXTURE_2D, 1, g.RGBA8, width, height);
      const framebuffer = g.createFramebuffer();
      g.bindFramebuffer(g.FRAMEBUFFER, framebuffer);
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, texture, 0);
      g.clear(g.COLOR_BUFFER_BIT);
      textures.push(texture);
      framebuffers.push(framebuffer);
    }
    trails = {
      width,
      height,
      textures: textures as [WebGLTexture, WebGLTexture],
      framebuffers: framebuffers as [WebGLFramebuffer, WebGLFramebuffer],
    };
    currentTrail = 0;
  }

  function uploadDensity(g: WebGL2RenderingContext) {
    densityTexture ??= g.createTexture();
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, densityTexture);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
    g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    g.texImage2D(g.TEXTURE_2D, 0, g.R8, domain.nx, domain.ny, 0, g.RED, g.UNSIGNED_BYTE, domain.density);
  }

  function applyDomain(g: WebGL2RenderingContext, res: GpuResources) {
    if (solver) solver.resize(domain.nx, domain.ny);
    else solver = new LbmSolver(g, domain.nx, domain.ny);
    if (!solver.supported) return;
    solver.setObstacles(domain.mask);
    solver.reset();
    stepsSinceReset = 0;
    const saved = saveGlState(g);
    setOffscreenDefaults(g);
    seedParticles(g, res);
    createTrails(g);
    uploadDensity(g);
    restoreGlState(g, saved);
  }

  function advanceParticles(g: WebGL2RenderingContext, res: GpuResources, dt: number) {
    const velocity = solver?.velocityTexture;
    if (!solver || !velocity || !trails) return;
    const saved = saveGlState(g);
    setOffscreenDefaults(g);
    const next = 1 - currentParticles;

    const update = res.update;
    g.useProgram(update.program);
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, velocity);
    g.uniform1i(update.uniforms.u_velocity, 0);
    g.uniform2f(update.uniforms.u_size, domain.nx, domain.ny);
    g.uniform1f(update.uniforms.u_advect, ((domain.nx / CROSSING_S) * dt) / solver.u0);
    g.uniform1f(update.uniforms.u_dt, dt);
    g.uniform1ui(update.uniforms.u_seed, ++seed);
    g.uniform2f(update.uniforms.u_life, PARTICLE_LIFE_S[0], PARTICLE_LIFE_S[1]);
    g.bindVertexArray(res.updateVaos[currentParticles]);
    g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, res.feedback);
    g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, res.particleBuffers[next]);
    g.enable(g.RASTERIZER_DISCARD);
    g.beginTransformFeedback(g.POINTS);
    g.drawArrays(g.POINTS, 0, PARTICLE_COUNT);
    g.endTransformFeedback();
    g.disable(g.RASTERIZER_DISCARD);
    g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, null);

    const nextTrail = 1 - currentTrail;
    g.bindFramebuffer(g.FRAMEBUFFER, trails.framebuffers[nextTrail]);
    g.viewport(0, 0, trails.width, trails.height);
    g.useProgram(res.fade.program);
    g.bindTexture(g.TEXTURE_2D, trails.textures[currentTrail]);
    g.uniform1i(res.fade.uniforms.u_prev, 0);
    g.uniform1f(res.fade.uniforms.u_fade, TRAIL_FADE_PER_60HZ_FRAME ** (dt * 60));
    g.bindVertexArray(res.emptyVao);
    g.drawArrays(g.TRIANGLES, 0, 3);

    g.enable(g.BLEND);
    g.blendEquation(g.FUNC_ADD);
    g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
    g.useProgram(res.draw.program);
    g.uniform2f(res.draw.uniforms.u_size, domain.nx, domain.ny);
    g.uniform2f(res.draw.uniforms.u_trailSize, trails.width, trails.height);
    g.uniform1f(res.draw.uniforms.u_halfWidth, TRAIL_HALF_WIDTH_PX);
    g.uniform4fv(res.draw.uniforms.u_color, particleRgba);
    g.bindVertexArray(res.drawVaos[currentParticles]);
    g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, PARTICLE_COUNT);

    currentParticles = next;
    currentTrail = nextTrail;
    restoreGlState(g, saved);
  }

  function drawField(g: WebGL2RenderingContext, res: GpuResources, options: CustomRenderMethodInput) {
    const velocity = solver?.velocityTexture;
    if (!solver || !velocity || !trails || !densityTexture || speedKmh == null) return;
    const saved = saveGlState(g);
    const field = res.field;
    g.useProgram(field.program);
    g.uniformMatrix4fv(field.uniforms.u_matrix, false, quadMatrix(options.defaultProjectionData.mainMatrix, frame));
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, velocity);
    g.uniform1i(field.uniforms.u_velocity, 0);
    g.activeTexture(g.TEXTURE1);
    g.bindTexture(g.TEXTURE_2D, trails.textures[currentTrail]);
    g.uniform1i(field.uniforms.u_trail, 1);
    g.activeTexture(g.TEXTURE2);
    g.bindTexture(g.TEXTURE_2D, densityTexture);
    g.uniform1i(field.uniforms.u_density, 2);
    g.uniform1f(field.uniforms.u_denseAt, DENSE_THRESHOLD);
    g.uniform3fv(field.uniforms.u_neutral, neutralRgb);
    g.uniform1f(field.uniforms.u_ratioPerLattice, 1 / solver.u0);
    g.uniform4f(field.uniforms.u_edges, ...FIELD_EDGES_RATIO);
    g.uniform3fv(field.uniforms.u_ramp, rampRgb);
    g.uniform1f(field.uniforms.u_opacity, FIELD_OPACITY);
    g.uniform1i(field.uniforms.u_showTrail, reducedMotion ? 0 : 1);
    g.enable(g.BLEND);
    g.blendEquation(g.FUNC_ADD);
    g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
    g.disable(g.CULL_FACE);
    g.bindVertexArray(res.emptyVao);
    g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
    restoreGlState(g, saved);
  }

  function disposeAll(g: WebGL2RenderingContext) {
    solver?.dispose();
    solver = null;
    disposeTrails(g);
    g.deleteTexture(densityTexture);
    densityTexture = null;
    if (!gpu) return;
    for (const p of [gpu.update, gpu.draw, gpu.fade, gpu.field]) g.deleteProgram(p.program);
    for (const vao of [gpu.emptyVao, ...gpu.updateVaos, ...gpu.drawVaos]) g.deleteVertexArray(vao);
    gpu.particleBuffers.forEach((b) => g.deleteBuffer(b));
    g.deleteTransformFeedback(gpu.feedback);
    gpu.budget.dispose(g);
    gpu = null;
  }

  function stepFrame(g: WebGL2RenderingContext) {
    if (!gpu || !solver) return;
    if (!running()) {
      lastFrameAt = null;
      return;
    }
    const now = performance.now();
    const frameMs = lastFrameAt == null ? null : now - lastFrameAt;
    lastFrameAt = now;
    const dt = frameMs == null ? 1 / 60 : clamp(frameMs / 1000, 0, MAX_FRAME_DT_S);

    const steps = gpu.budget.next(g, frameMs);
    const timed = steps > 0 && gpu.budget.begin(g);
    solver.step(steps);
    stepsSinceReset += steps;
    if (timed) gpu.budget.end(g, steps);

    if (!reducedMotion) advanceParticles(g, gpu, dt);
  }

  // A throw inside a custom layer aborts MapLibre's whole frame, which also hides every layer drawn after it.
  function guarded(g: WebGL2RenderingContext, draw: () => void) {
    try {
      draw();
    } catch (error) {
      console.error(error);
      disposeAll(g);
      opts.onUnsupported?.();
    }
  }

  return {
    id: opts.id,
    type: "custom",
    renderingMode: "2d",

    onAdd(m: MapLibreMap, g: WebGL2RenderingContext) {
      map = m;
      gl = g;
      readColours();
      const saved = saveGlState(g);
      try {
        gpu = createGpu(g);
      } catch (error) {
        console.warn(error);
      } finally {
        restoreGlState(g, saved);
      }
      if (gpu) applyDomain(g, gpu);
      if (!gpu || !solver?.supported) {
        disposeAll(g);
        opts.onUnsupported?.();
        return;
      }
      requestFrame();
    },

    onRemove(_m: MapLibreMap, g: WebGL2RenderingContext) {
      disposeAll(g);
      map = null;
      gl = null;
    },

    prerender(g: WebGL2RenderingContext) {
      if (!gpu || !solver?.supported) return;
      guarded(g, () => stepFrame(g));
    },

    render(g: WebGL2RenderingContext, options: CustomRenderMethodInput) {
      if (!gpu || !solver?.supported) return;
      guarded(g, () => {
        if (gpu) drawField(g, gpu, options);
      });
      if (gpu) requestFrame();
    },

    setDomain(next: WindDomain) {
      domain = next;
      frame = quadFrame(next);
      if (gl && gpu) {
        applyDomain(gl, gpu);
        if (!solver?.supported) {
          disposeAll(gl);
          opts.onUnsupported?.();
          return;
        }
      }
      map?.triggerRepaint();
    },

    setForecast(next: number | null) {
      speedKmh = next;
      map?.triggerRepaint();
    },

    setPaused(next: boolean) {
      paused = next;
      requestFrame();
    },

    setReducedMotion(next: boolean) {
      reducedMotion = next;
      map?.triggerRepaint();
    },

    probe(lngLat: { lng: number; lat: number }): number | null {
      if (!solver?.supported || speedKmh == null) return null;
      const [px, py] = mercator(lngLat.lng, lngLat.lat);
      const dx = px - frame.origin[0];
      const dy = py - frame.origin[1];
      const det = frame.ax * frame.by - frame.bx * frame.ay;
      if (det === 0) return null;
      const u = (dx * frame.by - frame.bx * dy) / det;
      const v = (frame.ax * dy - frame.ay * dx) / det;
      const i = Math.floor(u * domain.nx);
      const j = Math.floor(v * domain.ny);
      if (i < 0 || j < 0 || i >= domain.nx || j >= domain.ny || domain.mask[j * domain.nx + i]) return null;
      if (domain.density[j * domain.nx + i] / 255 >= DENSE_THRESHOLD) return null;
      return solver.speedRatioAt(i, j);
    },
  };
}
