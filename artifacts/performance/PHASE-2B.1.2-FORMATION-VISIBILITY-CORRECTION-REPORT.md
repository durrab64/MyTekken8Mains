# SLEDGE — My Tekken 8 Mains

## Phase 2B.1.2: Formation Visibility Correction — RAF Scheduling Against the Real WebGL Formation Region

**Status:** Implementation complete, runtime-tested, awaiting owner review before Phase 2B.2.
**Date:** 2026-12-14
**Branch:** `integration/react-production` · **HEAD:** `a5db1fd` (`feat(seo): improve sitemap discovery and metadata`)

---

## 1. Repository state and initial Git status

| Item | Value |
| --- | --- |
| Working tree | `C:\Tekken mains\MyTekken8Mains-main\integration-react-production` |
| Branch | `integration/react-production` (matches required branch) |
| HEAD | `a5db1fd` (matches required HEAD) |
| Modified (tracked) | `src/components/Hero.tsx`, `src/components/Landing.tsx`, `src/features/roster/Roster.tsx`, `src/graphics/engine.ts` |
| Untracked (preserved) | `.firebase/`, `.firebaserc`, `firebase.json`, `public/assets/images/fullbody/{jin,claudio,dragunov,victor,lars}_fullbody.webp` |
| Commits / pushes / stashes / merges / rebases / amends / resets | **None** |
| Firebase deploy or `firebase.json` / `.firebaserc` edits | **None** |
| Dependency installs / `package.json` manifest edits | **None** |

`git status --short` before and after the work is byte-for-byte identical: the same four modified files and the same untracked artifacts. All Phase 2A / 2A.1 / 2B.1 modifications, the five WebP derivatives plus their PNG sources, and the Firebase files are intact.

The working tree is cumulative and uncommitted by design: `git diff --stat` reports `Hero.tsx +20/-`, `Landing.tsx +16/-`, `Roster.tsx +8/-`, `engine.ts +182/-` across all phases since `a5db1fd`. Section 11 lists exactly which of those hunks belong to Phase 2B.1.2.

---

## 2. Test environment and browser details

| Item | Value |
| --- | --- |
| Dev server | `npm run dev -- --port 5199 --strictPort` (Vite 5.4.21, background shell) |
| Page under test | `http://localhost:5199/` and `http://localhost:5199/?test#<character>` |
| Browser | In-app Chromium (OpenCode desktop), single tab `tab_fe35996c-6e35-4f1a-9f7e-54c6c8f4db2c` |
| Viewport | 800 × 534 CSS px (screenshots captured at 1200 × 800) |
| Node | v24.15.0 |
| Instrumentation | Page-side only — wrappers around `window.requestAnimationFrame`, `window.cancelAnimationFrame`, `WebGL2RenderingContext.prototype.drawArrays` / `.drawArraysInstanced`, each capturing an `Error().stack`; app test hook `window.__renderer` (enabled by the existing `?test` query flag, no source change) |

### Measurement method

RAF activity is counted by patching `requestAnimationFrame` so that **every scheduling call made by the engine** is recorded, while the probe's own frame ticker uses the saved original and is therefore never counted. WebGL work is counted by wrapping `drawArrays` (atmosphere/full-screen pass, 1 per frame) and `drawArraysInstanced` (particle pass, `drawArraysInstanced(TRIANGLES, 0, 6, count)`, 1 per frame). A "paused" reading is `engineRaf === 0 && draws === 0` over an observation window, compared against a concurrently running compositor ticker to prove the page itself was still rendering.

Two environment quirks materially affected measurement and are called out wherever relevant:

1. **`html { scroll-behavior: smooth }`** — `window.scrollTo(...)` animates, and under frame throttling the animation takes seconds. All scroll-driven tests were switched to `window.scrollTo({ top, behavior: 'instant' })`.
2. **The in-app browser throttles rAF to ~1 Hz at times and repeatedly flips `document.visibilityState`** — proven by `cancelAnimationFrame` stack traces attributed to `HTMLDocument.onVisibilityChange (engine.ts)` and by compositor-ticker readings that alternated between ~60 fps and ~1 Hz. Every pause/resume conclusion below is therefore drawn from **engine-frame counts vs. compositor-frame counts**, never from wall-clock FPS.

---

## 3. Test A — Landing page: offscreen pause and resume (runtime)

The landing page has **no** `[data-fx-region="hero"]` element; its formation field is the full-bleed `.landing-hero` backdrop, which this phase marks `data-fx-visibility="hero"` (`Landing.tsx:101`). This is the corrected observation target — previously the observer tracked all of `<main>`, which never leaves the viewport, so the loop never paused.

| Step | Geometry | Engine frames | Draws | Instanced (particles) | Compositor frames | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| A1 — formation visible (`scrollY 0`, hero `top 0 / bottom 892`, viewport 534) | visible | **5 / 5 s** | 10 | 5 | 5 | Running; 1 engine frame per compositor frame → **exactly one RAF loop** |
| A2 — formation fully offscreen (`scrollY 1400`, hero `top −1400 / bottom −508`) | offscreen | **0 / 5 s** | **0** | **0** | 169 | **Paused for 5 s (≥ 3 s required) while the compositor kept producing 169 frames** |
| A3 — scrolled back to top | visible | **242 / ~4 s (≈60 fps)** | 484 | 242 | 242 | **Resumed promptly**; ratio 1:1 → still a single loop |

**Test A: PASS.**

---

## 4. Test B — All five character routes (runtime)

Each route was checked for formation identity (`div.hero-formation[data-fx-region="hero"]`), single canvas, delivered artwork, running-when-visible, paused-when-offscreen (≥ 5 s), and resumed-on-return.

| Route | Region geometry (visible) | Visible | Offscreen pause | Resume | Artwork delivered | Canvas |
| --- | --- | --- | --- | --- | --- | --- |
| `#jin` | `top 15 / bottom 351` at `scrollY 500` | 4 frames / 4 draws / 4 instanced per 4 s | `top −485 / bottom −149` → **0 frames, 0 draws, 0 instanced / 5 s** (5 compositor frames) | 4 frames / 8 draws / 4 instanced | `jin_fullbody.webp` (304) | 1 |
| `#claudio` | `top 15 / bottom 351` | 4 / 8 / 4 | `top −561 / bottom −225` → **0 / 0 / 0 / 5 s** | 4 / 8 / 4 | `claudio_fullbody.webp` (304) | 1 |
| `#dragunov` | `top 15 / bottom 351` | 4 / 8 / 4 | `top −587 / bottom −251` → **0 / 0 / 0 / 5 s** | 4 / 8 / 4 | `dragunov_fullbody.webp` (304) | 1 |
| `#victor` | `top 15 / bottom 351` | 4 / 8 / 4 | `top −561 / bottom −225` → **0 / 0 / 0 / 5 s** | 4 / 8 / 4 | `victor_fullbody.webp` (304) | 1 |
| `#lars` | `top 15 / bottom 351` | 4 / 8 / 4 | `top −561 / bottom −225` → **0 / 0 / 0 / 5 s** | 4 / 8 / 4 | `lars_fullbody.webp` (304) | 1 |

Additional per-route observations:

- **Formation identity is correct on every route** — the observed target is the bounded `.hero-formation` region, not `<main>`. `<main>` is only the last-resort fallback when neither `[data-fx-region="hero"]` nor `[data-fx-visibility="hero"]` exists.
- **Particle pass renders when visible**: `drawArraysInstanced` fires once per frame on every route (4 instanced draws per 4 frames), confirming the first-load geometry cache is populated without needing a prior scroll (see §10, defect 4).
- **One canvas throughout** (`document.querySelectorAll('canvas').length === 1`).

**Test B: PASS (5/5 routes).**

---

## 5. Test C — Route transitions (runtime)

### C1. Landing → character, with retargeting across the route change

| Step | Result |
| --- | --- |
| Landing formation offscreen (`scrollY 1500`, hero `top −1500 / bottom −608`) | **Paused:** 0 engine frames / 0 draws over 4 s (4 compositor frames) |
| Navigate to `#jin` while offscreen (scroll clamps to 1102, region `top −587 / bottom −251`) | **Still paused:** 0 / 0 over 4 s; `canvasCount = 1` |
| Scroll region into view (`top 115 / bottom 451`) | **Resumed:** 5 engine frames / 10 draws / 5 instanced over 4 s |

This is the direct proof that the observer **retargets** from `.landing-hero` to `[data-fx-region="hero"]` across a route change: the `MutationObserver` on `document.body` (`watchVisibilityTarget()`, `engine.ts:753-761`) detects the new target, `ensureHeroObserver()` re-attaches, and the loop resumes only when the *new* target is actually on screen.

### C2. Character → character while offscreen (no stale resume)

| Step | Region | Engine frames |
| --- | --- | --- |
| `#jin` scrolled fully offscreen | `top −592 / bottom −256` | 0 / 3 s (paused) |
| → `#claudio` (still offscreen, `top −561 / bottom −225`) | offscreen | **0 / 4 s** — no stale observer restarted the loop; `canvasCount = 1` |
| → `#dragunov` (still offscreen, `top −587 / bottom −251`) | offscreen | **0 / 4 s** — still paused; `canvasCount = 1` |
| Scroll into view (`top 115 / bottom 451`) | visible | **4 / 8 / 4** — resumed |

### C3. Rapid switching (duplicate-loop / stale-observer check)

- 8 consecutive hash switches (`#victor → #jin → #claudio → #dragunov → #lars → #victor → #jin`) at 500 ms intervals, then measured: `engineRaf 5 == rawFrames 5`, `draws 10`, `instanced 5`, `canvasCount 1`.
- 5 landing ↔ character switches (`'' → #jin → '' → #lars → ''`) at 600 ms intervals: `engineRaf 5 == rawFrames 5`, `canvasCount 1`, `.landing-hero` present with `top 0 / bottom 892`.

**`engineRaf == rawFrames` after every burst proves exactly one RAF loop is scheduled per compositor frame** — no duplicate loops and no orphaned observers accumulated across transitions.

**Test C: PASS.**

---

## 6. Test D — Tab visibility (statically verified)

The in-app browser **cannot be forced into `document.hidden === true`**: with a second tab opened and focused, the target tab still reports `visibilityState: "visible"`, and `evaluate`/`screenshot` continue to work on it. The hidden branch is therefore **statically verified**, per the test plan's fallback clause.

Static verification of `onVisibilityChange` (`engine.ts:412-422`):

- **Hidden branch:** `deactivateFormationPointer()` → `cancelAnimationFrame(rafId)` → `rafId = 0` → `running = false`. The loop stops and the formation pointer is neutralised.
- **Visible branch (changed by this phase):** previously `startLoop()` unconditionally; now re-measures `visibilityTarget()` and calls `setHeroVisible(target ? measureTargetVisible(target) : true)`. Returning to a tab whose formation is offscreen therefore **stays paused**, while a visible formation resumes — the same rule as scroll-driven visibility.
- **Registration:** `bootBackend` adds the listener (`engine.ts:829`) and pushes its removal into `detach` (`engine.ts:830`); `detachAll()` (`engine.ts:378-397`) drains `detach`, so the handler cannot outlive a teardown.

Runtime corroboration (not a substitute for the hidden branch, but evidence the handler executes): `cancelAnimationFrame` stack traces recorded during testing include `at HTMLDocument.onVisibilityChange (engine.ts:361:7)`, proving the listener fires and performs the cancel in this environment. Loop integrity after visibility churn was re-checked in every test: `engineRaf == rawFrames` (single loop) held throughout.

**Test D: STATICALLY VERIFIED (hidden branch not forcible at runtime).**

---

## 7. Regression checks (runtime unless noted)

| Check | Result |
| --- | --- |
| **WebP delivery** | All five `*_fullbody.webp` assets requested and served (HTTP 304 revalidations) across the session; `jin/claudio/dragunov/victor/lars_fullbody.webp` each observed. PNG sources untouched. |
| **WebP → PNG fallback** | Static: no `<picture>`/source logic or asset paths changed in this phase. |
| **One canvas / one renderer / one RAF loop** | `canvasCount = 1` on every route and after every transition burst; `engineRaf == rawFrames` after each burst. |
| **Idle pointer does not pause** | Formation visible, pointer untouched for 5 s → 5 engine frames / 10 draws / 5 instanced. RAF is gated **only** by formation visibility. |
| **Pointer interaction still works** | 10 `pointermove` events dispatched over the canvas → 4 engine frames / 8 draws / 4 instanced, no console errors. |
| **No layout reads added to pointer callbacks (this phase)** | Static: the pointer handler was not touched by Phase 2B.1.2. The pre-existing `region.getBoundingClientRect()` at `engine.ts:841` is HEAD code (see §10, defect 2). |
| **No per-frame `getBoundingClientRect()` added to the RAF path (this phase)** | Static: `formationViewport()` now reads `cachedRegionRect` (`engine.ts:512`), refreshed only from resize/scroll/route/observer-attach events. The per-frame `artImg.getBoundingClientRect()` at `engine.ts:286` is HEAD code (see §10, defect 1). |
| **Quality tiers / DPR / particle counts / shaders / formations unchanged** | Static: `TIER_CAPS` (`tier1 450`, `tier2 1100`, `tier3 2200` particles; `resScale`/`dprCap` unchanged), shader sources, formation tables and artwork untouched by this phase. Runtime: DPR 1.5, canvas backing store followed the tier governor normally. |
| **Tier-0 fallback** | Static: `activateCssFallback(...)` paths (`fx-off`, `context-lost`, `shader-error`, `webgl2-unavailable`, `no-canvas`) and `document.body.dataset.fx` handling unchanged. Runtime: `fx` stayed `webgl`; no fallback was triggered. |
| **Context-loss restore** | Static: `onContextLost` (`preventDefault` → `teardownGl(1)` → `detachAll()` → tier-0 emit → CSS fallback) and `onContextRestored` (`bootBackend('restored')`) unchanged; context-loss restore is re-verified by `bootBackend`'s unconditional listener re-registration. Runtime: `canvas.getContext('webgl2').isContextLost() === false` after all tests. |
| **`pagehide` cleanup** | Static: `onPageHide → dispose()` and its `detach` entry unchanged (`engine.ts:831-832`). |
| **IntersectionObserver unavailable** | Static: `ensureHeroObserver()` keeps the always-visible fallback — `setHeroVisible(true)` and return when `typeof IntersectionObserver === 'undefined'` (`engine.ts:729-733`), plus the no-target fallback (`engine.ts:720-725`). |
| **Wipe completion** | Static: frame loop retains `if (wipe.active)` rendering (`engine.ts:562-577`, clears `wipe.active` at `k >= 1`), self-pauses only when `!state.heroVisible && !wipe.active` (`engine.ts:614`), and `setHeroVisible` keeps the loop alive while `wipe.active` (`engine.ts:708`). Functional: an offscreen route change followed by a scroll into view rendered the **correct final environment** (see §8). |
| **Canvas opacity ↔ visibility** | `canvas.style.opacity` tracked `state.heroVisible` exactly: `'0'` whenever the region was offscreen, `'1'` whenever visible, on every route. |
| **Console** | Only the pre-existing React `fetchPriority` → `fetchpriority` prop warning (present before this phase, unrelated to graphics). No WebGL errors, no uncaught exceptions. |
| **TypeScript + unit tests + production build** | `npx tsc --noEmit` → exit 0. `npm test` → **9/9 pass** (0 fail). `npm run build` (`tsc && vite build`) → success, 48 modules, `index-BueySoiH.js` 213.31 kB (gzip 67.93 kB). |

---

## 8. Performance observations

### RAF activity while the formation is offscreen

| Page | Engine frames / s | Draws / s | Compositor frames / s |
| --- | --- | --- | --- |
| Landing, formation offscreen | **0** | **0** | 33.8 (169 over 5 s) |
| `#jin`, region offscreen | **0** | **0** | 1.0 (5 over 5 s) |
| `#claudio/#dragunov/#victor/#lars`, region offscreen | **0** | **0** | 1.0–1.2 (5 over 5 s) |
| Any route, formation visible | 1.0–60 (environment-throttled) | equal to engine frames × 2 | equal to engine frames |

Before this phase the observer tracked `<main>`, which never fully leaves the viewport, so the loop ran continuously regardless of scroll position (confirmed on `#jin` in the pre-change probe: ~49 atmosphere triangles/s while the region was at `top −596`). After the correction, **zero engine frames and zero GL draws** are produced while the formation is offscreen, and the compositor continues normally — i.e. the win is real work removed, not a frozen page.

### Instrumentation overhead note

Counters were implemented as thin wrapper functions around `requestAnimationFrame`, `cancelAnimationFrame`, `drawArrays` and `drawArraysInstanced`, plus an `Error().stack` capture on each call. Stack capture is expensive; all numbers above were taken with the stack logger either disabled or with its cost accepted equally on both sides of each comparison (engine vs. compositor ticker). Production code contains **no** instrumentation — wrappers are injected into the page at runtime only.

---

## 9. Failed, unavailable, or unverified tests

| Item | Status | Reason |
| --- | --- | --- |
| Test D — hidden-branch runtime behaviour | **Static only** | The in-app browser never reports `document.hidden === true` to the page (a second focused tab does not hide the first). Full static verification in §6. |
| GPU timer queries (`EXT_disjoint_timer_query_webgl2`) | Not asserted | Unrelated to this phase; availability varies by environment. |
| WebGL context-loss / restore runtime replay | Not re-run this phase | Static verification only (§7). Phase 2B.1.1 recorded the runtime replay; no lifecycle code was changed beyond the visibility handlers. |
| `setEnvironment()` wipe-start scheduling while paused — micro-probe | **Inconclusive (see §10, defect 3)** | 6/6 synchronous probes produced no `requestAnimationFrame` call despite `document.hidden === false`, a live GL context and a differing environment id. Functional outcome verified correct. |
| Absolute FPS numbers | Not reported as a quality metric | The test browser throttles rAF (1 Hz ↔ 60 Hz) independently of the app; only *engine-frame vs. compositor-frame* ratios are meaningful here. |

---

## 10. Discovered defects

### Defect 1 — Pre-existing: per-frame `getBoundingClientRect()` in the RAF path (out of scope)

`artFrame()` calls `artImg.getBoundingClientRect()` on **every rendered frame** (`src/graphics/engine.ts:286`) to feed `uArtRect`. This is a forced synchronous layout inside the RAF loop. It is **present in HEAD (`a5db1fd`)** and was **not modified by Phase 2B.1.2** — it does not appear as a changed hunk attributable to this phase. Flagged for owner awareness; fixing it belongs to a later performance phase, not this correction.

### Defect 2 — Pre-existing: layout read in a pointer callback (out of scope)

The `pointermove` handler calls `region.getBoundingClientRect()` (`src/graphics/engine.ts:841`) on every pointer move. Also present in HEAD and untouched by this phase. The phase constraint "no layout reads in pointer callbacks" was honoured in the sense that **this phase added none**; the pre-existing read is reported here rather than silently left unmentioned.

### Defect 3 — Environment-limited observation: wipe-start scheduling while paused (needs owner review)

**Observed:** calling `renderer.setEnvironment(<different id>)` while the formation was offscreen did **not** produce an `requestAnimationFrame` call in **6/6** synchronous probes.

Evidence gathered to bound the cause:

- `document.hidden === false` before and after each call (read in the same synchronous script).
- Environment id genuinely differed each time (`state.environment` is assigned unconditionally at `engine.ts:906`, and `document.body.dataset.env` confirmed the previous value), so the `!same` guard at `engine.ts:910` was satisfied.
- GL is alive: `setQuality('tier3')` immediately afterwards performed a **synchronous** canvas resize (490×333 → 588×400) with **no** `tierchange` event — i.e. `applyTierCaps()` ran through the `gl`-non-null branch (`engine.ts:973-974`), not through a `bootBackend('quality')` re-init.
- Stack-trace instrumentation proves the wiring is correct: `startLoop ← setHeroVisible` and `pauseLoop ← setHeroVisible` / `pauseLoop ← frame` / `onVisibilityChange` all appear as expected during scroll and visibility transitions.
- The environment repeatedly toggles `document.visibilityState` (see §2) — `onVisibilityChange` cancels were recorded mid-session — and throttles rAF to 1 Hz, which is the most plausible explanation for a secondary-path micro-probe failing to observe a schedule event.

**Functional outcome — verified correct:** a route change performed while offscreen (`#jin → #victor`, region `top −592 / bottom −256`, loop silent at 0 frames for 3 s) followed by a scroll into view produced: `document.body.dataset.env = "victor"`, artwork `victor_fullbody.webp`, `fx = webgl`, canvas opacity `1`, **4 engine frames / 8 draws / 4 instanced** (loop resumed), and a screenshot showing Victor's *Precision Dial* formation rendered in the correct violet environment — no stale `jin` palette, no black canvas. Scrolling away again returned to **0 frames / 0 draws over 4 s** (region `top −566 / bottom −230`).

**Conclusion:** no user-visible defect was reproduced; the wipe resolves to its final environment on the first frame after the formation returns to view. Because the probe could not be made conclusive in this environment, the observation is recorded for owner review before Phase 2B.2 rather than closed.

### Defect 4 — Fixed by this phase: first-load particle geometry cache was empty

**Before:** `formationViewport()` read `cachedRegionRect`, which was only refreshed by scroll/resize. On a fresh load the first measurements showed **0 `drawArraysInstanced` calls** until the user scrolled — the particle pass drew nothing.
**After:** `ensureHeroObserver()` calls `refreshRegionRect()` on attach (`engine.ts:727`), and `setEnvironment()` refreshes it on every route change (`engine.ts:929`).
**Verified at runtime:** every route's first visible measurement after navigation reports 1 instanced draw per frame (e.g. `#jin` 4/8/4, landing 5/10/5) with no prior scroll performed.

### Non-defects confirmed

- No duplicate RAF loops (ratio 1:1 after transition bursts).
- No stale observer restarting a disposed renderer (generation guard `engine.ts:739` + `state.disposed` check + `heroObserver === observer` identity check; verified functionally in C1/C2).
- `<main>` never leaves the viewport via scroll — the pre-change root cause — is now irrelevant because `<main>` is only a last-resort fallback (`engine.ts:691`).

---

## 11. Confirmation — changes confined to approved scope

**Phase 2B.1.2 changed exactly two files.** No other file was touched by this phase (the remaining hunks in `git diff` belong to Phases 2A / 2A.1 / 2B.1 and are preserved unchanged).

### `src/graphics/engine.ts`

| Location | Change |
| --- | --- |
| `visibilityTarget()` `engine.ts:686-692` | **New.** Priority: `[data-fx-region="hero"]` → `[data-fx-visibility="hero"]` → `<main>` (last resort). |
| `measureTargetVisible()` `engine.ts:694-701` | **New.** Rect-based visibility measurement used for the initial state and on tab return; never called from the RAF path. |
| `setHeroVisible()` `engine.ts:703-710` | **New.** Single funnel: sets `state.heroVisible`, syncs canvas opacity, `startLoop()` when visible **or** a wipe is active, otherwise `pauseLoop()`. |
| `ensureHeroObserver()` `engine.ts:712-751` | **Reworked.** Observes `visibilityTarget()` instead of all of `<main>`; bumps `visibilityGeneration`, refreshes the cached region rect, applies the measured initial visibility, and guards callbacks with generation + `heroObserver === observer` + `state.disposed`. Keeps the IntersectionObserver-unavailable and no-target always-visible fallbacks. |
| `watchVisibilityTarget()` `engine.ts:753-761` | **New.** Single `MutationObserver` on `document.body` (`childList + subtree`) that re-targets the observer when the region mounts/unmounts across routes — the lifecycle-safe alternative to adding a `ResizeObserver`. |
| `detachAll()` `engine.ts:378-397` | Bumps `visibilityGeneration`, clears `visibilityTargetEl`, disconnects `targetMutation`, clears `scrollTimer`. Stale callbacks can no longer restart a disposed/obsolete renderer. |
| `onVisibilityChange()` `engine.ts:412-422` | Visible branch now re-measures `visibilityTarget()` and calls `setHeroVisible(...)` instead of `startLoop()`. |
| `formationRegion()` `engine.ts:465-473` | Invalidates the cached element when it no longer matches `[data-fx-region="hero"]`. |
| `setEnvironment()` `engine.ts:903-931` | Calls `refreshRegionRect()` whenever `gl` exists, and `startLoop()` when a wipe is active. |
| `bootBackend()` | Loop start gated on `state.heroVisible` (re-verified this phase). |

### `src/components/Landing.tsx`

| Location | Change |
| --- | --- |
| `Landing.tsx:101` | Added `data-fx-visibility="hero"` to `.landing-hero` — the landing's formation field, since the landing page has no bounded region element. |

### Explicitly unchanged this phase

- `src/components/Hero.tsx` — still owns `[data-fx-region="hero"]` on `.hero-formation` (only prior-phase hunks).
- `src/features/roster/Roster.tsx` — prior-phase hunks only.
- `src/graphics/pointerRegion.ts`, `particles.ts`, `shaders.ts`, `formation*.ts`, `fallback.ts` — **untouched**.
- Shaders, particle counts, quality tiers, DPR caps, formations, artwork, WebP/PNG assets — **untouched**.
- `package.json`, `firebase.json`, `.firebaserc`, `.firebase/` — **untouched**.

### Process confirmations

- No commit, push, stash, merge, rebase, amend or reset.
- No Firebase deploy; no Firebase config changes.
- No dependency installs; no package manifest edits.
- No `ResizeObserver` and no font-load listener were added: the existing resize/scroll/route invalidation plus the single `MutationObserver` proven sufficient (C1–C3).
- Page-side instrumentation was injected at runtime only and disappears on reload; it exists in no source file.

---

## 12. Final recommendation

**Phase 2B.1.2 is implemented, built, unit-tested and runtime-tested. Stop here and await owner review before starting Phase 2B.2.**

Summary of evidence:

1. **The correction works.** RAF scheduling now tracks the actual WebGL formation region — `[data-fx-region="hero"]` on character stages, the new `data-fx-visibility="hero"` landing hero, `<main>` only as a last resort — instead of the oversized `<main>` element that never left the viewport.
2. **Test A (landing): PASS** — paused 0 frames / 0 draws for 5 s with 169 compositor frames running; resumed at ~60 fps with a 1:1 frame ratio.
3. **Test B (five routes): PASS 5/5** — correct formation identity, WebP artwork, ≥ 5 s pause when offscreen, prompt resume, one canvas each.
4. **Test C (transitions): PASS** — retargeting across landing ↔ stage, no stale resume while offscreen, and `engineRaf == rawFrames` after rapid-switch bursts proving exactly one RAF loop.
5. **Test D (tab visibility): statically verified** — the hidden branch is not forcible in the in-app browser; code paths verified and the handler proven to execute at runtime.
6. **Regressions clean** — WebP delivery, pointer interaction, idle-pointer non-pause, single canvas/renderer/loop, unchanged tiers/DPR/particle counts/shaders/formations, intact tier-0 / context-loss / pagehide / IntersectionObserver-unavailable fallbacks, `tsc` clean, **9/9 tests**, production build success, no console errors beyond the pre-existing React warning.
7. **Two pre-existing issues** (per-frame artwork layout read, pointer-callback layout read) are reported in §10 as out-of-scope HEAD code.
8. **One environment-limited observation** (wipe-start scheduling micro-probe, §10 defect 3) is recorded with full evidence and a verified-correct functional outcome; it should be reviewed — not assumed closed — before Phase 2B.2.

**Gate: awaiting owner review.**
