import { halfToFloat, pickFloatFormat, type FloatFormat } from "@/lib/windSim/lbm";
import { createProgram, FULLSCREEN_VS, restoreGlState, saveGlState, setOffscreenDefaults, type Program } from "@/lib/windSim/shaders";
import { WAVE_INIT_FS, WAVE_STEP_FS } from "./shaders";
import { COURANT, type SwellDomain } from "./wave";

const TWO_PI = 2 * Math.PI;
const SPONGE_WAVELENGTHS = 1.5;
// Peak gamma dt / 2 is this over the cells per wavelength, so the damping per wavelength crossed is the same at any resolution.
const SPONGE_DAMPING = 3;
// Share of the previous amplitude estimate kept after one wave period.
const AMPLITUDE_KEPT_PER_PERIOD = 0.3;

type Target = { framebuffer: WebGLFramebuffer; texture: WebGLTexture };
type Wave = { k: number; phaseStep: number; spongeCells: number; dampMax: number; quadrature: [number, number]; keep: number };

function waveFor(domain: SwellDomain): Wave {
  const stepsPerPeriod = domain.wave.periodS / domain.dtS;
  return {
    k: (TWO_PI * domain.cellM) / domain.wave.lengthM,
    phaseStep: TWO_PI / stepsPerPeriod,
    spongeCells: (SPONGE_WAVELENGTHS * domain.wave.lengthM) / domain.cellM,
    dampMax: (SPONGE_DAMPING * domain.cellM) / domain.wave.lengthM,
    // eta(n+1) + eta(n) and eta(n+1) - eta(n) of A sin(wt) are 2A cos(w dt / 2) and 2A sin(w dt / 2) times quadrature parts.
    quadrature: [1 / (2 * Math.cos(Math.PI / stepsPerPeriod)), 1 / (2 * Math.sin(Math.PI / stepsPerPeriod))],
    keep: AMPLITUDE_KEPT_PER_PERIOD ** (1 / stepsPerPeriod),
  };
}

export class WaveSolver {
  supported = false;

  private gl: WebGL2RenderingContext;
  private width = 0;
  private height = 0;
  private format: FloatFormat | null;
  private targets: Target[] = [];
  private current = 0;
  private landTexture: WebGLTexture | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private initProgram: Program | null = null;
  private stepProgram: Program | null = null;
  private wave: Wave = { k: 0, phaseStep: 0, spongeCells: 1, dampMax: 0, quadrature: [0.5, 0.5], keep: 0 };
  private steps = 0;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.format = pickFloatFormat(gl);
    if (!this.format) return;
    const saved = saveGlState(gl);
    try {
      this.initProgram = createProgram(gl, FULLSCREEN_VS, WAVE_INIT_FS);
      this.stepProgram = createProgram(gl, FULLSCREEN_VS, WAVE_STEP_FS);
      this.vao = gl.createVertexArray();
      this.supported = true;
    } catch (error) {
      console.warn(error);
      this.dispose();
    } finally {
      restoreGlState(gl, saved);
    }
  }

  get stateTexture(): WebGLTexture | null {
    return this.targets[this.current]?.texture ?? null;
  }

  get stepsSinceReset(): number {
    return this.steps;
  }

  // Sizes the grid for the domain (textures are kept when the size is unchanged), uploads the land and restarts.
  setDomain(domain: SwellDomain) {
    if (!this.supported) return;
    const gl = this.gl;
    const saved = saveGlState(gl);
    try {
      if (domain.nx !== this.width || domain.ny !== this.height || !this.landTexture) {
        this.release();
        this.width = domain.nx;
        this.height = domain.ny;
        this.allocate();
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.landTexture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.width, this.height, gl.RED, gl.UNSIGNED_BYTE, domain.mask);
    } catch (error) {
      console.warn(error);
      this.dispose();
    } finally {
      restoreGlState(gl, saved);
    }
    if (!this.supported) return;
    this.wave = waveFor(domain);
    this.reset();
  }

  reset() {
    if (!this.supported || !this.initProgram || !this.targets.length) return;
    const gl = this.gl;
    const program = this.initProgram;
    const saved = saveGlState(gl);
    setOffscreenDefaults(gl);
    gl.useProgram(program.program);
    this.bindLand(program, 0);
    gl.uniform1f(program.uniforms.u_k, this.wave.k);
    gl.uniform1f(program.uniforms.u_phaseStep, this.wave.phaseStep);
    for (const target of this.targets) this.drawInto(target);
    this.current = 0;
    this.steps = 0;
    restoreGlState(gl, saved);
  }

  step(n: number) {
    if (!this.supported || !this.stepProgram || !this.targets.length || n <= 0) return;
    const gl = this.gl;
    const program = this.stepProgram;
    const saved = saveGlState(gl);
    setOffscreenDefaults(gl);
    gl.useProgram(program.program);
    this.bindLand(program, 1);
    gl.uniform1f(program.uniforms.u_k, this.wave.k);
    gl.uniform1f(program.uniforms.u_courant2, COURANT * COURANT);
    gl.uniform1f(program.uniforms.u_sponge, this.wave.spongeCells);
    gl.uniform1f(program.uniforms.u_dampMax, this.wave.dampMax);
    gl.uniform1f(program.uniforms.u_phaseStep, this.wave.phaseStep);
    gl.uniform2f(program.uniforms.u_quadrature, ...this.wave.quadrature);
    gl.uniform1f(program.uniforms.u_keep, this.wave.keep);
    gl.uniform1i(program.uniforms.u_state, 0);
    gl.activeTexture(gl.TEXTURE0);
    for (let k = 0; k < n; k++) {
      this.steps++;
      // Phase kept in [0, 2 pi) in double precision, so float32 in the shader never sees a large time.
      gl.uniform1f(program.uniforms.u_phase, (this.steps * this.wave.phaseStep) % TWO_PI);
      const next = 1 - this.current;
      gl.bindTexture(gl.TEXTURE_2D, this.targets[this.current].texture);
      this.drawInto(this.targets[next]);
      this.current = next;
    }
    restoreGlState(gl, saved);
  }

  // Local wave height as a multiple of the open-sea swell at cell (i, j); null on land or off the grid.
  envelopeAt(i: number, j: number): number | null {
    const target = this.targets[this.current];
    if (!this.supported || !target) return null;
    if (i < 0 || j < 0 || i >= this.width || j >= this.height) return null;
    const gl = this.gl;
    const saved = saveGlState(gl);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    const readType = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE) as number;
    let envelope: number;
    let land: number;
    if (readType === gl.HALF_FLOAT) {
      const px = new Uint16Array(4);
      gl.readPixels(i, j, 1, 1, gl.RGBA, gl.HALF_FLOAT, px);
      envelope = halfToFloat(px[2]);
      land = halfToFloat(px[3]);
    } else {
      const px = new Float32Array(4);
      gl.readPixels(i, j, 1, 1, gl.RGBA, gl.FLOAT, px);
      envelope = px[2];
      land = px[3];
    }
    restoreGlState(gl, saved);
    return land > 0.5 || !Number.isFinite(envelope) ? null : envelope;
  }

  dispose() {
    const gl = this.gl;
    this.release();
    gl.deleteVertexArray(this.vao);
    this.vao = null;
    for (const p of [this.initProgram, this.stepProgram]) if (p) gl.deleteProgram(p.program);
    this.initProgram = this.stepProgram = null;
    this.supported = false;
  }

  private allocate() {
    const gl = this.gl;
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (this.width > maxSize || this.height > maxSize) throw new Error("seaSim: grid larger than MAX_TEXTURE_SIZE");
    this.landTexture = this.createTexture(false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, this.width, this.height, 0, gl.RED, gl.UNSIGNED_BYTE, null);
    this.targets.push(this.createTarget());
    this.targets.push(this.createTarget());
  }

  private release() {
    const gl = this.gl;
    for (const target of this.targets) {
      gl.deleteFramebuffer(target.framebuffer);
      gl.deleteTexture(target.texture);
    }
    this.targets = [];
    gl.deleteTexture(this.landTexture);
    this.landTexture = null;
    this.current = 0;
  }

  private bindLand(program: Program, unit: number) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, this.landTexture);
    gl.uniform1i(program.uniforms.u_land, unit);
  }

  private drawInto(target: Target) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.viewport(0, 0, this.width, this.height);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private createTexture(linear: boolean): WebGLTexture {
    const gl = this.gl;
    const texture = gl.createTexture();
    const filter = linear ? gl.LINEAR : gl.NEAREST;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  // Linear filtering (when the format allows it) only affects the map overlay; the solver reads with texelFetch.
  private createTarget(): Target {
    const gl = this.gl;
    const format = this.format!;
    const texture = this.createTexture(format.linear);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format.internalFormat, this.width, this.height);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(framebuffer);
      gl.deleteTexture(texture);
      throw new Error("seaSim: float framebuffer incomplete");
    }
    return { framebuffer, texture };
  }
}
