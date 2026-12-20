import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * Phase 2B.9B regression guards for non-blocking WebGL shader compilation.
 *
 * The engine is a DOM/WebGL closure that cannot run under node --test, so
 * these guards assert directly on the source:
 *
 *  1. compileShader is async (returns Promise<WebGLShader>)
 *  2. buildProgram is async (returns Promise<WebGLProgram>)
 *  3. createParticles is async (returns Promise<Particles>)
 *  4. KHR_parallel_shader_compile extension is detected
 *  5. COMPLETION_STATUS_KHR is used for non-blocking readiness checks
 *  6. flushCompileQueue exists for RAF-based polling (no busy loop)
 *  7. compileCancelled flag exists for cancellation
 *  8. teardownGl cancels compile RAF and rejects pending compiles
 *  9. InitializeResult includes shaderCompileMode diagnostic
 * 10. No second permanent RAF loop (compileRafId is cancelled in teardownGl)
 */

const enginePath = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
  'graphics',
  'engine.ts',
);
const particlesPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
  'graphics',
  'particles.ts',
);
const engineSource = readFileSync(enginePath, 'utf8');
const particlesSource = readFileSync(particlesPath, 'utf8');

test('compileShader is async (returns Promise<WebGLShader>)', () => {
  const match = engineSource.match(/async function compileShader\(/);
  assert.ok(match, 'compileShader must be async');
});

test('buildProgram is async (returns Promise<WebGLProgram>)', () => {
  const match = engineSource.match(/async function buildProgram\(/);
  assert.ok(match, 'buildProgram must be async');
});

test('createParticles is async (returns Promise<Particles>)', () => {
  const match = particlesSource.match(/export async function createParticles\(/);
  assert.ok(match, 'createParticles must be async');
});

test('KHR_parallel_shader_compile extension is detected', () => {
  assert.ok(
    engineSource.includes("getExtension('KHR_parallel_shader_compile')"),
    'engine must detect KHR_parallel_shader_compile extension',
  );
  assert.ok(
    particlesSource.includes("getExtension('KHR_parallel_shader_compile')"),
    'particles must detect KHR_parallel_shader_compile extension',
  );
});

test('COMPLETION_STATUS_KHR is used for non-blocking readiness checks', () => {
  assert.ok(
    engineSource.includes('COMPLETION_STATUS_KHR'),
    'engine must use COMPLETION_STATUS_KHR for readiness checks',
  );
  assert.ok(
    particlesSource.includes('COMPLETION_STATUS_KHR'),
    'particles must use COMPLETION_STATUS_KHR for readiness checks',
  );
});

test('flushCompileQueue exists for RAF-based polling (no busy loop)', () => {
  assert.ok(
    engineSource.includes('function flushCompileQueue'),
    'engine must have flushCompileQueue for RAF-based polling',
  );
  assert.ok(
    engineSource.includes('requestAnimationFrame(flushCompileQueue)'),
    'flushCompileQueue must schedule itself via requestAnimationFrame',
  );
  // Must not be a busy loop: must check readiness before re-scheduling
  assert.ok(
    engineSource.includes('remaining.push(item)'),
    'flushCompileQueue must defer unready items instead of busy-polling',
  );
});

test('compileCancelled flag exists for cancellation', () => {
  assert.ok(
    engineSource.includes('let compileCancelled = false'),
    'engine must have compileCancelled flag',
  );
  assert.ok(
    engineSource.includes('compileCancelled = true'),
    'engine must set compileCancelled on teardown',
  );
});

test('teardownGl cancels compile RAF and rejects pending compiles', () => {
  const teardownGl = engineSource.slice(
    engineSource.indexOf('function teardownGl('),
    engineSource.indexOf('\n  }', engineSource.indexOf('function teardownGl(')) + 4,
  );
  assert.ok(
    teardownGl.includes('cancelAnimationFrame(compileRafId)'),
    'teardownGl must cancel the compile RAF',
  );
  assert.ok(
    teardownGl.includes('compileRafId = 0'),
    'teardownGl must clear compileRafId',
  );
  assert.ok(
    teardownGl.includes('pendingCompiles'),
    'teardownGl must reject pending compiles',
  );
});

test('bootBackend establishes a fresh compile lifecycle for every new generation', () => {
  const bootBackend = engineSource.slice(
    engineSource.indexOf('async function bootBackend('),
    engineSource.indexOf('\n  }', engineSource.indexOf('async function bootBackend(')) + 4,
  );
  assert.ok(
    bootBackend.includes('const generation = ++initGeneration;'),
    'bootBackend must acquire a new generation at boot entry',
  );
  assert.ok(
    bootBackend.includes('beginBootGeneration(generation);'),
    'bootBackend must establish the compilation lifecycle for that generation',
  );
  const begin = engineSource.slice(
    engineSource.indexOf('function beginBootGeneration('),
    engineSource.indexOf('\n  }', engineSource.indexOf('function beginBootGeneration(')) + 4,
  );
  assert.ok(
    begin.includes('if (!isGenerationCurrent(generation)) return;'),
    'stale generations must not clear cancellation',
  );
  assert.ok(begin.includes('cancelAnimationFrame(compileRafId)'), 'new boot must cancel the previous poller');
  assert.ok(begin.includes('pendingCompiles = []'), 'new boot must detach old queued work');
  assert.ok(begin.includes('compileCancelled = false'), 'new valid generation must start uncancelled');
  const resetCount = (engineSource.replace('let compileCancelled = false', '').match(/compileCancelled = false/g) || []).length;
  assert.strictEqual(resetCount, 1, 'only the centralized boot-entry helper may clear compileCancelled');
});

test('InitializeResult includes shaderCompileMode diagnostic', () => {
  assert.ok(
    engineSource.includes("shaderCompileMode?: 'parallel' | 'blocking'"),
    'InitializeResult must include shaderCompileMode diagnostic',
  );
  assert.ok(
    engineSource.includes('reason, shaderCompileMode'),
    'bootBackend must return shaderCompileMode in InitializeResult',
  );
});

test('No second permanent RAF loop: compileRafId is cancelled in teardownGl', () => {
  assert.ok(
    engineSource.includes('let compileRafId = 0'),
    'engine must declare compileRafId',
  );
  // The compile RAF is temporary (cancelled when compilation completes or on teardown)
  assert.ok(
    engineSource.includes('compileRafId = 0'),
    'compileRafId must be reset (not a permanent loop)',
  );
});

test('Renderer exposes getShaderCompileMode for diagnostics', () => {
  assert.ok(
    engineSource.includes("getShaderCompileMode(): 'parallel' | 'blocking'"),
    'Renderer interface must declare getShaderCompileMode',
  );
  assert.ok(
    engineSource.includes('getShaderCompileMode: () => shaderCompileMode'),
    'Renderer must expose getShaderCompileMode method',
  );
});

test('Multiple programs: bootBackend awaits both buildProgram and createParticles', () => {
  const bootBackend = engineSource.slice(
    engineSource.indexOf('async function bootBackend('),
    engineSource.indexOf('\n  }', engineSource.indexOf('async function bootBackend(')) + 4,
  );
  assert.ok(
    bootBackend.includes('const programPromise = buildProgram()'),
    'bootBackend must start buildProgram',
  );
  assert.ok(
    bootBackend.includes('const particlesPromise = createParticles('),
    'bootBackend must start createParticles',
  );
  assert.ok(
    bootBackend.includes('Promise.race([programPromise, particlesPromise])'),
    'bootBackend must race both promises to detect first settlement',
  );
  assert.ok(
    bootBackend.includes('Promise.allSettled([programPromise, particlesPromise])'),
    'bootBackend must use Promise.allSettled to drain both branches',
  );
  assert.ok(
    bootBackend.includes('program = programResult.value'),
    'bootBackend must assign program from settled result',
  );
  assert.ok(
    bootBackend.includes('particles = particlesResult.value'),
    'bootBackend must assign particles from settled result',
  );
});

test('Fallback path preserved when extension unavailable', () => {
  // engine compileShader fallback
  assert.ok(
    engineSource.includes('if (!ext) {'),
    'engine must have fallback when extension unavailable',
  );
  // particles compile fallback
  assert.ok(
    particlesSource.includes('if (!ext) {'),
    'particles must have fallback when extension unavailable',
  );
});

test('Shader source and GLSL ES 3.00 behavior unchanged', () => {
  assert.ok(
    engineSource.includes('atmosphereVertexSource'),
    'atmosphere vertex shader source must be preserved',
  );
  assert.ok(
    engineSource.includes('atmosphereFragmentSource'),
    'atmosphere fragment shader source must be preserved',
  );
  assert.ok(
    particlesSource.includes('particleVertexSource'),
    'particle vertex shader source must be preserved',
  );
  assert.ok(
    particlesSource.includes('particleFragmentSource'),
    'particle fragment shader source must be preserved',
  );
});
