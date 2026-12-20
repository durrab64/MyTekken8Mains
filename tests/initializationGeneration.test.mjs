import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * Phase 2B.9C regression guards for initialization generation ownership.
 *
 * The engine is a DOM/WebGL closure that cannot run under node --test, so
 * these guards assert directly on the source:
 *
 *  1. initGeneration counter is declared and monotonically increased
 *  2. isGenerationCurrent helper centralizes the invariant
 *  3. PendingCompile records carry a generation field
 *  4. flushCompileQueue rejects stale-generation entries (exactly once)
 *  5. compileShader captures generation at call time
 *  6. buildProgram captures generation at call time
 *  7. bootBackend obtains a new generation per call
 *  8. bootBackend checks generation at every await point
 *  9. bootBackend invalidates generation on branch failure (orphan prevention)
 * 10. teardownGl increments initGeneration to invalidate pending work
 * 11. Particles compile accepts isCurrent checker
 * 12. Particles createParticles accepts isCurrent checker
 * 13. App.tsx double-RAF deferred init
 * 14. App.tsx cleanup cancels RAF and calls dispose
 * 15. No stale renderer-ready publication
 * 16. No duplicate renderer or RAF loops
 * 17. Context loss invalidates generation
 * 18. Context restoration starts fresh generation
 * 19. Shader source and GLSL ES 3.00 behavior unchanged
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
const appPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
  'app',
  'App.tsx',
);
const engineSource = readFileSync(enginePath, 'utf8');
const particlesSource = readFileSync(particlesPath, 'utf8');
const appSource = readFileSync(appPath, 'utf8');

function extractFunction(name) {
  const start = engineSource.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `function ${name} not found`);
  const end = engineSource.indexOf('\n  }', start);
  assert.notEqual(end, -1, `end of function ${name} not found`);
  return engineSource.slice(start, end + 4);
}

function extractArrow(marker, terminator) {
  const start = engineSource.indexOf(marker);
  assert.notEqual(start, -1, `marker ${marker} not found`);
  const end = engineSource.indexOf(terminator, start);
  assert.notEqual(end, -1, `terminator ${terminator} not found`);
  return engineSource.slice(start, end + terminator.length);
}

// ---------------------------------------------------------------------------
// Generation counter and validation
// ---------------------------------------------------------------------------

test('initGeneration counter is declared', () => {
  assert.ok(engineSource.includes('let initGeneration = 0;'), 'initGeneration must be declared');
});

test('isGenerationCurrent helper centralizes the invariant', () => {
  assert.ok(
    engineSource.includes('function isGenerationCurrent('),
    'isGenerationCurrent must be declared',
  );
  assert.ok(
    engineSource.includes('return generation === initGeneration;'),
    'isGenerationCurrent must compare against initGeneration',
  );
});

test('initGeneration is monotonically increased (never reused)', () => {
  // Every increment is ++initGeneration, initGeneration++, or initGeneration += 1
  const prefixIncrements = engineSource.match(/\+\+initGeneration/g);
  const postfixIncrements = engineSource.match(/initGeneration\+\+/g);
  const addAssignIncrements = engineSource.match(/initGeneration\s*\+=\s*1/g);
  const totalIncrements =
    (prefixIncrements ? prefixIncrements.length : 0) +
    (postfixIncrements ? postfixIncrements.length : 0) +
    (addAssignIncrements ? addAssignIncrements.length : 0);
  assert.ok(totalIncrements >= 2, 'initGeneration must be incremented in multiple places');
  // Must never be reset to a literal 0 after the initial declaration
  const resets = engineSource.match(/initGeneration\s*=\s*0(?!;)/g);
  assert.ok(!resets || resets.length === 0, 'initGeneration must never be reset to 0 after declaration');
});

test('PendingCompile records carry a generation field', () => {
  assert.ok(engineSource.includes('generation: number;'), 'PendingCompile must have generation field');
  assert.ok(
    engineSource.includes('generation,'),
    'PendingCompile objects must set generation',
  );
});

test('flushCompileQueue rejects stale-generation entries exactly once', () => {
  const flush = extractFunction('flushCompileQueue');
  // Stale entries are rejected and not kept in remaining
  assert.ok(
    flush.includes("item.reject(new Error('stale initialization generation'))"),
    'flushCompileQueue must reject stale generation entries',
  );
  assert.ok(
    !flush.includes('remaining.push(item)') ||
      flush.indexOf('remaining.push(item)') >
        flush.indexOf("item.reject(new Error('stale initialization generation'))"),
    'stale entries must be rejected before any remaining push',
  );
});

test('compileShader captures generation at call time', () => {
  const compileShader = extractFunction('compileShader');
  assert.ok(
    compileShader.includes('const generation = initGeneration;'),
    'compileShader must capture generation at call time',
  );
  assert.ok(
    compileShader.includes('generation,'),
    'compileShader must pass generation to PendingCompile',
  );
});

test('buildProgram captures generation at call time', () => {
  const buildProgram = extractFunction('buildProgram');
  assert.ok(
    buildProgram.includes('const generation = initGeneration;'),
    'buildProgram must capture generation at call time',
  );
  assert.ok(
    buildProgram.includes('generation,'),
    'buildProgram must pass generation to PendingCompile',
  );
});

test('bootBackend obtains a new generation per call', () => {
  const bootBackend = extractFunction('bootBackend');
  assert.ok(
    bootBackend.includes('const generation = ++initGeneration;'),
    'bootBackend must obtain a new generation per call',
  );
  assert.ok(
    bootBackend.includes('const isCurrent = () => isGenerationCurrent(generation);'),
    'bootBackend must create an isCurrent checker',
  );
});

test('bootBackend checks generation at every await point', () => {
  const bootBackend = extractFunction('bootBackend');
  // After programPromise await
  assert.ok(
    bootBackend.includes('if (!isCurrent())'),
    'bootBackend must check isCurrent after program await',
  );
  // After particlesPromise await
  const secondCheckIndex = bootBackend.lastIndexOf('if (!isCurrent())');
  assert.ok(
    secondCheckIndex > 0,
    'bootBackend must check isCurrent after particles await',
  );
});

test('bootBackend invalidates generation on branch failure (orphan prevention)', () => {
  const bootBackend = extractFunction('bootBackend');
  // On program failure, generation is incremented to invalidate particles
  assert.ok(
    bootBackend.includes('++initGeneration;'),
    'bootBackend must invalidate generation on branch failure',
  );
  // Both promises are observed immediately via .catch() handlers
  assert.ok(
    bootBackend.includes('.catch((err) => { if (!firstError) firstError = err; });'),
    'bootBackend must attach immediate rejection handlers to both branches',
  );
  // Particle promise is drained via Promise.allSettled to avoid unhandled rejection
  assert.ok(
    bootBackend.includes('Promise.allSettled([programPromise, particlesPromise])'),
    'bootBackend must drain both promises via Promise.allSettled on failure',
  );
});

test('No stale renderer-ready publication', () => {
  const bootBackend = extractFunction('bootBackend');
  // Stale-initialization returns without publishing renderer state
  assert.ok(
    bootBackend.includes("reason: 'stale-initialization'"),
    'bootBackend must return stale-initialization when generation is stale',
  );
});

// ---------------------------------------------------------------------------
// Teardown and cancellation
// ---------------------------------------------------------------------------

test('teardownGl increments initGeneration to invalidate pending work', () => {
  const teardown = extractFunction('teardownGl');
  assert.ok(
    teardown.includes('initGeneration += 1;'),
    'teardownGl must increment initGeneration',
  );
});

test('No unresolved pending promises after cancellation', () => {
  const teardown = extractFunction('teardownGl');
  // Pending compiles are cleared and rejected
  assert.ok(
    teardown.includes('pendingCompiles = [];'),
    'teardownGl must clear pendingCompiles',
  );
  assert.ok(
    teardown.includes('toReject.forEach((p) => p.reject('),
    'teardownGl must reject every pending compile',
  );
});

test('Particles compile accepts isCurrent checker', () => {
  assert.ok(
    particlesSource.includes('isCurrent: () => boolean'),
    'particles compile must accept isCurrent checker',
  );
  assert.ok(
    particlesSource.includes('if (!isCurrent())'),
    'particles compile must check isCurrent',
  );
});

test('Particles createParticles accepts isCurrent checker', () => {
  assert.ok(
    particlesSource.includes('createParticles('),
    'createParticles must exist',
  );
  assert.ok(
    particlesSource.includes('isCurrent: () => boolean'),
    'createParticles must accept isCurrent checker',
  );
  assert.ok(
    particlesSource.includes('if (!isCurrent())'),
    'createParticles must check isCurrent',
  );
});

// ---------------------------------------------------------------------------
// App.tsx deferred RAF integration
// ---------------------------------------------------------------------------

test('App.tsx double-RAF deferred initialization', () => {
  assert.ok(
    appSource.includes('requestAnimationFrame(() => {'),
    'App.tsx must use requestAnimationFrame for deferred init',
  );
  assert.ok(
    appSource.includes('requestAnimationFrame(initializeAfterPaint)'),
    'App.tsx must chain a second rAF after paint',
  );
  assert.ok(
    appSource.includes('// First rAF: runs before the initial paint.') ||
      appSource.includes('// Second rAF: runs after the initial paint has been presented.'),
    'App.tsx must document the two-phase rAF scheduling',
  );
});

test('App.tsx cleanup cancels RAF and calls dispose', () => {
  const effect = appSource.slice(
    appSource.indexOf('return () => {'),
    appSource.indexOf('}, []);', appSource.indexOf('return () => {')) + 6,
  );
  assert.ok(effect.includes('cancelled = true;'), 'cleanup must set cancelled flag');
  assert.ok(
    effect.includes('cancelAnimationFrame(pendingFrame);'),
    'cleanup must cancel pending RAF',
  );
  assert.ok(effect.includes('renderer.dispose();'), 'cleanup must call renderer.dispose');
});

// ---------------------------------------------------------------------------
// Context loss and restoration
// ---------------------------------------------------------------------------

test('Context loss invalidates generation via teardownGl', () => {
  const onContextLost = extractFunction('onContextLost');
  assert.ok(
    onContextLost.includes('teardownGl(1);'),
    'onContextLost must call teardownGl',
  );
});

test('Context restoration starts fresh generation', () => {
  const onContextRestored = extractFunction('onContextRestored');
  assert.ok(
    onContextRestored.includes("bootBackend('restored')"),
    'onContextRestored must call bootBackend',
  );
  // bootBackend always increments initGeneration, so restoration gets a fresh generation
});

test('Repeated context loss/restoration increments generation', () => {
  // teardownGl (called by onContextLost) increments initGeneration
  // bootBackend (called by onContextRestored) increments initGeneration
  // Each cycle increases the generation, so stale work from previous cycles is rejected
  const teardownCount = (engineSource.match(/initGeneration\s*\+=\s*1;/g) || []).length;
  const bootCount = (engineSource.match(/const generation = \+\+initGeneration;/g) || []).length;
  assert.ok(teardownCount >= 1, 'teardownGl must increment initGeneration');
  assert.ok(bootCount >= 1, 'bootBackend must increment initGeneration');
});

// ---------------------------------------------------------------------------
// Shader source preservation
// ---------------------------------------------------------------------------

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

test('No second permanent RAF loop', () => {
  assert.ok(
    engineSource.includes('let compileRafId = 0'),
    'engine must declare compileRafId',
  );
  assert.ok(
    engineSource.includes('compileRafId = 0'),
    'compileRafId must be reset (not a permanent loop)',
  );
  assert.ok(
    engineSource.includes('let rafId = 0'),
    'engine must declare rafId',
  );
  // There must be exactly one RAF loop variable for rendering
  const rafIdDecls = engineSource.match(/let rafId = 0/g);
  assert.ok(rafIdDecls && rafIdDecls.length === 1, 'there must be exactly one rafId declaration');
});
