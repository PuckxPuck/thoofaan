import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import { clamp, cssRgb, FIELD_EDGES_RATIO, FIELD_VARS, mercator, quadFrame, quadMatrix, StepBudget } from "@/lib/windSim/layer";
import { createProgram, FIELD_VS, restoreGlState, saveGlState, type Program } from "@/lib/windSim/shaders";
import { SWELL_FIELD_FS } from "./shaders";
import { WaveSolver } from "./solver";
import { COURANT, type SwellDomain } from "./wave";

// Crests move at this multiple of real time once the field has settled; the caption states it.
export const SWELL_SPEED_UP = 4;
const FIELD_OPACITY = 0.55;
const CREST_VAR = "--ink";
const CREST_OPACITY = 0.22;
// Until the island's effect has crossed the grid this many times, the solver runs as fast as the budget allows.
const SETTLE_CROSSINGS = 1.2;
const MAX_FRAME_DT_S = 1 / 20;

export type SwellLayerOptions = {
  id: string;
  domain: SwellDomain;
  paused?: boolean;
  reducedMotion?: boolean;
  // Called when the GPU cannot run the solver (no float render targets, a shader failed, or a throw while drawing).
  onUnsupported?: () => void;
};

export type SwellLayer = CustomLayerInterface & {
  setDomain(domain: SwellDomain): void;
  setPaused(paused: boolean): void;
  setReducedMotion(reduced: boolean): void;
  // Local wave height as a multiple of the open-sea swell.
  probe(lngLat: { lng: number; lat: number }): number | null;
};

type GpuResources = { field: Program; emptyVao: WebGLVertexArrayObject; budget: StepBudget };

export function createSwellLayer(opts: SwellLayerOptions): SwellLayer {
  let map: MapLibreMap | null = null;
  let gl: WebGL2RenderingContext | null = null;
  let gpu: GpuResources | null = null;
  let solver: WaveSolver | null = null;
  let domain = opts.domain;
  let frame = quadFrame(domain);
  let paused = opts.paused ?? false;
  let reducedMotion = opts.reducedMotion ?? false;
  let lastFrameAt: number | null = null;
  let stepCredit = 0;
  let rampRgb = new Float32Array(12);
  let crestRgba = new Float32Array(4);

  const settleSteps = () => (SETTLE_CROSSINGS * (domain.nx + domain.ny)) / COURANT;
  const warming = () => (solver?.stepsSinceReset ?? 0) < settleSteps();
  const running = () => solver?.supported === true && !paused && (warming() || !reducedMotion);
  const requestFrame = () => {
    if (running()) map?.triggerRepaint();
  };

  function readColours() {
    rampRgb = new Float32Array(FIELD_VARS.flatMap(cssRgb));
    crestRgba = new Float32Array([...cssRgb(CREST_VAR).map((c) => c * CREST_OPACITY), CREST_OPACITY]);
  }

  function applyDomain() {
    solver?.setDomain(domain);
    stepCredit = 0;
    lastFrameAt = null;
  }

  function disposeAll(g: WebGL2RenderingContext) {
    solver?.dispose();
    solver = null;
    if (!gpu) return;
    g.deleteProgram(gpu.field.program);
    g.deleteVertexArray(gpu.emptyVao);
    gpu.budget.dispose(g);
    gpu = null;
  }

  function fail(g: WebGL2RenderingContext) {
    disposeAll(g);
    opts.onUnsupported?.();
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
    const cap = gpu.budget.next(g, frameMs);
    let steps = cap;
    if (!warming()) {
      const dt = frameMs == null ? 1 / 60 : clamp(frameMs / 1000, 0, MAX_FRAME_DT_S);
      stepCredit = Math.min(cap + 1, stepCredit + (dt * SWELL_SPEED_UP) / domain.dtS);
      steps = Math.min(cap, Math.floor(stepCredit));
      stepCredit -= steps;
    }
    if (steps <= 0) return;
    const timed = gpu.budget.begin(g);
    solver.step(steps);
    if (timed) gpu.budget.end(g, steps);
  }

  function drawField(g: WebGL2RenderingContext, res: GpuResources, options: CustomRenderMethodInput) {
    const state = solver?.stateTexture;
    if (!state) return;
    const saved = saveGlState(g);
    const field = res.field;
    g.useProgram(field.program);
    g.uniformMatrix4fv(field.uniforms.u_matrix, false, quadMatrix(options.defaultProjectionData.mainMatrix, frame));
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, state);
    g.uniform1i(field.uniforms.u_state, 0);
    g.uniform4f(field.uniforms.u_edges, ...FIELD_EDGES_RATIO);
    g.uniform3fv(field.uniforms.u_ramp, rampRgb);
    g.uniform1f(field.uniforms.u_opacity, FIELD_OPACITY);
    g.uniform4fv(field.uniforms.u_crest, crestRgba);
    g.enable(g.BLEND);
    g.blendEquation(g.FUNC_ADD);
    g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
    g.disable(g.CULL_FACE);
    g.bindVertexArray(res.emptyVao);
    g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
    restoreGlState(g, saved);
  }

  // A throw inside a custom layer aborts MapLibre's whole frame, which also hides every layer drawn after it.
  function guarded(g: WebGL2RenderingContext, draw: () => void) {
    try {
      draw();
    } catch (error) {
      console.error(error);
      fail(g);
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
        gpu = { field: createProgram(g, FIELD_VS, SWELL_FIELD_FS), emptyVao: g.createVertexArray(), budget: new StepBudget(g) };
        solver = new WaveSolver(g);
      } catch (error) {
        console.warn(error);
      } finally {
        restoreGlState(g, saved);
      }
      if (gpu && solver?.supported) applyDomain();
      if (!gpu || !solver?.supported) {
        fail(g);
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

    setDomain(next: SwellDomain) {
      domain = next;
      frame = quadFrame(next);
      if (gl && gpu) {
        applyDomain();
        if (!solver?.supported) {
          fail(gl);
          return;
        }
      }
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
      if (!solver?.supported) return null;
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
      return solver.envelopeAt(i, j);
    },
  };
}
