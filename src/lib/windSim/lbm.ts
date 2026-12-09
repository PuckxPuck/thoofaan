import {
  createProgram,
  FULLSCREEN_VS,
  LBM_INIT_FS,
  LBM_STEP_FS,
  LBM_VELOCITY_FS,
  restoreGlState,
  saveGlState,
  setOffscreenDefaults,
  type Program,
} from "./shaders";

export const LATTICE_INFLOW_SPEED = 0.08;
const TAU_0 = 0.53;
const SMAGORINSKY_CS = 0.14;
const SMAGORINSKY_FACTOR = 18 * Math.SQRT2 * SMAGORINSKY_CS * SMAGORINSKY_CS;
// Mach 0.43: far above anything the flow should reach; only a guard against blow-up at sharp corners.
const MAX_LATTICE_SPEED = 0.25;
const DISTRIBUTION_TEXTURES = 3;

export type FloatFormat = { internalFormat: number; linear: boolean };

export function pickFloatFormat(gl: WebGL2RenderingContext): FloatFormat | null {
  if (gl.getExtension("EXT_color_buffer_float")) {
    return { internalFormat: gl.RGBA32F, linear: Boolean(gl.getExtension("OES_texture_float_linear")) };
  }
  if (gl.getExtension("EXT_color_buffer_half_float")) {
    return { internalFormat: gl.RGBA16F, linear: true };
  }
  return null;
}

export function canRunWindSim(): boolean {
  if (typeof document === "undefined") return false;
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return false;
  const ok = pickFloatFormat(gl) != null;
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return ok;
}

export function halfToFloat(h: number): number {
  const sign = h & 0x8000 ? -1 : 1;
  const exponent = (h >> 10) & 0x1f;
  const mantissa = h & 0x3ff;
  if (exponent === 0) return sign * 2 ** -14 * (mantissa / 1024);
  if (exponent === 0x1f) return mantissa ? NaN : sign * Infinity;
  return sign * 2 ** (exponent - 15) * (1 + mantissa / 1024);
}

type Target = { framebuffer: WebGLFramebuffer; textures: WebGLTexture[] };

export class LbmSolver {
  readonly u0 = LATTICE_INFLOW_SPEED;
  supported = false;

  private gl: WebGL2RenderingContext;
  private width: number;
  private height: number;
  private format: FloatFormat | null = null;
  private targets: Target[] = [];
  private current = 0;
  private velocity: Target | null = null;
  private maskTexture: WebGLTexture | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private initProgram: Program | null = null;
  private stepProgram: Program | null = null;
  private velocityProgram: Program | null = null;

  constructor(gl: WebGL2RenderingContext, nx: number, ny: number) {
    this.gl = gl;
    this.width = nx;
    this.height = ny;
    this.format = pickFloatFormat(gl);
    if (!this.format) return;
    const saved = saveGlState(gl);
    try {
      this.initProgram = createProgram(gl, FULLSCREEN_VS, LBM_INIT_FS);
      this.stepProgram = createProgram(gl, FULLSCREEN_VS, LBM_STEP_FS);
      this.velocityProgram = createProgram(gl, FULLSCREEN_VS, LBM_VELOCITY_FS);
      this.vao = gl.createVertexArray();
      this.allocate();
      this.supported = true;
    } catch (error) {
      console.warn(error);
      this.dispose();
    } finally {
      restoreGlState(gl, saved);
    }
    if (this.supported) this.reset();
  }

  get nx(): number {
    return this.width;
  }

  get ny(): number {
    return this.height;
  }

  // Reallocates the grid textures only when the size changes; the compiled programs are kept.
  resize(nx: number, ny: number) {
    if (!this.supported || (nx === this.width && ny === this.height)) return;
    const saved = saveGlState(this.gl);
    this.release();
    this.width = nx;
    this.height = ny;
    try {
      this.allocate();
    } catch (error) {
      console.warn(error);
      this.dispose();
    } finally {
      restoreGlState(this.gl, saved);
    }
    if (this.supported) this.reset();
  }

  get velocityTexture(): WebGLTexture | null {
    return this.velocity?.textures[0] ?? null;
  }

  // One byte per cell, row-major from (0, 0); non-zero is a building.
  setObstacles(mask: Uint8Array) {
    if (!this.supported || mask.length !== this.width * this.height) return;
    const gl = this.gl;
    const saved = saveGlState(gl);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTexture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.width, this.height, gl.RED, gl.UNSIGNED_BYTE, mask);
    restoreGlState(gl, saved);
  }

  reset() {
    if (!this.supported || !this.initProgram) return;
    const gl = this.gl;
    const saved = saveGlState(gl);
    setOffscreenDefaults(gl);
    gl.useProgram(this.initProgram.program);
    gl.uniform1f(this.initProgram.uniforms.u_u0, this.u0);
    this.bindInputs(this.initProgram, this.targets[0]);
    for (const target of this.targets) this.drawInto(target);
    this.current = 0;
    this.updateVelocity();
    restoreGlState(gl, saved);
  }

  step(n: number) {
    if (!this.supported || !this.stepProgram || n <= 0) return;
    const gl = this.gl;
    const program = this.stepProgram;
    const saved = saveGlState(gl);
    setOffscreenDefaults(gl);
    gl.useProgram(program.program);
    gl.uniform1f(program.uniforms.u_u0, this.u0);
    gl.uniform1f(program.uniforms.u_tau0, TAU_0);
    gl.uniform1f(program.uniforms.u_smagorinsky, SMAGORINSKY_FACTOR);
    gl.uniform1f(program.uniforms.u_maxSpeed, MAX_LATTICE_SPEED);
    for (let k = 0; k < n; k++) {
      const next = 1 - this.current;
      this.bindInputs(program, this.targets[this.current]);
      this.drawInto(this.targets[next]);
      this.current = next;
    }
    this.updateVelocity();
    restoreGlState(gl, saved);
  }

  // |u| / u0 at cell (i, j); 1 means the free-stream speed.
  speedRatioAt(i: number, j: number): number | null {
    if (!this.supported || !this.velocity) return null;
    if (i < 0 || j < 0 || i >= this.width || j >= this.height) return null;
    const gl = this.gl;
    const saved = saveGlState(gl);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.velocity.framebuffer);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    const readType = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE) as number;
    let ux: number;
    let uy: number;
    if (readType === gl.HALF_FLOAT) {
      const px = new Uint16Array(4);
      gl.readPixels(i, j, 1, 1, gl.RGBA, gl.HALF_FLOAT, px);
      ux = halfToFloat(px[0]);
      uy = halfToFloat(px[1]);
    } else {
      const px = new Float32Array(4);
      gl.readPixels(i, j, 1, 1, gl.RGBA, gl.FLOAT, px);
      ux = px[0];
      uy = px[1];
    }
    restoreGlState(gl, saved);
    const ratio = Math.hypot(ux, uy) / this.u0;
    return Number.isFinite(ratio) ? ratio : null;
  }

  dispose() {
    const gl = this.gl;
    this.release();
    gl.deleteVertexArray(this.vao);
    this.vao = null;
    for (const p of [this.initProgram, this.stepProgram, this.velocityProgram]) if (p) gl.deleteProgram(p.program);
    this.initProgram = this.stepProgram = this.velocityProgram = null;
    this.supported = false;
  }

  // Targets are added one at a time so a failure part-way leaves only what release() can delete.
  private allocate() {
    const gl = this.gl;
    this.maskTexture = this.createTexture(false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, this.width, this.height, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(this.width * this.height));
    this.targets.push(this.createTarget(DISTRIBUTION_TEXTURES, false));
    this.targets.push(this.createTarget(DISTRIBUTION_TEXTURES, false));
    this.velocity = this.createTarget(1, this.format!.linear);
  }

  private release() {
    const gl = this.gl;
    for (const target of [...this.targets, ...(this.velocity ? [this.velocity] : [])]) {
      gl.deleteFramebuffer(target.framebuffer);
      target.textures.forEach((t) => gl.deleteTexture(t));
    }
    this.targets = [];
    this.velocity = null;
    gl.deleteTexture(this.maskTexture);
    this.maskTexture = null;
    this.current = 0;
  }

  private updateVelocity() {
    const gl = this.gl;
    const program = this.velocityProgram;
    if (!program || !this.velocity) return;
    gl.useProgram(program.program);
    gl.uniform1f(program.uniforms.u_u0, this.u0);
    this.bindInputs(program, this.targets[this.current]);
    this.drawInto(this.velocity);
  }

  private bindInputs(program: Program, source: Target) {
    const gl = this.gl;
    const names = ["u_f0", "u_f1", "u_f2"];
    source.textures.forEach((texture, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(program.uniforms[names[unit]], unit);
    });
    gl.activeTexture(gl.TEXTURE0 + DISTRIBUTION_TEXTURES);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTexture);
    gl.uniform1i(program.uniforms.u_mask, DISTRIBUTION_TEXTURES);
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

  private createTarget(count: number, linear: boolean): Target {
    const gl = this.gl;
    const format = this.format!;
    const textures: WebGLTexture[] = [];
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    const attachments: number[] = [];
    for (let k = 0; k < count; k++) {
      const texture = this.createTexture(linear);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format.internalFormat, this.width, this.height);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, texture, 0);
      attachments.push(gl.COLOR_ATTACHMENT0 + k);
      textures.push(texture);
    }
    gl.drawBuffers(attachments);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(framebuffer);
      textures.forEach((t) => gl.deleteTexture(t));
      throw new Error("windSim: float framebuffer incomplete");
    }
    return { framebuffer, textures };
  }
}
