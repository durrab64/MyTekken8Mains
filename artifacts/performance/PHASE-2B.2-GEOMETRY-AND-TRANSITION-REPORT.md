# SLEDGE — My Tekken 8 Mains

## Phase 2B.2: Geometry Caching and Transition Scheduling — Removing Layout Reads from the RAF/Pointer Paths and Correcting Wipe Scheduling While Paused

**Date:** 2026-12-15
**Scope:** (A) remove the two remaining `getBoundingClientRect()` reads from the normal rendering path — the per-frame artwork read in `artFrame()` and the per-pointer-event region read in the pointer handler — behind correct invalidation caches; (B) investigate and resolve the paused `setEnvironment()` wipe-scheduling observation carried over from Phase 2B.1.2; (C) preserve all existing renderer behavior. All changes are confined to `src/graphics/engine.ts` plus one owner-approved new test file.

---

## 1. Repository state and initial Git status

- **Repository:** `C:\Tekken mains\MyTekken8Mains-main\integration-react-production`
- **Branch:** `integration/react-production` — **HEAD:** `a5db1fd0c3c17e11225f2cd987a6e4bdab6a3f59` (verified at phase start and unchanged at phase end)
- **Initial `git status --short` (verified before editing):** 4 modified files — `src/components/Hero.tsx`, `src/components/Landing.tsx`, `src/features/roster/Roster.tsx`, `src/graphics/engine.ts` — and untracked: `.firebase/`, `.firebaserc`, `firebase.json`, and the 5 `public/assets/images/fullbody/*_fullbody.webp` files.
- **Final `git status --short`:** the same 4 modified files and the same pre-existing untracked entries, **plus one new untracked file created by this phase: `tests/rafScheduling.test.mjs`** (7 regression guards; explicitly approved by the owner via question before report publication).
- **Final `git diff --stat`:** `Hero.tsx 20 +-`, `Landing.tsx 16 +-`, `Roster.tsx 8 +-`, `engine.ts 292 +-` — 4 files, 298 insertions, 38 deletions. The `engine.ts` total includes the uncommitted work of earlier 2B phases plus this phase; no pre-existing modification was reverted, staged, stashed, or otherwise touched.
- **Process:** no commit, push, merge, rebase, stash, clean, or reset was performed; no dependencies were installed; no package manifest or Firebase configuration was modified. `artifacts/` remains gitignored (`.gitignore:4`).

---

## 2. Test environment and browser details

- **OS:** Windows (win32), PowerShell.
- **Dev server:** Vite dev server on `http://localhost:5199/` (background shell `sh_264cf027500171sPxD2jdRZy5w`, PID 27776), alive for the whole phase (HTTP 200).
- **Browser:** OpenCode in-app Chromium, tab `tab_fe35996c-6e35-4f1a-9f7e-54c6c8f4db2c`, viewport 800×534, URL pattern `http://localhost:5199/?test#<character>` (`?test` exposes `window.__renderer` for direct `setEnvironment()` calls). Page generations 4 → 6: the page reloaded twice during the session (Vite pickup) and instrumentation was reinstalled after each reload before continuing.
- **Application state at test time:** `fx: webgl`, `fxReason: tier3`, `canvasCount: 1` throughout; only pre-existing console message is the React `fetchPriority` warning.

### Measurement method

- **Instrumentation installed in-page before each test window:**
  - `window.__rafProbe` — counts engine `requestAnimationFrame` calls (`engineRaf`) and WebGL2 `drawArrays` / `drawArraysInstanced` calls (`draws`, `instanced`);
  - `window.__raw` — an independent ticker on the original compositor rAF (`raw`), used as the throttle-corrected baseline (this webview throttles rAF between ~1 and 60 Hz, so absolute FPS is never used; only `engineRaf` vs `raw` ratios are);
  - `window.__gbc` / `window.__gbcReset()` — a patched `Element.prototype.getBoundingClientRect` that classifies **every** layout read by caller stack into `raf` (inside `frame`/`artFrame`), `pointer` (inside `onPointerMove`), `engineEvent` (elsewhere in `engine.ts`), or `page` (application code);
  - `window.__u2f` — a patched `WebGL2RenderingContext.prototype.uniform2f` used to observe pointer-uniform writes synchronously inside a dispatch task;
  - `window.__visLog` — a `visibilitychange` logger (10 visibility flips were captured this session, confirming the environment's transient `document.hidden` flapping noted in 2B.1.2).
- **Window protocol:** counters are reset immediately before each window, then the page idles for a fixed duration (3–5 s); results are read atomically. Pointer and wipe probes dispatch events and read counters inside a **single synchronous evaluate task**, so no rAF callback can interleave and corrupt the deltas.
- **Scrolling:** `window.scrollTo({top, behavior:'instant'})` because `html { scroll-behavior: smooth }` would otherwise smear geometry across the measurement.
- **Static analysis:** `grep`/`read` over `engine.ts` for every `getBoundingClientRect` call site and its enclosing function, plus 7 source-level unit guards in `tests/rafScheduling.test.mjs`.

---

## 3. Test A — Landing page: offscreen pause and resume (runtime)

Route `''` (landing), marker `[data-fx-visibility="hero"]` on `.landing-hero` (top 0, bottom 892 at scrollY 0, canvas opacity 1, 1 canvas).

| Step | Geometry | `engineRaf` / `draws` / `instanced` | `raw` | `gbc.raf` |
|---|---|---|---|---|
| A1 visible (scrollY 0, 3 s) | hero 0 → 892 | **3 / 3 / 3** | 3 | 0 |
| A2 scrolled off (scrollY 1500) | top −1500, bottom −608, opacity 0 | **0 / 0 / 0** (5 s) | 5 | 0 |
| A3 scrolled back (4 s) | hero back in view, opacity 1 | **4 / 4 / 4** | 4 | 0 |

**PASS** — visible windows render at compositor rate with zero layout reads; offscreen produces zero engine frames while the compositor keeps running; resume restores rendering immediately.

---

## 4. Test B — All five character routes (runtime)

Per route: navigate → scroll to 500 (region visible) → measure 3 s → scroll to bottom (offscreen) → measure 5 s → scroll back → measure 3 s.

| Route | Region @scrollY 500 | Visible (3 s) `raf/draws/inst = raw` | Offscreen geometry | Paused (5 s) `raf/draws/inst` vs `raw` | Resumed (3 s) | env / `img.currentSrc` / canvases |
|---|---|---|---|---|---|---|
| jin | 10 → 346 | 3/3/3 = 3 | top −592, bottom −256, opacity 0 | **0/0/0** vs 5 | 3/3/3 = 3 | jin / `jin_fullbody.webp` / 1 |
| claudio | 10 → 346 | 4/4/4 = 4 | top −566, bottom −230, opacity 0 | **0/0/0** vs 5 | 3/3/3 = 3 | claudio / `claudio_fullbody.webp` / 1 |
| dragunov | 10 → 346 | 3/3/3 = 3 | top −592, bottom −256, opacity 0 | **0/0/0** vs 5 | 3/3/3 = 3 | dragunov / `dragunov_fullbody.webp` / 1 |
| victor | 15 → 351 | 3/3/3 = 3 | top −561, bottom −225, opacity 0 | **0/0/0** vs 5 | 3/3/3 = 3 | victor / `victor_fullbody.webp` / 1 |
| lars | 15 → 351 | 3/3/3 = 3 | top −561, bottom −225, opacity 0 | **0/0/0** vs 5 | 3/3/3 = 3 | lars / `lars_fullbody.webp` / 1 |

(`gbc.raf = 0` in every window. Region top differs by 5 px between runs — scroll-settle variance, both runs fully in-viewport. Offscreen tops differ because the document clamp height differs slightly per route; all are fully above the viewport.)

**PASS 5/5** — correct environment, correct WebP source, one canvas, full pause/resume cycle, zero RAF-path layout reads on every route.

---

## 5. Test C — Route transitions and rapid switching (runtime)

### C1. Landing → character, with retargeting across the route change

1. Landing scrolled off (top −1000 → −108, opacity 0): **0/0 vs raw 4** (4 s) — paused.
2. `location.hash = '#jin'` while still at scrollY 1000 (stage region top −490 → −154, opacity 0): **0/0 vs raw 4** — the observer retargeted to the new region without producing a stale resume; the formation staying offscreen is respected across the route change.
3. Scroll to 500: **3/3 = raw 3** — resumes on visibility alone.

**PASS.**

### C2. Character → character while offscreen (no stale resume)

Baseline offscreen **0/0 = raw 3** → `#claudio` **0/0 vs raw 4** → `#dragunov` **0/0 vs raw 4**. Final state: `env: dragunov`, opacity 0, `canvasCount: 1`. **PASS** — paused env changes never restart the loop offscreen and never spawn a second canvas.

### C3. Rapid switching (duplicate-loop / stale-callback check)

1. **8-hop stage burst** (`victor → jin → claudio → dragunov → lars → victor → jin → claudio`, 450 ms spacing) while offscreen: after the burst **0/0 vs raw 4**; final `env: claudio`, 1 canvas.
2. **Landing ↔ character burst** (6 hops, 550 ms spacing): after the burst **engineRaf 4 = raw 4** with opacity 1; final `#victor`, `env: victor`, opacity 1, 1 canvas.

**PASS** — in no measurement window did `engineRaf` exceed `raw` (the single-RAF-loop invariant held under burst navigation), no stale transition callback resumed an offscreen formation, and exactly one canvas survived every transition.

---

## 6. Test D — Geometry discipline: no layout reads in the RAF or pointer paths (runtime + static)

### Static analysis

`src/graphics/engine.ts` now contains exactly **three** `getBoundingClientRect()` call sites, all on event/attach paths, none reachable from a frame:

| Line | Function | Reached from |
|---|---|---|
| 476 | `measureRegionRect()` | `refreshRegionRect()` ← scroll / resize / route change / observer attach / boot |
| 506 | `refreshArtRect()` | the same event set + `scheduleArtRectRefresh()` (`setTimeout(0)` from `artLoad()`) |
| 774 | `measureTargetVisible()` | `watchVisibilityTarget()` attach (L444) and the IntersectionObserver callback (L816) — observer cadence, never per-frame |

`frame()`, `artFrame()`, `formationViewport()`, and `onPointerMove` contain **no** `getBoundingClientRect` — asserted by 4 of the 7 new unit guards in `tests/rafScheduling.test.mjs`.

### Runtime counter windows (patched `getBoundingClientRect`, stack-classified)

| Window | `gbc.raf` (frame path) | `gbc.pointer` (pointer handler) | `gbc.engineEvent` (out-of-band) | Notes |
|---|---|---|---|---|
| Visible stage, 3 s | **0** | 0 | 0 | `engineRaf 3 = draws 3 = instanced 3 = raw 3` |
| Scroll (immediate + 100 ms debounce) | **0** | 0 | **4** | region pair + artwork pair, exactly as designed |
| Pointer sweep, 18 dispatches across/beyond the region | **0** | **0** | 0 | 1 `page` read = the test's own rect measurement script |
| Idle pointer, 5 s | **0** | 0 | 0 | `engineRaf 5 = draws 5 = raw 5` — loop never depends on pointer activity |
| Route change `→ #claudio`, 2 s | **0** | 0 | **5** | `setEnvironment` pair (2) + observer re-attach pair (2) + image-load `setTimeout(0)` refresh (1) |
| `resize` event (+150 ms debounce) | **0** | 0 | **4** | immediate pair + debounced pair; after it: `fx: webgl`, opacity 1, 1 canvas |
| Full-page capture (real viewport resize) | **0** | 0 | **6** | rendering intact after `resizeBackingStore` |

### Cache invalidation coverage (all measured, all out-of-band)

`refreshArtRect()` is invoked from: `onScroll` (immediate + 100 ms trailing), `onWindowResize` (immediate + 150 ms trailing), `setEnvironment` (alongside `refreshRegionRect`, including same-environment landing↔stage changes), `bootBackend`, `ensureHeroObserver` (target re-attach), and a `setTimeout(0)` scheduled by `artLoad()` on texture-upload success (timer cleared in `detachAll`). `teardownGl()` nulls `artUniform`. `refreshArtRect()` re-discovers `#<env> img` when the cached element is detached, so a stale element is never measured after a route change.

**PASS** — zero layout reads per rendered frame and per pointer event; every invalidation event class produced its expected out-of-band refresh count; no new observers or event listeners were added (one coalescing `setTimeout(0)` timer was).

---

## 7. Regression checks (runtime unless noted)

- **Pointer accuracy (P1–P5, `uniform2f` hook, zero layout reads in every dispatch):**
  - **P1** region center (392, 177) → activation wrote `(0.4994, 0.4992)` ≈ (0.5, 0.5); `gbc.total = 0`.
  - **P2** 60 px left of the region → deactivate path, **0** uniform writes; `gbc.total = 0`.
  - **P3** region top-left + 2 px → `(0.0026, 0.9932)` ≈ (0, 1) with the y-up WebGL origin — corner mapping correct against the **cached** rect; `gbc.total = 0`.
  - **P4** after all dispatches: `engineRaf 3 = draws 3` over 2.5 s (loop alive), `gbc` all zero.
  - **P5** landing (no region element): `pointercancel` forced deactivation, then pointermove (400, 300) → `(0.5, 0.4382)` = window-normalized legacy fallback branch, still correct; `gbc.total = 0`.
- **Wipe B-1 — environment change while PAUSED (the 2B.1.2 observation, resolved):** paused baseline **0/0/0 vs raw 3** → `__renderer.setEnvironment('lars')` → `syncRaf: 0`, no exception, `document.body.dataset.env` flips to `lars` immediately, canvas opacity stays 0 → 4 s after the call: **0/0/0 vs raw 4** (nothing animates offscreen) → scroll into view: **3/3/3 = raw 3**, `env: lars`, opacity 1, `fx: webgl`, 1 canvas (latest environment renders correctly) → scroll away: **0/0/0 vs raw 4** (re-pause works). **PASS.**
- **Wipe B-2 — environment change while VISIBLE:** `setEnvironment('jin')` from `lars` → `syncRaf: 0` (the loop was already pending — no duplicate schedule), during-wipe window **2/2/2 = raw 2**, after **3/3/3 = raw 3**, `env: jin`, opacity 1 — the wipe animates normally. **PASS.**
- **Wipe B-3 — scroll away MID-WIPE:** `setEnvironment('claudio')` + `scrollTo(99999)` in the same task → region top −566, opacity 0 → **0/0/0 vs raw 4** (wipe deferred, no forced offscreen animation) → scroll back: **3/3/3 = raw 3**, `env: claudio`, opacity 1, 1 canvas — the wipe snaps to the destination on resume. **PASS.**
- **Offscreen pause / visible resume:** Tests A, B, C1–C3 (above) — **PASS.**
- **Rapid route switching, single loop:** Test C3 — `engineRaf` never exceeded `raw` in any window; `syncRaf` always 0 when the loop was already running — **PASS.**
- **Tab visibility:** `__visLog` captured 10 `visibilitychange` flips (`hidden: true/false` pairs) during the session — the transient-hidden environment that caused the 2B.1.2 latch still occurs. The corrected bail (`frame` → `pauseLoop`) is statically verified and unit-guarded; the exact interleaving "rAF callback delivered while `document.hidden === true`" was not re-captured on demand this session (see §9). Carried static verification from 2B.1.2 Test D stands.
- **WebP delivery:** network capture shows `GET /assets/images/fullbody/{jin,claudio,dragunov,victor,lars}_fullbody.webp` all completed (304 revalidations), and every route's `img.currentSrc` matched its `*_fullbody.webp` (Test B). PNG siblings untouched. **PASS.**
- **Console:** only the pre-existing React `fetchPriority` warning — identical to prior phases; no new errors. **PASS.**
- **Layout shifts (CLS):** `PerformanceObserver('layout-shift')` over 3 hash changes, scroll top → bottom → top, a resize event, and a final route change: **0 entries, sum 0**. **PASS.**
- **Visual regression (6 screenshots archived in `artifacts/performance/phase-2b.2-screenshots/`):** `01-jin-artwork-glow.jpeg` — red glow halo correctly wrapped around the Jin artwork silhouette (proves `uArtRect` fed by `artUniform` renders identically to the old per-frame read); `02-claudio-fullpage.jpeg` — full page with blue glow, "Radiant Orbit" formation, dossier, footer; `03-victor-precision-dial.jpeg` / `04-lars-bolt-filament.jpeg` — correct signature formations and environment palettes; `05-landing-top.jpeg` — landing hero intact; `06-pointer-at-region-center.jpeg` — formation rendering with the pointer active. **PASS.**
- **Static gates (final, after all edits):** `npx tsc --noEmit` → exit 0; `npm test` → **16/16 pass** (9 pre-existing untouched + 7 new guards); `npm run build` (`tsc && vite build`) → exit 0, `dist/assets/index-D1rkIRUn.js` 213.70 kB (gzip 68.05 kB), CSS 39.78 kB (gzip 8.39 kB), built in 16.32 s.

---

## 8. Performance observations

- **Layout reads eliminated from the hot paths:** 0 `getBoundingClientRect` per rendered frame (was 1 per frame in `artFrame`) and 0 per pointer event (was 1 per `pointermove` inside the region) — measured across every window in §6, not estimated.
- **Scheduling is now provably single-loop:** `engineRaf == raw` in every visible window, `0` engine frames in every offscreen window, `syncRaf = 0` on every `setEnvironment` call (no double-schedule when running, no schedule when paused).
- **Offscreen cost stays at zero:** the wipe no longer keeps the loop alive offscreen (previously an in-flight wipe would render invisibly to completion); paused env changes cost 0 frames until resume, then snap.
- **No Lighthouse runs were performed this phase** (no comparable baseline was captured before the changes), therefore **no performance-score improvement is claimed**. The numbers above are direct runtime counters, not lab scores.
- **Instrumentation overhead note:** the prototype patches (`requestAnimationFrame`, `drawArrays*`, `getBoundingClientRect`, `uniform2f`) and stack capture were installed only for these test windows; counters were reset per window so idle test time does not contaminate measurements. Production code contains none of this instrumentation.

---

## 9. Failed, unavailable, or unverified tests

| Item | Status | Reason |
|---|---|---|
| Live capture of the exact "rAF delivered while `document.hidden === true`" race | **Unverified (statically guarded)** | The environment flaps visibility (10 flips logged) but the precise interleaving is probabilistic and was not re-triggered on demand. The fix path (`frame` entry zeroes `rafId`, hidden-bail routes through `pauseLoop()`, `startLoop` guards on `rafId`) is statically verified and unit-guarded; the healed behavior (paused `setEnvironment` → 0 frames → correct resume) is runtime-proven. |
| WebGL context-loss / restore and tier-0 recovery | **Not re-exercised this phase** | Code paths untouched by 2B.2; behavior carried from prior-phase verification. |
| IntersectionObserver fallback path | **Not re-triggered** | Fallback code unchanged; primary observer path exercised throughout Tests A–C. |
| `prefers-reduced-motion` and `pointer: coarse` branches | **Not retested** | Untouched by this phase (the coarse-pointer branch simply skips installing the pointer handler). |
| Lighthouse / lab performance comparison | **Not run** | No comparable baseline; no score claims made (§8). |
| Font-metric-driven layout invalidation | **Deliberately not handled (documented)** | Hero artwork position depends on fixed `--nav-h`/clamp sizing plus intrinsic `width`/`height` attributes on the `<img>` (layout reserved pre-load), not text metrics — no font listener added, per minimal-change scope. |
| Parallax-induced staleness of `artUniform` | **Accepted & documented, not corrected** | `.hero-inner` pointer parallax translates region and artwork together by ≤6 px (≤12 px worst-case delta between two cached rects). Same staleness class already shipped with the 2B.1.2 region cache; the owner's A3 list does not include parallax; no analytic correction or extra timer was added. |

---

## 10. Discovered defects

### Defect 1 — Pre-existing, proven this phase, fixed: RAF latching lost wipe-start signals while paused

- **Mechanism:** `frame()`'s entry bail `if (!running || document.hidden) return;` returned without rescheduling and without clearing `running`/`rafId`. A callback delivered during a transient `document.hidden === true` (this webview delivers exactly that — 10 visibility flips logged this session) therefore left **`running = true` with no pending rAF callback**. Every later `startLoop()` early-returned on `running`, swallowing the wipe-start signal from `setEnvironment()`.
- **Runtime evidence (collected before the fix):** while genuinely paused (`engineRaf 0`, raw ticker 4 frames/4 s, `hidden: false`, GL live — `fx: webgl`, environment already changed), `setEnvironment('victor' → 'lars')` produced `syncRaf: 0` and **0 frames / 0 draws over 4 s while the raw ticker ran 4 frames** — a pending callback would have fired. A later visibility flip through `pauseLoop()` healed the latch (resume then measured `engineRaf 4 = raw 4`), which is why 2B.1.2 saw an intermittent observation rather than a permanent stall. This confirms the 2B.1.2 "inconclusive micro-probe" was a **real scheduling defect (case 2), not expected deferral**.
- **Fix:** (1) `frame()` zeroes `rafId` first (the callback has been consumed), and on `document.hidden` calls `pauseLoop()` instead of a bare return — `running` can no longer stay latched without a pending callback; (2) `startLoop()` now guards on `if (rafId || document.hidden || !gl) return;` — `rafId` is the liveness source of truth and any future latch self-heals.
- **Verification:** unit guard ("the hidden-tab frame bail cannot latch running without a callback"), plus runtime B-1: paused `setEnvironment` now shows the *intended* deferral (0 frames, environment dataset updates synchronously, resume renders the final environment).

### Defect 2 — Pre-existing design conflict with the phase requirements, fixed: wipes forced animation offscreen

- **Mechanism (pre-fix):** three conditions kept the loop alive for wipes regardless of visibility — `frame` paused only when `!state.heroVisible && !wipe.active`; `setHeroVisible` restarted for `visible || wipe.active`; `setEnvironment` called `startLoop()` whenever `wipe.active`. This directly violates the requirement *"do NOT force offscreen animation just to complete a wipe."* (During 2B.1.2 observations this path was masked by Defect 1's latch; fixing the latch alone would have exposed it, so both were corrected together.)
- **Fix:** `frame` pauses **unconditionally** when `!state.heroVisible`; `setHeroVisible` gates `startLoop()` on `visible` alone; `setEnvironment` calls `startLoop()` only `if (state.heroVisible)`. The wipe state is never lost — it stays armed and the **first frame after resume snaps `k ≥ 1` to the final environment**.
- **Verification:** runtime B-1 (paused change → 0 frames → correct final env on resume), B-3 (scroll away mid-wipe → immediate pause → snap on resume), B-2 (visible wipe still animates normally). Unit guards assert all three call-site conditions.

### Defect 3 — Objective A, fixed: synchronous layout reads in the RAF and pointer paths

- `artFrame()` performed `artImg.getBoundingClientRect()` every frame; the pointer handler performed `region.getBoundingClientRect()` every `pointermove`.
- **Fix:** `artUniform: [x, y, w, h] | null` cache (normalized to the canvas box at measure time) consumed by `artFrame()` (zeroing the uniform when the image is missing/detached/unmeasured — identical behavior to the old detached-image path), and the pointer handler now uses the existing `cachedRegionRect`.
- **Verification:** §6 — 0 `raf`/`pointer`-classified reads in every runtime window; static guards; screenshots confirm the glow renders identically.

### Non-defects confirmed

- **Parallax staleness** (≤6 px / ≤12 px worst-case delta): accepted and documented, same class as the shipped 2B.1.2 region cache (§9).
- **Visibility flapping** (10 events): environmental behavior of the in-app browser; handled by the corrected pause/resume machinery, not by this phase.
- **React `fetchPriority` console warning:** pre-existing, unrelated, unchanged.

---

## 11. Confirmation — changes confined to approved scope

### `src/graphics/engine.ts` (the only source file modified this phase)

1. New state: `artUniform: [number,number,number,number] | null`, `artRectTimer`.
2. `artLoad()` — schedules `scheduleArtRectRefresh()` (`setTimeout(0)`, coalesced) after a successful texture upload; `artFrame()` — reads only `artUniform`, zero uniform when `!artImg || !artImg.isConnected || !artUniform`.
3. New `refreshArtRect()` (re-discovers `#<env> img`, measures out-of-band, nulls when invalid) + `scheduleArtRectRefresh()`.
4. Call sites: `onScroll` (immediate + kept 100 ms trailing), `onWindowResize` (immediate + kept 150 ms trailing), `setEnvironment` (with the existing `refreshRegionRect`), `bootBackend`, `ensureHeroObserver`; `teardownGl()` resets `artUniform`; `detachAll()` clears `artRectTimer`.
5. Pointer handler → `normalizePointerToRegion(..., cachedRegionRect)` (no layout read per event).
6. Latch fix: `frame()` zeroes `rafId` at entry and routes the hidden-bail through `pauseLoop()`; `startLoop()` guards on `rafId || document.hidden || !gl`.
7. Wipe deferral: `frame` pauses unconditionally offscreen; `setHeroVisible` starts only when visible; `setEnvironment` starts only when visible.

### `tests/rafScheduling.test.mjs` (new, untracked, **owner-approved this phase**)

7 source-level regression guards: no gBCR in `artFrame` / `frame` / `formationViewport` / pointer handler; the RAF latch invariant; wipe-deferral conditions; `refreshArtRect` invalidation call sites. Suite total: **16/16 passing** (9 pre-existing tests untouched).

### Explicitly unchanged this phase

- `Hero.tsx`, `Landing.tsx`, `Roster.tsx` — their diffs pre-date 2B.2 and were not touched (still modified, as required).
- Shaders, particle counts/formations, DPR/quality tiers, character formations, pointer design, artwork/assets, WebP/PNG delivery, canvas/renderer architecture (one canvas, one context, one RAF loop), hidden-tab pause/resume, formation-level offscreen pause/resume, context-loss/restore handling, tier-0 recovery, IntersectionObserver fallback, pagehide/disposal safety.
- No new observers or event listeners (only the existing handlers now refresh immediately, plus one coalescing `setTimeout(0)` cleared on detach).
- No package manifest, dependency, or Firebase configuration changes.

### Process confirmations

- No commit / push / merge / rebase / stash / clean / reset.
- Final `git status --short`: 4 modified + original untracked set + `tests/rafScheduling.test.mjs` (owner-approved).
- Prior-phase artifacts preserved: 5 `*_fullbody.webp` + PNGs, `.firebase/`, `.firebaserc`, `firebase.json`.
- `artifacts/` (this report + `phase-2b.2-screenshots/`) is gitignored and does not affect the working tree.

---

## 12. Final recommendation

**Phase 2B.2 objectives are complete and verified — recommend owner review, then proceed to Phase 2B.3 on approval.**

- **(A)** Both remaining layout reads are gone from the hot paths behind correct, event-driven invalidation caches — proven with stack-classified runtime counters (0 frame-path and 0 pointer-path reads across all windows) and 7 unit guards.
- **(B)** The paused `setEnvironment()` observation is root-caused (RAF latch, Defect 1), fixed, and re-specified as intentional wipe deferral (Defect 2) — the paused env change costs 0 frames, the latest environment renders correctly after resume, visible wipes animate normally, and mid-wipe scroll-away pauses immediately with a snap on resume.
- **(C)** All preserved behavior re-verified: landing + all five routes, offscreen pause/visible resume, rapid switching with a single loop and single canvas, pointer accuracy (numerically exact against the cached rects), WebP delivery, zero new console errors, zero layout shifts, and screenshots showing no visual regressions.
- **Gates:** `tsc` exit 0 · tests 16/16 · production build exit 0.
- **Unverified items** are listed explicitly in §9 and must not be read as passed.
- **No performance-score claims are made** (no comparable Lighthouse baseline, §8).

**Stop here for owner review before Phase 2B.3.**
