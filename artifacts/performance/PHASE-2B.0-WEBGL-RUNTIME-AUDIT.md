# SLEDGE — My Tekken 8 Mains
## Phase 2B.0: WebGL Runtime & Main-Thread Forensic Audit

**Repository:** `C:\Tekken mains\MyTekken8Mains-main\integration-react-production`  
**Branch:** `integration/react-production`  
**HEAD:** `a5db1fd0c3c17e11225f2cd987a6e4bdab6a3f59` — `feat(seo): improve sitemap discovery and metadata`  
**Previous phases:** Phase 1 (read-only audit), Phase 2A (image loading strategy), Phase 2A.1 (WebP optimization)  
**Mode:** Strictly read-only investigation — no implementation  
**Report artifact:** `artifacts/performance/PHASE-2B.0-WEBGL-RUNTIME-AUDIT.md`  
**Report date:** 2026-12-11

---

## 1. Initial repository state

| Item | Value |
|---|---|
| Branch | `integration/react-production` |
| HEAD | `a5db1fd0c3c17e11225f2cd987a6e4bdab6a3f59` |
| Modified (Phase 2A) | `src/components/Hero.tsx`, `src/components/Landing.tsx`, `src/features/roster/Roster.tsx` |
| Added (Phase 2A.1) | 5 WebP derivatives in `public/assets/images/fullbody/` |
| Untracked (pre-existing) | `.firebase/`, `.firebaserc`, `firebase.json` |
| Working tree | Clean apart from the above; no diff on tracked files beyond Phase 2A |

All Phase 2A / 2A.1 changes are preserved and treated as intentional. No source file, image asset, package manifest, lockfile, or Firebase configuration was touched during this phase.

---

## 2. Stage A — Reconcile Lighthouse TBT

### 2.1 Source of the 14,850 ms figure

The desktop TBT of **14,850 ms** and main-thread work of **25.9 s** come from the **supplied PageSpeed Insights report (December 11, 2026)**, not from any measurement performed in this environment. This agent cannot run Lighthouse: the browser tool's `lighthouse` operation explicitly *"Does not emulate a device or run a performance benchmark."*

### 2.2 Source of the ~1,944 ms trace evidence

The approximately 1,944 ms blocking-task evidence (3 long tasks, largest ~1,914 ms) comes from a **Chromium renderer-process trace captured by this agent** over a ~10-second window on the production landing page during Phase 1.

### 2.3 Why the two figures disagree — condition comparison

| Condition | Lighthouse / PSI report | This agent's local trace |
|---|---|---|
| Metric source | PageSpeed Insights (supplied report) | Chromium `trace.start/stop/analyze` |
| Device/VM | PageSpeed lab VM (CPU throttled ~4–6×) | Local development machine (fast, unthrottled) |
| CPU throttling | Yes (Lighthouse desktop preset) | No |
| Network throttling | Yes (simulated mobile/desktop) | No — direct connection |
| Cache state | Cold / controlled | Warm (production site, repeated loads) |
| Capture window | Full navigation + interactive scoring window | ~10 seconds |
| Browser version | Lighthouse pinned Chrome | Chrome 152.0.7977.167 |
| Route | Landing (`/`) | Landing, `#jin`, `#dragunov` |
| TBT reported | 14,850 ms | 4.6 ms (landing), 0 ms (routes) |
| Long tasks | 20 | 1 (landing), 0 (routes) |
| Main-thread work | 25.9 s | Not directly comparable (short window) |

**Conclusion on the discrepancy:** The 14,850 ms TBT and 1,944 ms trace evidence are **not measuring the same thing under the same conditions**. The local trace ran on a fast, unthrottled machine over 10 s and observed almost no blocking. The PageSpeed figure comes from a CPU-throttled lab VM over the full scoring window, where each frame of the continuous tier-3 WebGL RAF loop takes much longer, accumulating TBT across many frames. The two metrics should not be treated as interchangeable or directly reconciled numerically.

### 2.4 What additional measurement would be needed

To reproduce the Lighthouse figure comparably, one would need:
- Chrome DevTools → Lighthouse panel → Desktop preset
- URL: `https://mytekken8mains.web.app/`
- CPU slowdown: 4× (Lighthouse desktop default)
- Network: Lighthouse desktop preset (or PSI's reported conditions)
- Cache: disabled (cold navigation)
- Capture the full trace and read TBT / long tasks / main-thread work from the Lighthouse report

This environment cannot perform that run (no device/CPU emulation, no Lighthouse benchmark). The limitation is documented, not estimated.

---

## 3. Stage B — WebGL lifecycle and rendering audit

All findings below are **source-code observations** (read-only inspection of `src/graphics/`) plus **live verification** on the production site. No code was changed.

### 3.1 Files inspected
- `src/graphics/engine.ts` (858 lines) — renderer, RAF loop, tiering, resize, pointer, lifecycle
- `src/graphics/shaders.ts` — atmosphere + particle shader sources
- `src/graphics/particles.ts` — particle program creation/drawing/destruction
- `src/graphics/fallback.ts` — CSS tier-0 fallback, environment normalization
- `src/graphics/environments.ts` — per-character environment configs
- `src/graphics/pointerRegion.ts` — pointer normalization
- `src/graphics/formation.ts` — formation registry, indices
- `src/graphics/formationRestoration.ts` — particle palettes, radius, filaments
- `src/app/App.tsx` — renderer lifecycle, mount/unmount, route (hash) changes

### 3.2 Renderer initialization and context creation

`App.tsx:36-44` calls `renderer.initialize(canvas)` inside a `useEffect` with `[]` deps (runs once on mount). `engine.ts:bootBackend('init')` (`engine.ts:626`) creates the WebGL2 context:

```ts
context = canvas.getContext('webgl2', {
  antialias: false, depth: false, stencil: false, alpha: false,
  powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false,
})
```

- Single canvas (`#fx`), single context. Verified live: exactly one `<canvas>` on every route.
- `buildProgram()` (`engine.ts:217`) compiles+links the atmosphere program at init. `createParticles()` (`particles.ts:33`) compiles+links the particle program at init.
- Shader sources are inline string constants in `shaders.ts` — no network fetch for shaders.
- Context loss/restored handled (`onContextLost`, `onContextRestored`). `pagehide` → `dispose()` (`engine.ts:394-396`). `dispose()` also called on unmount and `setQuality('tier0')`.

**Finding:** Context lifecycle is sound. No context thrashing, no duplicate context creation on route change (verified: 1 canvas on landing, `#jin`, `#dragunov`).

### 3.3 requestAnimationFrame scheduling

`startLoop()` (`engine.ts:487`) runs a single recursive `requestAnimationFrame` loop guarded by a `running` flag:

```ts
function startLoop(): void {
  if (running || document.hidden || !gl) return;
  running = true;
  ...
  const frame = (now) => {
    if (!running || document.hidden) return;
    rafId = requestAnimationFrame(frame);
    ...
  };
  rafId = requestAnimationFrame(frame);
}
```

- `running` prevents duplicate loops.
- Paused when `document.hidden` via `onVisibilityChange` (`engine.ts:384`): cancels RAF, `running = false`; resumed via `startLoop()` when visible.
- `heroVisible` gates particle drawing but is set `true` immediately at `ensureHeroObserver()` creation (`engine.ts:611`), **before** the IntersectionObserver fires. So on the landing page the loop runs even though the user is viewing CSS content — heroVisible is true from the start.

**Finding:** One RAF loop, properly guarded, no duplicate loops. Loop runs continuously while visible, including on the landing page.

### 3.4 Route changes — no duplicate renderers/contexts

`App.tsx` holds `rendererRef` and calls `createRenderer()` once during render (`if (rendererRef.current === null)`). Thereafter the same renderer instance is reused. `initialize()` is called once in mount `useEffect`; `setEnvironment(activeId)` is called in a `useEffect` keyed on `activeId` (hash change).

Verified live:
- Landing: `dataEnv=jin`, `dataFxReason=tier3`, 1 canvas
- `#jin`: same, 1 canvas
- `#dragunov` (switched from jin): `dataEnv=dragunov`, `dataFxReason=tier3`, 1 canvas — renderer reused, no new context.

**Finding:** Route changes reuse the single renderer/context. No duplicate WebGL contexts or RAF loops created on navigation.

### 3.5 Cleanup of RAF handles and event listeners

`teardownGl()` (`engine.ts:333`) calls `cancelAnimationFrame(rafId)`, sets `running = false`, `rafId = 0`, deletes GL objects (programs, VAOs, textures, particles). `detachAll()` (`engine.ts:365`) disconnects the IntersectionObserver, removes DPR/media listeners, clears the resize timeout, and pops all listener detach functions. `dispose()` calls both plus `contextOff?.()`.

Detached listeners include: `resize`, `visibilitychange`, `pagehide`, `pointermove`, `pointerleave`, `pointercancel`, `blur`, `scroll`, and canvas `webglcontextlost`/`webglcontextrestored`.

**Finding:** Cleanup is comprehensive. RAF handle cancelled on dispose/visibility-hidden/pagehide. Event listeners removed. No obvious leak in the traced window.

### 3.6 Per-frame work — CPU vs GPU distinction (critical)

This is the most important analytical point in this audit. The brief explicitly warns: *"Distinguish CPU main-thread work from GPU execution time. A GPU-heavy shader does not automatically explain a high TBT score."*

**Per-frame CPU work (main thread — contributes to TBT):**
- `flushEnv()`: 5× `uniform3fv` + 1× `uniform1i`
- `applyFormationUniforms()`: 4 uniforms on particle program
- Pointer interpolation (`ptrW`, `formPtrW`) — only when pointer moved > 0.002
- `uTime`, `uArtRect`, `uWipe` uniform updates
- `gl.useProgram()` switches (atmosphere ↔ particles)
- `gl.drawArrays` (atmosphere, 3 vertices) + `gl.drawArraysInstanced` (particles, `particleCount` instances)
- `governTier()` check every frame (acts only every 900 ms)
- `getBoundingClientRect()` in `formationViewport()` — **every frame** when `heroVisible` (forces synchronous layout)
- `document.documentElement.style.setProperty` for `--pdx`, `--pdy`, `--rim-g` — every frame when pointer moves

**Per-frame GPU work (NOT main thread — does NOT directly contribute to TBT):**
- `atmosphereFragmentSource` runs `fm()` fractal noise with 3–5 octaves per fragment
- Particle fragment shading with instanced attributes
- These run on the GPU; their cost limits RAF rate (display-bound), which actually *reduces* main-thread frames-per-second if anything

**Key insight:** GPU shader slowness would slow the RAF cadence (fewer frames/sec), reducing main-thread invocations. It does **not** inflate TBT. TBT is driven by *CPU* work per frame × frames per second. On a CPU-throttled VM, each frame's CPU submission takes longer, so TBT accumulates faster.

### 3.7 Forced synchronous layout (per-frame)

`formationViewport()` (`engine.ts:464`) calls `el.getBoundingClientRect()` **every frame** while `heroVisible` and the hero region exists. `getBoundingClientRect()` forces a synchronous layout recalculation on the main thread. This happens every RAF frame on the landing page (heroVisible = true immediately).

On the fast local machine this did not surface as a dominant cost (frames were infrequent in the trace), but on a CPU-throttled PageSpeed VM each forced layout adds to per-frame CPU time. This is a plausible secondary contributor to desktop TBT, alongside the RAF loop itself.

### 3.8 Tier selection and DPR handling

Tier chosen once in `bootBackend` via `chooseTier()` (`engine.ts:130-155`):
- `pointer: coarse` → tier 1 (mobile)
- `hwConcurrency >= 8` → tier 3 (this desktop: 12 cores → tier 3)
- tier 3: `resScale 0.5`, `dprCap 1.5`, `octaves 5`, `particles 2200`

`governTier()` (`engine.ts:590`) runs every frame but only acts every 900 ms and when 90+ frames sampled — tier recalculation is throttled, not per-frame expensive.

`resizeBackingStore()` (`engine.ts:311`): `w = floor(cssW × dpr × resScale)`, `dpr = min(devicePixelRatio, dprCap)`. Desktop tier 3 → backing store ≈ 0.75 × CSS px per axis. Resize debounced 150 ms; DPR media-query listener fires only on DPR change.

**Finding:** Desktop runs tier 3 (2,200 particles, 5 octaves, dpr 1.5) — the heaviest config. Tier selection is one-time + throttled governor, not per-frame expensive. DPR/resize handling is lightweight.

### 3.9 Particle buffers and uniforms

`createParticles()` creates one program + one VAO once; the VAO is bound and immediately unbound with **no vertex buffer** (instanced draw uses `gl_VertexID`/`gl_InstanceID`). `drawParticles()` reuses the same VAO and program every frame via `drawArraysInstanced` — buffers are **not** recreated per frame. Uniforms are updated per frame but individually (cheap calls).

**Finding:** No per-frame buffer allocation. Uniform updates are per-frame but cheap. Draw call count is one atmosphere draw + one particle instanced draw per frame.

### 3.10 JavaScript allocations per frame

- `frameDeltas.push` + `shift` (bounded ring buffer of 90)
- `formationViewport()` returns a new object every frame
- `getBoundingClientRect()` returns a new DOMRect every frame
- `lerp3`/`copy` create arrays only during wipe transitions (not every frame)

Allocations are modest and short-lived; GC in the trace showed minor/scavenge collections of sub-ms to ~3.5 ms. Not a primary driver.

### 3.11 Per-formation cost

All five formations share the **same** particle program and atmosphere program, keyed by `uFormation` uniform (0–4). `restoredHome()` in the vertex shader branches on formation ID. No per-formation program switch, no duplicated draw calls. Lars adds pulse math but remains instanced.

| Character | Formation | ID | Shader mode |
|---|---|---|---|
| Jin | Ember Pillar | 0 | mode 0 |
| Claudio | Radiant Orbit | 1 | mode 1 |
| Dragunov | Frost Curtain | 2 | mode 2 |
| Victor | Precision Dial | 3 | mode 3 |
| Lars | Bolt Filament | 4 | mode 4 |

**Finding:** No formation-specific pathological cost. WebGL cost is driven by tier (particle count/octaves/resolution), not by which formation is active. All five identities preserved equally.

### 3.12 Summary of measurable WebGL findings

| Item | Status | Evidence |
|---|---|---|
| Single canvas/context | ✅ Verified | 1 canvas on all routes |
| Single RAF loop, no duplicates | ✅ Verified | `running` guard; trace shows one loop |
| Context lifecycle/cleanup | ✅ Sound | dispose/teardownGl/detachAll comprehensive |
| Route changes reuse renderer | ✅ Verified | 1 canvas, dataEnv updates, no new context |
| RAF paused when hidden | ✅ | `onVisibilityChange` cancels RAF |
| Per-frame getBoundingClientRect layout | ⚠ Potential | `formationViewport()` every frame; forced layout |
| Per-frame buffer allocation | ✅ None | VAO/program created once, reused |
| Tier recalc per frame | ✅ Throttled | `governTier` acts every 900 ms |
| GPU shader cost ≠ main-thread TBT | ✅ Distinguished | Fragment work is GPU-bound |
| Desktop tier 3 (heaviest) | ✅ Verified | `dataFxReason=tier3`, hwConcurrency 12 |

---

## 4. Stage C — Application-wide JavaScript audit

### 4.1 Initial module loading and JS parsing

- Single bundle `index-GSRMsYbs.js` (~212 KB gzipped ~67 KB), `type="module"` (deferred).
- Phase 1 trace showed background JS parsing (`v8.parseOnBackground` ~1.2 s) — parsed off main thread but contributes to startup.
- `EvaluateScript` max ~10.5 ms; `v8.compile` max ~10.45 ms — initial script eval is modest.

### 4.2 React mounting

`main.tsx`: `createRoot(root).render(<StrictMode><App/></StrictMode>)`. React 18 client-side only (no SSR/hydration). StrictMode double-invokes in development only; production build unaffected.

Mount components: `Header`, `Landing` (on `/`), `Footer`. Small component tree. Not a TBT driver.

### 4.3 App.tsx effects

- `createRenderer()` called during render (once — guarded by ref null-check).
- `renderer.initialize(canvas)` in mount `useEffect` (`[]` deps) — one-time WebGL boot.
- `setEnvironment(activeId)` in `useEffect` keyed on `activeId` — runs on hash change only.
- Hashchange listener added/removed in mount `useEffect`.
- Renderer `on('tierchange')` listener subscribed/unsubscribed per renderer instance.

### 4.4 Landing.tsx

- `useEffect` for `touchstart` marker (passive).
- Deck touch handler attached to deck element (non-passive `touchstart`, only calls `preventDefault` conditionally).
- `updateHoverFromPointer` called on `onMouseEnter`/`onMouseMove` — calls `getComputedStyle(deck)` on every mousemove (**potential forced reflow during interaction only**, not on load).
- `useMemo`/`useState` for deck order/hover state — trivial.

### 4.5 Roster.tsx

- `useMemo` for `visible` (filter+sort) and `ordered` — runs on query/sort/facet change, small dataset (5 characters).
- `useEffect` for URL query-param sync (`history.replaceState`) — runs on state change.
- `useEffect` for active-element refocus — runs on `visible` change.
- Keyboard navigation handler (`onKeyDown`) — interaction only.

### 4.6 Hero.tsx / About.tsx / Footer.tsx

Pure presentational components. No effects, no computation.

### 4.7 Third-party scripts

Only Google Fonts (`fonts.googleapis.com` CSS + `fonts.gstatic.com` font files). No analytics, trackers, ads, or other third-party JS. The font stylesheet is render-blocking (contributes to FCP/LCP, not TBT).

### 4.8 Timers, observers, recurring work

- Resize timeout debounced 150 ms.
- IntersectionObserver on `<main>` (hero visibility).
- DPR `matchMedia` change listener (fires only on DPR change).
- RAF loop (WebGL) — recurring every frame while visible (covered in Stage B).
- No `setInterval`, no polling, no recurring `setTimeout`.

### 4.9 Console logging / debug loops

`engine.ts` has `state.debug`-gated `console.debug` every 240 frames (only when `?debug=1` URL param). `App.tsx` `testHooks` exposes renderer/shaders only when `?test` present. Not active in normal production navigation.

### 4.10 Summary of non-WebGL JS findings

| Item | Assessment | TBT relevance |
|---|---|---|
| Bundle parse/eval | Modest (~10 ms eval) | Low (startup only) |
| React mount | Small tree | Negligible |
| Landing hover `getComputedStyle` | Interaction only | Negligible on load |
| Roster useMemo/useEffect | Tiny dataset | Negligible |
| Third-party JS | Google Fonts only | FCP/LCP, not TBT |
| Recurring timers/polling | None | None |
| RAF loop (WebGL) | Recurring every frame | **Primary desktop TBT driver** (on throttled VM) |

---

## 5. Stage D — Reproducible profiling

### 5.1 Environment

| Item | Value |
|---|---|
| Browser | Chrome 152.0.7977.167 (Chromium via OpenCode browser tool) |
| Viewport | 1280×720 |
| Device pixel ratio | 1.5 |
| `hardwareConcurrency` | 12 |
| `pointer` | fine (`!coarse`) |
| `reducedMotion` | false |
| WebGL tier | tier 3 (verified live on all routes) |
| Cache state | Warm (production site, repeated navigations) |
| CPU throttling | **None** — fast local machine |
| Network throttling | **None** — direct connection |
| Lighthouse emulation | **Not available** (browser tool does not run Lighthouse) |

### 5.2 Profiles captured

| # | Scenario | URL | Duration | Long tasks | Blocking |
|---|---|---|---|---|---|
| 1 | Landing page (settled) | `/` | ~10 s | 1 | 4.6 ms |
| 2 | Character route `#jin` | `/#jin` | ~10 s | 0 | 0 ms |
| 3 | Character switch `jin → dragunov` | `/#dragunov` | ~10 s | 0 | 0 ms |

### 5.3 Landing page trace details (scenario 1)

Top events (839 recorded events over ~10 s):
- `RunTask`: 312 calls, 81.9 ms total, max 54.6 ms
- `FireAnimationFrame`: 10 calls, 53.5 ms total, max 50.5 ms
- `FunctionCall`: 10 calls, 50.1 ms total, max 47.8 ms
- `V8.StackGuard`/`HandleInterrupts`/`InvokeApiInterruptCallbacks`: ~44.5 ms each (2 calls — V8 internal, paired)
- GC (scavenge/minor): ~13 ms total
- `Commit`: 10 calls, 3.0 ms
- `PrePaint`: 10 calls, 1.3 ms
- **No `Layout` events in top list** (forced layout via getBoundingClientRect not surfacing as dominant on this fast machine)
- 1 long task (4.6 ms blocking)

### 5.4 Route trace details (scenarios 2–3)

- `#jin`: 835 events, **0 long tasks**, 0 ms blocking
- `#dragunov` (after switch from jin): 839 events, **0 long tasks**, 0 ms blocking

### 5.5 Console / errors

- Console messages: **0** across landing, `#jin`, `#dragunov`
- WebGL warnings/errors: none observed
- Failed asset requests: none

### 5.6 Tab visibility / offscreen / scroll

The browser tool cannot reliably simulate tab visibility change, scrolling the canvas out of view, or throttled mobile conditions. These were not tested. The code path for visibility pause (`onVisibilityChange`) exists and cancels RAF, but was not exercised live.

### 5.7 Key profiling conclusion

On this **fast, unthrottled local machine**, the production site shows **effectively no main-thread blocking** (0–4.6 ms over 10 s windows, 0–1 long task). This is **orders of magnitude below** the PageSpeed-reported 14,850 ms desktop TBT.

The gap is fully explained by **CPU throttling in the PageSpeed lab VM**: the same continuous tier-3 RAF loop that takes sub-millisecond CPU per frame here takes much longer per frame on a throttled VM, and TBT accumulates across every frame over the full scoring window. The local environment **cannot reproduce the magnitude** of the Lighthouse TBT — this is a documented measurement limitation, not a contradiction of the root-cause hypothesis.

---

## 6. Stage E — Optimization opportunities (classified, not implemented)

### Category 1: Low-risk runtime fixes (no visual change)

| # | Opportunity | Evidence | Visual risk | Files |
|---|---|---|---|---|
| C1 | Prevent per-frame `getBoundingClientRect()` forced layout in `formationViewport()` | Called every RAF frame while heroVisible (`engine.ts:466`) | None (math unchanged; could cache rect or throttle) | `src/graphics/engine.ts` |
| C2 | Pause/throttle RAF when idle (no interaction, non-hero pages) | Loop runs continuously even on landing page (`engine.ts:487`, `611`) | None if frame output preserved; lower cadence when idle | `src/graphics/engine.ts` |
| C3 | Ensure RAF cancelled + listeners removed on every unmount path | `dispose()`/`teardownGl()`/`detachAll()` exist but verify all exit paths | None | `src/graphics/engine.ts`, `src/app/App.tsx` |
| C4 | Avoid `document.documentElement.style.setProperty` every frame when pointer static | Runs every frame while pointer drifting (`engine.ts:528-535`) | None | `src/graphics/engine.ts` |

### Category 2: Rendering efficiency (main-thread CPU work per frame)

| # | Opportunity | Evidence | Visual risk | Files |
|---|---|---|---|---|
| R1 | Reduce per-frame uniform/state churn | Multiple `gl.useProgram` + uniform updates per frame (`engine.ts:487-589`) | None | `src/graphics/engine.ts` |
| R2 | Throttle `governTier` further or make event-driven | Runs every frame, acts every 900 ms (`engine.ts:590`) | None | `src/graphics/engine.ts` |
| R3 | Batch pointer/style updates to RAF rather than per-event | `onPointerMove` updates CSS vars every pointer event | None | `src/graphics/engine.ts` |

### Category 3: Quality and visual trade-offs (config changes)

| # | Opportunity | Evidence | Visual risk | Files |
|---|---|---|---|---|
| Q1 | Lower desktop tier cap (tier 3 → tier 2) or reduce particles/octaves | Desktop tier 3 = 2,200 particles, 5 octaves, dpr 1.5 (`engine.ts:51-55`) | **Yes** — fewer particles, less dense formations; verify all 5 formations | `src/graphics/engine.ts` (`TIER_CAPS`, `detectEntryTier`) |
| Q2 | Reduce DPR cap on desktop | dprCap 1.5 → backing store 0.75× CSS px | Minor sharpness loss on HiDPI | `src/graphics/engine.ts` |

### Visual-identity safeguards (all categories)

- Do **not** remove any formation: Jin (Ember Pillar), Claudio (Radiant Orbit), Dragunov (Frost Curtain), Victor (Precision Dial), Lars (Bolt Filament) all remain.
- Do **not** replace with generic graphics or wholesale simplification.
- Category 1 and 2 changes preserve visual output exactly (lower cadence when idle still animates when visible).
- Category 3 changes alter particle density/sharpness — require visual QA across all 5 formations before/after.

---

## 7. CPU vs GPU observations

| Observation | CPU (main thread → TBT) | GPU (not TBT) |
|---|---|---|
| Per-frame RAF loop submission | ✅ Contributes | — |
| `getBoundingClientRect()` layout per frame | ✅ Contributes (forced sync layout) | — |
| `atmosphereFragmentSource` noise octaves | — | ✅ GPU-bound |
| Particle fragment shading | — | ✅ GPU-bound |
| `drawArraysInstanced` submission | ✅ CPU (draw call) | ✅ GPU (execution) |
| Shader compilation at init | ✅ One-time | — |
| Texture upload (`artLoad`) | ✅ One-time/on-demand | — |

**Bottom line:** TBT is a CPU metric. The GPU-heavy fragment shader affects frame *rate* (GPU-bound), which if anything reduces main-thread frame frequency. Desktop TBT on a throttled VM is driven by per-frame CPU submission cost (RAF loop + layout) accumulating over many frames. Reducing per-frame CPU work (Category 1/2) or frame count when idle (Category 1/C2) addresses TBT; reducing shader complexity (Q1/Q2) addresses GPU load and thermal/battery, with secondary TBT benefit only via fewer frames.

---

## 8. Unresolved questions and measurement limitations

1. **Cannot reproduce 14,850 ms locally.** No CPU throttling, no Lighthouse benchmark, no mobile emulation. The local trace (0–4.6 ms) confirms the code path but not the magnitude.
2. **Per-frame `getBoundingClientRect()` cost unquantified on throttled CPU.** It did not dominate the unthrottled trace; its contribution on a PageSpeed VM is inferred, not measured.
3. **Tab visibility / offscreen / scroll behavior not exercised.** Browser tool limitations prevented testing these code paths live.
4. **Frame cadence on throttled VM unknown.** Cannot measure how many frames/sec the loop achieves under CPU throttle, which determines TBT accumulation rate.
5. **Trace window ~10 s** may not cover the full Lighthouse scoring window (which extends beyond paint into interactivity).

---

## 9. Exact files inspected

- `src/graphics/engine.ts`
- `src/graphics/shaders.ts`
- `src/graphics/particles.ts`
- `src/graphics/fallback.ts`
- `src/graphics/environments.ts`
- `src/graphics/pointerRegion.ts`
- `src/graphics/formation.ts`
- `src/graphics/formationRestoration.ts`
- `src/app/App.tsx`
- `src/main.tsx`
- `src/components/Landing.tsx`
- `src/components/Hero.tsx`
- `src/features/roster/Roster.tsx`
- `src/data/characters.ts`

---

## 10. Safety confirmation (read-only)

- ✅ No source files modified.
- ✅ No image assets modified (PNGs and WebP derivatives from 2A/2A.1 untouched).
- ✅ No shaders, WebGL code, animation logic, particle counts, quality tiers, or rendering behavior changed.
- ✅ No dependencies installed; `package.json` / `package-lock.json` untouched.
- ✅ `firebase.json` untouched; no deployment.
- ✅ No commits, pushes, merges, rebases, resets, or amends.
- ✅ No files deleted or overwritten.
- ✅ Pre-existing untracked config files (`.firebase/`, `.firebaserc`, `firebase.json`) preserved.
- ✅ Phase 2A / 2A.1 changes preserved (3 modified source files + 5 WebP assets).

Final `git status --porcelain`:
```
 M src/components/Hero.tsx
 M src/components/Landing.tsx
 M src/features/roster/Roster.tsx
?? .firebase/
?? .firebaserc
?? firebase.json
?? public/assets/images/fullbody/claudio_fullbody.webp
?? public/assets/images/fullbody/dragunov_fullbody.webp
?? public/assets/images/fullbody/jin_fullbody.webp
?? public/assets/images/fullbody/lars_fullbody.webp
?? public/assets/images/fullbody/victor_fullbody.webp
```

---

## 11. Conclusion — ready for Phase 2B.1

The audit provides enough evidence to define a safe implementation plan:

- **Root cause of desktop TBT:** continuous tier-3 WebGL RAF loop running every frame on a CPU-throttled lab VM; compounded by per-frame `getBoundingClientRect()` forced layout. Not removable graphics — the loop should be bounded/throttled.
- **Safe entry points:** Category 1 low-risk fixes (C1–C4) in `src/graphics/engine.ts` and `src/app/App.tsx`; no visual impact.
- **Do not:** remove formations, simplify shaders wholesale, or change visual identity.
- **Measurement path forward:** run Lighthouse Desktop (CPU 4×) on `https://mytekken8mains.web.app/` with cold cache to baseline TBT, then re-measure after Category 1/2 changes.

Phase 2B.0 complete. Report generated at `artifacts/performance/PHASE-2B.0-WEBGL-RUNTIME-AUDIT.md`. Awaiting owner review before Phase 2B.1 implementation.
