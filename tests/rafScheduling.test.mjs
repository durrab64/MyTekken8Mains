import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * Phase 2B.2 regression guards for the RAF scheduling and geometry caching
 * invariants. The engine is a DOM/WebGL closure that cannot run under
 * node --test, so these guards assert directly on the source the way the
 * runtime verification asserts on behaviour:
 *
 *  1. no synchronous layout read inside the per-frame rendering path,
 *  2. no layout read inside the pointer handler (it uses the cache),
 *  3. the hidden-tab bail in `frame` cannot latch `running` without a
 *     pending callback (the paused-transition defect found in 2B.1.2),
 *  4. environment wipes are deferred while the formation is offscreen and
 *     snap on resume instead of animating offscreen,
 *  5. the artwork rectangle is refreshed from every invalidation event.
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

test('artFrame performs no getBoundingClientRect in the RAF path', () => {
  const artFrame = extractFunction('artFrame');
  assert.ok(!artFrame.includes('getBoundingClientRect'), 'artFrame must read the cached uArtRect only');
  assert.ok(artFrame.includes('artUniform'), 'artFrame must consume the cached artwork rectangle');
});

test('the frame closure performs no getBoundingClientRect', () => {
  const frame = extractArrow('const frame = (now: number) => {', '\n    };');
  assert.ok(!frame.includes('getBoundingClientRect'), 'the per-frame path must not read layout');
});

test('formationViewport consumes the cached region rect only', () => {
  const viewport = extractFunction('formationViewport');
  assert.ok(!viewport.includes('getBoundingClientRect'), 'formationViewport must not read layout');
  assert.ok(viewport.includes('cachedRegionRect'), 'formationViewport must use the cached rect');
});

test('the pointer handler uses the cached region rect and reads no layout', () => {
  const handler = extractArrow(
    'const onPointerMove = (e: PointerEvent) => {',
    '\n      };',
  );
  assert.ok(!handler.includes('getBoundingClientRect'), 'pointer events must not trigger layout reads');
  assert.ok(handler.includes('cachedRegionRect'), 'pointer normalization must use the cached rect');
});

test('the hidden-tab frame bail cannot latch running without a callback', () => {
  const frame = extractArrow('const frame = (now: number) => {', '\n    };');
  assert.ok(
    frame.includes('rafId = 0; // this callback has been consumed'),
    'the frame must clear rafId when the callback is consumed',
  );
  assert.ok(
    /if \(document\.hidden\) \{[\s\S]*?pauseLoop\(\);/.test(frame),
    'the hidden bail must route through pauseLoop so running cannot stay latched',
  );
  const startLoop = extractFunction('startLoop');
  assert.ok(
    startLoop.includes('if (rafId || document.hidden || !gl) return;'),
    'startLoop must self-heal a latched running flag by guarding on rafId',
  );
});

test('environment wipes defer while offscreen and snap on resume', () => {
  const setEnvironment = extractFunction('setEnvironment');
  assert.ok(
    setEnvironment.includes('if (state.heroVisible) startLoop();'),
    'setEnvironment must only start the wipe while the formation is visible',
  );
  assert.ok(
    !setEnvironment.includes('if (wipe.active) startLoop();'),
    'a wipe must not force the loop alive while paused',
  );
  const setHeroVisible = extractFunction('setHeroVisible');
  assert.ok(
    setHeroVisible.includes('if (visible) startLoop();'),
    'setHeroVisible must gate the loop on visibility alone',
  );
  assert.ok(
    !setHeroVisible.includes('wipe.active) startLoop'),
    'setHeroVisible must not restart the loop for an offscreen wipe',
  );
  const frame = extractArrow('const frame = (now: number) => {', '\n    };');
  assert.ok(
    frame.includes('if (!state.heroVisible) {'),
    'the frame must pause unconditionally when the formation leaves the viewport',
  );
  assert.ok(
    !frame.includes('&& !wipe.active'),
    'an in-flight wipe must not keep rendering offscreen',
  );
});

test('the artwork rectangle is refreshed from every invalidation event', () => {
  const onScroll = extractFunction('onScroll');
  const onWindowResize = extractFunction('onWindowResize');
  const setEnvironment = extractFunction('setEnvironment');
  const ensureHeroObserver = extractFunction('ensureHeroObserver');
  const bootBackend = extractFunction('bootBackend');
  for (const [name, body] of [
    ['onScroll', onScroll],
    ['onWindowResize', onWindowResize],
    ['setEnvironment', setEnvironment],
    ['ensureHeroObserver', ensureHeroObserver],
    ['bootBackend', bootBackend],
  ]) {
    assert.ok(body.includes('refreshArtRect()'), `${name} must refresh the artwork rectangle`);
  }
  assert.ok(source.includes('scheduleArtRectRefresh();'), 'image-load completion must schedule a refresh');
});
