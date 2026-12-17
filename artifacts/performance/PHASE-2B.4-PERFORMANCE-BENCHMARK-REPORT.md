# Phase 2B.4 — Production-Build Performance Benchmark & Validation Report

**Project:** SLEDGE — My Tekken 8 Mains
**Repository:** `C:\Tekken mains\MyTekken8Mains-main\integration-react-production`
**Branch:** `integration/react-production`
**Expected HEAD:** `a5db1fd0c3c17e11225f2cd987a6e4bdab6a3f59`
**Phase:** 2B.4 (audit & benchmarking only — **no application source code modified**)
**Status:** Complete — awaiting owner review. Phase 2B.5 **not** started.

---

## 1. Executive Summary

Phase 2B.4 benchmarked the Phase 2B.3 production build (`npm run build` output served by `vite preview` on `http://localhost:4174/`) with **18 Lighthouse 13.8.0 runs** (6 configurations × 3 runs, medians reported), six-route interactive benchmarking, an OS-level CPU contention test, and a full WebGL lifecycle battery — all against the production build, never the dev server.

**Headline results (medians):**

| Configuration | Score | FCP | LCP | TBT | CLS | SI | Payload |
|---|---:|---:|---:|---:|---:|---:|---:|
| Desktop standard | **78** | 1.03 s | 1.16 s | 102 ms | 0.017 | 1.79 s | 899 KiB |
| Desktop + CPU 4× | 36 | 3.08 s | 3.21 s | 1,061 ms | 0.012 | 3.18 s | 899 KiB |
| Desktop + slow network | 48 | 1.84 s | 4.14 s | 358 ms | 0.017 | 3.61 s | 899 KiB |
| Mobile standard (4× CPU + slow 4G) | 41 | 5.05 s | 5.63 s | 1,290 ms | 0 | 5.86 s | 899 KiB |
| Mobile + CPU 4× only | 56 | 3.75 s | 3.75 s | 1,276 ms | 0 | 3.75 s | 899 KiB |
| Mobile + slow network only | 73 | 1.82 s | 4.21 s | 413 ms | 0 | 3.97 s | 899 KiB |

**Verdict:** SLEDGE is genuinely fast under standard desktop conditions (score 78, LCP 1.16 s = "good", TBT 102 ms, 0 long tasks in interactive testing, 0 console errors, CLS ≈ 0). Performance degrades predictably under CPU and network throttling, with **mobile LCP (4.2–5.6 s) the only metric class clearly in "poor" territory**. No critical or stability bottlenecks were found. Six findings were classified (1 High, 2 Medium, 3 Low) — **none were fixed in this phase**; all are candidates for owner-gated Phase 2B.5 decisions (§11–12).

The only credibly comparable historical delta is **page payload: 5,686 KiB (Dec 11) → 899 KiB now (−84 %)**, attributable to Phase 2A/2A.1 WebP conversion. All other Dec-11 comparisons are confounded by lab/build/version differences and are presented without improvement claims (§10).

---

## 2. Phase 2B.3 Report Review Findings

Read: `artifacts/performance/PHASE-2B.3-PERFORMANCE-PROFILING-AND-OPTIMIZATION-REPORT.md` (all 15 sections present). All six `phase-2b.3-screenshots/` inspected.

**2.1 Canvas-box cache invalidation** — Refresh points verified in `src/graphics/engine.ts`: `resizeBackingStore()` (boot via `applyTierCaps`, debounced window resize, DPR `matchMedia` change), immediate `onWindowResize()` path, one-time lazy fallback in `formationViewport()`, reset in `teardownGl()`. Covers resize, viewport, DPR and teardown. *Observation (low, no action):* a canvas CSS-box change that fires **no** `resize` event (e.g. visualViewport-only pinch zoom) would leave the cache stale until the next resize — in practice a full-bleed `position:fixed` canvas tracks the layout viewport, which always fires `resize`. Not reopening implementation work.

**2.2 `stoppedByQuality` behavior** — Set only by `setQuality('tier0')`; consulted only in the re-boot condition (`!state.disposed && (state.initialized || state.stoppedByQuality)`); cleared on successful `bootBackend` and in `dispose()`. `onContextLost` never sets it (regression test 5), so a lost context still cannot be resurrected by `setQuality` alone; `onContextRestored` boots via `initialized=true`. Tier transitions (`applyTierCaps`/`governTier`) do not touch the flag. Runtime-verified in this phase on the production build (§9): `tier0 → tier3` and `tier0 → tier2` both recover; context loss/restore unaffected. **No concerns.**

**2.3 Before/after profiling comparability** — Same tab, viewport (800 × 534), instrumentation, window durations, scenario order; GL call counts byte-identical before/after (workload parity); dev and production both measured. Caveats acknowledged in 2B.3: ~1 Hz in-app rAF throttle → n = 2–6 frames per window (the 12.6× S4b delta far exceeds noise; S1 0.10 → 0.18 ms is noise-level); Dec-11 PSI explicitly not comparable. **Comparable with documented caveats — no concerns.**

**2.4 Screenshots** — All six 2B.3 screenshots support the visual-regression claim (correct artwork, formations clipped to region with grid, per-character atmospheres, no layout defects). Lifecycle claims are behavioral (frame-counter assertions), not screenshot-provable; nothing in the screenshots contradicts them. **No concerns.**

**Overall: no concerns warrant reopening implementation work.** One carried observation (stale-box edge case above) is recorded for the owner only.

---

## 3. Environment and Hardware Details

| Item | Value |
|---|---|
| OS | Windows 10 Home, 10.0.19045 (Build 19045) |
| CPU | AMD Ryzen 5 7430U, 6 cores / 12 logical, 2301 MHz |
| RAM | 7.4 GB |
| GPU | Parsec Virtual Display Adapter (virtual GPU) — headless Chrome used SwiftShader (`--enable-unsafe-swiftshader`) for WebGL2 |
| In-app browser (interactive tests) | Chromium **152.0.7977.167**, viewport 800 × 534, DPR 1.5, screen 1280 × 720, `hardwareConcurrency` 12, `deviceMemory` 8, storage empty (0 local / 0 session keys), no user extensions |
| Browser (Lighthouse) | Google Chrome **158.0.8127.108**, `--headless=new --enable-unsafe-swiftshader --disable-dev-shm-usage`, fresh temp profile per run (no extensions, cache cleared — Lighthouse defaults) |
| Lighthouse | **13.8.0**, one-time approved `npx lighthouse` (npx cache only; `node_modules/lighthouse` absent, `package.json`/lockfile untouched) |
| Production build | `npm run build` output from Phase 2B.3 (vite 5.4.21; 213.88 kB JS / 39.78 kB CSS), served by `vite preview` on `http://localhost:4174/` (HTTP 200 verified this phase) |
| Desktop emulation | 1350 × 940, DPR 1, `formFactor: desktop` |
| Mobile emulation | 412 × 823, DPR 1.75, `formFactor: mobile` (Lighthouse defaults) |
| Throttling method | `simulate` (Lantern modeled metrics — see §13) |
| Extensions disabled | Yes (fresh headless profile each Lighthouse run) |
| Clean session | Yes for Lighthouse (default fresh profile + cache disabled); in-app browser storage empty at session start |
| Machine state | Idle during the 18-run matrix window (17:53–17:57 local; only the agent's text-only activity running); **deliberately loaded** during the §7 CPU-contention test; production preview + dev server processes resident throughout |
| Production URL | `https://mytekken8mains.web.app/` — **not** benchmarked (phase scoped to the local production build; live deploy state unknown and unmodified) |

---

## 4. Benchmark Methodology

1. **Lighthouse matrix (§5–7):** 6 configurations × 3 runs, sequential (one at a time, no parallel benchmark work), JSON output, **medians reported** (raw per-run values retained):

   | ID | Form factor | rtt / throughput | CPU slowdown |
   |---|---|---|---|
   | d1 desktop-standard | desktop | 40 ms / 10,240 kbps | 1× |
   | d2 desktop-cpu | desktop | 40 ms / 10,240 kbps | **4×** |
   | d3 desktop-network | desktop | **150 ms / 1,638.4 kbps** | 1× |
   | m1 mobile-standard | mobile | 150 ms / 1,638.4 kbps | 4× |
   | m2 mobile-cpu | mobile | 0 ms / 100,000 kbps | **4×** |
   | m3 mobile-network | mobile | **150 ms / 1,638.4 kbps** | 1× |

   Configs: `artifacts/performance/lighthouse-configs/*.json`; parser: `lighthouse/summarize.mjs` → `lighthouse/summary.json` (includes raw arrays); LCP element identified per run via `lcp-breakdown-insight`.
2. **Character-route benchmarking (§8):** production build in the in-app browser; per route (landing + `#jin/#claudio/#dragunov/#victor/#lars`): cold state (`data-fx`, tier, canvas count/size, hero image `complete`/`naturalWidth`), settled frame-JS duration recorder, GL call counters (`uniform*`/`useProgram`/`viewport`/`draw*`), synthetic pointer loop (60 ms cadence), CLS buffer, error hook. Route switching: 10 rapid hash hops @ 400 ms + a 10.7 s Chromium trace (3 hops + pointer).
3. **CPU stress (§7):** six OS busy-loop processes on 12 logical cores (~75 s window; observed system CPU 29 % during measurement) with pointer, route transitions, long-task observer, offscreen/hidden/resume exercised **during** the load. Distinct from Lighthouse's modeled 4× slowdown — both are approximations (§13).
4. **WebGL lifecycle (§9):** public API only — `window.__renderer` (`?test` hooks), `WEBGL_lose_context` (handle retained before loss), deterministic `document.hidden` shim, `window.IntersectionObserver = undefined` for the IO-fallback path. No source edits, no production debug controls added.
5. **Screenshots:** six views + two Lighthouse final-screenshots archived; one gzipped route-transition trace archived.
6. **Excluded:** Vite dev server (2B.3 recorded its 1,448 ms dev-graph load only as a dev artifact — not used as a benchmark); no Lighthouse against the live URL; no dependency installs (verified `node_modules/lighthouse` = false after runs).

---

## 5. Desktop Lighthouse Results

Medians of 3 runs (raw arrays in `lighthouse/summary.json`).

| Metric | d1 standard | d2 + CPU 4× | d3 + slow network |
|---|---:|---:|---:|
| **Performance score** | **78** [74, 93, 78] | 36 [36, 36, 53] | 48 [48, 48, 48] |
| FCP | 1,034 ms [868, 1034, 1809] | 3,080 ms | 1,837 ms |
| LCP | **1,157 ms** [1157, 1154, 2054] | 3,211 ms | 4,136 ms |
| Speed Index | 1,789 ms | 3,184 ms | 3,615 ms |
| TBT | **102 ms** [460, 102, 0] | 1,061 ms | 358 ms |
| CLS | 0.017 | 0.012 | 0.017 |
| TTI | 1,386 ms | 4,194 ms | 4,486 ms |
| Total page weight | 899 KiB / 14 requests | 899 KiB | 899 KiB |
| Main-thread work (simulated) | 1,833 ms | 7,402 ms | 1,813 ms |

**Actual LCP element (desktop, all 9 runs):** `div.landing-deck > a.landing-card > picture > img` → **`victor_fullbody.webp`**, rendered **`loading="lazy"`, no `fetchpriority`** (`lcp-discovery-insight` score **0**: `priorityHinted=false`, `eagerlyLoaded=false`, `requestDiscoverable=true`). LCP timing components (medians): TTFB ~5–7 ms, resource-load delay 624–1,952 ms, load duration ~8–11 ms, **element-render delay ~367–1,634 ms** — i.e. LCP is gated by *discovery after React client-side render* and *render delay*, not by download (localhost).

**Load composition (d1):** transfer by type — webp 778 KiB (5 deck images: lars 192, claudio 180, jin 146, dragunov 143, victor 117), JS 67 KiB, woff2 43 KiB, CSS 9 KiB, SVG/other 4 KiB. Main-thread median: script evaluation 1,557 ms (includes the continuous RAF loop during the trace window), style/layout 95 ms, other 237 ms. `unused-javascript` score 0.5 (67 KiB bundle); `unused-css-rules` score 1; `unsized-images` score 1; `font-display-insight` score 1 (`display=swap` present).

**Image loading & prioritization:** all five deck images requested within ~114–128 ms of load (deck is above the fold; `loading="lazy"` images in viewport load immediately); `dragunov` alone carries `loading="eager"` + `fetchPriority="high"` (deliberate LCP hint, `Landing.tsx:173–175`); hero-page images are `eager` + `fetchpriority="high"` (`Hero.tsx:42–44`); roster entry art: jin eager+high, others lazy (`Roster.tsx:239/255`). `render-blocking-insight` score **0**: Google Fonts CSS (`fonts.googleapis.com/css2?...`) ~704 ms duration (observed 0.6–1.1 s on this machine's connection), est. savings 1,120 ms; app CSS 8.8 kB. `image-delivery-insight` score 0: est. **441 KiB savings** (e.g. lars 196 kB file → 143 kB wasted: 85 kB compression + 102 kB responsive sizing — 705 × 941 source for 520 × 611 display).

---

## 6. Mobile Lighthouse Results

Medians of 3 runs.

| Metric | m1 standard | m2 CPU 4× only | m3 slow network only |
|---|---:|---:|---:|
| **Performance score** | **41** [40, 41, 42] | 56 [56, 57, 56] | 73 [71, 73, 73] |
| FCP | 5,050 ms | 3,746 ms | 1,822 ms |
| LCP | **5,629 ms** | 3,746 ms | 4,207 ms |
| Speed Index | 5,857 ms | 3,746 ms | 3,972 ms |
| TBT | 1,290 ms | 1,276 ms | 413 ms |
| CLS | **0** | **0** | **0** |
| TTI | 6,470 ms | 5,142 ms | 4,553 ms |
| Payload / requests | 899 KiB / 14 | 899 KiB / 14 | 899 KiB / 14 |
| Main-thread work (simulated) | 10,230 ms | 9,123 ms | 2,170 ms |

**Actual LCP element (mobile):** 8 of 9 runs → **`dragunov_fullbody.webp` with `loading="eager"` + `fetchpriority="high"`**; 1 run (m3-run2/3 pattern) → the lazy victor card. So mobile's LCP element is *already* priority-hinted; its delay is **not** discovery but **element-render delay (median 2,264 ms on m1)** + transfer on slow links (m3 LCP 4.21 s ≈ the simulated transfer time of the LCP image on a 1.6 Mbps link).

**Interpretation:** CPU throttling is the dominant limiter of *score* (m2 = 56 with no network throttle vs m3 = 73 with no CPU throttle), while network throttling dominates *LCP* (m3 LCP 4.2 s). m1 (both, Lighthouse's standard mobile model) combines both → 41. CLS is 0 on mobile in all 9 runs; TBT ~1.3 s under 4× CPU.

---

## 7. CPU / Network Throttling Results

**Modeled (Lighthouse `simulate`, 4× CPU):** see d2/m2 columns above — desktop score 78 → 36, mobile 41 → 56 (CPU-only); desktop 78 → 48, mobile 41 → 73 (network-only). TBT rises to ~1.06–1.29 s under 4× CPU; main-thread work scales ~4× as configured (Lighthouse scales observed durations by `cpuSlowdownMultiplier` in `simulate` mode — verified in `lighthouse/core/audits/mainthread-work-breakdown.js:102–111`). Under CPU throttle the LCP discovery delay grows (d2: 1,952 ms) while render delay shrinks (d2: 367 ms) — the lazy LCP image is discovered later when script evaluation is slow.

**Actual hardware contention (6 OS busy-loop processes, 12 logical cores, ~75 s):**

| Test during CPU load | Result |
|---|---|
| Pointer interaction on stage | frame JS **0.371 ms avg / 1.0 ms max** (n = 7) — vs 0.13 ms idle; no degradation class change |
| 6 rapid route transitions | final env correct, **1 canvas**, frame JS 0.412 ms avg / 1.0 max (n = 17), 0 errors |
| Long-task observer (6 s window) | **0 long tasks** |
| Hero offscreen → onscreen | 0 GL calls paused → 16 GL calls resumed |
| Hidden shim → shown | 0 GL calls → 24 GL calls, single loop, frame JS 0.416 ms avg |

**Distinguished honestly:** the Lighthouse numbers are *modeled* slowdowns; the contention test is *real* CPU pressure on this machine but is **not** a physical low-end laptop or phone (no such device available — §13). Per-frame cost under contention rose ~3× (0.13 → 0.37 ms) but stayed two orders of magnitude below the 16 ms frame budget; the in-app browser's ~1 Hz rAF throttle limits frame-count-based smoothness measurement (§13).

---

## 8. Character-Route Findings

All six views tested on the production build (`?test` instrumentation), plus archived screenshots (`phase-2b.4-screenshots/`).

| Route | Initial render (cold) | Hero image | WebGL init | Formation | Pointer frame JS (avg/max ms) | CLS | Errors |
|---|---|---|---|---|---|---|---|
| Landing | webgl/tier3, 1 canvas live 588×400 | complete, nw 800 | yes | deck + atmosphere | 0.175 / 0.3 | 0 | 0 |
| `#jin` | webgl/tier3 | complete, nw 800 | yes | Ember Pillar ✓ | 0.133 / 0.2 | 0 | 0 |
| `#claudio` | webgl/tier3 | complete, nw 800 | yes | Radiant Orbit ✓ | 0.160 / 0.2 | 0 | 0 |
| `#dragunov` | webgl/tier3 | complete, nw 800 | yes | Frost Curtain ✓ | 0.125 / 0.2 | 0 | 0 |
| `#victor` | webgl/tier3 | complete, nw 800 | yes | Precision Dial ✓ | 0.140 / 0.2 | 0 | 0 |
| `#lars` | webgl/tier3 | complete, nw 800 | yes | Bolt Filament ✓ | 0.125 / 0.2 | 0 | 0 |

- **Settled GL per frame (all routes, identical to 2B.3 baseline):** 4 × `uniform1f`, 3 × `useProgram`, 3 × `viewport`, 2 draws — no workload change.
- **Route switching:** 10 rapid hash hops @ 400 ms → **1 canvas total (0 canvas elements created during hops), 1 RAF loop, correct final env, uniforms/draws flowing, 0 errors**; subsequent 3.5 s window frame JS 0.1 ms avg.
- **Trace evidence** (`route-transition-pointer-trace.json.gz`, 10.7 s: 3 hops + 70 pointer events): `FireAnimationFrame` n = 11, med **0.31 ms**, max 0.69 ms; `UpdateLayoutTree` 14 events / 14.6 ms total (paint-motivated parallax recalc, inherent); **0 tasks > 50 ms**; 22 IntersectionObserver recomputes (expected across route changes).
- **Architecture confirmed unchanged:** 1 canvas, 1 WebGL2 context (single `getContext('webgl2')` handle), 1 RAF loop, existing GLSL ES 3 shaders untouched, per-character identities visually verified, `<picture>` WebP-source + PNG fallback intact (`Landing.tsx:165–177`), image assets untouched (`git status` clean for `public/` beyond pre-existing 2B.2 files).
- **Console:** 0 errors across all routes and transitions (only the pre-existing React `fetchPriority` warning at warn level).

---

## 9. WebGL Lifecycle Validation (production build, no source changes)

| Scenario | Mechanism | Result |
|---|---|---|
| Hero visible | natural | rendering runs (GL calls flowing, `fx-canvas--live`) |
| Hero offscreen | natural scroll past stage | **0 GL calls** (paused), canvas fixed-position so IO tracks hero region |
| Hero visible again | natural scroll back | **8–16 GL calls resume** |
| Hidden tab | deterministic `document.hidden` shim (natural hide not reproducible in-app — §13) | **0 GL, 0 rAF schedules** while hidden; event journal correct |
| Return to tab | restore + `visibilitychange` | **24 GL calls, single loop resumes**, no latch |
| Route changes | 10 rapid hops | **no duplicate renderer/RAF** (1 canvas, 0 canvas creations, 1 loop) |
| Rapid switching | same + trace | no stale observers (IO recompute counts normal), no stale loops, 0 errors |
| Tier 0 | `setQuality('tier0')` | rendering stops correctly (`fx=css/fx-off`, `fx-canvas--live=false`, 0 GL) |
| Quality recovery | `setQuality('tier3')` from tier0 | **recovers** (`fx=webgl/tier3`, canvas live, 8 GL calls/2.5 s) — 2B.3 `stoppedByQuality` fix confirmed working **in the production build**; second cycle `tier0 → tier2` also verified |
| Context loss | `WEBGL_lose_context` (handle retained pre-loss) | `fx=css/context-lost`, 0 GL, 1 canvas, loop stops |
| Context restoration | `restoreContext()` | `fx=webgl/tier3`, loop resumes, 12 GL calls/2.5 s, canvas live, 1 canvas |
| Offscreen/hidden **under CPU load** | §7 contention test | pause/resume/hidden/show all still correct (0 → 16 → 0 → 24 GL calls) |

**Failures: none.** No artificial conditions that could damage the browser session were used (no GPU-process kills, no forced renderer crashes; only the supported `WEBGL_lose_context` extension and deterministic shims, all restored).

---

## 10. Historical Comparison and Caveats

**December 11, 2026 audit (PageSpeed Insights, live URL) vs Phase 2B.4 (Lighthouse 13.8.0, local production build):**

| Metric | Dec-11 Desktop | **2B.4 Desktop (d1)** | Dec-11 Mobile | **2B.4 Mobile (m1)** | Comparable? |
|---|---:|---:|---:|---:|---|
| Performance | 58 | **78** | 58 | **41** | **No** — different lab (PSI vs local), Lighthouse version, build state |
| FCP | 0.4 s | 1.03 s | 1.5 s | 5.05 s | **No** — local run pays 0.6–1.1 s render-blocking Google-Fonts fetch on this machine's slow international path; PSI lab does not |
| LCP | 1.2 s | **1.16 s** | 18.5 s | **5.63 s** | Directional only — see below |
| TBT | 14,850 ms | **102 ms** | 670 ms | 1,290 ms | **No** — PSI build pre-dates 2B.1–2B.3 work; lab/version differ; direction consistent with 2B.1/2B.3 fixes but not provable here |
| CLS | 0 | 0.017 | 0 | 0 | Near-equivalent; desktop delta is a small landing-hero-copy shift (likely font-swap reflow), well under 0.1 |
| Speed Index | 5.3 s | 1.79 s | 1.9 s | 5.86 s | **No** — lab differences dominate |
| Payload | 5,686 KiB | **899 KiB** | 5,686 KiB | **899 KiB** | **Yes (highest confidence)** — same page, same Lighthouse `total-byte-weight` metric; byte counts are environment-independent |

**Discrepancy explanations:**
1. **Payload −84 %** is the credible win: Phase 2A/2A.1 replaced ~5.57 MB of PNGs with 778 KiB of WebP (verified: 14 requests, 899 KiB total). This directly explains the **mobile LCP direction (18.5 s → 5.6 s)**: at the standard 1.6 Mbps simulated link, 778 KiB of images ≈ 4 s of transfer — matching m3's network-only LCP of 4.21 s. The math is consistent with images now being the transfer floor rather than the5.5 MB PNG wall.
2. **Mobile score 58 → 41 is NOT a measured regression**: PSI (Dec-11) and local Lighthouse differ in lab hardware, Lighthouse version, network path (PSI lab has fast access to Google Fonts; this machine does not), and build state. The local mobile run is additionally penalized by render-blocking Google Fonts over a slow international route (observed 0.6–1.1 s) — a condition PSI's lab does not pay. No regression claim is made; no improvement % is claimed outside payload.
3. **Desktop TBT 14,850 ms → 102 ms**: directionally consistent with Phase 2B.1 (visibility-aware scheduling) and 2B.3 (forced-recalc removal), but the Dec-11 number came from a different lab/build, so it is reported as context, not as a measured improvement.
4. **CLS 0 → 0.017 desktop**: single node (`.landing-hero-copy`), consistent across all 9 desktop runs, absent on mobile; consistent with web-font swap reflow (observation — root cause not investigated this phase), far below the 0.1 "good" threshold.

---

## 11. Bottleneck Classification (decision gate — nothing optimized this phase)

| # | Finding | Class | Evidence | Affected route/device | Repro conditions | Est. user impact | Confidence | Code change justified? |
|---|---|---|---|---|---|---|---|---|
| B4-1 | **Mobile LCP image transfer + render delay** — LCP 4.2–5.6 s (poor >2.5 s): 778 KiB deck images with no responsive variants (LH `image-delivery-insight` est. 441 KiB savings), element-render delay ~2.3 s | **High** | m1/m3 LCP medians; LCP breakdown; image-delivery-insight score 0; m3 LCP ≈ transfer math (§10) | Landing, mobile / slow-network devices | Lighthouse m1 or m3 | LCP > 2.5 s on the largest device class | High | **Candidate for 2B.5** (responsive `srcset`/sizes for deck images; owner decides — touches assets) |
| B4-2 | **Render-blocking Google Fonts CSS** — `fonts.googleapis.com/css2` blocks first paint; 704 ms Lighthouse duration, 0.6–1.1 s observed here, est. savings 1,120 ms | **Medium** | `render-blocking-insight` score 0; resource timings (start 63 ms → end 1,177 ms) | All routes, all configs; worst on slow networks / this network path | Lighthouse any config | FCP +0.7–1.1 s on constrained paths | High (local) / Medium (global) | **Candidate for 2B.5** (self-host or preload fonts; owner decides — touches `index.html`/assets) |
| B4-3 | **Main-thread script evaluation ~1.4–1.8 s raw** (includes continuous RAF loop during load trace) → TBT 1.06–1.29 s under 4× CPU | **Medium** | `mainthread-work-breakdown` (scriptEvaluation medians), TBT d2/m1/m2 | All routes, low-end CPU devices | Lighthouse d2/m1/m2 | ~1–1.3 s blocking during load on low-end CPUs | Medium | Partially addressed by 2B.1–2B.3 already; further work (bundle split, loop budget) = **owner decision**, evidence marginal |
| B4-4 | **Desktop LCP deck card is `loading="lazy"` with no priority hint** — `lcp-discovery-insight` score 0; discovery delay 0.6–2.0 s | **Low** | lcp-discovery-insight; LCP breakdown | Landing, desktop | Lighthouse d1/d2/d3 | Desktop LCP already 1.16 s = good; would buy ~0.2–0.6 s | High | **No** — already green; optional only |
| B4-5 | **Desktop CLS 0.012–0.017** from `.landing-hero-copy` shift (likely font-swap reflow) | **Low** | `layout-shifts` audit, same node in all 9 desktop runs; 0 on mobile | Landing, desktop | Lighthouse d1–d3 | Negligible (≪ 0.1 threshold) | Medium (root cause inferred, not proven) | **No** |
| B4-6 | **Unused JS ~50 % of the 67 KiB bundle** | **Low** | `unused-javascript` score 0.5 | All | Lighthouse | Negligible at 67 KiB total | Medium | **No** — micro-optimization territory |

**Critical: none.** No finding materially harms loading, responsiveness, or stability under standard conditions; desktop is green; 0 console errors; 0 long tasks interactively; lifecycle fully correct.

---

## 12. Recommended Next Steps (owner-gated — Phase 2B.5 not started)

1. **If mobile LCP matters (B4-1, High):** generate responsive `srcset`/`sizes` variants of the five full-body WebP images (705 × 941 source displayed at 520 × 611) — Lighthouse estimates ~441 KiB savings. Validation gate: visual fidelity across the six views + m1/m3 LCP re-run.
2. **If FCP matters (B4-2, Medium):** self-host or `<link rel=preload>` the Google Fonts CSS (removes a render-blocking third-party round-trip). Validation gate: d1/m1 FCP re-run + font-render check.
3. **Consider only if owner prioritizes low-end CPU (B4-3, Medium):** bundle analysis / animation-loop budget — evidence is directionally supportive but marginal after 2B.1–2B.3.
4. **Explicitly NOT recommended:** B4-4 (desktop LCP already good), B4-5 (CLS ≪ threshold), B4-6 (micro-optimization), and any change that reduces visual quality, particle counts, or shader complexity to move a score.

---

## 13. Tooling Limitations

1. **No physical low-end device** — low-end behavior = Lighthouse modeled 4× CPU + OS-level contention test; neither reproduces a real phone/laptop (different GPU, memory, thermal, scheduler). Explicitly not claimed as equivalent.
2. **SwiftShader software WebGL in headless Chrome** (no GPU available to headless) — GPU-side frame costs are not representative of real hardware; main-thread metrics remain valid; in-app browser tests ran on the real (Parsec virtual) GL path.
3. **`simulate` throttling method** = Lantern *modeled* metrics from an unthrottled local trace, not observed wall-clock under throttle; main-thread durations are scaled by the configured CPU multiplier (verified in Lighthouse source).
4. **Built-in `browser.lighthouse` tool cannot run performance audits** (a11y/SEO only) — full Lighthouse 13.8.0 ran via one-time owner-approved `npx` (npx cache only; no dependency installed; `node_modules/lighthouse` verified absent afterwards).
5. **In-app browser quirks:** ~1 Hz rAF throttle (frame-count-based smoothness not measurable; frame-JS durations used instead); paint-timing entries not exposed (route-level FCP unavailable — Lighthouse is the FCP/LCP source); no CDP CPU/network throttling for interactive tests; natural hidden-tab not reproducible (deterministic shim used, restored afterwards).
6. **This machine's slow network path to `fonts.googleapis.com`** inflates local FCP relative to PSI's lab — main driver of the FCP discrepancy in §10.
7. **Shared machine:** the 18-run matrix ran while the agent performed text-only activity (no heavy parallel workloads); the production preview + dev server were resident throughout; the in-app browser tab stayed open. Absolute scores could shift slightly on a quiescent dedicated machine.
8. **Live production URL not benchmarked** (phase scoped to the local production build; no deploy performed) — behavior of `mytekken8mains.web.app` (deploy state unknown) is not measured here.
9. **Natural hidden-tab, physical device tests, and Lighthouse-per-character-route runs** (hash routes share the document; load metrics are identical — verified per-route interactively instead) were not performed; documented as unavailable/not applicable.

---

## 14. Files Created

All under `artifacts/performance/` (gitignored; **no application source files touched**):

- `PHASE-2B.4-PERFORMANCE-BENCHMARK-REPORT.md` — this report
- `phase-2b.4-screenshots/` — `landing.jpeg`, `jin.jpeg`, `claudio.jpeg`, `dragunov.jpeg`, `victor.jpeg`, `lars.jpeg`, `lighthouse-d1-desktop-standard-run1.png`, `lighthouse-m1-mobile-standard-run1.png`, `route-transition-pointer-trace.json.gz`
- `lighthouse/` — 18 run JSONs (`d1..m3-*-run1..3.json`), `d1-desktop-standard-report.html`, `m1-mobile-standard-report.html` (human-readable), `summary.json` (medians + raw), `summarize.mjs`, `inspect.mjs` (parsers)
- `lighthouse-configs/` — `d2-desktop-cpu.json`, `d3-desktop-network.json`, `m2-mobile-cpu.json`, `m3-mobile-network.json`

Pre-existing artifacts (2B.3 report + screenshots, earlier phase reports) were **not** overwritten.

---

## 15. Git Status and HEAD Verification

**Initial (recorded at phase start) and final `git status --short` — identical:**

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

- **HEAD:** `a5db1fd0c3c17e11225f2cd987a6e4bdab6a3f59` — **unchanged** (verified at phase start and end).
- **Branch:** `integration/react-production` — unchanged.
- **No application source files changed this phase** (the 4 modified files are preserved prior-phase work, byte-identical to 2B.3 end-state).
- **No commits, pushes, merges, rebases, stashes, resets, cleans, or deploys.** No dependencies installed (`node_modules/lighthouse` = false; `package.json`/lockfile diff empty). No Firebase/hosting config changes. No prior modified/untracked files removed or reverted. `artifacts/` remains gitignored.
- Test suite re-verified at phase end: `npm test` → **21/21 pass**.

---

## 16. Final Phase Status

**Phase 2B.4 complete — audit and benchmarking only, as scoped.**

- ✅ 18 Lighthouse runs (6 configs × 3, medians), desktop + mobile, CPU + network throttled, WebGL2/tier3 confirmed in headless
- ✅ Six-route benchmarking on the production build (render, images, WebGL, formations, pointer, switching, console, CLS) + screenshots + trace
- ✅ Real CPU-contention stress + modeled 4× throttling, with the two explicitly distinguished
- ✅ Full WebGL lifecycle battery on the production build — all pass, 0 failures
- ✅ Dec-11 historical comparison with explicit comparability judgments; only payload claimed as a genuine before/after
- ✅ Six bottlenecks classified (1 High, 2 Medium, 3 Low, 0 Critical); **nothing optimized**; Phase 2B.5 candidates listed for owner decision
- ✅ Repository untouched: same HEAD, same git status, no source edits, no installs, no commits

**Stopping here for owner review. Phase 2B.5 will not begin automatically.**
