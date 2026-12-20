import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * Phase 2B.3 regression guards for the two evidence-backed corrections:
 *
 *  1. the frame path consumes a cached canvas CSS box — a direct
 *     clientWidth/clientHeight read inside `formationViewport` forced a
 *     synchronous style recalc every pointer-active frame (~4 ms measured,
 *     `get clientWidth` the top non-idle CPU self-time);
 *  2. `setQuality` can recover the backend after an explicit tier-0 stop
 *     (measured: setQuality('tier3') after setQuality('tier0') did nothing;
 *     only initialize() recovered).
 *
 * The engine is a DOM/WebGL closure that cannot run under node --test, so
 * these guards assert on the source the way the runtime verification
 * asserts on behaviour.
 */

const enginePath = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
  'graphics',
  'engine.ts',
);
const source = readFileSync(enginePath, 'utf8');

/** Extract a top-level (2-space indented) function body including its braces. */
function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `function ${name} not found`);
  const end = source.indexOf('\n  }', start);
  assert.notEqual(end, -1, `end of function ${name} not found`);
  return source.slice(start, end + 4);
}

/** Extract a nested arrow function terminated by `<indent>};`. */
function extractArrow(marker, terminator) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `marker ${marker} not found`);
  const end = source.indexOf(terminator, start);
  assert.notEqual(end, -1, `terminator ${terminator} not found`);
  return source.slice(start, end + terminator.length);
}

test('formationViewport consumes the cached canvas box, not clientWidth', () => {
  const viewport = extractFunction('formationViewport');
  assert.ok(viewport.includes('canvasCssW'), 'formationViewport must use the cached canvas box');
  assert.ok(viewport.includes('cachedRegionRect'), 'formationViewport must use the cached rect');
  assert.ok(
    !viewport.includes('canvasEl.clientWidth'),
    'formationViewport must not read clientWidth directly (forces style recalc after CSS var writes)',
  );
  assert.ok(
    !viewport.includes('canvasEl.clientHeight'),
    'formationViewport must not read clientHeight directly',
  );
  assert.ok(
    viewport.includes('if (!canvasCssW || !canvasCssH) refreshCanvasBox();'),
    'the cache must lazily populate itself if no geometry event ran first',
  );
});

test('the frame closure performs no clientWidth/clientHeight read', () => {
  const frame = extractArrow('const frame = (now: number) => {', '\n    };');
  assert.ok(!frame.includes('clientWidth'), 'the per-frame path must not read the canvas box directly');
  assert.ok(!frame.includes('clientHeight'), 'the per-frame path must not read the canvas box directly');
});

test('the canvas box is refreshed from geometry-change events and reset on teardown', () => {
  assert.ok(source.includes('function refreshCanvasBox()'), 'a refresh entry point must exist');
  const resizeBackingStore = extractFunction('resizeBackingStore');
  assert.ok(
    resizeBackingStore.includes('refreshCanvasBox();'),
    'resizeBackingStore (boot, resize, DPR change) must refresh the canvas box',
  );
  const onWindowResize = extractFunction('onWindowResize');
  assert.ok(
    onWindowResize.includes('refreshCanvasBox();'),
    'the immediate resize path must refresh the canvas box before the 150 ms settle',
  );
  const teardownGl = extractFunction('teardownGl');
  assert.ok(
    teardownGl.includes('canvasCssW = 0'),
    'teardownGl must reset the cached box so a later boot never trusts a stale value',
  );
  assert.ok(
    teardownGl.includes('canvasCssH = 0'),
    'teardownGl must reset the cached box so a later boot never trusts a stale value',
  );
});

test('setQuality recovers the backend from an explicit tier-0 stop', () => {
  const setQuality = extractFunction('setQuality');
  assert.ok(
    setQuality.includes('state.stoppedByQuality = true;'),
    'the tier-0 branch must record that the owner stopped the backend',
  );
  assert.ok(
    setQuality.includes("if (canRecoverWithQualityRequest()) void bootBackend('quality');"),
    'an explicit quality request must go through the recovery-eligibility check and boot',
  );
  const recover = extractFunction('canRecoverWithQualityRequest');
  assert.ok(
    recover.includes('return state.stoppedByQuality || state.recoverableFailure;'),
    'recovery eligibility must cover an explicit tier-0 stop and recoverable fallback failures',
  );
  const bootBackend = extractFunction('bootBackend');
  assert.ok(
    bootBackend.includes('state.stoppedByQuality = false;'),
    'a successful boot must clear the tier-0 stop record',
  );
  const dispose = extractFunction('dispose');
  assert.ok(
    dispose.includes('state.stoppedByQuality = false;'),
    'dispose must clear the tier-0 stop record',
  );
});

test('context loss cannot be resurrected by setQuality alone', () => {
  // Context loss is restoration-only: onContextLost sets contextLost and clears
  // both recovery flags, and canRecoverWithQualityRequest rejects contextLost.
  // The setQuality branch must return before any boot attempt.
  const onContextLost = extractFunction('onContextLost');
  assert.ok(
    onContextLost.includes('state.contextLost = true;'),
    'onContextLost must mark the restoration-only context-lost state',
  );
  assert.ok(
    onContextLost.includes('state.stoppedByQuality = false;'),
    'onContextLost must not mark an explicit tier-0 recovery stop',
  );
  assert.ok(
    onContextLost.includes('state.recoverableFailure = false;'),
    'onContextLost must not mark a recoverable initialization failure',
  );
  assert.ok(
    !/stoppedByQuality\s*=\s*true/.test(onContextLost) &&
      !/recoverableFailure\s*=\s*true/.test(onContextLost),
    'onContextLost must not grant quality-request recovery eligibility',
  );
  const recover = extractFunction('canRecoverWithQualityRequest');
  assert.ok(
    recover.includes('if (state.disposed || state.contextLost) return false;'),
    'recovery eligibility must exclude context loss',
  );
  assert.ok(
    recover.includes("state.lifecycle === 'initializing' || state.lifecycle === 'ready'"),
    'recovery eligibility must not duplicate an in-flight or ready boot',
  );
  const setQuality = extractFunction('setQuality');
  assert.ok(
    setQuality.includes('if (state.contextLost) {'),
    'setQuality must stop before recovery attempts while context is lost',
  );
  assert.ok(
    setQuality.includes('pendingQuality = null;') &&
      setQuality.includes('state.stoppedByQuality = choice === \'tier0\';'),
    'quality changes while lost must not leak pending state into restoration',
  );
  assert.ok(
    setQuality.indexOf('if (state.contextLost) {') <
      setQuality.indexOf("if (canRecoverWithQualityRequest()) void bootBackend('quality');"),
    'context-loss guard must run before quality recovery eligibility',
  );
});
