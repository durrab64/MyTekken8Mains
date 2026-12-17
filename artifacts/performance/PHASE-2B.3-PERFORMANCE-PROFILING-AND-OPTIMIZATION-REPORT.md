# Phase 2B.3 — Performance Profiling and Optimization Report

**Project:** SLEDGE — My Tekken 8 Mains
**Repository:** `C:\Tekken mains\MyTekken8Mains-main\integration-react-production`
**Branch:** `integration/react-production`
**Phase:** 2B.3 (follows accepted Phase 2B.2)
**Status:** Complete — awaiting owner review before Phase 2B.4

---

## 1. Git Status and HEAD (Phase Start)

Verified before any source edit:

- **HEAD:** `a5db1fd0c3c17e11225f2cd987a6e4bdab6a3f59` (unchanged from 2B.2 end-state)
- **Branch:** `integration/react-production`
- **`git status --short` at phase start** (identical to 2B.2 accepted end-state):
  - Modified: `src/components/Hero.tsx`, `src/components/Landing.tsx`, `src/features/roster/Roster.tsx`, `src/graphics/engine.ts` (4 files, 298 insertions / 38 deletions — prior-phase work, preserved)
  - Untracked: `.firebase/`, `.firebaserc`, `firebase.json`, 5 × `*_fullbody.webp`, `tests/rafScheduling.test.mjs` (owner-approved 2B.2 artifact)
- Dev server `http://localhost:5199/` responding 200; no dependency installs, no manifest/Firebase edits, no commits of any kind.

**Baseline captured before the first source edit** (Objectives A/B below). All source edits were made only after the baseline table was complete.

---

## 2. Baseline and Environment

### Environment

| Item | Value |
|---|---|
| OS | Windows (win32) |
| Browser | In-app Chromium, viewport 800 × 534, DPR capped by tier (≤1.5) |
| Dev server | Vite dev on `http://localhost:5199/` (HMR; page reloads wipe in-page instrumentation — reinstalled after each navigation) |
| Production preview | `vite preview` on `http://localhost:4174/` serving the `npm run build` output (port 4173 was occupied by an unrelated project) |
| Tier at rest | `tier3` (`fxReason: 'tier3'`), 1 canvas, 1 WebGL2 context, 1 RAF loop |
| Known env quirks | In-app rAF throttles ≈1↔60 Hz and transiently flips `visibilityState`; `html{scroll-behavior:smooth}` (instant scroll used); absolute FPS therefore not meaningful — frame-JS durations and GL/DOM call counts are the comparable metrics |

### Baseline measurements (BEFORE any 2B.3 edit)

Steady-state windows (frame JS = duration of each engine rAF callback, page-side recorder):

| Scenario | Window | frame JS avg / max (ms) | Key counts | Long tasks |
|---|---|---|---|---|
| S0 dev initial load (trace across reload) | load | — | 2 long tasks, **1448.5 ms blocking** (single 1323 ms `FunctionCall` = dev-graph module evaluation) | 2 (dev-only) |
| S0′ production load (preview, trace across reload) | load | — | load 63 ms, FunctionCall max 32 ms, image decode 86 ms total, **CLS 0** | **0** |
| S1 landing visible, settled | 5 s | 0.10 / 0.20 | 4 × `uniform1f`/frame, 0 mutations, 0 gBCR | 0 |
| S2 each of 5 routes (jin/claudio/dragunov/victor/lars) | 4 s × 5 | 0.175 – 0.25 / ≤ 0.5 | per frame: 4 `uniform1f`, 3 `useProgram`, 3 `viewport`, 2 draws; 1 canvas | 0 |
| S3 route-transition burst (8 hops @ 450 ms) + CPU profile | ~4.8 s | 0.34 / 0.5 | wipe uniform burst (222 writes); event-path gBCR 14.4 ms total; React `Hero` ≈ 2 ms self | **0** |
| S4a pointer idle on stage | 4 s | 0.475 / 0.8 | — | 0 |
| **S4b pointer ACTIVE on stage** | 4 s | **4.275 / 6.3** | 12 CSS var writes, 12 mutations, +9 `uniform2f` | 0 |
| S4c pointer ACTIVE on landing (A/B control: same CSS-var writes, no region path) | 4 s | **0.24 / 0.3** | 15 CSS var writes, 15 mutations | 0 |
| S4d pointer idle on landing | 4 s | 0.175 / 0.3 | — | 0 |
| S5 offscreen (landing scrolled past) | 5 s | **0 engine frames**, opacity 0 | resume: 1 engine rAF, opacity 1 | 0 |
| S6 scroll + resize burst | 4 s | 0.56 / 2.0 | event-path gBCR 28 (immediate + debounced refreshes) | 0 |
| S7 wipe window (env change + steady) | 2.5 s | ≈ 0.23 | wipe uniform burst (`uWipe`, `uniform3fv` ×14, `uniform2fv` ×4) | 0 |

CPU profile (12.5 s, pointer active, baseline):

| Function | Self time | Rank |
|---|---|---|
| `(idle)` | 12 483 ms | — |
| `(program)` | 30.4 ms | 1 |
| **`get clientWidth`** | **25.1 ms** | **2 — #1 non-idle JS-adjacent function** |
| `Element.getBoundingClientRect` | 2.0 ms | 3 (event-path refreshes) |

Chromium trace during pointer activity (8 s): `UpdateLayoutTree` 8 events / 14.0 ms / max 2.18 ms; `FireAnimationFrame` 16 events / **18.76 ms** / max 2.85 ms; 0 long tasks.

Heap (30 s mixed: pointer + 10 route hops + wipes + scroll): **no JS-heap growth attributable to the RAF path**; dominant deltas are bounded Blink style caches (`CachedMatchedProperties` +283, `ComputedStyle` +468) consistent with repeated forced style recalc — positive deltas ≠ leak.

---

## 3. Methodology

- **In-page instrumentation suite** (installed after every reload/navigation; never committed to source):
  - `__ft` — per-rAF-callback JS duration recorder wrapping `requestAnimationFrame` (raw compositor ticker flagged `__rawTick` and excluded);
  - `__raw` — independent compositor ticker (frame-rate reference only);
  - `__gl` — counters for every `uniform*`, `useProgram`, `viewport`, `drawArrays(Instanced)` call;
  - `__css` — `CSSStyleDeclaration.setProperty` counter with per-property breakdown;
  - `__mut` — `MutationObserver` record counter; `__gbc` — `getBoundingClientRect` counter stack-classified into rAF / pointer / engine-event / page;
  - `__lt` / `__cls` — buffered `longtask` and `layout-shift` PerformanceObservers;
  - `__pint` — deterministic synthetic `PointerEvent` dispatch loop (60 ms cadence);
  - `__visLog` — visibility-change journal.
- **Chromium traces** (`browser.trace`) across loads and pointer windows; **CPU profiles** (`browser.cpu`) for hot-function attribution; **heap snapshot compare** (`browser.heap`) for allocation pressure.
- **A/B isolation:** landing vs stage with identical pointer work, differing only in whether the region/viewport path executes.
- **Before/after equivalence:** same tab, same viewport, same instrumentation, same window durations, same scenario ordering; dev and production both measured.
- **Lifecycle tests** use the existing supported mechanism `WEBGL_lose_context` (extension handle retained before loss), a deterministic `document.hidden` shim for hidden-tab states, and `window.IntersectionObserver = undefined` for the IO-fallback path (public API only, no production debug controls, no init-script tooling).
- No Lighthouse runs: the available `browser.lighthouse` tool explicitly does not emulate devices or run performance benchmarks, so **no Lighthouse claims are made** (December-11 PSI numbers remain reference-only, not comparable).

---

## 4. Bottlenecks Ranked by Measured Impact

| # | Bottleneck | Measured impact | Verdict |
|---|---|---|---|
| **1** | **Forced synchronous style recalc in the RAF path:** `formationViewport()` read `canvasEl.clientWidth/clientHeight` every frame, immediately after the pointer block wrote `--pdx/--pdy/--rim-g` via `setProperty` (style invalidation → forced `UpdateLayoutTree` inside the frame callback) | Pointer-active frame JS **4.275 ms avg / 6.3 max** vs 0.475 idle and 0.24 on the landing A/B control; `get clientWidth` = **25.1 ms** CPU self-time (#1 non-idle); `FireAnimationFrame` 18.76 ms/8 s | **FIXED** (evidence-backed) |
| **2** | **Correctness defect (C3):** `setQuality('tier0')` cleared `state.initialized`, so a later explicit `setQuality('tier3'/'tier2')` never re-booted the backend — only `initialize()` recovered | Reproduced 2 × pre-fix: `fx` stayed `css/fx-off`, 0 uniforms, 0 draws after an explicit up-request | **FIXED** (evidence-backed, regression-tested) |
| 3 | Redundant constant uniform writes (`uAspect` on resize-only change, particle `uCount` per tier, `uArtRect` constant between geometry refreshes) | 1–2 `uniform*` calls/frame ≈ µs-scale; `uArtRect` path (`?art=on`) is opt-in and inactive in default delivery (`uniform4f` count = 0) | **Rejected** — no measurable impact; would be an unmeasurable micro-optimization |
| 4 | Full-viewport `gl.viewport` set at frame start + region viewport set/reset (3 `viewport` calls/frame) | No presence in CPU profile; GL-state calls are sub-µs | **Rejected** — not measured as a cost |
| 5 | `governTier()` per-frame check | Early-return path; sample averaged only every 900 ms | **Rejected** — cheap by construction and by profile |
| 6 | Wipe-path `lerp3` allocations (4 arrays/frame for ≤ 380 ms) | Heap study shows no RAF-path JS growth; wipes complete in ≤ 1 frame at measured frame rates | **Rejected** — unmeasurable |
| 7 | Per-frame `formationRegion()` `querySelector` when no region exists (landing) | Landing frame JS 0.10–0.18 ms total including this call | **Rejected** — not a bottleneck |
| 8 | CSS var writes / `toFixed(3)` × 3 | Already guarded by `lastPdx/lastPdy/lastRimG` (redundant writes skipped); cost only while drifting | **Rejected** — existing guard sufficient |
| 9 | B4 parallax geometry staleness (region vs artwork divergence) | Measured: max absolute region shift **7.13 px**, artwork↔region **relative divergence ≤ 0.01 px** (both travel under the same `.hero-inner` transform) | **No change** — glow alignment preserved; within the documented ≤ 12 px bound; B4 forbids sacrificing alignment to chase the cache discrepancy |

---

## 5. Root Cause (Bottleneck #1)

Sequence inside one engine frame while the pointer drifts:

1. The pointer block writes `--pdx/--pdy/--rim-g` on `document.documentElement.style` (`setProperty`, guarded by last-value caches) — this **invalidates style** for the document.
2. Later in the same frame, `formationViewport()` reads `canvasEl.clientWidth` / `clientHeight` to scale the cached region rectangle into buffer coordinates.
3. Because style is dirty, the read **forces a synchronous style recalc + layout-tree update inside the rAF callback**. Chromium attributes that native time to `get clientWidth` (25.1 ms CPU self-time) and inflates the frame callback (4.275 ms avg).

**Proof:** the landing A/B control performs the identical pointer/CSS-var work (15 writes, 15 mutations) but never executes `formationViewport()` (no region) — frame JS stays at **0.24 ms**. The stage-only path is the difference. Post-fix, `get clientWidth` disappears from the CPU profile entirely and `FireAnimationFrame` drops from 18.76 ms to 4.12 ms per 8-second window.

The residual `UpdateLayoutTree` seen in traces (8 events / ≈15 ms per 8 s) is **paint-motivated** recalc from animating the parallax custom properties — normal rendering work inherent to the parallax feature, not JS-blocking work, and unchanged by design (0 long tasks in every window).

---

## 6. Files Modified (2B.3 Only)

| File | Change |
|---|---|
| `src/graphics/engine.ts` | **Only source file touched this phase** (+54 / −5 beyond the 2B.2 state): (a) added `canvasCssW`/`canvasCssH` cached canvas CSS box + `refreshCanvasBox()`; `formationViewport()` now consumes the cache (one-time lazy fallback if no geometry event ran yet); `resizeBackingStore()` refreshes and reuses it; `onWindowResize()` refreshes it on the immediate path; `teardownGl()` resets it. (b) added `state.stoppedByQuality`: set by the `setQuality('tier0')` branch, consulted by the re-boot condition (`!state.disposed && (state.initialized \|\| state.stoppedByQuality)`), cleared on successful `bootBackend` and in `dispose()`. |
| `tests/phase2b3Performance.test.mjs` | **New** — 5 source-level regression guards (style of `tests/rafScheduling.test.mjs`). |

**Explicitly NOT changed:** shader sources/complexity, particle counts, quality-tier thresholds/config, DPR behavior, formations, wipes, pointer/parallax CSS, artwork/WebP+PNG delivery, React components (`Hero.tsx`/`Landing.tsx`/`Roster.tsx` diffs are prior-phase work, untouched), `global.css`, `package.json`, Firebase files. One canvas / one context / one RAF loop preserved.

---

## 7. Before / After Profiling

Equivalent conditions (same tab, viewport, instrumentation, durations):

| Scenario | BEFORE avg / max (ms) | AFTER avg / max (ms) | Change |
|---|---|---|---|
| S1 landing visible 5 s | 0.10 / 0.20 | 0.18 / 0.30 | noise-level (n = 5 frames at ~1 Hz) |
| S2 stage route 4 s | 0.175 – 0.25 / ≤ 0.5 | 0.125 / 0.20 | unchanged or better; **identical GL counts** (4 `uniform1f`, 3 `useProgram`, 3 `viewport`, 2 draws per frame) |
| S4a stage pointer idle 4 s | 0.475 / 0.8 | 0.15 / 0.30 | unchanged or better |
| **S4b stage pointer ACTIVE 4 s** | **4.275 / 6.3** | **0.34 / 0.4** | **12.6 × lower avg, 15.8 × lower max — now indistinguishable from idle** |
| S6 scroll + resize burst | 0.56 / 2.0 | 0.225 / 0.30 | 2.5 × lower; event-path gBCR identical (28) — refresh behavior unchanged |
| S7 wipe window | ≈ 0.23 | 0.233 / 0.4 | unchanged; wipe uniform burst intact |
| S5 offscreen / resume | 0 frames, opacity 0 → resume | identical | unchanged |

CPU profile (12.5 s pointer-active, after):

| BEFORE | AFTER |
|---|---|
| `get clientWidth` **25.1 ms** (#1 non-idle) | **absent from profile** |
| `(program)` 30.4 ms | noise-level functions ≈ 2 ms each (`matches`, `setProperty`, `drawArrays`) |

Trace (8 s pointer-active, after): `FireAnimationFrame` 16 events / **4.12 ms** / max 0.57 (was 18.76 / 2.85); `UpdateLayoutTree` 8 / 15.85 ms — paint-driven, non-blocking; **0 long tasks**.

Production load (preview): **0 long tasks, CLS 0**, before and after; the dev-server 1448 ms blocking is dev-graph overhead only (documented, not comparable to production).

GL behavior parity: uniform/useProgram/viewport/draw counts per frame are byte-identical before vs after in every steady scenario — the optimization removes a DOM read, not renderer work. Particle counts, formations, wipes, and tier behavior untouched.

---

## 8. Lifecycle Results (C1, C5)

### C1 — Hidden tab

- **Natural attempt:** opening a second tab does **not** make the in-app browser report `document.hidden = true` (background tabs stay visible) — natural hide remains not reproducible on demand in this environment (documented limitation carried from 2B.2).
- **Deterministic shim tests (instance-level, restored afterwards), all PASS:**
  - hide → event dispatched: **0 engine rAF** while hidden, compositor ticker keeps running;
  - `setEnvironment` while hidden: applied, **0 synchronous rAF schedules**, no latch;
  - show → **exactly one loop resumes**, latest environment renders, 1 canvas;
  - **the exact rAF-while-hidden race reproduced on demand** (hide without dispatching the event): the pending frame is delivered while `hidden=true`, bails through `pauseLoop` in 0.1 ms, no latch, self-heals on show — resolves known limitation #2 from prior phases;
  - 3 rapid hide/show cycles: 0 engine frames hidden, single loop per show, no latch.

### C5 — Disposal, pagehide, rapid routes

- 10–12 rapid hash hops @ 250–450 ms: **1 canvas, 1 RAF loop cycling, correct final environment, uniforms/draws flowing, 0 errors** (also exercised during baseline S3 and the 30 s heap activity).
- `pagehide` → `dispose()`: `fx=css/fxReason=disposed`, **0 engine rAF registrations afterwards** (stale-callback check), 0 GL calls after dispose.
- `initialize()` after dispose recovers fully (webgl, uniforms, draws, 1 canvas).
- All of the above re-verified **after** the 2B.3 edits: identical results, `console.errors = []` (only the pre-existing React `fetchPriority`/DOM-prop warning exists in the session).

---

## 9. Context-Loss and Tier-0 Results (C2, C3)

### C2 — Context loss / restore (`WEBGL_lose_context`, handle retained before loss)

| Step | Result |
|---|---|
| Before loss | `fx=webgl`, loop running |
| `loseContext()` | `fx=css`, `fxReason=context-lost`, `tierchange {tier0, context-lost}`, canvas still `fx-canvas--live=false`, **1 canvas**, loop stops (0 engine rAF, 0 GL calls) |
| `restoreContext()` (retained handle) | `fx=webgl`, `fxReason=tier3`, `tierchange {tier3, restored}`, loop resumes, uniforms/draws flowing |
| After restore | resize + scroll refresh: event counts consistent with **single listeners** (no duplication); wipe works; 1 canvas/1 context |
| Note | Chromium returns `null` from `getExtension('WEBGL_lose_context')` **after** the context is lost — the handle must be retained before loss (documented test technique) |

### C3 — Tier-0 into / out-of

| Step | BEFORE fix | AFTER fix |
|---|---|---|
| `setQuality('tier0')` | `fx=css/fx-off`, loop stops | identical (unchanged behavior) |
| `setQuality('tier3')` from tier0 | **DEFECT: nothing happened** — stayed `css/fx-off`, 0 uniforms, 0 draws (reproduced 2 ×); only `initialize()` recovered | **recovers**: `fx=webgl`, `fxReason=tier3`, `tierchange {tier0 fx-off → tier3 quality}`, loop + uniforms + draws resume |
| Second cycle (`tier0` → `tier2`) | same defect | recovers at `tier2` (caps applied by `bootBackend`) |
| `setEnvironment` while tier0, then recover | env change applied but WebGL never came back via setQuality | env renders after recovery (uniforms/draws present) |
| `initialize(canvas)` recovery | worked | still works (both recovery paths available) |
| Context-lost path | waits for `webglcontextrestored` | **unchanged** — `stoppedByQuality` is only set by an explicit tier-0 request, so a lost context still cannot be resurrected by `setQuality` alone (guarded by regression test) |

Wipes, environment changes, and quality cycling all verified working after the fix; 0 console errors.

---

## 10. IntersectionObserver Fallback Results (C4)

- `window.IntersectionObserver = undefined` → `dispose()` + `initialize(canvas)`:
  - boots `fx=webgl / tier3`, canvas live, loop running, uniforms/draws flowing, **no exception** (the `typeof IntersectionObserver === 'undefined'` guard takes the always-visible fallback — by design the formation keeps rendering when the observer is unavailable);
  - scrolling offscreen under the fallback keeps frames running (documented fallback semantics), no crash.
- IO restored → `dispose()` + `initialize(canvas)`:
  - normal observer behavior returns: offscreen → **0 engine rAF, opacity 0**; onscreen → loop resumes, uniforms/draws flow.
- Re-run after the 2B.3 edits: identical results.

---

## 11. Regression Tests

New file **`tests/phase2b3Performance.test.mjs`** (5 guards, source-level in the established style because the engine is a DOM/WebGL closure that cannot run under `node --test`):

1. `formationViewport` consumes `canvasCssW`/`cachedRegionRect`, contains **no** `canvasEl.clientWidth/clientHeight`, and keeps its one-time lazy `refreshCanvasBox()` fallback;
2. the `frame` closure contains no `clientWidth`/`clientHeight` read at all;
3. `refreshCanvasBox` exists; it is called from `resizeBackingStore` (boot/resize/DPR) and the immediate `onWindowResize` path; `teardownGl` resets both cached values;
4. `setQuality` records `stoppedByQuality = true` on tier0, the re-boot condition includes `state.stoppedByQuality`, and both `bootBackend` success and `dispose` clear it;
5. `onContextLost` never sets the recovery flag — the context-lost path cannot be resurrected by `setQuality` alone.

**Suite: 21 / 21 tests pass** (16 prior guards from 2B.1/2B.2 + 5 new), `node --test` exit 0.

---

## 12. Type Check, Tests, Build

| Command | Result |
|---|---|
| `npx tsc --noEmit` | **OK** (exit 0) |
| `npm test` | **21 / 21 pass**, 0 fail |
| `npm run build` (`tsc && vite build`) | **OK** — `dist/index.html` 4.12 kB, CSS 39.78 kB (gzip 8.39 kB), JS 213.88 kB (gzip 68.13 kB), built in 1.41 s |
| Production preview after rebuild | `fx=webgl / tier3`, 1 canvas, live, **0 console errors** |

---

## 13. Visual Evidence

Archived at **`artifacts/performance/phase-2b.3-screenshots/`** (6 files): `landing.jpeg`, `jin.jpeg`, `claudio.jpeg`, `dragunov.jpeg`, `victor.jpeg`, `lars.jpeg`.

Verified in each:

- Landing: roster deck artwork, red environment, nav intact;
- All 5 stages: correct signature formation inside the clipped hero region with grid (Ember Pillar, Radiant Orbit, Frost Curtain, Precision Dial, Bolt Filament), correct per-character atmosphere colors, artwork + dossier present;
- Region clipping/alignment, glow, and grid unchanged after the cache edit; no layout shifts (**CLS 0** in every measured window); no visual redesign, no reduced animation quality;
- Pointer parallax and glow alignment quantified (B4): max absolute region shift **7.13 px**, artwork↔region relative divergence **≤ 0.01 px** across pointer extremes — alignment preserved;
- Console: only the pre-existing React DOM-prop warning; **no new errors**.

---

## 14. Limitations and Unverified Items

1. **No Lighthouse/PSI before-after** — the available tool does not emulate devices or run performance benchmarks; December-11 PSI numbers (Desktop/Mobile 58, TBT 14 850/670 ms) remain reference-only and are **not** claimed comparable.
2. **Dev-server load blocking (1448 ms)** is dev-graph overhead; production load was measured separately (0 long tasks, load 63 ms). Dev vs production are not compared as like-for-like.
3. **Natural hidden-tab** state is not reproducible in the in-app browser (background tabs remain visible); hidden-tab verification relies on the deterministic `document.hidden` shim — but the exact rAF-while-hidden race **was** reproduced on demand pre-fix and behaves correctly.
4. **≈1 Hz rAF throttling** in the in-app browser means window samples are 2–6 frames; averages are directionally solid (12.6 × delta far exceeds noise) but fine-grained percentiles are not.
5. **`?art=on` WebGL-artwork path** (`uArtRect` writes) not re-profiled: opt-in debug flag, inactive in default delivery (`uniform4f` = 0/frame); the constant-write candidates were rejected as unmeasurable without it.
6. **Heap study** shows bounded Blink style-cache growth during pointer activity (consistent with the removed forced recalc); no JS-heap growth in the RAF path either before or after. Positive native deltas are not treated as leaks.
7. **Residual `UpdateLayoutTree`** (paint-motivated recalc from animating `--pdx/--pdy`) is inherent to the parallax feature and intentionally unchanged.
8. **B4 parallax staleness ≤ 12 px** (measured worst-case 7.13 px absolute, 0.01 px relative) remains as documented in prior phases — per B4, no change was made to eliminate it.
9. Chromium quirk: `WEBGL_lose_context` handle must be retained **before** `loseContext()`; post-loss `getExtension` returns `null`.

---

## 15. Final Git Status and No-Commit Confirmation

Final `git status --short`:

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
?? tests/phase2b3Performance.test.mjs
?? tests/rafScheduling.test.mjs
```

- `git diff --stat`: `4 files changed, 353 insertions(+), 43 deletions(-)` (2B.2 end-state was 298 / 38 → 2B.3 net **+55 / −5**, all in `src/graphics/engine.ts` plus the new untracked test file).
- **HEAD:** `a5db1fd0c3c17e11225f2cd987a6e4bdab6a3f59` — **unchanged**.
- **Branch:** `integration/react-production` — unchanged.
- **No commit, no push, no merge, no rebase, no stash, no reset, no clean, no deploy** was performed at any point in this phase. All prior-phase modified/untracked files preserved; artifacts/ remains gitignored.

---

**Phase 2B.3 complete. Stopping here for owner review — Phase 2B.4 not started.**
