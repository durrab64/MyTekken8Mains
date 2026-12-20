import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, extname, resolve as resolvePath } from 'node:path';

/**
 * Phase 2B.9E/2B.9G/2B.9I actual engine integration tests for initialization
 * re-entry, fallback lifecycle recovery, context-loss/event ownership,
 * pending quality, centralized lifecycle, restoration-state guarding, and GPU
 * resource ownership cleanup.
 *
 * Node 24 can execute the TypeScript source directly after type stripping.
 * The resolve hook below supplies the extensionless `.ts` imports used by the
 * Vite/TypeScript source tree. DOM, scheduler, and WebGL are controlled mocks,
 * so these tests execute createRenderer(), bootBackend(), teardownGl(),
 * initialize(), setQuality(), and the real context event handlers rather than
 * re-modeling their behavior. The module is imported with `?art=on` so the
 * renderer's artwork texture ownership/cleanup paths are exercised too.
 */

const testDir = dirname(fileURLToPath(import.meta.url));
globalThis.location = new URL('http://localhost/?art=on');

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.startsWith('.') &&
      context.parentURL?.startsWith('file:') &&
      !extname(specifier)
    ) {
      const candidate = resolvePath(
        dirname(fileURLToPath(context.parentURL)),
        `${specifier}.ts`,
      );
      if (existsSync(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { createRenderer } = await import('../src/graphics/engine.ts');

const EXT = { COMPLETION_STATUS_KHR: 0x91b1 };
const TIMER_EXT = { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb };

function createScheduler() {
  let nextId = 1;
  let frame = 0;
  const callbacks = new Map();

  return {
    requestAnimationFrame(callback) {
      const id = nextId++;
      callbacks.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id) {
      callbacks.delete(id);
    },
    pendingCount() {
      return callbacks.size;
    },
    step() {
      frame += 1;
      const batch = [...callbacks.entries()];
      callbacks.clear();
      const now = performance.now() + frame * 16.67;
      for (const [, callback] of batch) callback(now);
    },
    reset() {
      callbacks.clear();
    },
  };
}

function createListenerStore() {
  const listeners = new Map();
  return {
    addEventListener(type, callback) {
      if (typeof callback !== 'function') return;
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(callback);
    },
    removeEventListener(type, callback) {
      listeners.get(type)?.delete(callback);
    },
    dispatch(type, event) {
      for (const callback of [...(listeners.get(type) ?? [])]) callback(event);
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
    snapshot() {
      return Object.fromEntries(
        [...listeners.entries()]
          .map(([type, set]) => [type, set.size])
          .filter(([, count]) => count > 0),
      );
    },
  };
}

function createMockGL(state) {
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    TEXTURE_2D: 0x0de1,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    CLAMP_TO_EDGE: 0x812f,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    QUERY_RESULT_AVAILABLE: 0x8867,
    QUERY_RESULT: 0x8866,
    TRIANGLES: 0x0004,
    BLEND: 0x0be2,
    SRC_ALPHA: 0x0302,
    ONE: 1,
    drawingBufferWidth: 1024,
    drawingBufferHeight: 768,

    getExtension(name) {
      if (name === 'KHR_parallel_shader_compile') {
        return state.parallel ? EXT : null;
      }
      if (name === 'EXT_disjoint_timer_query_webgl2') {
        return state.timerQueryExt ? TIMER_EXT : null;
      }
      return null;
    },
    createShader(type) {
      const shader = {
        kind: 'shader',
        type,
        compileOk: true,
        source: '',
        deleted: false,
        deleteCalls: 0,
      };
      state.onCreateShader?.(shader);
      state.shaderCount += 1;
      state.shaders.push(shader);
      return shader;
    },
    shaderSource(shader, source) {
      shader.source = source;
    },
    compileShader(shader) {
      shader.compiled = true;
      shader.compileOk = !state.failShaderCompile;
    },
    getShaderParameter(shader, parameter) {
      if (parameter === EXT.COMPLETION_STATUS_KHR) {
        return !state.deferCompletions;
      }
      if (parameter === gl.COMPILE_STATUS) {
        return shader.compileOk;
      }
      throw new Error(`unexpected shader parameter ${parameter}`);
    },
    getShaderInfoLog(shader) {
      return shader.compileOk ? '' : 'mock shader compile failed';
    },
    deleteShader(shader) {
      shader.deleteCalls += 1;
      shader.deleted = true;
      if (state.throwOnDelete.shader) {
        throw new Error('injected deleteShader cleanup failure');
      }
    },
    createProgram() {
      const program = {
        kind: 'program',
        shaders: [],
        linkOk: true,
        deleted: false,
        deleteCalls: 0,
      };
      state.programCount += 1;
      state.programs.push(program);
      return program;
    },
    attachShader(program, shader) {
      program.shaders.push(shader);
    },
    linkProgram(program) {
      program.linked = true;
      const isParticle = program.shaders.some((shader) => shader.source.includes('uSwirl'));
      const forcedFailure = isParticle ? state.failParticleLink : state.failEngineLink;
      program.linkOk = !(state.failProgramLink || forcedFailure);
      state.linkCount += 1;
    },
    getProgramParameter(program, parameter) {
      if (parameter === EXT.COMPLETION_STATUS_KHR) {
        return !state.deferCompletions;
      }
      if (parameter === gl.LINK_STATUS) {
        return program.linkOk;
      }
      throw new Error(`unexpected program parameter ${parameter}`);
    },
    getProgramInfoLog(program) {
      return program.linkOk ? '' : 'mock program link failed';
    },
    deleteProgram(program) {
      program.deleteCalls += 1;
      program.deleted = true;
      if (state.throwOnDelete.program) {
        throw new Error('injected deleteProgram cleanup failure');
      }
    },
    useProgram() {},
    uniform1f() {},
    uniform1i(location, value) {
      state.uniform1iCalls.push({ name: location?.name, value });
    },
    uniform2f(location, x, y) {
      state.uniform2fCalls.push({ name: location?.name, x, y });
    },
    getUniformLocation(program, name) {
      return { program, name };
    },
    createVertexArray() {
      const vao = { kind: 'vao', deleted: false, deleteCalls: 0 };
      state.vaos.push(vao);
      return vao;
    },
    bindVertexArray(vao) {
      if (vao && state.failBindVao && !state.failBindVaoUsed) {
        state.failBindVaoUsed = true;
        throw new Error('injected bindVertexArray failure');
      }
    },
    deleteVertexArray(vao) {
      if (!vao) return;
      vao.deleteCalls += 1;
      vao.deleted = true;
      if (state.throwOnDelete.vao) {
        throw new Error('injected deleteVertexArray cleanup failure');
      }
    },
    createTexture() {
      const texture = { kind: 'texture', deleted: false, deleteCalls: 0 };
      state.textures.push(texture);
      return texture;
    },
    bindTexture() {},
    texImage2D() {},
    texParameteri() {},
    generateMipmap() {},
    deleteTexture(texture) {
      if (!texture) return;
      texture.deleteCalls += 1;
      texture.deleted = true;
      if (state.throwOnDelete.texture) {
        throw new Error('injected deleteTexture cleanup failure');
      }
    },
    viewport() {},
    drawArrays() {},
    drawArraysInstanced() {},
    enable() {},
    disable() {},
    blendFunc() {},
    createQuery() {
      const query = {
        kind: 'query',
        id: ++state.queryCount,
        deleted: false,
        deleteCalls: 0,
        beginCalls: 0,
        endCalls: 0,
      };
      state.queries.push(query);
      return query;
    },
    beginQuery(target, query) {
      if (query) query.beginCalls += 1;
      state.activeQuery = query ?? null;
    },
    endQuery() {
      if (state.activeQuery) {
        state.activeQuery.endCalls += 1;
        state.activeQuery = null;
      }
    },
    deleteQuery(query) {
      if (!query) return;
      query.deleteCalls += 1;
      query.deleted = true;
      if (state.throwOnDelete.query) {
        throw new Error('injected deleteQuery cleanup failure');
      }
    },
    getQueryParameter(query, parameter) {
      if (parameter === gl.QUERY_RESULT_AVAILABLE) return Boolean(state.queryResultAvailable);
      if (parameter === gl.QUERY_RESULT) return state.queryResultNs;
      return 0;
    },
    uniform2fv() {},
    uniform3fv() {},
    uniform4f() {},
  };
  return gl;
}

function createElement(rect = { left: 0, top: 0, width: 0, height: 0 }) {
  const events = createListenerStore();
  const classes = new Set();
  const styleValues = {};
  const fullRect = {
    ...rect,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
  };

  return {
    addEventListener: events.addEventListener,
    removeEventListener: events.removeEventListener,
    dispatch: events.dispatch,
    listenerCount: events.listenerCount,
    listenerSnapshot: events.snapshot,
    dataset: {},
    style: {
      opacity: '',
      setProperty(name, value) {
        styleValues[name] = value;
      },
      getPropertyValue(name) {
        return styleValues[name] ?? '';
      },
    },
    classList: {
      add(name) {
        classes.add(name);
      },
      remove(name) {
        classes.delete(name);
      },
      contains(name) {
        return classes.has(name);
      },
    },
    getBoundingClientRect() {
      return { ...fullRect };
    },
    matches() {
      return false;
    },
    isConnected: true,
    clientWidth: rect.width,
    clientHeight: rect.height,
    width: rect.width,
    height: rect.height,
  };
}

function createMockCanvas(state) {
  const events = createListenerStore();
  const classes = new Set();
  const canvas = {
    addEventListener: events.addEventListener,
    removeEventListener: events.removeEventListener,
    dispatch: events.dispatch,
    listenerCount: events.listenerCount,
    listenerSnapshot: events.snapshot,
    dataset: {},
    style: { opacity: '' },
    classList: {
      add(name) {
        classes.add(name);
        if (name === 'fx-canvas--live' && state.failLiveClass) {
          state.failLiveClass = false;
          throw new Error('injected live-class publication failure');
        }
      },
      remove(name) {
        classes.delete(name);
      },
      contains(name) {
        return classes.has(name);
      },
    },
    clientWidth: 1024,
    clientHeight: 768,
    width: 1024,
    height: 768,
    getContext: null,
  };
  return canvas;
}

function createEnvironment(options = {}) {
  const previousGlobals = new Map();
  const setGlobal = (key, value) => {
    if (!previousGlobals.has(key)) {
      previousGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    }
    globalThis[key] = value;
  };

  const scheduler = createScheduler();
  const glState = {
    parallel: options.parallel !== false,
    deferCompletions: false,
    failShaderCompile: false,
    failProgramLink: false,
    failParticleLink: false,
    failEngineLink: false,
    failBindVao: false,
    failBindVaoUsed: false,
    failLiveClass: false,
    throwOnDelete: { shader: false, program: false, vao: false, texture: false, query: false },
    timerQueryExt: false,
    queryResultAvailable: false,
    queryResultNs: 1_000_000,
    activeQuery: null,
    queryCount: 0,
    onCreateShader: null,
    contextCalls: 0,
    shaderCount: 0,
    programCount: 0,
    linkCount: 0,
    shaders: [],
    programs: [],
    vaos: [],
    textures: [],
    queries: [],
    uniform1iCalls: [],
    uniform2fCalls: [],
  };
  const gl = createMockGL(glState);
  const canvas = createMockCanvas(glState);
  let contextAvailable = options.webgl2Available !== false;
  canvas.getContext = (type) => {
    if (type !== 'webgl2') return null;
    glState.contextCalls += 1;
    return contextAvailable ? gl : null;
  };

  const region = createElement({ left: 100, top: 100, width: 400, height: 300 });
  region.matches = (selector) => selector === '[data-fx-region="hero"]';

  const body = createElement({ left: 0, top: 0, width: 1024, height: 768 });
  const documentElement = createElement({ left: 0, top: 0, width: 1024, height: 768 });
  const documentEvents = createListenerStore();
  const elements = {
    canvas: options.canvasPresent === false ? null : canvas,
  };
  const document = {
    hidden: false,
    body,
    documentElement,
    addEventListener: documentEvents.addEventListener,
    removeEventListener: documentEvents.removeEventListener,
    listenerCount: documentEvents.listenerCount,
    listenerSnapshot: documentEvents.snapshot,
    getElementById(id) {
      return id === 'fx' ? elements.canvas : null;
    },
    querySelector(selector) {
      if (selector === '[data-fx-region="hero"]') return region;
      return null;
    },
  };

  const windowEvents = createListenerStore();
  const windowObject = {
    location: { search: options.search ?? '?fx=high' },
    innerWidth: 1024,
    innerHeight: 768,
    devicePixelRatio: 1,
    addEventListener: windowEvents.addEventListener,
    removeEventListener: windowEvents.removeEventListener,
    listenerCount: windowEvents.listenerCount,
    listenerSnapshot: windowEvents.snapshot,
    matchMedia(query) {
      const matches = query.includes('prefers-reduced-motion')
        ? Boolean(options.reducedMotion)
        : false;
      return {
        matches,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
      };
    },
    setTimeout() {
      return 0;
    },
    clearTimeout() {},
  };

  let originalConsoleError = null;
  const consoleErrors = [];
  if (options.captureConsoleError) {
    originalConsoleError = console.error;
    console.error = (...args) => {
      consoleErrors.push(args.map(String).join(' '));
    };
  }

  setGlobal('window', windowObject);
  setGlobal('document', document);
  setGlobal('requestAnimationFrame', scheduler.requestAnimationFrame);
  setGlobal('cancelAnimationFrame', scheduler.cancelAnimationFrame);
  setGlobal('IntersectionObserver', undefined);
  setGlobal('MutationObserver', undefined);

  const renderer = createRenderer();

  return {
    renderer,
    scheduler,
    gl,
    glState,
    canvas,
    elements,
    region,
    document,
    window: windowObject,
    consoleErrors,
    setWebgl2Available(value) {
      contextAvailable = value;
    },
    cleanup() {
      scheduler.reset();
      if (originalConsoleError) console.error = originalConsoleError;
      for (const [key, descriptor] of [...previousGlobals.entries()].reverse()) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    },
  };
}

async function withEnvironment(options, fn) {
  const env = createEnvironment(options);
  try {
    return await fn(env);
  } finally {
    env.cleanup();
  }
}

const drain = () => new Promise((resolve) => setImmediate(resolve));

async function settlePromise(promise, env, maxFrames = 40) {
  let settled = false;
  let value;
  let error;
  promise.then(
    (result) => {
      settled = true;
      value = result;
    },
    (reason) => {
      settled = true;
      error = reason;
    },
  );

  await drain();
  for (let i = 0; !settled && i < maxFrames; i += 1) {
    if (env.scheduler.pendingCount() === 0) break;
    env.scheduler.step();
    await drain();
  }
  if (!settled) {
    throw new Error('initialization promise did not settle');
  }
  if (error) throw error;
  return value;
}

async function waitFor(condition, env, label = 'condition', maxFrames = 40) {
  await drain();
  for (let i = 0; i < maxFrames; i += 1) {
    if (condition()) return;
    if (env.scheduler.pendingCount() === 0) {
      await drain();
      if (condition()) return;
      break;
    }
    env.scheduler.step();
    await drain();
  }
  if (!condition()) {
    throw new Error(`timed out waiting for ${label}`);
  }
}

function trackUnhandledRejections() {
  const unhandled = [];
  const handler = (reason) => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', handler);
  return {
    unhandled,
    async stop() {
      await drain();
      await drain();
      process.removeListener('unhandledRejection', handler);
    },
  };
}

function dispatchContextEvent(canvas, type) {
  let prevented = false;
  canvas.dispatch(type, {
    preventDefault() {
      prevented = true;
    },
  });
  return prevented;
}

function collectTierEvents(renderer) {
  const events = [];
  renderer.on('tierchange', (event) => events.push(event));
  return events;
}

function stepFrames(env, count) {
  for (let i = 0; i < count; i += 1) env.scheduler.step();
}

// ---------------------------------------------------------------------------
// D1: parallel compilation, teardown, direct re-entry, generation ownership
// ---------------------------------------------------------------------------

test('initial parallel compilation starts both branches, polls via RAF, and publishes ready', async () => {
  await withEnvironment({}, async (env) => {
    const events = collectTierEvents(env.renderer);
    const initPromise = env.renderer.initialize(env.canvas);

    // Both branch heads are submitted before any completion is awaited.
    assert.equal(env.glState.shaderCount, 2);
    assert.equal(env.glState.programCount, 1);
    assert.equal(env.scheduler.pendingCount(), 2, 'engine and particle compile pollers must be scheduled');
    assert.equal(env.renderer.getShaderCompileMode(), 'parallel');

    const result = await settlePromise(initPromise, env);
    assert.deepEqual(result, {
      ok: true,
      tier: 'tier3',
      reason: 'init',
      shaderCompileMode: 'parallel',
    });
    assert.equal(env.glState.shaderCount, 4);
    assert.equal(env.glState.programCount, 2);
    assert.equal(env.glState.linkCount, 2);
    assert.equal(env.document.body.dataset.fx, 'webgl');
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), true);
    assert.equal(env.scheduler.pendingCount(), 1, 'only the render loop remains');
    assert.deepEqual(events, [{ tier: 'tier3', reason: 'init' }]);

    // One render frame runs without spawning a second loop.
    env.scheduler.step();
    await drain();
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('blocking fallback compiles without the extension and remains restorable', async () => {
  await withEnvironment({ parallel: false }, async (env) => {
    const events = collectTierEvents(env.renderer);
    const result = await settlePromise(env.renderer.initialize(env.canvas), env);

    assert.deepEqual(result, {
      ok: true,
      tier: 'tier3',
      reason: 'init',
      shaderCompileMode: 'blocking',
    });
    assert.equal(env.renderer.getShaderCompileMode(), 'blocking');
    assert.equal(env.glState.shaderCount, 4);
    assert.equal(env.glState.programCount, 2);
    assert.equal(env.glState.linkCount, 2);
    assert.equal(env.document.body.dataset.fx, 'webgl');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), true);

    assert.equal(dispatchContextEvent(env.canvas, 'webglcontextlost'), true);
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);

    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'blocking context restoration',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.scheduler.pendingCount(), 1);
    assert.equal(env.glState.shaderCount, 8);
    assert.ok(events.some((event) => event.reason === 'restored'));
  });
});

test('teardown cancels pending parallel compilation and settles the boot promise', async () => {
  await withEnvironment({}, async (env) => {
    const unhandled = trackUnhandledRejections();
    try {
      env.glState.deferCompletions = true;
      const initPromise = env.renderer.initialize(env.canvas);
      assert.equal(env.glState.shaderCount, 2);
      assert.equal(env.scheduler.pendingCount(), 2);

      env.scheduler.step();
      await drain();
      assert.equal(env.scheduler.pendingCount(), 2, 'unready compiles keep polling');

      env.renderer.dispose();
      assert.equal(env.scheduler.pendingCount(), 1, 'teardown must cancel the engine compile poller');
      assert.equal(env.document.body.dataset.fxReason, 'disposed');
      assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);

      const result = await settlePromise(initPromise, env, 1);
      assert.equal(result.reason, 'stale-initialization');
      assert.equal(env.scheduler.pendingCount(), 0);
      await unhandled.stop();
      assert.equal(unhandled.unhandled.length, 0);
    } catch (error) {
      await unhandled.stop();
      throw error;
    }
  });
});

test('context restoration directly re-enters bootBackend with a fresh poller and settles ready', async () => {
  await withEnvironment({}, async (env) => {
    const events = collectTierEvents(env.renderer);
    await settlePromise(env.renderer.initialize(env.canvas), env);
    const windowListenersBefore = env.window.listenerSnapshot();
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);
    assert.equal(env.scheduler.pendingCount(), 1);

    assert.equal(dispatchContextEvent(env.canvas, 'webglcontextlost'), true);
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'context-lost');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.scheduler.pendingCount(), 0);
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);

    const shadersBeforeRestore = env.glState.shaderCount;
    const programsBeforeRestore = env.glState.programCount;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');

    // Direct re-entry must immediately establish an uncancelled generation.
    assert.equal(env.glState.contextCalls, 2);
    assert.equal(env.glState.shaderCount, shadersBeforeRestore + 2);
    assert.equal(env.glState.programCount, programsBeforeRestore + 1);
    assert.equal(env.scheduler.pendingCount(), 2, 'restoration must schedule fresh engine and particle compile pollers');

    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'restored WebGL readiness',
    );

    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.glState.shaderCount, shadersBeforeRestore + 4);
    assert.equal(env.glState.programCount, programsBeforeRestore + 2);
    assert.equal(env.scheduler.pendingCount(), 1, 'one render loop after restoration');
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);
    assert.deepEqual(env.window.listenerSnapshot(), windowListenersBefore);
    assert.ok(events.some((event) => event.reason === 'restored'));
  });
});

test('failed initialization followed by setQuality directly re-enters bootBackend and recovers', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    const unhandled = trackUnhandledRejections();
    try {
      const events = collectTierEvents(env.renderer);
      env.glState.failShaderCompile = true;
      const failed = await settlePromise(env.renderer.initialize(env.canvas), env);
      assert.deepEqual(failed, {
        ok: true,
        tier: 'tier0',
        reason: 'shader-error',
      });
      assert.equal(env.renderer.getShaderCompileMode(), 'parallel');
      assert.equal(env.document.body.dataset.fx, 'css');
      assert.equal(env.document.body.dataset.fxReason, 'shader-error');
      assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
      assert.equal(env.scheduler.pendingCount(), 0);
      assert.ok(env.consoleErrors.some((line) => line.includes('fx backend init failed')));

      const contextCallsBefore = env.glState.contextCalls;
      const shadersBefore = env.glState.shaderCount;
      env.glState.failShaderCompile = false;
      env.renderer.setQuality('tier3');

      // The direct bootBackend('quality') entry must not inherit cancellation.
      assert.equal(env.glState.contextCalls, contextCallsBefore + 1);
      assert.equal(env.glState.shaderCount, shadersBefore + 2);
      assert.equal(env.scheduler.pendingCount(), 2, 'quality recovery must schedule fresh compile pollers');

      await waitFor(
        () =>
          env.document.body.dataset.fx === 'webgl' &&
          env.canvas.classList.contains('fx-canvas--live'),
        env,
        'quality recovery after shader failure',
      );
      assert.equal(env.document.body.dataset.fxReason, 'tier3');
      assert.equal(env.scheduler.pendingCount(), 1);
      assert.ok(events.some((event) => event.tier === 'tier3' && event.reason === 'quality'));
      await unhandled.stop();
      assert.equal(unhandled.unhandled.length, 0);
    } catch (error) {
      await unhandled.stop();
      throw error;
    }
  });
});

test('context restoration failure is truthful and direct quality retry recovers', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    await settlePromise(env.renderer.initialize(env.canvas), env);
    dispatchContextEvent(env.canvas, 'webglcontextlost');
    env.glState.failShaderCompile = true;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');

    await waitFor(
      () =>
        env.document.body.dataset.fx === 'css' &&
        env.document.body.dataset.fxReason === 'shader-error' &&
        env.scheduler.pendingCount() === 0,
      env,
      'failed restoration lifecycle',
    );
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.glState.contextCalls, 2);

    env.glState.failShaderCompile = false;
    env.renderer.setQuality('tier3');
    assert.equal(env.scheduler.pendingCount(), 2, 'retry must start fresh compile pollers');

    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'recovery after failed restoration',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.scheduler.pendingCount(), 1);
    assert.equal(env.glState.contextCalls, 3);
  });
});

test('explicit tier-0 stop followed by setQuality recovers through a fresh generation', async () => {
  await withEnvironment({}, async (env) => {
    const events = collectTierEvents(env.renderer);
    await settlePromise(env.renderer.initialize(env.canvas), env);

    env.renderer.setQuality('tier0');
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'fx-off');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.scheduler.pendingCount(), 0);

    const contextCallsBefore = env.glState.contextCalls;
    env.renderer.setQuality('tier2');
    assert.equal(env.glState.contextCalls, contextCallsBefore + 1);
    assert.equal(env.scheduler.pendingCount(), 2);

    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'quality recovery after tier-0 stop',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier2');
    assert.equal(env.scheduler.pendingCount(), 1);
    assert.ok(events.some((event) => event.tier === 'tier2' && event.reason === 'quality'));
  });
});

test('tier-0 stop releases context listeners and a replacement canvas is hooked on the next boot', async () => {
  await withEnvironment({}, async (env) => {
    await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);

    env.renderer.setQuality('tier0');
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 0, 'an explicit stop must release context listeners');
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 0);

    // Context events on the stopped canvas must not revive or overwrite the
    // explicit tier-0 stop now that the engine no longer owns listeners there.
    dispatchContextEvent(env.canvas, 'webglcontextlost');
    assert.equal(env.document.body.dataset.fxReason, 'fx-off');
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.document.body.dataset.fxReason, 'fx-off');
    assert.equal(env.glState.contextCalls, 1);

    env.renderer.setQuality('auto');
    const replacement = createMockCanvas(env.glState);
    replacement.getContext = (type) => {
      if (type !== 'webgl2') return null;
      env.glState.contextCalls += 1;
      return env.gl;
    };
    env.elements.canvas = replacement;
    const boot = env.renderer.initialize(replacement);
    assert.equal(env.glState.contextCalls, 2);
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 0);
    await waitFor(
      () =>
        replacement.classList.contains('fx-canvas--live') &&
        env.document.body.dataset.fx === 'webgl',
      env,
      'replacement canvas boot after tier-0 stop',
    );
    const result = await boot;
    assert.equal(result.reason, 'init');
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(replacement.listenerCount('webglcontextlost'), 1);
    assert.equal(replacement.listenerCount('webglcontextrestored'), 1);

    dispatchContextEvent(replacement, 'webglcontextlost');
    assert.equal(env.document.body.dataset.fxReason, 'context-lost');
    dispatchContextEvent(replacement, 'webglcontextrestored');
    await waitFor(
      () =>
        replacement.classList.contains('fx-canvas--live') &&
        env.document.body.dataset.fx === 'webgl',
      env,
      'restoration on replacement canvas',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(replacement.listenerCount('webglcontextlost'), 1);
    assert.equal(replacement.listenerCount('webglcontextrestored'), 1);
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('stale restored generation rejection cannot tear down or publish over a superseding generation', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    await settlePromise(env.renderer.initialize(env.canvas), env);
    dispatchContextEvent(env.canvas, 'webglcontextlost');

    // First restoration starts compiling and stays deferred, so its queued
    // particle and engine work is still pending when a second restoration
    // event supersedes that generation.
    env.glState.deferCompletions = true;
    const shadersBeforeFirstRestore = env.glState.shaderCount;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.glState.shaderCount, shadersBeforeFirstRestore + 2);
    assert.equal(env.scheduler.pendingCount(), 2);

    env.glState.deferCompletions = false;
    const shadersBeforeSecondRestore = env.glState.shaderCount;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.glState.shaderCount, shadersBeforeSecondRestore + 2);
    assert.equal(env.scheduler.pendingCount(), 3, 'stale particle poller plus the new generation pollers');

    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'new generation readiness after stale rejection',
    );

    assert.equal(env.document.body.dataset.fx, 'webgl');
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), true);
    assert.equal(env.glState.contextCalls, 3);
    assert.equal(env.scheduler.pendingCount(), 1, 'only the new render loop remains');
    assert.equal(env.consoleErrors.length, 0, 'stale attempt must not log a failure or teardown');
  });
});

test('context loss during a restored initialization invalidates it and the next restore recovers', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    await settlePromise(env.renderer.initialize(env.canvas), env);
    dispatchContextEvent(env.canvas, 'webglcontextlost');

    env.glState.deferCompletions = true;
    const shadersBeforeRestore = env.glState.shaderCount;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.glState.shaderCount, shadersBeforeRestore + 2);
    assert.equal(env.scheduler.pendingCount(), 2);

    // The restored boot is still initializing when the context is lost again.
    dispatchContextEvent(env.canvas, 'webglcontextlost');
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'context-lost');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.scheduler.pendingCount(), 1, 'engine poller cancelled; stale particle poller drains next frame');

    env.glState.deferCompletions = false;
    const shadersBeforeSecondRestore = env.glState.shaderCount;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.glState.shaderCount, shadersBeforeSecondRestore + 2);
    assert.equal(env.scheduler.pendingCount(), 3, 'stale particle poller plus the new generation pollers');

    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'recovery after context loss during restoration',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.glState.contextCalls, 3);
    assert.equal(env.scheduler.pendingCount(), 1);
    assert.equal(env.consoleErrors.length, 0, 'invalidated restored attempt must not log shader-error');
  });
});

test('teardown during a restored generation cancels its fresh work with no pending loop', async () => {
  await withEnvironment({}, async (env) => {
    const unhandled = trackUnhandledRejections();
    try {
      await settlePromise(env.renderer.initialize(env.canvas), env);
      dispatchContextEvent(env.canvas, 'webglcontextlost');
      env.glState.deferCompletions = true;
      const shadersBeforeRestore = env.glState.shaderCount;
      dispatchContextEvent(env.canvas, 'webglcontextrestored');
      assert.equal(env.glState.shaderCount, shadersBeforeRestore + 2);
      assert.equal(env.scheduler.pendingCount(), 2);

      env.renderer.dispose();
      assert.equal(env.scheduler.pendingCount(), 1, 'engine poller is cancelled; stale particle poller drains on the next frame');
      env.scheduler.step();
      await drain();
      assert.equal(env.scheduler.pendingCount(), 0);
      assert.equal(env.document.body.dataset.fx, 'css');
      assert.equal(env.document.body.dataset.fxReason, 'disposed');
      assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
      assert.equal(env.canvas.listenerCount('webglcontextlost'), 0);
      assert.equal(env.canvas.listenerCount('webglcontextrestored'), 0);

      await unhandled.stop();
      assert.equal(unhandled.unhandled.length, 0);
    } catch (error) {
      await unhandled.stop();
      throw error;
    }
  });
});

test('no unhandled rejections occur across failed initialization, cancellation, and retry', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    const unhandled = trackUnhandledRejections();
    try {
      env.glState.failShaderCompile = true;
      const failed = await settlePromise(env.renderer.initialize(env.canvas), env);
      assert.equal(failed.reason, 'shader-error');

      env.glState.failShaderCompile = false;
      env.renderer.setQuality('tier3');
      await waitFor(
        () =>
          env.document.body.dataset.fx === 'webgl' &&
          env.canvas.classList.contains('fx-canvas--live'),
        env,
        'recovery before cancellation check',
      );

      dispatchContextEvent(env.canvas, 'webglcontextlost');
      env.glState.deferCompletions = true;
      dispatchContextEvent(env.canvas, 'webglcontextrestored');
      await drain();
      env.renderer.dispose();
      await drain();
      await drain();

      await unhandled.stop();
      assert.equal(unhandled.unhandled.length, 0);
    } catch (error) {
      await unhandled.stop();
      throw error;
    }
  });
});

// ---------------------------------------------------------------------------
// D2: truthful terminal lifecycle states for early fallback returns
// ---------------------------------------------------------------------------

test('fx-off fallback leaves lifecycle terminal, starts no loops, and never reports WebGL readiness', async () => {
  await withEnvironment({ search: '?fx=off' }, async (env) => {
    const first = await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.deepEqual(first, { ok: true, tier: 'tier0', reason: 'fx-off' });
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'fx-off');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.glState.contextCalls, 0);
    assert.equal(env.scheduler.pendingCount(), 0);

    // A terminal non-initializing state allows a fresh attempt instead of dedup.
    const second = await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.deepEqual(second, { ok: true, tier: 'tier0', reason: 'fx-off' });
    assert.equal(env.glState.contextCalls, 0);
    assert.equal(env.scheduler.pendingCount(), 0);
  });
});

test('fx-off fallback recovers through setQuality with fresh compile pollers', async () => {
  await withEnvironment({ search: '?fx=off' }, async (env) => {
    const events = collectTierEvents(env.renderer);
    const first = await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.deepEqual(first, { ok: true, tier: 'tier0', reason: 'fx-off' });
    assert.equal(env.scheduler.pendingCount(), 0);

    env.renderer.setQuality('tier3');
    assert.equal(env.glState.contextCalls, 1);
    assert.equal(env.scheduler.pendingCount(), 2, 'recovery must start fresh compile pollers');

    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'recovery from intentional fx-off',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.scheduler.pendingCount(), 1);
    assert.ok(events.some((event) => event.tier === 'tier3' && event.reason === 'quality'));
  });
});

test('no-canvas fallback leaves lifecycle terminal, publishes no readiness, and allows retry', async () => {
  await withEnvironment({ canvasPresent: false }, async (env) => {
    const first = await settlePromise(env.renderer.initialize(null), env);
    assert.deepEqual(first, { ok: true, tier: 'tier0', reason: 'no-canvas' });
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'no-canvas');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.glState.contextCalls, 0);
    assert.equal(env.scheduler.pendingCount(), 0);

    const second = await settlePromise(env.renderer.initialize(null), env);
    assert.deepEqual(second, { ok: true, tier: 'tier0', reason: 'no-canvas' });
    assert.equal(env.glState.contextCalls, 0);
    assert.equal(env.scheduler.pendingCount(), 0);

    const recovered = await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.equal(recovered.reason, 'init');
    assert.equal(recovered.tier, 'tier3');
    assert.equal(env.glState.contextCalls, 1);
    assert.equal(env.document.body.dataset.fx, 'webgl');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), true);
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('webgl2-unavailable fallback leaves lifecycle terminal and recovers without duplicate loops', async () => {
  await withEnvironment({ webgl2Available: false }, async (env) => {
    const events = collectTierEvents(env.renderer);
    const first = await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.deepEqual(first, { ok: true, tier: 'tier0', reason: 'webgl2-unavailable' });
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'webgl2-unavailable');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.glState.contextCalls, 1);
    assert.equal(env.scheduler.pendingCount(), 0);

    const second = await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.deepEqual(second, { ok: true, tier: 'tier0', reason: 'webgl2-unavailable' });
    assert.equal(env.glState.contextCalls, 2);
    assert.equal(env.scheduler.pendingCount(), 0);

    env.setWebgl2Available(true);
    env.renderer.setQuality('tier3');
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'recovery from webgl2-unavailable',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.glState.contextCalls, 3);
    assert.equal(env.scheduler.pendingCount(), 1);
    assert.ok(events.some((event) => event.tier === 'tier3' && event.reason === 'quality'));

    // A ready renderer dedups initialize and does not create another context/loop.
    const before = env.glState.contextCalls;
    const dedup = await env.renderer.initialize(env.canvas);
    assert.equal(dedup.reason, 'already-initialized');
    assert.equal(env.glState.contextCalls, before);
    assert.equal(env.scheduler.pendingCount(), 1);

    env.renderer.setQuality('tier3');
    assert.equal(env.scheduler.pendingCount(), 1, 'repeated quality request must not create a loop');
  });
});

test('all three fallback outcomes never report WebGL readiness or leave RAF work', async () => {
  const cases = [
    { options: { search: '?fx=off' }, reason: 'fx-off', resultTier: 'tier0' },
    { options: { canvasPresent: false }, reason: 'no-canvas', resultTier: 'tier0' },
    { options: { webgl2Available: false }, reason: 'webgl2-unavailable', resultTier: 'tier0' },
  ];

  for (const entry of cases) {
    await withEnvironment(entry.options, async (env) => {
      const arg = entry.reason === 'no-canvas' ? null : env.canvas;
      const result = await settlePromise(env.renderer.initialize(arg), env);
      assert.deepEqual(result, { ok: true, tier: entry.resultTier, reason: entry.reason });
      assert.equal(env.document.body.dataset.fx, 'css');
      assert.equal(env.document.body.dataset.fxReason, entry.reason);
      assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
      assert.equal(env.scheduler.pendingCount(), 0, `${entry.reason} must leave no RAF work`);
      const second = await settlePromise(env.renderer.initialize(arg), env);
      assert.equal(second.reason, entry.reason, `${entry.reason} must retry, not dedup as ready`);
      assert.equal(env.scheduler.pendingCount(), 0);
    });
  }
});

test('reduced-motion behavior remains intact and does not create a WebGL context or loop', async () => {
  await withEnvironment({ reducedMotion: true }, async (env) => {
    const first = await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.deepEqual(first, { ok: true, tier: 'tier0', reason: 'reduced-motion' });
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'reduced-motion');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.glState.contextCalls, 0);
    assert.equal(env.scheduler.pendingCount(), 0);

    const second = await env.renderer.initialize(env.canvas);
    assert.equal(second.reason, 'already-initialized');
    assert.equal(env.glState.contextCalls, 0);
    assert.equal(env.scheduler.pendingCount(), 0);
  });
});

// ---------------------------------------------------------------------------
// Phase 2B.9G Finding 1: restoration-only context loss and explicit recovery
// ---------------------------------------------------------------------------

test('context loss makes non-auto quality requests inert until restoration and restores the latest selection', async () => {
  await withEnvironment({}, async (env) => {
    const events = collectTierEvents(env.renderer);
    await settlePromise(env.renderer.initialize(env.canvas), env);
    dispatchContextEvent(env.canvas, 'webglcontextlost');

    const afterLoss = {
      contextCalls: env.glState.contextCalls,
      shaderCount: env.glState.shaderCount,
      programCount: env.glState.programCount,
      linkCount: env.glState.linkCount,
      pending: env.scheduler.pendingCount(),
      events: events.length,
    };
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'context-lost');
    assert.equal(env.scheduler.pendingCount(), 0);

    assert.doesNotThrow(() => env.renderer.setQuality('tier1'));
    assert.doesNotThrow(() => env.renderer.setQuality('tier2'));
    assert.equal(env.glState.contextCalls, afterLoss.contextCalls, 'quality requests while lost must not acquire a context');
    assert.equal(env.glState.shaderCount, afterLoss.shaderCount, 'quality requests while lost must not submit shaders');
    assert.equal(env.glState.programCount, afterLoss.programCount, 'quality requests while lost must not create programs');
    assert.equal(env.glState.linkCount, afterLoss.linkCount, 'quality requests while lost must not link programs');
    assert.equal(env.scheduler.pendingCount(), 0, 'quality requests while lost must not schedule compile or particle RAFs');
    assert.equal(events.length, afterLoss.events, 'quality requests while lost must not emit recovery tier events');
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'context-lost', 'context-lost fallback reason must not be overwritten');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);

    const whileLost = await env.renderer.initialize(env.canvas);
    assert.deepEqual(whileLost, { ok: true, tier: 'tier0', reason: 'context-lost' });
    assert.equal(env.glState.contextCalls, afterLoss.contextCalls);
    assert.equal(env.scheduler.pendingCount(), 0);

    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.glState.contextCalls, afterLoss.contextCalls + 1);
    assert.equal(env.scheduler.pendingCount(), 2);
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'restoration with latest quality selection',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier2');
    assert.deepEqual(events.at(-1), { tier: 'tier2', reason: 'restored' });
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('tier0 selected while context is lost still waits for restoration and recovers explicitly', async () => {
  await withEnvironment({}, async (env) => {
    const events = collectTierEvents(env.renderer);
    await settlePromise(env.renderer.initialize(env.canvas), env);
    dispatchContextEvent(env.canvas, 'webglcontextlost');

    const contextCallsAfterLoss = env.glState.contextCalls;
    env.renderer.setQuality('tier0');
    assert.equal(env.glState.contextCalls, contextCallsAfterLoss);
    assert.equal(env.scheduler.pendingCount(), 0);
    assert.equal(env.document.body.dataset.fxReason, 'context-lost');
    assert.equal(events.some((event) => event.reason === 'fx-off'), false);

    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.glState.contextCalls, contextCallsAfterLoss, 'restoration respects the stored tier-0 stop');
    assert.equal(env.scheduler.pendingCount(), 0);
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'fx-off');

    env.renderer.setQuality('tier3');
    assert.equal(env.glState.contextCalls, contextCallsAfterLoss + 1);
    assert.equal(env.scheduler.pendingCount(), 2);
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'explicit recovery after stored tier-0 stop',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.deepEqual(events.at(-1), { tier: 'tier3', reason: 'quality' });
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

// ---------------------------------------------------------------------------
// Phase 2B.9G Finding 2: deterministic quality changes during initializing
// ---------------------------------------------------------------------------

test('quality changes during a deferred initialization apply the latest selection once without extra work', async () => {
  await withEnvironment({}, async (env) => {
    const events = collectTierEvents(env.renderer);
    env.glState.deferCompletions = true;
    const initPromise = env.renderer.initialize(env.canvas);

    assert.equal(env.glState.contextCalls, 1);
    assert.equal(env.glState.shaderCount, 2);
    assert.equal(env.glState.programCount, 1);
    assert.equal(env.scheduler.pendingCount(), 2);
    assert.equal(env.glState.uniform1iCalls.length, 0, 'no tier caps may be applied before readiness');
    assert.equal(env.glState.uniform2fCalls.length, 0, 'no resolution or pointer uniforms may be applied before readiness');
    assert.notEqual(env.document.body.dataset.fx, 'webgl');

    assert.doesNotThrow(() => env.renderer.setQuality('tier2'));
    assert.doesNotThrow(() => env.renderer.setQuality('tier1'));
    assert.equal(env.glState.contextCalls, 1, 'quality changes during initialization must not acquire another context');
    assert.equal(env.glState.shaderCount, 2, 'quality changes during initialization must not submit extra shaders');
    assert.equal(env.glState.programCount, 1, 'quality changes during initialization must not create extra programs');
    assert.equal(env.scheduler.pendingCount(), 2, 'quality changes during initialization must not schedule extra RAF work');
    assert.equal(env.glState.uniform1iCalls.length, 0, 'quality changes during initialization must not partially mutate tier uniforms');
    assert.equal(events.length, 0, 'no tier event may publish before readiness');
    assert.equal(env.document.body.dataset.fx, undefined, 'DOM readiness must wait for boot completion');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);

    env.glState.deferCompletions = false;
    const result = await settlePromise(initPromise, env);
    assert.deepEqual(result, {
      ok: true,
      tier: 'tier1',
      reason: 'init',
      shaderCompileMode: 'parallel',
    });
    assert.equal(env.glState.contextCalls, 1);
    assert.equal(env.glState.shaderCount, 4);
    assert.equal(env.glState.programCount, 2);
    assert.equal(env.glState.uniform1iCalls.filter((call) => call.name === 'uOctaves').length, 1, 'tier caps apply exactly once on success');
    assert.equal(env.document.body.dataset.fxReason, 'tier1');
    assert.deepEqual(events, [{ tier: 'tier1', reason: 'init' }]);
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('auto selected during initialization resolves on readiness instead of keeping an older explicit tier', async () => {
  await withEnvironment({}, async (env) => {
    env.renderer.setQuality('tier1');
    env.glState.deferCompletions = true;
    const initPromise = env.renderer.initialize(env.canvas);
    assert.equal(env.glState.contextCalls, 1);

    assert.doesNotThrow(() => env.renderer.setQuality('tier2'));
    assert.doesNotThrow(() => env.renderer.setQuality('auto'));
    assert.equal(env.glState.contextCalls, 1);
    assert.equal(env.glState.shaderCount, 2);
    assert.equal(env.scheduler.pendingCount(), 2);

    env.glState.deferCompletions = false;
    const result = await settlePromise(initPromise, env);
    assert.equal(result.tier, 'tier3', 'auto resolution must honor the latest selection on readiness');
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('teardown during initialization discards pending quality and later boots resolve the latest selection', async () => {
  await withEnvironment({}, async (env) => {
    env.glState.deferCompletions = true;
    const staleBoot = env.renderer.initialize(env.canvas);
    env.renderer.setQuality('tier1');
    assert.doesNotThrow(() => env.renderer.setQuality('tier0'));
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'fx-off');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);

    const stale = await settlePromise(staleBoot, env);
    assert.equal(stale.reason, 'stale-initialization');
    assert.equal(env.scheduler.pendingCount(), 0);
    assert.equal(env.document.body.dataset.fxReason, 'fx-off');

    env.glState.deferCompletions = false;
    env.renderer.setQuality('tier2');
    assert.equal(env.glState.contextCalls, 2);
    assert.equal(env.scheduler.pendingCount(), 2);
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'fresh explicit recovery after cancelled pending quality',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier2');
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('teardown during initialization does not leak pending quality into the next boot', async () => {
  await withEnvironment({}, async (env) => {
    env.glState.deferCompletions = true;
    const staleBoot = env.renderer.initialize(env.canvas);
    env.renderer.setQuality('tier1');
    env.renderer.dispose();
    const stale = await settlePromise(staleBoot, env);
    assert.equal(stale.reason, 'stale-initialization');
    assert.equal(env.document.body.dataset.fxReason, 'disposed');
    assert.equal(env.scheduler.pendingCount(), 0);

    env.renderer.setQuality('tier2');
    assert.equal(env.glState.contextCalls, 1, 'a disposed renderer must not boot from setQuality');
    assert.equal(env.scheduler.pendingCount(), 0);

    env.glState.deferCompletions = false;
    const retryPromise = env.renderer.initialize(env.canvas);
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'boot after dispose with latest selection',
    );
    const retry = await retryPromise;
    assert.equal(retry.reason, 'init');
    assert.equal(retry.tier, 'tier2');
    assert.equal(env.document.body.dataset.fxReason, 'tier2');
    assert.equal(env.glState.contextCalls, 2);
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('context loss during a restoration initialization discards pending quality and the next restore resolves the latest auto selection', async () => {
  await withEnvironment({}, async (env) => {
    const events = collectTierEvents(env.renderer);
    await settlePromise(env.renderer.initialize(env.canvas), env);
    dispatchContextEvent(env.canvas, 'webglcontextlost');

    env.glState.deferCompletions = true;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.glState.contextCalls, 2);
    env.renderer.setQuality('tier1');
    dispatchContextEvent(env.canvas, 'webglcontextlost');
    await drain();
    env.scheduler.step();
    await drain();
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'context-lost');
    assert.equal(env.scheduler.pendingCount(), 0);

    env.renderer.setQuality('auto');
    assert.equal(env.glState.contextCalls, 2);
    assert.equal(env.scheduler.pendingCount(), 0);
    assert.equal(env.document.body.dataset.fxReason, 'context-lost');

    env.glState.deferCompletions = false;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'restoration with latest auto selection',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.deepEqual(events.at(-1), { tier: 'tier3', reason: 'restored' });
    assert.equal(env.glState.contextCalls, 3);
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('auto selected during initialization that resolves to tier-0 releases local resources and stays explicitly recoverable', async () => {
  await withEnvironment({ search: '?fx=off' }, async (env) => {
    env.renderer.setQuality('tier2');
    env.glState.deferCompletions = true;
    const boot = env.renderer.initialize(env.canvas);
    assert.equal(env.glState.contextCalls, 1);
    assert.equal(env.glState.shaderCount, 2);
    assert.equal(env.glState.programCount, 1);
    assert.equal(env.scheduler.pendingCount(), 2);

    assert.doesNotThrow(() => env.renderer.setQuality('auto'));
    assert.equal(env.glState.contextCalls, 1);
    assert.equal(env.glState.shaderCount, 2);
    assert.equal(env.scheduler.pendingCount(), 2);

    env.glState.deferCompletions = false;
    const result = await settlePromise(boot, env);
    assert.deepEqual(result, { ok: true, tier: 'tier0', reason: 'fx-off' });
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'fx-off');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.scheduler.pendingCount(), 0);
    assert.equal(env.glState.shaders.length, 4);
    assert.ok(env.glState.shaders.every((shader) => shader.deleteCalls === 1));
    assert.equal(env.glState.programs.length, 2);
    assert.ok(env.glState.programs.every((program) => program.deleteCalls === 1));
    assert.equal(env.glState.vaos.length, 1);
    assert.ok(env.glState.vaos.every((vao) => vao.deleteCalls === 1));

    env.renderer.setQuality('tier3');
    assert.equal(env.glState.contextCalls, 2);
    assert.equal(env.scheduler.pendingCount(), 2);
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'explicit recovery after pending auto resolved to tier-0',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

// ---------------------------------------------------------------------------
// Phase 2B.9G Finding 3: centralized lifecycle entry and truthful readiness
// ---------------------------------------------------------------------------

test('concurrent initialize() during fresh initialization deduplicates without extra generation or GPU work', async () => {
  await withEnvironment({}, async (env) => {
    const events = collectTierEvents(env.renderer);
    env.glState.deferCompletions = true;
    const boot = env.renderer.initialize(env.canvas);
    const second = await env.renderer.initialize(env.canvas);
    const third = await env.renderer.initialize(env.canvas);
    assert.equal(second.reason, 'already-initialized');
    assert.equal(third.reason, 'already-initialized');
    assert.equal(env.glState.contextCalls, 1);
    assert.equal(env.glState.shaderCount, 2);
    assert.equal(env.glState.programCount, 1);
    assert.equal(env.scheduler.pendingCount(), 2);
    assert.notEqual(env.document.body.dataset.fx, 'webgl');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);

    env.glState.deferCompletions = false;
    const result = await settlePromise(boot, env);
    assert.equal(result.reason, 'init');
    assert.equal(result.tier, 'tier3');
    assert.equal(env.glState.contextCalls, 1);
    assert.equal(env.glState.shaderCount, 4);
    assert.equal(env.glState.programCount, 2);
    assert.equal(env.document.body.dataset.fx, 'webgl');
    assert.deepEqual(events, [{ tier: 'tier3', reason: 'init' }]);
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('concurrent initialize() during context restoration deduplicates without extra generation or GPU work', async () => {
  await withEnvironment({}, async (env) => {
    const events = collectTierEvents(env.renderer);
    await settlePromise(env.renderer.initialize(env.canvas), env);
    dispatchContextEvent(env.canvas, 'webglcontextlost');
    env.glState.deferCompletions = true;
    const shadersBeforeRestore = env.glState.shaderCount;
    const programsBeforeRestore = env.glState.programCount;

    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.glState.contextCalls, 2);
    assert.equal(env.glState.shaderCount, shadersBeforeRestore + 2);
    assert.equal(env.glState.programCount, programsBeforeRestore + 1);
    assert.equal(env.scheduler.pendingCount(), 2);

    const dedup = await env.renderer.initialize(env.canvas);
    assert.equal(dedup.reason, 'already-initialized');
    assert.equal(env.glState.contextCalls, 2);
    assert.equal(env.glState.shaderCount, shadersBeforeRestore + 2);
    assert.equal(env.glState.programCount, programsBeforeRestore + 1);
    assert.equal(env.scheduler.pendingCount(), 2);
    assert.equal(env.document.body.dataset.fx, 'css', 'restoration must not publish WebGL readiness before completion');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);

    env.glState.deferCompletions = false;
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'restoration after concurrent initialize dedup',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.deepEqual(events.at(-1), { tier: 'tier3', reason: 'restored' });
    assert.equal(env.glState.contextCalls, 2);
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('concurrent initialize() during quality recovery deduplicates without extra generation or GPU work', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    const events = collectTierEvents(env.renderer);
    env.glState.failShaderCompile = true;
    const failed = await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.equal(failed.reason, 'shader-error');
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'shader-error');

    env.glState.failShaderCompile = false;
    const contextBefore = env.glState.contextCalls;
    const shadersBefore = env.glState.shaderCount;
    const programsBefore = env.glState.programCount;
    env.renderer.setQuality('tier2');
    assert.equal(env.glState.contextCalls, contextBefore + 1);
    assert.equal(env.glState.shaderCount, shadersBefore + 2);
    assert.equal(env.glState.programCount, programsBefore + 1);
    assert.equal(env.scheduler.pendingCount(), 2);

    const dedup = await env.renderer.initialize(env.canvas);
    assert.equal(dedup.reason, 'already-initialized');
    assert.equal(env.glState.contextCalls, contextBefore + 1);
    assert.equal(env.glState.shaderCount, shadersBefore + 2);
    assert.equal(env.glState.programCount, programsBefore + 1);
    assert.equal(env.scheduler.pendingCount(), 2);
    assert.equal(env.document.body.dataset.fx, 'css', 'quality recovery must not publish readiness before completion');
    assert.equal(env.document.body.dataset.fxReason, 'shader-error');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);

    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'quality recovery after concurrent initialize dedup',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier2');
    assert.deepEqual(events.at(-1), { tier: 'tier2', reason: 'quality' });
    assert.equal(env.glState.contextCalls, contextBefore + 1);
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('failed quality recovery remains truthful and allows a later fresh initialize to recover', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    const events = collectTierEvents(env.renderer);
    env.glState.failShaderCompile = true;
    const failed = await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.equal(failed.reason, 'shader-error');

    env.renderer.setQuality('tier2');
    const dedup = await env.renderer.initialize(env.canvas);
    assert.equal(dedup.reason, 'already-initialized');
    assert.equal(env.scheduler.pendingCount(), 2);
    await waitFor(
      () => env.scheduler.pendingCount() === 0,
      env,
      'failed quality recovery settlement',
    );
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'shader-error');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.glState.contextCalls, 2);
    assert.ok(env.consoleErrors.filter((line) => line.includes('fx backend init failed')).length >= 2);

    env.glState.failShaderCompile = false;
    const retry = env.renderer.initialize(env.canvas);
    assert.equal(env.glState.contextCalls, 3, 'a failed recovery lifecycle must not dedup a fresh initialize');
    assert.equal(env.scheduler.pendingCount(), 2);
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'fresh initialize after failed quality recovery',
    );
    const result = await retry;
    assert.equal(result.reason, 'init');
    assert.equal(result.tier, 'tier2');
    assert.equal(env.document.body.dataset.fxReason, 'tier2');
    assert.deepEqual(events.at(-1), { tier: 'tier2', reason: 'init' });
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('setup failure publishes truthful failure, cleans partial GPU resources once, and allows a fresh retry', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    env.glState.failBindVao = true;
    const failed = await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.deepEqual(failed, { ok: true, tier: 'tier0', reason: 'shader-error' });
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'shader-error');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.scheduler.pendingCount(), 0);
    assert.ok(env.consoleErrors.some((line) => line.includes('injected bindVertexArray failure')));
    assert.ok(env.glState.shaders.length >= 2);
    assert.ok(env.glState.shaders.every((shader) => shader.deleteCalls === 1), 'every temporary shader must be released exactly once');
    assert.ok(env.glState.programs.length >= 1);
    assert.ok(env.glState.programs.every((program) => program.deleteCalls === 1), 'every partial program must be released exactly once');
    assert.ok(env.glState.vaos.length >= 1, 'the failure must cover a partially created VAO');
    assert.ok(env.glState.vaos.every((vao) => vao.deleteCalls === 1), 'partial VAOs must be released exactly once');

    const oldShaderCount = env.glState.shaders.length;
    const oldProgramCount = env.glState.programs.length;
    const oldVaoCount = env.glState.vaos.length;
    env.glState.failBindVao = false;
    env.glState.failBindVaoUsed = false;
    const retry = env.renderer.initialize(env.canvas);
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'retry after setup failure',
    );
    const result = await retry;
    assert.equal(result.reason, 'init');
    assert.equal(result.tier, 'tier3');
    assert.equal(env.glState.contextCalls, 2);
    assert.ok(env.glState.shaders.slice(0, oldShaderCount).every((shader) => shader.deleteCalls === 1));
    assert.ok(env.glState.shaders.slice(oldShaderCount).every((shader) => shader.deleteCalls === 1));
    assert.ok(env.glState.programs.slice(0, oldProgramCount).every((program) => program.deleteCalls === 1));
    assert.ok(env.glState.programs.slice(oldProgramCount).every((program) => program.deleteCalls === 0), 'active retry programs must transfer without being deleted');
    assert.ok(env.glState.vaos.slice(0, oldVaoCount).every((vao) => vao.deleteCalls === 1));
    assert.ok(env.glState.vaos.slice(oldVaoCount).every((vao) => vao.deleteCalls === 0), 'active retry VAOs must transfer without being deleted');
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('late readiness publication failure rolls back live state, listeners, loop, and GPU resources once', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    env.glState.failLiveClass = true;
    const failed = await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.deepEqual(failed, { ok: true, tier: 'tier0', reason: 'shader-error' });
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'shader-error');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false, 'rolled-back live class must not remain');
    assert.equal(env.scheduler.pendingCount(), 0, 'setup failure must cancel the scheduled render loop');
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 0, 'setup failure must release context listeners');
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 0);
    assert.deepEqual(env.window.listenerSnapshot(), {}, 'setup failure must detach window listeners');
    assert.deepEqual(env.document.listenerSnapshot(), {}, 'setup failure must detach document listeners');
    assert.equal(env.glState.shaders.length, 4);
    assert.ok(env.glState.shaders.every((shader) => shader.deleteCalls === 1));
    assert.equal(env.glState.programs.length, 2);
    assert.ok(env.glState.programs.every((program) => program.deleteCalls === 1));
    assert.equal(env.glState.vaos.length, 2);
    assert.ok(env.glState.vaos.every((vao) => vao.deleteCalls === 1));
    assert.ok(env.consoleErrors.some((line) => line.includes('injected live-class publication failure')));

    const retry = env.renderer.initialize(env.canvas);
    assert.equal(env.glState.contextCalls, 2, 'failed late setup must leave lifecycle retryable');
    assert.equal(env.scheduler.pendingCount(), 2);
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'retry after late readiness publication failure',
    );
    const result = await retry;
    assert.equal(result.reason, 'init');
    assert.equal(result.tier, 'tier3');
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

// ---------------------------------------------------------------------------
// Phase 2B.9G Finding 4: explicit local GPU resource ownership and cleanup
// ---------------------------------------------------------------------------

test('successful boot deletes temporary shaders exactly once and transfers live programs and VAOs', async () => {
  for (const parallel of [true, false]) {
    await withEnvironment({ parallel }, async (env) => {
      const result = await settlePromise(env.renderer.initialize(env.canvas), env);
      assert.equal(result.ok, true);
      assert.equal(result.tier, 'tier3');
      assert.equal(env.glState.shaders.length, 4);
      assert.ok(
        env.glState.shaders.every((shader) => shader.deleteCalls === 1 && shader.deleted),
        'all temporary shaders must be deleted exactly once after link completion',
      );
      assert.equal(env.glState.programs.length, 2);
      assert.ok(
        env.glState.programs.every((program) => program.deleteCalls === 0 && !program.deleted),
        'active programs must remain owned by renderer state',
      );
      assert.equal(env.glState.vaos.length, 2);
      assert.ok(
        env.glState.vaos.every((vao) => vao.deleteCalls === 0 && !vao.deleted),
        'active VAOs must remain owned by renderer state',
      );

      env.renderer.dispose();
      assert.equal(env.scheduler.pendingCount(), 0);
      assert.ok(env.glState.shaders.every((shader) => shader.deleteCalls === 1), 'teardown must not re-delete temporary shaders');
      assert.ok(env.glState.programs.every((program) => program.deleteCalls === 1 && program.deleted));
      assert.ok(env.glState.vaos.every((vao) => vao.deleteCalls === 1 && vao.deleted));
    });
  }
});

test('stale generations delete only their own resources exactly once and preserve newer resources', async () => {
  await withEnvironment({}, async (env) => {
    await settlePromise(env.renderer.initialize(env.canvas), env);
    dispatchContextEvent(env.canvas, 'webglcontextlost');
    const shaderStart = env.glState.shaders.length;
    const programStart = env.glState.programs.length;
    const vaoStart = env.glState.vaos.length;

    env.glState.deferCompletions = true;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.glState.shaders.length, shaderStart + 2);
    assert.equal(env.glState.programs.length, programStart + 1);

    env.glState.deferCompletions = false;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'newer generation readiness over stale cleanup',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.scheduler.pendingCount(), 1);
    assert.equal(env.glState.shaders.length, shaderStart + 6);
    assert.ok(
      env.glState.shaders.slice(shaderStart).every((shader) => shader.deleteCalls === 1),
      'temporary shaders from both stale and current generations must be deleted exactly once',
    );
    const postStartPrograms = env.glState.programs.slice(programStart);
    assert.equal(postStartPrograms.length, 3);
    assert.equal(postStartPrograms.filter((program) => program.deleteCalls === 1).length, 1);
    assert.equal(postStartPrograms.filter((program) => program.deleteCalls === 0).length, 2);
    assert.ok(postStartPrograms.every((program) => program.deleteCalls <= 1));
    const postStartVaos = env.glState.vaos.slice(vaoStart);
    assert.equal(postStartVaos.length, 2);
    assert.ok(postStartVaos.every((vao) => vao.deleteCalls === 0), 'newer generation VAOs must not be touched by stale cleanup');
    assert.ok(
      env.glState.programs.slice(0, programStart).every((program) => program.deleteCalls === 0),
      'resources invalidated by context loss must not be deleted through the replacement context',
    );

    env.renderer.dispose();
    assert.ok(postStartPrograms.every((program) => program.deleteCalls === 1), 'dispose cleans current resources without re-deleting stale ones');
    assert.ok(postStartVaos.every((vao) => vao.deleteCalls === 1));
  });
});

test('failed boot releases the fulfilled sibling and all temporary resources once even when cleanup throws', async () => {
  for (const parallel of [true, false]) {
    await withEnvironment({ parallel, captureConsoleError: true }, async (env) => {
      const unhandled = trackUnhandledRejections();
      try {
        env.glState.failParticleLink = true;
        env.glState.throwOnDelete.shader = true;
        env.glState.throwOnDelete.program = true;
        const result = await settlePromise(env.renderer.initialize(env.canvas), env);
        assert.deepEqual(result, { ok: true, tier: 'tier0', reason: 'shader-error' });
        assert.equal(env.document.body.dataset.fx, 'css');
        assert.equal(env.document.body.dataset.fxReason, 'shader-error');
        assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
        assert.equal(env.scheduler.pendingCount(), 0);
        assert.equal(env.glState.shaders.length, 4);
        assert.ok(env.glState.shaders.every((shader) => shader.deleteCalls === 1));
        assert.equal(env.glState.programs.length, 2);
        assert.ok(env.glState.programs.every((program) => program.deleteCalls === 1));
        assert.equal(env.glState.vaos.length, 0);
        assert.ok(
          env.consoleErrors.some((line) => line.includes('particle program link failed')),
          'the original link failure must remain the reported failure',
        );
        assert.ok(
          !env.consoleErrors.some((line) => line.includes('injected delete')),
          'cleanup errors must never mask or replace the original failure',
        );
        await unhandled.stop();
        assert.equal(unhandled.unhandled.length, 0);
      } catch (error) {
        await unhandled.stop();
        throw error;
      }
    });
  }
});

test('shader compilation failure releases every acquired shader and partial program exactly once', async () => {
  for (const parallel of [true, false]) {
    await withEnvironment({ parallel, captureConsoleError: true }, async (env) => {
      env.glState.failShaderCompile = true;
      env.glState.throwOnDelete.shader = true;
      env.glState.throwOnDelete.program = true;
      const result = await settlePromise(env.renderer.initialize(env.canvas), env);
      assert.deepEqual(result, { ok: true, tier: 'tier0', reason: 'shader-error' });
      assert.equal(env.document.body.dataset.fxReason, 'shader-error');
      assert.equal(env.scheduler.pendingCount(), 0);
      assert.equal(env.glState.shaders.length, 2);
      assert.ok(env.glState.shaders.every((shader) => shader.deleteCalls === 1));
      assert.equal(env.glState.programs.length, 1);
      assert.ok(env.glState.programs.every((program) => program.deleteCalls === 1));
      assert.equal(env.glState.vaos.length, 0);
      assert.ok(env.consoleErrors.some((line) => line.includes('shader compile failed')));
      assert.ok(!env.consoleErrors.some((line) => line.includes('injected delete')));
    });
  }
});

test('teardown releases every live GPU resource even when individual delete calls throw', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    await settlePromise(env.renderer.initialize(env.canvas), env);
    env.glState.throwOnDelete = { shader: true, program: true, vao: true, texture: true };
    assert.doesNotThrow(() => env.renderer.dispose());
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'disposed');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.scheduler.pendingCount(), 0);
    assert.equal(env.glState.shaders.length, 4);
    assert.ok(env.glState.shaders.every((shader) => shader.deleteCalls === 1));
    assert.equal(env.glState.programs.length, 2);
    assert.ok(env.glState.programs.every((program) => program.deleteCalls === 1), 'program cleanup must continue despite delete errors');
    assert.equal(env.glState.vaos.length, 2);
    assert.ok(env.glState.vaos.every((vao) => vao.deleteCalls === 1), 'VAO cleanup must continue despite program delete errors');
    assert.equal(env.consoleErrors.length, 0, 'cleanup errors during teardown must be isolated');

    assert.doesNotThrow(() => env.renderer.dispose());
    assert.ok(env.glState.programs.every((program) => program.deleteCalls === 1));
    assert.ok(env.glState.vaos.every((vao) => vao.deleteCalls === 1));
    assert.ok(env.glState.shaders.every((shader) => shader.deleteCalls === 1));
  });
});

// ---------------------------------------------------------------------------
// Phase 2B.9I: early context ownership, restoration state, disposal, queries
// ---------------------------------------------------------------------------

test('fresh initialization installs context listeners before the first compile submission', async () => {
  await withEnvironment({}, async (env) => {
    const observed = [];
    env.glState.onCreateShader = () => {
      observed.push({
        lost: env.canvas.listenerCount('webglcontextlost'),
        restored: env.canvas.listenerCount('webglcontextrestored'),
      });
    };

    const boot = env.renderer.initialize(env.canvas);
    assert.equal(observed.length, 2, 'both branch heads submit their first shader synchronously');
    assert.ok(
      observed.every((entry) => entry.lost === 1 && entry.restored === 1),
      'both context listeners must own the canvas before any shader submission',
    );

    const result = await settlePromise(boot, env);
    assert.equal(result.reason, 'init');
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);
  });
});

test('context loss during early fresh compilation cancels the generation, prevents readiness, and restoration recovers', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    const events = collectTierEvents(env.renderer);
    env.glState.deferCompletions = true;
    const boot = env.renderer.initialize(env.canvas);
    assert.equal(env.glState.shaderCount, 2);
    assert.equal(env.glState.programCount, 1);
    assert.equal(env.scheduler.pendingCount(), 2);
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);

    assert.equal(dispatchContextEvent(env.canvas, 'webglcontextlost'), true);
    assert.equal(env.document.body.dataset.fx, 'css');
    assert.equal(env.document.body.dataset.fxReason, 'context-lost');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), false);
    assert.equal(env.scheduler.pendingCount(), 1, 'engine compile poller is cancelled; stale particle poller drains');
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1, 'a lost renderer must retain its restoration listener');
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);

    const shadersAtLoss = env.glState.shaderCount;
    const programsAtLoss = env.glState.programCount;
    const stale = await settlePromise(boot, env, 2);
    assert.equal(stale.reason, 'stale-initialization');
    assert.equal(env.glState.shaderCount, shadersAtLoss, 'the stale generation submits no further shader work');
    assert.equal(env.glState.programCount, programsAtLoss);
    assert.equal(env.glState.contextCalls, 1);
    assert.equal(env.document.body.dataset.fxReason, 'context-lost', 'stale settlement must not publish over the loss fallback');
    assert.deepEqual(
      events.map((event) => event.reason),
      ['context-lost'],
      'the invalidated boot publishes no readiness',
    );

    env.glState.deferCompletions = false;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.glState.contextCalls, 2);
    assert.equal(env.scheduler.pendingCount(), 2);
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'restoration after early-boot loss',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.scheduler.pendingCount(), 1);
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);
    assert.deepEqual(events.map((event) => event.reason), ['context-lost', 'restored']);
    assert.ok(env.glState.shaders.every((shader) => shader.deleteCalls === 1), 'every temporary shader is released exactly once');
    assert.equal(env.glState.programs.length, 3);
    assert.equal(env.glState.programs[0].deleteCalls, 1, 'the invalidated generation program is released');
    assert.ok(env.glState.programs.slice(1).every((program) => program.deleteCalls === 0));
    assert.equal(env.glState.vaos.length, 2);
    assert.ok(env.glState.vaos.every((vao) => vao.deleteCalls === 0));
    assert.equal(env.glState.textures.length, 1);
    assert.ok(env.glState.textures.every((texture) => texture.deleteCalls === 0));
    assert.equal(env.consoleErrors.length, 0, 'a superseded boot must not log a failure');
  });
});

test('context loss during quality recovery is observed and a later restoration recovers', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    const unhandled = trackUnhandledRejections();
    try {
      env.glState.failShaderCompile = true;
      const failed = await settlePromise(env.renderer.initialize(env.canvas), env);
      assert.equal(failed.reason, 'shader-error');
      assert.equal(env.canvas.listenerCount('webglcontextlost'), 0);
      assert.equal(env.canvas.listenerCount('webglcontextrestored'), 0);
      assert.equal(env.scheduler.pendingCount(), 0);

      env.glState.failShaderCompile = false;
      env.glState.deferCompletions = true;
      env.renderer.setQuality('tier3');
      assert.equal(env.glState.contextCalls, 2);
      assert.equal(env.scheduler.pendingCount(), 2);
      assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
      assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);

      assert.equal(dispatchContextEvent(env.canvas, 'webglcontextlost'), true);
      assert.equal(env.document.body.dataset.fxReason, 'context-lost');
      assert.equal(env.scheduler.pendingCount(), 1);
      assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
      assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);

      const shadersAtLoss = env.glState.shaderCount;
      await waitFor(() => env.scheduler.pendingCount() === 0, env, 'stale recovery drain');
      assert.equal(env.glState.shaderCount, shadersAtLoss, 'the invalidated recovery submits no further shader work');
      assert.equal(env.document.body.dataset.fxReason, 'context-lost');
      assert.equal(env.glState.contextCalls, 2);

      env.glState.deferCompletions = false;
      dispatchContextEvent(env.canvas, 'webglcontextrestored');
      await waitFor(
        () =>
          env.document.body.dataset.fx === 'webgl' &&
          env.canvas.classList.contains('fx-canvas--live'),
        env,
        'restoration after loss during quality recovery',
      );
      assert.equal(env.document.body.dataset.fxReason, 'tier3');
      assert.equal(env.scheduler.pendingCount(), 1);
      assert.equal(env.glState.contextCalls, 3);
      assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
      assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);
      assert.equal(
        env.consoleErrors.filter((line) => line.includes('fx backend init failed')).length,
        1,
        'only the original failure logs; the invalidated recovery is stale',
      );
      await unhandled.stop();
      assert.equal(unhandled.unhandled.length, 0);
    } catch (error) {
      await unhandled.stop();
      throw error;
    }
  });
});

test('spurious restoration while ready starts no new generation or GPU work and later real restoration still works', async () => {
  await withEnvironment({}, async (env) => {
    const events = collectTierEvents(env.renderer);
    await settlePromise(env.renderer.initialize(env.canvas), env);
    const snapshot = {
      contextCalls: env.glState.contextCalls,
      shaderCount: env.glState.shaderCount,
      programCount: env.glState.programCount,
      linkCount: env.glState.linkCount,
      pending: env.scheduler.pendingCount(),
      eventCount: events.length,
      programDeletes: env.glState.programs.map((program) => program.deleteCalls),
      vaoDeletes: env.glState.vaos.map((vao) => vao.deleteCalls),
      textureDeletes: env.glState.textures.map((texture) => texture.deleteCalls),
    };

    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.glState.contextCalls, snapshot.contextCalls);
    assert.equal(env.glState.shaderCount, snapshot.shaderCount);
    assert.equal(env.glState.programCount, snapshot.programCount);
    assert.equal(env.glState.linkCount, snapshot.linkCount);
    assert.equal(env.scheduler.pendingCount(), snapshot.pending);
    assert.equal(events.length, snapshot.eventCount);
    assert.deepEqual(env.glState.programs.map((program) => program.deleteCalls), snapshot.programDeletes);
    assert.deepEqual(env.glState.vaos.map((vao) => vao.deleteCalls), snapshot.vaoDeletes);
    assert.deepEqual(env.glState.textures.map((texture) => texture.deleteCalls), snapshot.textureDeletes);
    assert.equal(env.document.body.dataset.fx, 'webgl');
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.canvas.classList.contains('fx-canvas--live'), true);
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);

    env.scheduler.step();
    await drain();
    assert.equal(env.scheduler.pendingCount(), 1, 'the single render loop keeps running');

    dispatchContextEvent(env.canvas, 'webglcontextlost');
    assert.equal(env.document.body.dataset.fxReason, 'context-lost');
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'legitimate restoration after spurious event',
    );
    assert.equal(env.glState.contextCalls, snapshot.contextCalls + 1);
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.scheduler.pendingCount(), 1);
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);
  });
});

test('duplicate restoration during restoration initialization supersedes it and releases stale resources exactly once', async () => {
  await withEnvironment({ captureConsoleError: true }, async (env) => {
    await settlePromise(env.renderer.initialize(env.canvas), env);
    dispatchContextEvent(env.canvas, 'webglcontextlost');
    const shaderStart = env.glState.shaders.length;
    const programStart = env.glState.programs.length;
    const vaoStart = env.glState.vaos.length;
    const textureStart = env.glState.textures.length;

    env.glState.deferCompletions = true;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.glState.shaders.length, shaderStart + 2);
    assert.equal(env.glState.programs.length, programStart + 1);
    assert.equal(env.scheduler.pendingCount(), 2);

    env.glState.deferCompletions = false;
    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    assert.equal(env.scheduler.pendingCount(), 3, 'stale particle poller plus the superseding generation pollers');

    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'superseding restoration readiness',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.glState.contextCalls, 3);
    assert.equal(env.scheduler.pendingCount(), 1);
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);
    assert.equal(env.consoleErrors.length, 0);

    assert.ok(
      env.glState.shaders.every((shader) => shader.deleteCalls === 1),
      'temporary shaders from stale and current generations are released exactly once',
    );
    const postPrograms = env.glState.programs.slice(programStart);
    assert.equal(postPrograms.length, 3);
    assert.equal(postPrograms.filter((program) => program.deleteCalls === 1).length, 1, 'only the superseded program is deleted');
    assert.equal(postPrograms.filter((program) => program.deleteCalls === 0).length, 2);
    assert.ok(
      env.glState.programs.slice(0, programStart).every((program) => program.deleteCalls === 0),
      'the previously live program is untouched',
    );
    const postVaos = env.glState.vaos.slice(vaoStart);
    assert.equal(postVaos.length, 2);
    assert.ok(postVaos.every((vao) => vao.deleteCalls === 0));
    const postTextures = env.glState.textures.slice(textureStart);
    assert.equal(postTextures.length, 1);
    assert.ok(postTextures.every((texture) => texture.deleteCalls === 0));
  });
});

test('setQuality after disposal leaves disposed lifecycle, fallback, listeners, and GPU state terminal', async () => {
  await withEnvironment({}, async (env) => {
    const events = collectTierEvents(env.renderer);
    await settlePromise(env.renderer.initialize(env.canvas), env);
    env.renderer.dispose();
    const eventCount = events.length;
    const snapshot = {
      fx: env.document.body.dataset.fx,
      reason: env.document.body.dataset.fxReason,
      pending: env.scheduler.pendingCount(),
      lost: env.canvas.listenerCount('webglcontextlost'),
      restored: env.canvas.listenerCount('webglcontextrestored'),
      contextCalls: env.glState.contextCalls,
      programDeletes: env.glState.programs.map((program) => program.deleteCalls),
      vaoDeletes: env.glState.vaos.map((vao) => vao.deleteCalls),
      textureDeletes: env.glState.textures.map((texture) => texture.deleteCalls),
    };
    assert.equal(snapshot.fx, 'css');
    assert.equal(snapshot.reason, 'disposed');
    assert.equal(snapshot.lost, 0);
    assert.equal(snapshot.restored, 0);

    env.renderer.setQuality('tier0');
    assert.equal(env.document.body.dataset.fx, snapshot.fx);
    assert.equal(env.document.body.dataset.fxReason, snapshot.reason);
    assert.equal(env.scheduler.pendingCount(), snapshot.pending);
    assert.equal(env.canvas.listenerCount('webglcontextlost'), snapshot.lost);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), snapshot.restored);
    assert.equal(env.glState.contextCalls, snapshot.contextCalls);
    assert.deepEqual(env.glState.programs.map((program) => program.deleteCalls), snapshot.programDeletes);
    assert.deepEqual(env.glState.vaos.map((vao) => vao.deleteCalls), snapshot.vaoDeletes);
    assert.deepEqual(env.glState.textures.map((texture) => texture.deleteCalls), snapshot.textureDeletes);
    assert.equal(events.length, eventCount, 'a disposed quality request emits no tier event');

    // The preference is retained for the documented explicit re-initialize.
    const result = await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.deepEqual(result, { ok: true, tier: 'tier0', reason: 'fx-off' });
    assert.equal(env.glState.contextCalls, snapshot.contextCalls, 'the stored tier-0 preference acquires no context');
    assert.equal(env.document.body.dataset.fxReason, 'fx-off');

    env.renderer.setQuality('tier2');
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'explicit recovery after re-initialize with stored preference',
    );
    assert.equal(env.document.body.dataset.fxReason, 'tier2');
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('repeated context loss is idempotent and restoration afterward remains functional', async () => {
  await withEnvironment({}, async (env) => {
    const events = collectTierEvents(env.renderer);
    await settlePromise(env.renderer.initialize(env.canvas), env);
    const contextCalls = env.glState.contextCalls;

    assert.equal(dispatchContextEvent(env.canvas, 'webglcontextlost'), true);
    const afterFirst = {
      fx: env.document.body.dataset.fx,
      reason: env.document.body.dataset.fxReason,
      pending: env.scheduler.pendingCount(),
    };
    assert.equal(dispatchContextEvent(env.canvas, 'webglcontextlost'), true, 'repeated loss still prevents default');
    assert.equal(dispatchContextEvent(env.canvas, 'webglcontextlost'), true);
    assert.equal(env.document.body.dataset.fx, afterFirst.fx);
    assert.equal(env.document.body.dataset.fxReason, afterFirst.reason);
    assert.equal(env.scheduler.pendingCount(), afterFirst.pending);
    assert.equal(
      events.filter((event) => event.reason === 'context-lost').length,
      1,
      'teardown and tier publication happen once for repeated loss',
    );
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);

    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'restoration after repeated loss',
    );
    assert.equal(env.glState.contextCalls, contextCalls + 1);
    assert.equal(env.document.body.dataset.fxReason, 'tier3');
    assert.equal(env.scheduler.pendingCount(), 1);
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);
  });
});

test('context listener and RAF ownership stays single across init, two loss cycles, recovery, stop, disposal, and a replacement canvas', async () => {
  await withEnvironment({}, async (env) => {
    await settlePromise(env.renderer.initialize(env.canvas), env);
    const windowSnapshot = env.window.listenerSnapshot();
    const documentSnapshot = env.document.listenerSnapshot();
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);
    assert.equal(env.scheduler.pendingCount(), 1);

    for (let cycle = 0; cycle < 2; cycle += 1) {
      dispatchContextEvent(env.canvas, 'webglcontextlost');
      assert.equal(env.canvas.listenerCount('webglcontextlost'), 1, `cycle ${cycle}: loss retains one listener`);
      assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);
      assert.equal(env.scheduler.pendingCount(), 0);

      dispatchContextEvent(env.canvas, 'webglcontextrestored');
      await waitFor(
        () =>
          env.document.body.dataset.fx === 'webgl' &&
          env.canvas.classList.contains('fx-canvas--live'),
        env,
        `cycle ${cycle} restoration`,
      );
      assert.equal(env.canvas.listenerCount('webglcontextlost'), 1, `cycle ${cycle}: no listener accumulation`);
      assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);
      assert.equal(env.scheduler.pendingCount(), 1, `cycle ${cycle}: one render loop`);
      assert.deepEqual(env.window.listenerSnapshot(), windowSnapshot, `cycle ${cycle}: window listeners do not accumulate`);
      assert.deepEqual(env.document.listenerSnapshot(), documentSnapshot, `cycle ${cycle}: document listeners do not accumulate`);
    }

    env.renderer.setQuality('tier0');
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 0);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 0);
    assert.equal(env.scheduler.pendingCount(), 0);

    env.renderer.setQuality('tier3');
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'recovery after explicit stop',
    );
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 1);
    assert.equal(env.scheduler.pendingCount(), 1);

    env.renderer.dispose();
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 0);
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 0);
    assert.equal(env.scheduler.pendingCount(), 0);

    const replacement = createMockCanvas(env.glState);
    replacement.getContext = (type) => {
      if (type !== 'webgl2') return null;
      env.glState.contextCalls += 1;
      return env.gl;
    };
    env.elements.canvas = replacement;
    const boot = env.renderer.initialize(replacement);
    await waitFor(
      () =>
        replacement.classList.contains('fx-canvas--live') &&
        env.document.body.dataset.fx === 'webgl',
      env,
      'replacement canvas after disposal',
    );
    await boot;
    assert.equal(replacement.listenerCount('webglcontextlost'), 1);
    assert.equal(replacement.listenerCount('webglcontextrestored'), 1);
    assert.equal(env.canvas.listenerCount('webglcontextlost'), 0, 'the old canvas is not re-hooked');
    assert.equal(env.canvas.listenerCount('webglcontextrestored'), 0);

    dispatchContextEvent(replacement, 'webglcontextlost');
    assert.equal(replacement.listenerCount('webglcontextlost'), 1);
    dispatchContextEvent(replacement, 'webglcontextrestored');
    await waitFor(
      () =>
        replacement.classList.contains('fx-canvas--live') &&
        env.document.body.dataset.fx === 'webgl',
      env,
      'replacement canvas restoration',
    );
    assert.equal(replacement.listenerCount('webglcontextlost'), 1);
    assert.equal(replacement.listenerCount('webglcontextrestored'), 1);
    assert.equal(env.scheduler.pendingCount(), 1);
  });
});

test('gpu query ownership is deleted on valid-context teardown and abandoned on context loss', async () => {
  await withEnvironment({}, async (env) => {
    env.glState.timerQueryExt = true;
    await settlePromise(env.renderer.initialize(env.canvas), env);
    assert.equal(env.scheduler.pendingCount(), 1);

    stepFrames(env, 31); // frameCount 30: allocate and begin the query
    assert.equal(env.glState.queryCount, 1);
    assert.equal(env.glState.queries[0].beginCalls, 1);
    stepFrames(env, 2); // frameCount 31: end the query
    assert.equal(env.glState.queries[0].endCalls, 1);
    stepFrames(env, 1); // frameCount 33: result unavailable, query retained
    assert.equal(env.glState.queries[0].deleteCalls, 0);

    stepFrames(env, 57); // frameCount 90: release the stale query before its successor
    assert.equal(env.glState.queries[0].deleteCalls, 1, 'an unavailable query is released before a new one is allocated');
    assert.equal(env.glState.queryCount, 2);
    assert.equal(env.glState.queries[1].deleteCalls, 0);

    env.glState.throwOnDelete.query = true;
    assert.doesNotThrow(() => env.renderer.dispose());
    assert.equal(env.glState.queries[1].deleteCalls, 1, 'valid-context teardown deletes the owned query');
    assert.ok(env.glState.programs.every((program) => program.deleteCalls === 1), 'query cleanup failure must not block other cleanup');
    assert.ok(env.glState.vaos.every((vao) => vao.deleteCalls === 1));
    assert.ok(env.glState.textures.every((texture) => texture.deleteCalls === 1));
  });

  await withEnvironment({}, async (env) => {
    env.glState.timerQueryExt = true;
    await settlePromise(env.renderer.initialize(env.canvas), env);
    stepFrames(env, 31);
    assert.equal(env.glState.queryCount, 1);

    dispatchContextEvent(env.canvas, 'webglcontextlost');
    assert.equal(env.glState.queries[0].deleteCalls, 0, 'a lost context abandons the query handle instead of deleting through it');

    dispatchContextEvent(env.canvas, 'webglcontextrestored');
    await waitFor(
      () =>
        env.document.body.dataset.fx === 'webgl' &&
        env.canvas.classList.contains('fx-canvas--live'),
      env,
      'restoration after abandoned query',
    );
    env.renderer.dispose();
    assert.equal(env.glState.queries[0].deleteCalls, 0, 'restoration must not delete the abandoned query through the new context');
  });
});
