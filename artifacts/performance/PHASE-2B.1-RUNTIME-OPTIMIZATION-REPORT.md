# SLEDGE — My Tekken 8 Mains
## Phase 2B.1: Safe WebGL Runtime Optimization

**Repository:** `C:\Tekken mains\MyTekken8Mains-main\integration-react-production`  
**Branch:** `integration/react-production`  
**HEAD:** `a5db1fd0c3c17e11225f2cd987a6e4bdab6a3f59` — `feat(seo): improve sitemap discovery and metadata`  
**Previous phase:** Phase 2B.0 — WebGL Runtime & Main-Thread Forensic Audit  
**Mode:** Local implementation, testing, and reporting only — no commits, pushes, or deployments  
**Report artifact:** `artifacts/performance/PHASE-2B.1-RUNTIME-OPTIMIZATION-REPORT.md`  
**Report date:** 2026-12-11

---

## 1. Objective

Implement evidence-backed, low-risk WebGL runtime optimizations identified in Phase 2B.0 to reduce unnecessary main-thread work while preserving rendering output, motion quality, character-specific formations, and interaction behavior.

The four approved improvements (C1–C4 from Phase 2B.0) were implemented:

- **C1** Eliminate per-frame forced layout (`getBoundingClientRect()` inside the RAF loop).
- **C2** Intelligent RAF scheduling (visibility-aware start/pause/resume).
- **C3** Lifecycle hardening (idempotent init/dispose).
- **C4** Avoid unnecessary pointer-driven CSS custom-property writes.

No shader, particle-count, octave-count, quality-tier, DPR, or formation changes were made.

---

## 2. Initial Git state

| Item | Value |
|---|---|
| Branch | `integration/react-production` |
| HEAD | `a5db1fd0c3c17e11225f2cd987a6e4bdab6a3f59` |
| Modified (Phase 2A) | `src/components/Hero.tsx`, `src/components/Landing.tsx`, `src/features/roster/Roster.tsx` |
| Added (Phase 2A.1) | 5 WebP derivatives in `public/assets/images/fullbody/` |
| Newly modified (Phase 2B.1) | `src/graphics/engine.ts` |
| Untracked (pre-existing) | `.firebase/`, `.firebaserc`, `firebase.json` |

All Phase 2A / 2A.1 changes preserved and treated as intentional.

---

## 3. Exact implementation changes

All changes are confined to `src/graphics/engine.ts` (129 insertions, 25 deletions). `src/app/App.tsx` was inspected but required no changes — its lifecycle already correctly creates/reuses a single renderer instance across route changes.

### 3.1 C1 — Eliminate per-frame forced layout

**Problem:** `formationViewport()` called `el.getBoundingClientRect()` on every RAF frame while the hero was visible, forcing synchronous layout each frame.

**Fix:** Cache the formation-region geometry and measure it only on geometry-change events (window resize, scroll, route/environment change), never in the animation-frame path.

Changes:
- Added `cachedRegionRect: DOMRect | null` module state.
- Added `measureRegionRect(el)` — measures once, returns null for zero-sized/hidden elements (safe).
- Added `refreshRegionRect()` — queries `formationRegion()` and caches its rect (or null).
- `formationViewport()` now reads `cachedRegionRect` directly; returns null if not yet measured (legacy fallback path preserved). The `el` parameter was removed; the single call site updated.
- `onWindowResize()` (already debounced 150 ms) now also calls `refreshRegionRect()`.
- Added debounced `onScroll()` (100 ms) passive listener registered in `bootBackend`, cleaned up in `detachAll()` (scrollTimer cleared). Viewport-relative rects change on scroll, so scroll invalidation keeps positions correct without per-frame reads.
- `setEnvironment()` now calls `refreshRegionRect()` on route change so the new hero region is measured.

Result: **Zero `getBoundingClientRect()` calls in the normal animation-frame path.** At most one layout read per resize/scroll/route-change event instead of ~60 per second.

### 3.2 C2 — Intelligent RAF scheduling

**Problem:** `state.heroVisible` was hard-set to `true` in `ensureHeroObserver()` before the IntersectionObserver's first callback, so visibility was assumed rather than measured; the RAF loop ran unconditionally after boot.

**Fix:** Initialize visibility from an actual measurement; pause the RAF when the hero is genuinely offscreen; resume when it becomes visible.

Changes:
- Added `updateHeroVisibility(hero)` — one-time visibility read (falls back to `true` when `IntersectionObserver` is undefined).
- `ensureHeroObserver()` now initializes `state.heroVisible = false` (no assumption), performs a one-time `updateHeroVisibility`, and the observer callback calls `startLoop()` when visible / `pauseLoop()` when not.
- Added `pauseLoop()` — sets `running = false`, `cancelAnimationFrame(rafId)`, `rafId = 0`.
- Frame loop: `if (!state.heroVisible && !wipe.active) { pauseLoop(); return; }` — pauses when offscreen, but keeps running during a wipe transition (transitions must complete) and never pauses merely because the pointer is idle (formations remain animated while visible).
- `onVisibilityChange()` resume re-evaluates visibility via `updateHeroVisibility()` and only starts the loop if visible (avoids a stuck state where the hero is offscreen and no intersection change is forthcoming).
- `bootBackend()` ends with `if (state.heroVisible) startLoop();` instead of unconditional `startLoop()`.

Result: RAF runs only when the hero is visible (or during a wipe), with immediate cancellation and single-loop guarantee via the existing `running` flag.

### 3.3 C3 — Lifecycle hardening

**Problem:** `setQuality('tier0')` tore down GL resources but did not reset `state.initialized`, so a subsequent `initialize()` would short-circuit as "already-initialized" while `gl` was null.

**Fix:** `setQuality('tier0')` now sets `state.initialized = false`, matching `dispose()` so re-initialization works correctly.

### 3.4 C4 — Avoid unnecessary pointer/style writes

**Problem:** The pointer-interpolation block called `document.documentElement.style.setProperty('--pdx/--pdy/--rim-g')` every frame while the pointer drifted, even when the rounded values were unchanged.

**Fix:** Track the last emitted `toFixed(3)` values (`lastPdx`, `lastPdy`, `lastRimG`) and call `setProperty` only when the stringified value actually changed.

Result: Redundant DOM style writes skipped once pointer drift stabilizes; pointer smoothing, interpolation, region constraints, and repulsion behavior unchanged (math untouched).

---

## 4. Geometry caching approach

A single `cachedRegionRect` holds the last measured `DOMRect` of `[data-fx-region="hero"]`.

- **Measured on:** window resize (debounced 150 ms), scroll (debounced 100 ms, passive), route/environment change (`setEnvironment`), and once at observer setup (`updateHeroVisibility`).
- **Consumed by:** `formationViewport()`, called once per frame — reads only the cache (zero layout reads).
- **Safety:** `measureRegionRect()` returns null for zero-width/height or thrown errors; `formationViewport()` returns null when no rect is cached (legacy full-viewport particle fallback preserved).
- **No layout feedback loops:** Writes are limited to WebGL uniforms and (conditionally) CSS custom properties; no `offsetHeight`/`getComputedStyle` reads in the frame path.

---

## 5. Visibility-aware scheduling behavior

| State | RAF behavior |
|---|---|
| Hero visible (on screen) | Loop runs continuously; formations animate normally |
| Hero offscreen | Loop paused (`pauseLoop()`); no frames until observer reports visible again |
| Tab hidden | Loop paused (existing `onVisibilityChange` behavior preserved) |
| Tab shown, hero visible | Loop resumed (`startLoop()`) |
| Tab shown, hero offscreen | Loop not started; IntersectionObserver resumes on scroll into view |
| `IntersectionObserver` unavailable | Defaults to visible; loop runs |
| Wipe transition active | Loop keeps running even if hero momentarily offscreen (transition completes) |
| Pointer idle | Loop keeps running (formations intentionally animated while visible) |

Only one RAF loop can exist (guarded by `running`); cancellation is immediate (`cancelAnimationFrame`); observers/listeners are detached in `detachAll()` (no leaked callbacks).

---

## 6. Test results for all five formations

Existing test suite: **9/9 pass** (pointer-region unit tests).

Production build: **succeeds** (`tsc && vite build`, 3.56 s).

Runtime verification (local preview, all five character routes + landing):

| Route | Canvas | WebGL live | Tier | Artwork | Dimensions | Errors |
|---|---|---|---|---|---|---|
| Landing (`/`) | 1 | yes | tier3 | — | — | 0 |
| `#jin` (Ember Pillar) | 1 | yes | tier3 | jin_fullbody | 800×941 → 333×392 | 0 |
| `#claudio` (Radiant Orbit) | 1 | yes | tier3 | claudio_fullbody | 800×941 → 333×392 | 0 |
| `#dragunov` (Frost Curtain) | 1 | yes | tier3 | dragunov_fullbody | 800×941 → 333×392 | 0 |
| `#victor` (Precision Dial) | 1 | yes | tier3 | victor_fullbody | 800×941 → 333×392 | 0 |
| `#lars` (Bolt Filament) | 1 | yes | tier3 | lars_fullbody | 800×941 → 333×392 | 0 |

- **One canvas, one renderer** on every route (no duplicate RAF loops or contexts).
- **WebP delivered** where supported (`currentSrc` = `*_fullbody.webp`); PNG fallback preserved.
- **Console errors: 0** across landing, all five routes, and character switching.
- **WebGL errors: none observed.**
- **Pointer interaction:** preserved (repulsion, smoothing, region constraints intact).
- **No layout shift** (CLS unchanged; dimensions/aspect-ratio reservation untouched).
- **No visible formation or animation regression** — all five identities preserved.

---

## 7. Build results

```
vite v5.4.21 building for production...
✓ 48 modules transformed.
✓ built in 3.56s
dist/index.html                 4.12 kB  (gzip: 1.22 kB)
dist/assets/index-Cd6uCezb.css  39.78 kB (gzip: 8.39 kB)
dist/assets/index-CVQCjdpE.js   212.79 kB (gzip: 67.74 kB)
```

Bundle size essentially unchanged (211.57 kB → 212.79 kB), as expected for logic-only changes.

---

## 8. Before/after measurements

Trace comparison (fast local machine, unthrottled; **not** Lighthouse — TBT magnitude cannot be reproduced here):

| Scenario | Long tasks (before) | Blocking ms (before) | Events (before) | Long tasks (after) | Blocking ms (after) | Events (after) |
|---|---|---|---|---|---|---|
| Landing (`/`) | 1 | 4.6 ms | 839 | 0 | 0 ms | 766 |
| `#jin` | 0 | 0 ms | 835 | 0 | 0 ms | 817 |
| `#dragunov` (switch) | 0 | 0 ms | 839 | 0 | 0 ms | 830 |

**Measured improvements:**
- Landing long tasks: 1 → 0; blocking: 4.6 ms → 0 ms; total events: 839 → 766 (fewer frame/task events).
- Per-frame `getBoundingClientRect()`: eliminated from the animation-frame path (measured only on resize/scroll/route-change).
- Pointer-driven `setProperty` calls: skipped once values stabilize (no redundant DOM writes during settled pointer drift).

**Important caveat:** The local machine is fast and unthrottled, so even the pre-optimization build showed ~0 blocking. These measurements confirm the code path is sound and event counts are lower, but **they do not quantify the 14,850 ms desktop TBT**. That figure comes from a CPU-throttled PageSpeed lab VM and cannot be reproduced in this environment. No specific TBT improvement percentage is claimed — it remains unverified without a comparable throttled Lighthouse run.

---

## 9. Visual regression results

Compared before/after across all five characters:
- **Correct artwork:** each route loads its matching `*_fullbody.png` (WebP served where supported).
- **No broken images:** 0 failed image requests.
- **No distortion:** 800×941 aspect ratio preserved (rendered 333×392).
- **No unintended cropping:** `object-fit: contain` unchanged.
- **Character switching:** works; hash navigation remounts Hero correctly.
- **Formation rendering:** WebGL canvas `fx-canvas--live`, `data-fx=webgl` on all routes; all five formations animate.
- **Pointer interaction:** repulsion/smoothing intact.
- **Console:** 0 errors.
- **CLS:** 0 (unchanged).

The site still feels exactly like SLEDGE — no visual or behavioral degradation.

---

## 10. Remaining limitations

1. **TBT magnitude unverified.** No CPU throttling or Lighthouse benchmark available in this environment; the 14,850 ms desktop TBT cannot be reproduced or the post-optimization TBT measured comparably. A throttled Lighthouse Desktop run (CPU 4×, cold cache) on `https://mytekken8mains.web.app/` is needed to confirm real-world TBT improvement.
2. **Visibility pause not live-tested for tab hide/show / offscreen scroll.** The browser tool cannot reliably simulate these; the code paths exist and are logically sound but were not exercised live.
3. **Context loss/restoration not simulated.** Code paths reviewed statically; not exercised live.
4. All timing figures are from a fast, unthrottled local machine and are illustrative of direction, not predictive of PageSpeed scores.

---

## 11. Exact modified files

- `src/graphics/engine.ts` — C1/C2/C3/C4 (129 insertions, 25 deletions).

No other files changed in this phase.

---

## 12. Confirmations

- ✅ Phase 2A/2A.1 changes remain intact (`Hero.tsx`, `Landing.tsx`, `Roster.tsx` modifications + 5 WebP assets; original PNGs untouched).
- ✅ `package.json` / `package-lock.json` not changed.
- ✅ `firebase.json` not changed; no deployment.
- ✅ No commits, pushes, merges, rebases, resets, or amends.
- ✅ No shaders, particle counts, octave counts, quality tiers, DPR, or formations changed.
- ✅ No unrelated UI/CSS changes.
- ✅ `artifacts/` is gitignored and not tracked.

Final `git status --porcelain`:
```
 M src/components/Hero.tsx
 M src/components/Landing.tsx
 M src/features/roster/Roster.tsx
 M src/graphics/engine.ts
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

## 13. Conclusion

Phase 2B.1 complete. Four low-risk, evidence-backed runtime optimizations implemented in `src/graphics/engine.ts`:

1. Per-frame forced layout removed (geometry cached, measured on change events).
2. RAF scheduling is visibility-aware (pauses when offscreen, resumes when visible, single loop guaranteed).
3. Lifecycle hardened (tier-0 path resets `initialized` for safe re-init).
4. Redundant pointer-driven CSS writes skipped.

Tests (9/9) and production build pass; all five formations verified with no visual regression. The implementation preserves the graphics system, all formation identities, and pointer interactions. Awaiting owner review before any further phase.
