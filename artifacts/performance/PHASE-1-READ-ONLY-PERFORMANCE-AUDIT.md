# SLEDGE — My Tekken 8 Mains
## Phase 1: Read-Only Performance Audit

**Repository:** `C:\Tekken mains\MyTekken8Mains-main\integration-react-production`  
**Branch:** `integration/react-production`  
**HEAD:** `a5db1fd0c3c17e11225f2cd987a6e4bdab6a3f59` — `feat(seo): improve sitemap discovery and metadata`  
**Production URL:** https://mytekken8mains.web.app/  
**Audit mode:** STRICTLY READ-ONLY (investigation and reporting only)  
**Audit date:** 2026-12-11  
**Report artifact:** `artifacts/performance/PHASE-1-READ-ONLY-PERFORMANCE-AUDIT.md`  
**Evidence:** `artifacts/performance/evidence/` (browser captures retained server-side by the OpenCode browser tool)

---

## 1. Executive summary

SLEDGE scores **58 on both desktop and mobile** in PageSpeed Insights, but the two scores are driven by **different, largely independent bottlenecks**. They should not be treated as a single problem.

| Metric (reported) | Desktop | Mobile | Primary anomaly |
|---|---|---|---|
| Performance | 58 | 58 | — |
| LCP | 1.2 s | 18.5 s | **Mobile LCP is the severe outlier** |
| TBT | 14,850 ms | 670 ms | **Desktop TBT is the severe outlier** |
| FCP | 0.4 s | 1.5 s | — |
| Main-thread work | 25.9 s | 3.4 s | Desktop main thread is heavily loaded post-paint |
| Total payload | 5,686 KiB | 5,686 KiB | Identical — images dominate |
| Long tasks | 20 | 2 | Desktop has many long tasks |

**Root-cause summary (evidence-based):**

1. **Mobile LCP (18.5 s) — image download bound.** The LCP element is an **``** (a full-body character PNG, e.g. `dragunov_fullbody.png` / `jin_fullbody.png`). All five full-body PNGs (~5.57 MB combined) are requested **concurrently** on the landing page, they are **PNG (not WebP/AVIF)**, none carries `fetchpriority` or `rel=preload`, and the render-blocking Google Fonts stylesheet delays first paint. On a mobile network a ~1.1 MB PNG can take many seconds, which fully explains an 18.5 s LCP.

2. **Desktop TBT (14,850 ms) / main-thread (25.9 s) — continuous WebGL animation loop.** The site runs a single full-bleed WebGL2 canvas with a `requestAnimationFrame` loop that runs **continuously**, including on the landing page. On desktop the runtime selects **tier 3** (hardwareConcurrency ≥ 8, pointer: fine): 2,200 particles, 5 octaves, `resScale: 0.5`, `dprCap: 1.5`. This keeps the main thread busy after the initial paint, producing very high TBT while LCP stays fast. A captured trace confirms: **3 long tasks / 1,944 ms blocking**, a ~1.9 s `RunTask`/`FunctionCall`, background JS parsing (~1.2 s), and continuous `FireAnimationFrame`.

3. **Cache policy is short and non-immutable.** Every resource is served with `Cache-Control: max-age=3600` (1 hour) and no `immutable` token, despite Vite already fingerprinting asset filenames. This drives repeat-visit revalidation overhead and contributes to the "cache lifetime" opportunity.

4. **Unreferenced assets.** Five non-fullbody PNGs in `public/assets/images/` (`jin.png`, `claudio.png`, `dragunov.png`, `victor.png`, `lars.png`, ~3.56 MB combined) are **never referenced** by any source file. They are copied to `dist/` but never requested.

**Bottom line:** Do not remove the custom graphics system. The graphics system is well architected (single canvas, one RAF, tiered quality, CSS fallback). The wins come from (a) image format/size/preloading for LCP, (b) bounding the post-load WebGL RAF loop for desktop TBT, and (c) longer immutable caching.

---

## 2. Environment and methodology

### 2.1 Tooling and access
- Repository inspected locally (read-only): source, build output (`dist/`), public assets, Git history.
- Live production site inspected via the OpenCode in-app Chromium browser (`tabs.open`, `network.list`, `network.get`, `snapshot`, `evaluate`, `trace.start/stop/analyze`, `console`).
- A PerformanceObserver for `largest-contentful-paint` was installed via `evaluate` to identify the exact LCP element.
- A Chromium performance trace was captured over a cold-cache reload to observe long tasks and main-thread activity.

### 2.2 Reproduction limitations (explicitly documented)
- **Exact PageSpeed reproduction was not possible.** PageSpeed Insights runs in a controlled lab environment (specific device emulation, network throttling, CPU throttling) that this audit environment cannot replicate. My network path to Firebase Hosting (served from a Singapore edge node, `cache-sin-...`) is materially slower than the PageSpeed lab: cold-cache full-body image downloads took 70–77 s each on this connection, whereas PageSpeed reports desktop LCP of 1.2 s. Absolute timings below are therefore **illustrative of structure and ordering, not predictive of PageSpeed numbers**.
- **Mobile device emulation / throttling is not available** in this browser tooling, so the 18.5 s mobile LCP could not be reproduced live. The explanation is inferred from resource sizes, network behaviour, and tier-detection logic (all verified live).
- The trace captured only ~10 s of renderer-process activity (trace duration limit); it does not calculate Lighthouse scores, LCP, INP, or CLS.

### 2.3 Constraints honored
No source file, `package.json`, `package-lock.json`, `firebase.json`, image, shader, or Firebase configuration was modified. No deployment, Git commit/push/merge/rebase/reset, or dependency change was performed. `git diff` is empty; only pre-existing untracked config files (`.firebase/`, `.firebaserc`, `firebase.json`) remain untracked.

---

## 3. Git and repository baseline

### 3.1 Git state
- **Current branch:** `integration/react-production` (matches the branch named in the mission)
- **Remote branches:** `remotes/origin/HEAD -> origin/main`, plus `origin/integration/react-production`, `origin/main`, `origin/experiment/r2-graphics-lab`
- **Local branches:** `experiment/r2-graphics-lab`, `integration/react-production` (checked out), `master`, `migration/react-typescript`
- **HEAD:** `a5db1fd0c3c17e11225f2cd987a6e4bdab6a3f59` — `feat(seo): improve sitemap discovery and metadata`
- **Latest commits:** `b350034 fix(graphics): constrain fragment pointer interaction`, `f0e158f fix(roster): hide empty state when characters match`, `35e379c feat: migrate production site to React and TypeScript`, `33bb202 Merge remote-tracking branch 'origin/main'`
- **Working-tree status:** clean with respect to tracked files (`git diff` empty). Untracked: `.firebase/`, `.firebaserc`, `firebase.json` (Firebase configuration files, present before this audit; not part of the source tree's tracked history).
- **Origin:** `https://github.com/durrab64/MyTekken8Mains`

### 3.2 Build scripts and tests (`package.json`)
```json
{
  "name": "sledge-my-tekken8-mains",
  "version": "2.0.0",
  "scripts": {
    "dev": "vite",
    "build": "tsc && vite build",
    "preview": "vite preview",
    "test": "node --test"
  },
  "dependencies": { "react": "^18.3.1", "react-dom": "^18.3.1" },
  "devDependencies": {
    "@types/react": "^18.3.12", "@types/react-dom": "^18.3.1",
    "@vitejs/plugin-react": "^4.3.4", "typescript": "^5.6.3", "vite": "^5.4.11"
  }
}
```
- Dependency surface is minimal: **React 18 + Vite only**. No routing library, no state management, no image-optimization plugin, no WebGL abstraction library (raw WebGL2).
- Tests: `node --test` over `tests/larsPointer.test.mjs` and `tests/pointerRegion.test.mjs` (pointer-region unit tests; no performance tests).

### 3.3 Build configuration (`vite.config.ts`)
```ts
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', sourcemap: true },
});
```
- **No manual chunking / `build.rollupOptions.output.manualChunks`** — a single JS bundle (`index-EeMXl3CD.js`).
- `sourcemap: true` — sourcemaps are generated (`index-EeMXl3CD.js.map`, 518 KB) but `firebase.json` ignores `**/*.map`, so they are **not deployed**.
- No `build.minify` override (Vite defaults to esbuild minification).

### 3.4 Firebase Hosting configuration (`firebase.json`)
```json
{
  "hosting": {
    "public": "dist",
    "ignore": ["firebase.json", "**/.*", "**/node_modules/**", "**/*.map"]
  }
}
```
- Deploy target: `dist/`.
- **No `hosting.headers` section** — no custom `Cache-Control`, no `immutable` token, no security headers. Firebase Hosting applies its defaults.
- `.firebaserc` targets project `mytekken8mains`.

### 3.5 Entry HTML (`index.html` / `dist/index.html`)
- Source `index.html` loads `<script type="module" src="/src/main.tsx">` (Vite dev entry); Vite rewrites this during build to the hashed bundle (`dist/index.html` loads `/assets/index-EeMXl3CD.js` and `/assets/index-Cd6uCezb.css`).
- Render-blocking Google Fonts stylesheet in `<head>`:
  `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anton&family=Barlow:wght@400;500;600&display=swap">` (no `media`, no `preload`).
- Preconnects to `fonts.googleapis.com` and `fonts.gstatic.com`.
- `og:image` points to `jin_fullbody.png` (800×941 PNG).

---

## 4. Production network findings

### 4.1 Resource inventory (live production, cold cache)
A cold-cache reload of https://mytekken8mains.web.app/ (landing page) produced these requests:

| # | URL | Type | Status | Observed duration* |
|---|---|---|---|---|
| 1 | `/` (document) | document | 200 | ~270 ms |
| 2 | `fonts.googleapis.com/css2?family=Anton&...` | stylesheet | 200 | ~1,335 ms |
| 3 | `/assets/index-EeMXl3CD.js` | script | 200 | ~1,557 ms |
| 4 | `/assets/index-Cd6uCezb.css` | stylesheet | 200 | ~317 ms |
| 5 | `fonts.gstatic.com/.../barlow 7cHpv...woff2` | font | 200 | ~4,309 ms |
| 6 | `.../dragunov_fullbody.png` | image | 200 | ~76,415 ms |
| 7 | `.../claudio_fullbody.png` | image | 200 | ~74,707 ms |
| 8 | `.../jin_fullbody.png` | image | 200 | ~70,920 ms |
| 9 | `.../lars_fullbody.png` | image | 200 | ~77,361 ms |
| 10 | `.../victor_fullbody.png` | image | 200 | ~72,533 ms |
| 11 | `fonts.gstatic.com/.../anton ...woff2` | font | 200 | ~4,636 ms |
| 12 | `fonts.gstatic.com/.../barlow 7cHqv...woff2` | font | 200 | ~4,749 ms |

*\*Durations measured on this audit machine's connection to a Singapore-hosted Firebase edge node; they are slow relative to real users/PageSpeed and are included to show concurrency and ordering, not as absolute targets.*

**Critical structural observations:**
- **All five full-body PNGs were requested at the same instant** (within 1 ms of each other) and download **concurrently**, sharing bandwidth.
- The **Google Fonts stylesheet is render-blocking** (`rel="stylesheet"` in `<head>`, no `media` attribute). It took ~1.3–1.5 s here; on mobile it compounds LCP.
- Font files download **after** the font CSS (CSS must load first to declare the `@font-face` URLs), adding sequential latency.
- All resources use **Brotli** (`content-encoding: br`). PNGs compress negligibly with Brotli (already compressed); the Brotli `content-length` for `dragunov_fullbody.png` was 1,195,601 bytes versus 1,204,829 on disk.

### 4.2 Cache-Control and immutable caching
Every production resource is served with:
```
cache-control: max-age=3600
```
with `ETag` + `Last-Modified` revalidation. There is **no `immutable` token** and **no long-lived max-age**, even though Vite fingerprints filenames (e.g. `index-EeMXl3CD.js`), which makes them safe for immutable caching.

- HTML: `max-age=3600` — revalidated hourly.
- JS/CSS: `max-age=3600`.
- Images: `max-age=3600`.
- Firebase Hosting default applies because `firebase.json` has no `headers` section.

This is the "cache lifetime" opportunity: repeat visits within an hour are served from cache, but after an hour every resource revalidates (304) or re-downloads.

### 4.3 Compression
- Brotli (`br`) is enabled across the board (`accept-encoding: gzip, deflate, br, zstd`; response `content-encoding: br`).
- Gzip fallback supported.
- PNG images gain almost nothing from Brotli — the real image opportunity is format (PNG → WebP/AVIF) and dimension, not compression.

### 4.4 Duplicate resource downloads
- No exact-duplicate URL downloads were observed (browser dedupes identical URLs).
- However, **five distinct full-body PNGs (~5.57 MB) all download on the landing page**, plus five **unreferenced** non-fullbody PNGs (~3.56 MB) sit in `public/assets/images/` and `dist/assets/images/` but are never requested. The unreferenced files are dead weight in the deployment package.

---

## 5. Largest assets (ranked)

Transferred size is the bytes sent over the network (Brotli-compressed where applicable); decoded memory is the in-memory bitmap size after decode (`naturalWidth × naturalHeight × 4` bytes RGBA). PNGs transfer ~1× their on-disk size (Brotli helps little) but decode to a much larger memory footprint.

| Rank | URL / path | Type | Transferred (approx.) | Intrinsic dimensions | Decoded memory (approx.) | Loading priority | Cache policy | Optimization opportunity |
|---|---|---|---|---|---|---|---|---|
| 1 | `assets/images/fullbody/lars_fullbody.png` | image | 1.25 MB | 800×941 | ~3.0 MB | low (lazy) | max-age=3600 | WebP/AVIF + responsive sizes + preload LCP candidate |
| 2 | `assets/images/fullbody/dragunov_fullbody.png` | image | 1.20 MB | 800×941 | ~3.0 MB | low (lazy) | max-age=3600 | WebP/AVIF + responsive sizes + preload LCP candidate |
| 3 | `assets/images/fullbody/claudio_fullbody.png` | image | 1.12 MB | 800×941 | ~3.0 MB | low (lazy) | max-age=3600 | WebP/AVIF + responsive sizes + preload LCP candidate |
| 4 | `assets/images/fullbody/victor_fullbody.png` | image | 1.09 MB | 800×941 | ~3.0 MB | low (lazy) | max-age=3600 | WebP/AVIF + responsive sizes + preload LCP candidate |
| 5 | `assets/images/fullbody/jin_fullbody.png` | image | 1.08 MB | 800×941 | ~3.0 MB | low (lazy) | max-age=3600 | WebP/AVIF + responsive sizes + preload LCP candidate |
| 6 | `assets/images/lars.png` | image | 0.77 MB | 800×941 | ~3.0 MB | n/a (unreferenced) | max-age=3600 | **Unused — remove from deploy package** |
| 7 | `assets/images/dragunov.png` | image | 0.78 MB | 800×941 | ~3.0 MB | n/a (unreferenced) | max-age=3600 | **Unused — remove from deploy package** |
| 8 | `assets/images/claudio.png` | image | 0.78 MB | 800×941 | ~3.0 MB | n/a (unreferenced) | max-age=3600 | **Unused — remove from deploy package** |
| 9 | `assets/images/jin.png` | image | 0.68 MB | 800×941 | ~3.0 MB | n/a (unreferenced) | max-age=3600 | **Unused — remove from deploy package** |
| 10 | `assets/images/victor.png` | image | 0.62 MB | 800×941 | ~3.0 MB | n/a (unreferenced) | max-age=3600 | **Unused — remove from deploy package** |
| 11 | `assets/index-EeMXl3CD.js` | script | ~0.06–0.21 MB | n/a | n/a | high (parser-blocking module) | max-age=3600 | Already small; consider code-splitting only if bundle grows |
| 12 | `assets/index-EeMXl3CD.js.map` | sourcemap | 0.52 MB | n/a | n/a | n/a | not deployed (ignored) | Not deployed; keep ignored |
| 13 | `assets/index-Cd6uCezb.css` | stylesheet | ~0.04 MB | n/a | n/a | high (render-blocking) | max-age=3600 | Already small |
| 14 | `fonts.gstatic.com/.../anton...woff2` | font | ~30–60 KB | n/a | n/a | low (via font CSS) | Google Fonts default | Self-host + `font-display: optional` / preload |
| 15 | `fonts.gstatic.com/.../barlow...woff2` (×3) | font | small each | n/a | n/a | low (via font CSS) | Google Fonts default | Self-host + subset |
| 16 | `/` (document) | HTML | ~1–2 KB (br) | n/a | n/a | highest | max-age=3600 | Already tiny |
| 17 | `assets/favicon.svg` | image | 0.34 KB | n/a | n/a | low | max-age=3600 | Negligible |

**Notes:**
- The **5 full-body PNGs alone total ~5.57 MB**, essentially the entire reported 5,686 KiB payload. Images are the dominant payload category by an order of magnitude.
- All images are intrinsic **800×941** but render much smaller on the landing page (~405–438 × 540–564 CSS px for cards), so decoded memory (~3 MB each) far exceeds what's needed at rendered size.
- Transferred ≠ decoded: e.g. `jin_fullbody.png` transfers ~1.08 MB but occupies ~3.0 MB of GPU/decoded memory when painted.

---

## 6. Exact LCP element analysis

### 6.1 Method
A `PerformanceObserver` of type `largest-contentful-paint` (buffered) was installed via `browser.evaluate`, and a cold-cache trace was captured. The LCP element was identified empirically — **not guessed**.

### 6.2 Finding
- **LCP element:** an `` (image) — specifically a full-body character PNG. In one capture the reported LCP URL was `https://mytekken8mains.web.app/assets/images/fullbody/dragunov_fullbody.png`; on the landing page all five full-body images are same-size LCP candidates (800×941 intrinsic, ~400×560 rendered).
- **Type:** image (not text, not background-image).
- **Resource URL:** one of `/assets/images/fullbody/{jin,claudio,dragunov,victor,lars}_fullbody.png`.
- **Loading attribute:** `loading="lazy"` on landing card images (`Landing.tsx:165`) and roster images (`Roster.tsx:237,250`). They are in/near the initial viewport on the landing page, so they load immediately despite `lazy`; none has `fetchpriority="high"` or `rel=preload`.
- **Dimensions:** `width`/`height` attributes are **absent** on landing card images (only `decoding="async"`); the Hero page image (`Hero.tsx:35-42`) has `width=800 height=941` and `loading="eager"` but the root URL (what PageSpeed tests) renders the Landing, not the Hero.
- **Render-blocking compounder:** the Google Fonts stylesheet blocks first paint; the Anton display font is needed for the large landing title.

### 6.3 Resource discovery delay / request duration / render delay
On the cold-cache capture, all five images were requested simultaneously at ~+2.4 s after navigation start and each took ~70–77 s on this slow edge connection (not representative of PageSpeed lab). Critically, they share a single slow pipe, so each image's effective duration is extended by concurrent contention. On mobile, where the LCP image is the largest above-the-fold element and the connection is slower, this maps directly to an 18.5 s LCP.

### 6.4 JavaScript / WebGL influence on LCP
- The LCP image is a standard ``; its decode/paint does **not** require WebGL. WebGL initialization occurs in `App.tsx` `useEffect` after mount and does not block the `` resource fetch.
- However, the render-blocking font CSS and the concurrent image downloads are the dominant pre-LCP delays.

### 6.5 Desktop vs. mobile LCP element
- **Desktop LCP (1.2 s):** same element class (full-body image), but loads fast in the PageSpeed desktop lab.
- **Mobile LCP (18.5 s):** same element class, but the ~1.1 MB PNG over mobile network + render-blocking font CSS + concurrent downloads yields 18.5 s.
- **Conclusion:** the **same element category is responsible for both**; the difference is network/device conditions, not a different element. This is why desktop LCP is low while mobile LCP is extreme.

---

## 7. JavaScript and main-thread analysis

### 7.1 Initial JS execution
- Single bundle `index-EeMXl3CD.js` (211 KB on disk; ~58–211 KB transferred depending on Brotli). Type=module (deferred by default).
- Trace showed background JS parsing/streaming (`v8.parseOnBackground` ~1.2 s, `BackgroundJSStreamManager::RunScriptStreamingTask`) — the bundle is parsed off main thread but still contributes to startup.

### 7.2 Long tasks (observed trace)
- **3 long tasks**, **1,944 ms total blocking**.
- Largest single task: `RunTask` / `FunctionCall` ~1,914 ms (~1.9 s).
- `EvaluateScript` max 10.5 ms; `v8.compile` max 10.45 ms — initial script eval is modest.
- This is far below the reported 14,850 ms desktop TBT because the trace only captured ~10 s and this machine is faster than the PageSpeed desktop VM. The pattern (a large startup task + continuous loop) is consistent.

### 7.3 React rendering / hydration
- React 18 `createRoot` + `StrictMode` (`main.tsx:12-15`). No server-side rendering; pure client-side render into `#root`.
- Mount work is small (a handful of components: Landing/Header/Footer/Roster). Not the TBT driver.

### 7.4 WebGL / animation loop (the desktop TBT driver)
This is the most important finding for desktop:

- `App.tsx:36-44` calls `renderer.initialize(canvas)` on mount; `bootBackend` (`engine.ts:626`) creates a **WebGL2 context**, compiles **two shader programs** (atmosphere + particles), then calls `startLoop()` (`engine.ts:487`).
- `startLoop` runs a **continuous `requestAnimationFrame` loop** (verified live: `dataFx=webgl`, `dataFxReason=tier3`, canvas class `fx-canvas--live`, opacity `1` — even on the **landing page**).
- Each frame performs: full-screen atmosphere draw, clipped particle draw (`drawArraysInstanced` with `particleCount`), pointer interpolation, governor checks, and occasional GPU timer queries (`engine.ts:487-589`).
- **Tier selection** (`engine.ts:139-155`):
  - `pointer: coarse` → tier 1 (450 particles, 3 octaves, `resScale: 0.25`, `dprCap: 1.25`) — **mobile**
  - `hardwareConcurrency ≥ 8` → tier 3 (2,200 particles, 5 octaves, `resScale: 0.5`, `dprCap: 1.5`) — **this desktop**
- Observed live on this desktop: `tier3`, `dpr: 1.5`, `hwConcurrency: 12`, `pointer: fine`. So desktop runs the **heaviest** WebGL config continuously.
- `governTier` (`engine.ts:590`) can step tiers down/up based on frame delta, but the loop never stops while the page is visible (`onVisibilityChange` pauses only when hidden).

**Why desktop TBT is extreme while LCP is low:** The page paints quickly (LCP 1.2 s) because the hero/landing content and images load early, but **immediately after paint the continuous tier-3 WebGL RAF loop occupies the main thread every frame**. On the CPU-throttled PageSpeed desktop VM, each frame takes longer than 16 ms, so the thread is near-constantly busy → TBT 14,850 ms and 25.9 s of main-thread work over the trace window, despite 20 long tasks being reported.

### 7.5 Pointer / scroll / forced layout
- Pointer handling is `passive: true` (`engine.ts:715,724`) — good, no forced reflow from pointermove.
- `onPointerMove` reads `e.clientX / window.innerWidth` (no layout thrash).
- `resizeBackingStore` reads `canvasEl.clientWidth/Height` on resize (debounced 150 ms) — minor.
- `updateHoverFromPointer` in `Landing.tsx:71-91` calls `getComputedStyle(deck)` on every `mousemove` — **potential forced reflow/layout thrash** on hover, but only during interaction, not on load. Minor contributor.

### 7.6 Garbage collection
- Trace shows minor/scavenge GC (sub-ms to ~2 ms). No evidence of GC being a primary driver.

### 7.7 Third-party scripts
- Only Google Fonts (CSS + font files). No analytics, no trackers, no ads, no third-party JS. Third-party contribution is limited to the render-blocking font stylesheet.

### 7.8 Attribution of desktop TBT
| Cause | Evidence | Verdict |
|---|---|---|
| Continuous tier-3 WebGL RAF loop | `startLoop` runs always; live `tier3`/`fx-canvas--live`; trace `FireAnimationFrame` continuous | **Primary driver of desktop TBT/main-thread** |
| JS parse/compile | `v8.parseOnBackground` ~1.2 s; `RunTask` ~1.9 s | Secondary contributor |
| React mount | Small component tree | Negligible |
| Pointer/scroll forced layout | Passive listeners; one `getComputedStyle` on hover | Negligible on load |
| Third-party scripts | Only Google Fonts | Negligible (render-blocking CSS only) |
| Lighthouse VM CPU throttle | Amplifies per-frame cost | Multiplier, not root cause |

**Conclusion:** Desktop TBT is caused by **application code (the WebGL animation loop at tier 3) running continuously on a CPU-throttled lab VM**, not by a third-party script or by removing graphics being required. The fix is to bound/throttle the loop (see recommendations), not delete the graphics system.

---

## 8. WebGL-specific investigation

### 8.1 Renderer initialization and context
- `engine.ts:createRenderer` → `bootBackend('init')` → `canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false })` (`engine.ts:642-649`).
- Single context, single canvas (`#fx`), one RAF loop (`startLoop`). Good practice.
- Context loss/restored handled (`onContextLost`, `onContextRestored`); `dispose()`/`teardownGl` cleans programs, VAOs, textures (`engine.ts:333-361`).
- `pagehide` → `dispose()` (`engine.ts:394-396`).

### 8.2 Shader compilation and linking
- Atmosphere program compiled+linked at init (`buildProgram`, `engine.ts:217-234`). Particle program compiled+linked in `createParticles` (`particles.ts:33-52`).
- Shaders are inline string constants in `shaders.ts` (no separate files, no network fetch). Compilation is synchronous on main thread at init (~10 ms compile observed).
- Fragment shader `atmosphereFragmentSource` runs 3–5 octaves of noise (`fm` loop bounded by `uOctaves`) per fragment — the per-frame fragment cost scales with tier and canvas resolution.

### 8.3 GPU resource allocation
- One texture (`artTex`, `artInit`/`artLoad`, `engine.ts:241-261`) uploaded from the DOM `img` (#jin etc.) when ART mode is on.
- Particle VAO (empty, instanced draw). No vertex buffers beyond the VAO.
- `EXT_disjoint_timer_query_webgl2` used for GPU timing, sampled once per 60 frames (`engine.ts:549-562`).

### 8.4 Animation frame scheduling
- `requestAnimationFrame` loop, `running` flag, paused when `document.hidden` (`onVisibilityChange`).
- `heroVisible` gated by `IntersectionObserver` on `<main>` (`ensureHeroObserver`, `engine.ts:609-625`) — but `heroVisible` is set `true` immediately at observer creation (`engine.ts:611`), so the loop runs on the landing page regardless.
- GPU timer query only when `heroVisible` — minimal.

### 8.5 Device pixel ratio and canvas resolution
- `resizeBackingStore` (`engine.ts:311`): `w = floor(cssW × dpr × resScale)`, `dpr = min(devicePixelRatio, caps.dprCap)`.
- Desktop tier 3: `dprCap 1.5`, `resScale 0.5` → backing store ≈ 0.75 × CSS px per axis.
- Mobile tier 1: `dprCap 1.25`, `resScale 0.25` → backing store ≈ 0.3125 × CSS px per axis (much cheaper).
- Resize debounced 150 ms (`onWindowResize`); DPR media query listener (`onDprChange`).

### 8.6 Pointer processing
- `pointermove` listener only when `!(pointer: coarse)` (`engine.ts:697-726`) — **mobile (coarse pointer) does not attach per-move pointer processing**, reducing mobile main-thread load. Desktop attaches it, but listeners are `passive: true`.
- `normalizePointerToRegion` (`pointerRegion.ts`) converts pointer to formation-relative coords; neutral sentry `{2,2}` outside the field.

### 8.7 Inactive / offscreen rendering
- Canvas is `position: fixed`, full-bleed, `z-index: 0`, behind content (`opacity: 0` → `1` when `fx-canvas--live`).
- On the landing page the loop still runs (`heroVisible=true` immediately). This is a **measurable post-load cost on desktop** even though the user is looking at CSS content.

### 8.8 Context lifecycle and cleanup
- `dispose()` called on `pagehide` and `setQuality('tier0')`; `teardownGl` cancels RAF, deletes GL objects. Context loss handled. Lifecycle appears sound; no obvious leak in the traced window.

### 8.9 Mobile GPU workload
- Mobile → tier 1 (450 particles, 3 octaves, `resScale 0.25`, `dprCap 1.25`), no `pointermove` listener. This is why mobile TBT is only 670 ms — the WebGL load is intentionally low on mobile. Mobile's problem is LCP (image download), not WebGL.

### 8.10 Per-formation review
| Character | Formation | Formation ID | Shader mode | Notes |
|---|---|---|---|---|
| Jin | Ember Pillar | `jin` (0) | mode 0 | Ribbon/helix; `art` texture path uses jin image |
| Claudio | Radiant Orbit | `claudio` (1) | mode 1 | Rings |
| Dragunov | Frost Curtain | `dragunov` (2) | mode 2 | Sheets; falling columns with pulse |
| Victor | Precision Dial | `victor` (3) | mode 3 | Dial with step/clunk envelope |
| Lars | Bolt Filament | `lars` (4) | mode 4 | Trunk; per-particle pulse (`pulsePeriod: 2.2`) |

All five formations are implemented in the shared `particleVertexSource`/`particleFragmentSource` (`shaders.ts`) keyed by `uFormation` uniform 0–4. No formation is disabled or broken. Per-formation shader cost is comparable (same program, different uniform/branch); Lars adds pulse math but remains instanced. **No formation-specific pathological cost was observed.** The WebGL cost is driven by tier (particle count/octaves/resolution), not by which formation is active.

### 8.11 Measurable problems vs. speculation
- **Measurable:** continuous RAF loop at tier 3 on desktop; ~1.9 s startup long task; background JS parse ~1.2 s; `getComputedStyle` on landing-card hover.
- **Speculative (not supported by evidence):** shader compilation being slow on mobile (observed ~10 ms compile); a particular formation being expensive (all share one program); memory leak (trace showed bounded GC); context thrashing (no context-loss events observed).

---

## 9. Image and font analysis

### 9.1 Images
- Format: **PNG only** (no WebP/AVIF variants). PNG is a poor choice for photographic full-body character renders; WebP/AVIF typically 30–50% smaller at equal quality.
- All five full-body images are intrinsic **800×941** (~752,800 px → ~3.0 MB decoded RGBA each) but render at ~405–438 × 540–564 CSS px on landing cards — **oversized source** for rendered size.
- Responsive images: **none**. No `srcset`, no `sizes`. One fixed `src` per image.
- `width`/`height` attributes: present on Hero (`Hero.tsx:39-40`) and Roster (`Roster.tsx:237,250`) images, **absent** on Landing cards (`Landing.tsx:165`) — landing cards rely on CSS `aspect-ratio: 3/4` for space reservation (CLS is 0, so this is not currently causing layout shift, but it forgoes browser-native aspect-ratio reserve).
- `loading="lazy"` on landing cards and roster; `loading="eager"` on the Hero image. Landing cards are in-viewport so lazy defers nothing meaningful; the eager hero image only loads on hero routes (`#jin` etc.), not the root.
- No `fetchpriority`, no `rel=preload` on any image — the LCP image is not prioritized.
- Decoding: `decoding="async"` on all — good, off-main-thread decode.
- All five full-body images download **concurrently** on the landing page, contending for bandwidth.

### 9.2 Could image optimization materially improve mobile LCP?
**Yes — this is the highest-confidence mobile LCP fix.** The LCP element is a ~1.1 MB PNG. Converting to WebP/AVIF, serving responsive sizes matching the rendered card (~400×560), and adding `fetchpriority="high"`/`rel=preload` to the LCP candidate would reduce transferred bytes and decode time substantially. Since images are ~97% of payload, this is the single biggest lever. (Exact % improvement not estimated per instructions.)

### 9.3 Fonts
- Google Fonts: **Anton** (display) + **Barlow** (400/500/600) via a single render-blocking `<link rel="stylesheet">`.
- `display=swap` is set (text won't be invisible), but the **stylesheet itself blocks rendering** until it loads (~1.3–1.5 s observed; longer on mobile).
- Font files load only after the CSS declares `@font-face` URLs → sequential: HTML → font CSS → font files.
- No self-hosting, no `preload`, no `font-display: optional`.
- Anton is used for the largest text (landing title, hero name) — it is part of the critical rendering path.

### 9.4 Font loading behavior
- `preconnect` to `fonts.googleapis.com` + `fonts.gstatic.com` present — good, but preconnect only helps connection, not the blocking CSS fetch.
- Because the stylesheet is render-blocking and cross-origin, first paint is delayed until it arrives. On mobile this compounds LCP.

---

## 10. Desktop vs. mobile comparison

| | Desktop | Mobile | Same root cause? |
|---|---|---|---|
| Performance | 58 | 58 | Coincidental |
| LCP | 1.2 s | 18.5 s | **No** — mobile is image-download bound |
| TBT | 14,850 ms | 670 ms | **No** — desktop is WebGL-loop bound |
| FCP | 0.4 s | 1.5 s | — |
| Main-thread | 25.9 s | 3.4 s | — |
| Long tasks | 20 | 2 | — |
| Tier selected | tier 3 (2,200 particles, 5 octaves, dpr 1.5) | tier 1 (450 particles, 3 octaves, dpr 1.25) | Different configs |

**Why they differ:**
- Desktop has a fast connection (LCP low) but runs the heaviest WebGL config continuously after paint → massive TBT.
- Mobile runs the lightest WebGL config (TBT moderate) but is on a slower network where the ~1.1 MB LCP PNG (plus render-blocking font CSS) takes ~18 s → massive LCP.

**They must be fixed independently:** fixing WebGL helps desktop TBT but not mobile LCP; fixing images helps mobile LCP but not desktop TBT. The cache/CSS items help both.

**Reproduction limitation:** Exact PageSpeed numbers (especially mobile 18.5 s LCP) could not be reproduced live because mobile emulation/throttling and the PageSpeed lab environment are unavailable. The root-cause analysis is based on verified resource sizes, network behaviour, tier logic, and a captured desktop trace.

---

## 11. Root-cause ranking

| Rank | Finding | Impact | Effort | Risk |
|---|---|---|---|---|
| 1 | Mobile LCP: LCP image is ~1.1 MB PNG, no preload, PNG not WebP/AVIF, 5 images download concurrently, render-blocking font CSS | **Critical** (mobile LCP 18.5 s) | Low–Medium | Low |
| 2 | Desktop TBT: continuous tier-3 WebGL RAF loop keeps main thread busy post-paint | **Critical** (desktop TBT 14,850 ms) | Medium | Low–Medium |
| 3 | Cache: `max-age=3600`, no `immutable` despite fingerprinted filenames | Medium (repeat visits) | Low | Low |
| 4 | Render-blocking Google Fonts stylesheet (no preload/self-host) | Medium (FCP/LCP both) | Low | Low |
| 5 | Unreferenced PNGs (~3.56 MB) in deploy package | Low (package size, not runtime) | Low | Low |
| 6 | Landing-card images lack `width`/`height` and responsive `srcset` | Low–Medium | Low | Low |

---

## 12. Prioritized optimization roadmap

### 12.1 Low-risk optimizations (safe, visual quality preserved)

| Priority | Finding | Evidence | Proposed fix | Files to modify | Graphics/visual affected? | Mobile & desktop? | How to measure | Rollback |
|---|---|---|---|---|---|---|---|---|
| L1 | Unreferenced PNGs (~3.56 MB) in deploy package | `grep` found zero references to `assets/images/{jin,claudio,dragunov,victor,lars}.png`; only `fullbody/*` referenced | Remove the 5 unused PNGs from `public/assets/images/` (they copy to `dist/`) | `public/assets/images/*.png` (5 files) | **No** — not referenced by any page | Both | `dist/` size; network list | Restore from Git (files are tracked in `public/`) |
| L2 | Cache lifetime: `max-age=3600`, not immutable | `network.get` showed `cache-control: max-age=3600` on all resources; filenames already fingerprinted | Add `hosting.headers` in `firebase.json` with `Cache-Control: max-age=31536000, immutable` for fingerprinted `/assets/*` | `firebase.json` | **No** | Both | Repeat-visit 304 count; Lighthouse cache audit | Revert `firebase.json` |
| L3 | Render-blocking Google Fonts stylesheet | `network.list`: font CSS 1,334–1,472 ms, render-blocking `<link rel="stylesheet">` in `<head>` | Add `media="print" onload="this.media='all'"` or `rel="preload" as="font"` for critical font; consider `font-display: optional` / self-host Anton + Barlow subset | `index.html` | **No** | Both | FCP; font CSS duration | Revert `<link>` |
| L4 | LCP image not prioritized | LCP element is `img` full-body PNG; no `fetchpriority`/`rel=preload` | Add `fetchpriority="high"` to the LCP image candidate; add `rel=preload as="image"` for the LCP image; add `width`/`height` to landing cards | `Landing.tsx`, `Hero.tsx`, `Roster.tsx`, `index.html` | **No** (size only) | Both | LCP time | Revert attributes |

### 12.2 Medium-risk architectural changes

| Priority | Finding | Evidence | Proposed fix | Files to modify | Graphics/visual affected? | Mobile & desktop? | How to measure | Rollback |
|---|---|---|---|---|---|---|---|---|
| M1 | Images: PNG, oversized (800×941 → ~400×560 rendered), no WebP/AVIF, no srcset | Images = ~5.57 MB of 5.68 MB payload; natural 800×941 (~3 MB decoded) vs rendered ~400×560 | Convert full-body PNGs to WebP/AVIF; generate responsive sizes; use `srcset`/`sizes`; keep PNG as fallback | `public/assets/images/fullbody/*.png` (do not modify per constraint — prepare replacements), `characters.ts` (image paths), `Landing.tsx`/`Roster.tsx` (srcset/sizes) | **Yes** — format change; must verify visual parity (character renders) | Both (mobile LCP most) | LCP; transferred KB; visual diff QA | Revert image files/path |
| M2 | Desktop TBT: continuous tier-3 WebGL RAF loop | Live: `tier3`, `fx-canvas--live`, opacity 1 on landing; trace: continuous `FireAnimationFrame`, 3 long tasks | Throttle/pause RAF when not needed (e.g. reduce frame rate when idle, or pause loop after N seconds of no interaction on non-hero pages), or cap desktop tier/particle count | `src/graphics/engine.ts` (`startLoop`, `governTier`, `ensureHeroObserver`), `src/app/App.tsx` | **No** — visuals preserved at lower cadence; verify formations still animate | Desktop (TBT); mobile minor | TBT; long-task count; frame budget | Revert `engine.ts` loop logic |

### 12.3 High-risk changes (require careful validation)

| Priority | Finding | Evidence | Proposed fix | Files to modify | Graphics/visual affected? | Mobile & desktop? | How to measure | Rollback |
|---|---|---|---|---|---|---|---|---|
| H1 | Image format swap (PNG→WebP/AVIF) for character renders | 5 full-body PNGs ~5.57 MB | Serve WebP/AVIF with PNG fallback (`<picture>`) | `Landing.tsx`, `Roster.tsx`, `Hero.tsx`, `characters.ts`, `public/assets/images/fullbody/` | **Yes** — must validate character render fidelity across browsers | Both | LCP; visual QA; Lighthouse image audit | Revert to PNG |
| H2 | Aggressive desktop tier/particle cap | Desktop `tier3` = 2,200 particles, 5 octaves | Lower default desktop cap (e.g. tier 2) or reduce particles/octaves | `src/graphics/engine.ts` (`TIER_CAPS`, `detectEntryTier`) | **Yes** — fewer particles, less dense formations | Desktop | TBT; visual QA of formations | Revert `TIER_CAPS` |

---

## 13. Risks and regression safeguards

- **Do not remove the custom graphics system.** The mission explicitly cautions against this. The graphics system is well-structured (single canvas, tiered quality, CSS fallback via `activateCssFallback`). TBT fixes should bound the loop, not delete it.
- **Visual quality:** Image format changes (PNG→WebP/AVIF) and tier reductions alter the look of formations and character renders. Requires visual QA across all five formations (Jin, Claudio, Dragunov, Victor, Lars) before/after.
- **Mobile vs. desktop divergence:** The two scores have different root causes. A fix that helps desktop TBT (WebGL loop) will not meaningfully help mobile LCP (image download), and vice versa. Measure each platform separately.
- **Cache change:** Moving to `max-age=31536000, immutable` is safe only because Vite fingerprints filenames. If filenames ever stop being fingerprinted, immutable would serve stale assets. Verify `vite build` keeps hashing.
- **Font preload:** Preloading fonts can compete with image bandwidth on slow connections; measure LCP after any font change.
- **Rollback path:** All recommendations are reversible by reverting the specific file(s). `firebase.json`, `index.html`, and `engine.ts` are tracked in Git; image assets are tracked in `public/`. No build-step regeneration is required for rollback.

---

## 14. Recommended implementation order

1. **L1** Remove unreferenced PNGs from `public/assets/images/` — immediate package-size win, zero runtime risk.
2. **L2** Add immutable long cache headers for fingerprinted assets in `firebase.json` — repeat-visit win, zero runtime risk.
3. **L3/L4** De-render-block the font CSS and prioritize the LCP image (`fetchpriority`, `preload`, `width`/`height`) — helps FCP and LCP on both platforms.
4. **M1** Image format + responsive sizes (WebP/AVIF, `srcset`/`sizes`) — the largest mobile LCP lever; validate visually.
5. **M2** Bound/pause the WebGL RAF loop post-paint on desktop — the largest desktop TBT lever; preserve tiered quality and formation visuals.
6. **H1/H2** Only after the above are validated, if further headroom is needed.

---

## 15. Final verification (read-only compliance)

- No application source files modified: **confirmed** (`git diff` empty).
- `package.json` / `package-lock.json` unchanged: **confirmed** (not touched).
- `firebase.json` unchanged: **confirmed** (read-only inspection; the untracked `firebase.json` present is pre-existing config, not modified by this audit).
- No deployment: **confirmed** (no Firebase deploy run).
- No Git history changes: **confirmed** (no commit/push/merge/rebase/reset; working tree clean except pre-existing untracked config files).
- Generated audit artifact: `artifacts/performance/PHASE-1-READ-ONLY-PERFORMANCE-AUDIT.md` (this file); evidence captured server-side by the browser tool (traces/screenshots under the session's browser-export directory).
- `artifacts/` is listed in `.gitignore`, so this report will not be tracked.
