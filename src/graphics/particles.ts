import type { EnvironmentConfig } from './environments';
import { particleVertexSource, particleFragmentSource } from './shaders';

export interface Particles {
  program: WebGLProgram;
  vao: WebGLVertexArrayObject | null;
  u: Record<string, WebGLUniformLocation | null>;
  count: number;
}

/** Recovered original palettes for the non-Lars analytic formations. */
export interface ParticlePaletteOverride {
  tintA: readonly [number, number, number];
  tintB: readonly [number, number, number];
  fog: readonly [number, number, number];
  size: number;
  gain: number;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function deleteShaderSilently(gl: WebGL2RenderingContext, shader: WebGLShader): void {
  try {
    gl.deleteShader(shader);
  } catch { }
}

/**
 * Compile one particle shader with local ownership.
 *
 * The shader is owned by this function until it resolves successfully. Every
 * failure, stale-generation rejection, scheduling error, or polling exception
 * releases that local shader exactly once. On success ownership transfers to
 * createParticles(), which deletes it once linking has completed or failed.
 */
function compile(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
  isCurrent: () => boolean,
): Promise<WebGLShader> {
  if (!isCurrent()) {
    return Promise.reject(new Error('stale initialization generation'));
  }
  const shader = gl.createShader(type);
  if (!shader) throw new Error('particle shader creation failed');
  let shaderReleased = false;
  const releaseShader = (): void => {
    if (shaderReleased) return;
    shaderReleased = true;
    deleteShaderSilently(gl, shader);
  };

  try {
    gl.shaderSource(shader, source);
    gl.compileShader(shader);

    const ext = gl.getExtension('KHR_parallel_shader_compile');

    if (!ext) {
      // Fallback: existing blocking path (extension unavailable)
      return Promise.resolve().then(() => {
        if (!isCurrent()) {
          throw new Error('stale initialization generation');
        }
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          const log = gl.getShaderInfoLog(shader) || 'unknown compile error';
          throw new Error(`particle shader compile failed: ${log}`);
        }
        return shader;
      }).catch((error) => {
        releaseShader();
        throw error;
      });
    }

    // Extension available: non-blocking submission, poll completion via RAF
    return new Promise<WebGLShader>((resolve, reject) => {
      let settled = false;
      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        releaseShader();
        reject(error);
      };
      const check = () => {
        if (settled) return;
        if (!isCurrent()) {
          fail(new Error('stale initialization generation'));
          return;
        }
        let ready: boolean;
        try {
          ready = gl.getShaderParameter(shader, ext.COMPLETION_STATUS_KHR);
        } catch {
          // WebGL context lost during compilation
          fail(new Error('WebGL context lost during particle shader compilation'));
          return;
        }
        if (!ready) {
          try {
            requestAnimationFrame(check);
          } catch (error) {
            fail(asError(error));
          }
          return;
        }
        let status: boolean;
        try {
          status = gl.getShaderParameter(shader, gl.COMPILE_STATUS);
        } catch {
          fail(new Error('WebGL context lost during particle shader compilation'));
          return;
        }
        if (!status) {
          let log = 'unknown compile error';
          try {
            log = gl.getShaderInfoLog(shader) || log;
          } catch { }
          fail(new Error(`particle shader compile failed: ${log}`));
          return;
        }
        if (settled) return;
        settled = true;
        // Ownership transfers to the caller; do not release on success.
        resolve(shader);
      };
      try {
        requestAnimationFrame(check);
      } catch (error) {
        fail(asError(error));
      }
    });
  } catch (error) {
    releaseShader();
    return Promise.reject(error);
  }
}

/**
 * Create the particle program and VAO with explicit local ownership.
 *
 * Every resource acquired here (program, temporary vertex/fragment shaders,
 * and VAO) stays local until all creation work succeeds for the current
 * generation. Any failure, stale-generation rejection, or partial creation
 * releases all acquired local resources exactly once without allowing a
 * cleanup error to mask the original failure.
 */
export async function createParticles(
  gl: WebGL2RenderingContext,
  isCurrent: () => boolean,
): Promise<Particles> {
  if (!isCurrent()) {
    throw new Error('stale initialization generation');
  }

  let program: WebGLProgram | null = null;
  let vertexShader: WebGLShader | null = null;
  let fragmentShader: WebGLShader | null = null;
  let vao: WebGLVertexArrayObject | null = null;

  const releaseShaders = (): void => {
    if (vertexShader) {
      const doomed = vertexShader;
      vertexShader = null;
      deleteShaderSilently(gl, doomed);
    }
    if (fragmentShader) {
      const doomed = fragmentShader;
      fragmentShader = null;
      deleteShaderSilently(gl, doomed);
    }
  };
  const releaseAll = (): void => {
    releaseShaders();
    if (program) {
      const doomed = program;
      program = null;
      try {
        gl.deleteProgram(doomed);
      } catch { }
    }
    if (vao) {
      const doomed = vao;
      vao = null;
      try {
        gl.deleteVertexArray(doomed);
      } catch { }
    }
  };

  try {
    program = gl.createProgram();
    if (!program) throw new Error('particle program creation failed');

    vertexShader = await compile(gl, gl.VERTEX_SHADER, particleVertexSource, isCurrent);
    if (!isCurrent()) {
      throw new Error('stale initialization generation');
    }
    gl.attachShader(program, vertexShader);

    fragmentShader = await compile(gl, gl.FRAGMENT_SHADER, particleFragmentSource, isCurrent);
    if (!isCurrent()) {
      throw new Error('stale initialization generation');
    }
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);

    const ext = gl.getExtension('KHR_parallel_shader_compile');

    if (!ext) {
      // Fallback: existing blocking path (extension unavailable)
      if (!isCurrent()) {
        throw new Error('stale initialization generation');
      }
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(program) || 'unknown link error';
        throw new Error(`particle program link failed: ${log}`);
      }
    } else {
      // Non-blocking link, poll completion via RAF
      const linkedProgram = program;
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const fail = (error: Error): void => {
          if (settled) return;
          settled = true;
          reject(error);
        };
        const check = () => {
          if (settled) return;
          if (!isCurrent()) {
            fail(new Error('stale initialization generation'));
            return;
          }
          let ready: boolean;
          try {
            ready = gl.getProgramParameter(linkedProgram, ext.COMPLETION_STATUS_KHR);
          } catch {
            fail(new Error('WebGL context lost during particle program linking'));
            return;
          }
          if (!ready) {
            try {
              requestAnimationFrame(check);
            } catch (error) {
              fail(asError(error));
            }
            return;
          }
          let status: boolean;
          try {
            status = gl.getProgramParameter(linkedProgram, gl.LINK_STATUS);
          } catch {
            fail(new Error('WebGL context lost during particle program linking'));
            return;
          }
          if (!status) {
            let log = 'unknown link error';
            try {
              log = gl.getProgramInfoLog(linkedProgram) || log;
            } catch { }
            fail(new Error(`particle program link failed: ${log}`));
            return;
          }
          if (settled) return;
          settled = true;
          resolve();
        };
        try {
          requestAnimationFrame(check);
        } catch (error) {
          fail(asError(error));
        }
      });
    }

    if (!isCurrent()) {
      throw new Error('stale initialization generation');
    }

    // Temporary shaders are only needed until linking completes; delete them
    // exactly once now that the program has linked.
    releaseShaders();

    const u: Record<string, WebGLUniformLocation | null> = {};
    for (const n of ['uTime', 'uSwirl', 'uSize', 'uSeed', 'uPointer', 'uAspect', 'uSharp', 'uOrigin', 'uDir', 'uTintA', 'uTintB', 'uFog', 'uCount', 'uFormation', 'uFormationDetail', 'uFormationGain', 'uFormationRadius', 'uFilaments']) {
      u[n] = gl.getUniformLocation(program, n);
    }
    gl.useProgram(program);
    gl.uniform2f(u.uPointer, 2, 2);
    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindVertexArray(null);

    // Transfer ownership to the returned Particles object only after every
    // creation step succeeded.
    const created: Particles = { program, vao, u, count: 0 };
    program = null;
    vao = null;
    return created;
  } catch (error) {
    releaseAll();
    throw error;
  }
}

export function applyParticleEnv(
  gl: WebGL2RenderingContext,
  particles: Particles,
  env: EnvironmentConfig,
  formationRadius = 1.0,
  filaments = 0,
  formationId = 0,
  formationDetail = 1,
  original: ParticlePaletteOverride | null = null,
): void {
  gl.useProgram(particles.program);
  gl.uniform2fv(particles.u.uOrigin, env.origin);
  gl.uniform2fv(particles.u.uDir, env.dir);
  gl.uniform1f(particles.u.uSwirl, env.swirl);
  gl.uniform1f(particles.u.uSize, original ? original.size : env.size);
  gl.uniform1f(particles.u.uSharp, env.sharp);
  gl.uniform3fv(particles.u.uTintA, original ? original.tintA : env.tintA);
  gl.uniform3fv(particles.u.uTintB, original ? original.tintB : env.tintB);
  gl.uniform3fv(particles.u.uFog, original ? original.fog : env.fog);
  gl.uniform1f(particles.u.uSeed, Math.random() * 1000);
  gl.uniform1f(particles.u.uFormationRadius, formationRadius);
  gl.uniform1f(particles.u.uFilaments, filaments);
  gl.uniform1i(particles.u.uFormation, formationId);
  gl.uniform1i(particles.u.uFormationDetail, formationDetail);
  gl.uniform1f(particles.u.uFormationGain, original ? original.gain : env.gain ?? 1);
}

export function drawParticles(
  gl: WebGL2RenderingContext,
  particles: Particles,
  timeSeconds: number,
  count: number,
): void {
  gl.useProgram(particles.program);
  gl.bindVertexArray(particles.vao);
  gl.uniform1f(particles.u.uTime, timeSeconds);
  gl.uniform1f(particles.u.uCount, count);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
  gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
  gl.disable(gl.BLEND);
  gl.bindVertexArray(null);
}

export function destroyParticles(gl: WebGL2RenderingContext, particles: Particles | null): void {
  if (!particles) return;
  let firstError: unknown = null;
  try {
    gl.deleteProgram(particles.program);
  } catch (error) {
    firstError = error;
  }
  if (particles.vao) {
    try {
      gl.deleteVertexArray(particles.vao);
    } catch (error) {
      if (firstError === null) firstError = error;
    }
  }
  if (firstError !== null) throw firstError;
}
