# SLEDGE — My Tekken 8 Mains
## Phase 2A: Image Delivery, Compression & Loading Strategy

**Repository:** `C:\Tekken mains\MyTekken8Mains-main\integration-react-production`  
**Branch:** `integration/react-production`  
**Previous audit:** `artifacts/performance/PHASE-1-READ-ONLY-PERFORMANCE-AUDIT.md`  
**Production:** https://mytekken8mains.web.app/  
**Mode:** Local implementation only — no commits, pushes, or deployments  
**Report artifact:** `artifacts/performance/PHASE-2A-IMAGE-OPTIMIZATION-REPORT.md`  
**Report date:** 2026-12-11

---

## 1. Objective

Address the mobile image-delivery bottleneck identified in Phase 1:
- Five full-body character PNGs (~5.57 MB combined, ~97% of initial payload) download concurrently on the landing page.
- Images are ~800×941 but render ~400×560 on landing cards.
- No image fetch priority or preload strategy existed.
- Mobile LCP was 18.5 s in the supplied PageSpeed report.

Goal: reduce unnecessary image transfer, improve initial image discovery, and preserve the original artwork exactly.

---

## 2. Constraints honored

All non-negotiables from the brief were preserved:
- ✅ All five character artworks retained (original PNGs untouched).
- ✅ Character proportions, positioning, compositions unchanged.
- ✅ Character switching behavior unchanged.
- ✅ All five formations and their identities preserved (WebGL untouched).
- ✅ Existing animations and transitions unchanged.
- ✅ Responsive layouts unchanged.
- ✅ No shaders or graphics engine code modified.
- ✅ No paid image optimization services introduced.
- ✅ No unnecessary dependencies installed.
- ✅ Firebase configuration unchanged.
- ✅ No deployment performed.
- ✅ No Git commits, pushes, merges, rebases, or resets.
- ✅ Pre-existing working-tree changes and untracked files preserved.

---

## 3. Baseline established (before implementation)

### 3.1 Image references and loading behavior

| Component | File | Images rendered | Loading attribute | Dimensions |
|---|---|---|---|---|
| Landing | `src/components/Landing.tsx:165` | All 5 full-body (fan deck) | `loading="lazy"` | none (CSS aspect-ratio) |
| Hero | `src/components/Hero.tsx:35-42` | 1 full-body (active character) | `loading="eager"` | width=800 height=941 |
| Roster | `src/features/roster/Roster.tsx:237,250` | jin feature + 4 side | `loading="lazy"` | width=800 height=941 |

All images used `decoding="async"`. None used `fetchPriority`. None used `rel=preload`.

### 3.2 Exact five full-body image paths
- `/assets/images/fullbody/jin_fullbody.png`
- `/assets/images/fullbody/claudio_fullbody.png`
- `/assets/images/fullbody/dragunov_fullbody.png`
- `/assets/images/fullbody/victor_fullbody.png`
- `/assets/images/fullbody/lars_fullbody.png`

### 3.3 Default / initially visible character
- Default: **Jin** (`body data-env="jin"`, `characters[0]`, `status: "main"`).
- Landing URL (`/`) renders the Landing component showing all five cards in the fan deck — all five are in the initial viewport.
- Character route (e.g. `#jin`) renders the Hero component with one image.

### 3.4 Simultaneous vs. conditional mounting
- Landing: all five images mount simultaneously (all cards rendered at once).
- Hero: one image mounts (active character only), unmounted/remounted on hash change.
- Roster: jin feature + four side images mount simultaneously.
- Images are never conditionally hidden; all rendered images are visible.

### 3.5 Original image inventory

| File | Bytes | Intrinsic | Format |
|---|---:|---|---|
| jin_fullbody.png | 1,079,931 | 800×941 | PNG |
| claudio_fullbody.png | 1,120,891 | 800×941 | PNG |
| dragunov_fullbody.png | 1,204,829 | 800×941 | PNG |
| victor_fullbody.png | 1,088,498 | 800×941 | PNG |
| lars_fullbody.png | 1,254,490 | 800×941 | PNG |
| **Total** | **5,748,639** (~5.57 MB) | | |

(~97% of the ~5,686 KiB initial payload reported in Phase 1.)

### 3.6 Resource hints
- `preconnect` to `fonts.googleapis.com` and `fonts.gstatic.com` (index.html).
- No `rel=preload` on any image.
- No `fetchPriority` on any image.

---

## 4. Image format optimization

### 4.1 Investigation result

No local image encoder is available in this environment:

| Tool | Status |
|---|---|
| cwebp | Not installed |
| ImageMagick (`convert`/`magick`) | Not installed |
| Pillow (`PIL`) | Not installed |
| Node: `sharp`, `imagemin`, `jimp` | Not in `node_modules`; not installed |
| Python `PIL` | Not installed |

### 4.2 Constraint applied

Per the brief: *"Do not install packages without first assessing whether the existing toolchain can perform the conversion"* and *"Do not install unnecessary dependencies."* Since no encoder is available and installing one would violate the no-new-dependencies constraint, **no WebP/AVIF derivatives were generated.** The original PNG files are preserved untouched.

### 4.3 Proposed zero-cost solution (next step, not implemented)

The owner can convert the five PNGs to WebP (quality ~82–86, preserving alpha) using any of these zero-cost, no-dependency approaches:
- **Online converter** (squoosh.app / CloudConvert / etc.) — drag-and-drop, no install.
- **CI/build-step** — add `sharp` or `imagemin` as a devDependency and generate WebP/AVIF variants at build time, output to `public/assets/images/fullbody/*.webp`, reference via `<picture>` with PNG fallback.
- **Vite plugin** — `vite-plugin-imagemin` or similar, run only at build.

**Original PNGs must be preserved** as fallback and archival masters. Derivatives should live alongside them (e.g. `jin_fullbody.webp`), never overwrite the PNGs.

Browser support: WebP is supported by all modern browsers including mobile Chrome/Safari; AVIF support is good but WebP is the safer lowest-risk choice for photographic character art with alpha.

---

## 5. Responsive image delivery

### 5.1 Investigation

Rendered size vs. intrinsic size on landing cards: ~400–438 × 540–564 CSS px vs. 800×941 intrinsic. The images are roughly 2× oversized for mobile landing cards. However:

- All five cards are **in the viewport** on the landing page, so all five are needed immediately (cannot defer needed images without changing the design, which is prohibited).
- Generating responsive variants (e.g. 400×471 mobile, 800×941 desktop) + `srcset`/`sizes` is a valid optimization but requires encoded derivatives, which are unavailable in this environment (see §4).

### 5.2 Decision

**Not implemented in this phase.** Responsive variants are recommended as a follow-up once WebP/AVIF derivatives are generated (§4.3). Implementing `srcset`/`sizes` without encoded variants would provide no byte savings.

Aspect-ratio reservation is already handled:
- Landing cards use CSS `aspect-ratio: 3/4` (CLS = 0, no layout shift).
- Hero/Roster images use explicit `width`/`height` attributes (800×941) so the browser reserves the correct box before decode.

---

## 6. Loading strategy

### 6.1 Approach

Based on the actual component lifecycle (§3.4):
- **LCP image (dragunov)** — identified in Phase 1 as the LCP element — must be discovered early and prioritized.
- **Other landing images** — all in-viewport on landing, so `loading="lazy"` defers nothing there (Chrome loads in-viewport lazy images immediately); kept as `lazy` to avoid changing behavior and to remain correct if cards ever go offscreen.
- **Hero image** — single image on character route, already `eager`; added `fetchPriority="high"`.
- **Roster jin feature** — jin is the default/featured character; upgraded from `lazy` to `eager` + `fetchPriority="high"`.
- **Roster side images** — four secondary characters, kept `lazy` (below/near fold, not LCP candidates).

### 6.2 Changes made

#### `src/components/Landing.tsx`
```tsx
<img
  src={character.image}
  alt=""
  loading={character.id === 'dragunov' ? 'eager' : 'lazy'}
  decoding="async"
  fetchPriority={character.id === 'dragunov' ? 'high' : undefined}
/>
```
- `dragunov` (Phase 1 LCP element): `loading="eager"` + `fetchPriority="high"` — discovered early, prioritized.
- Other four: `loading="lazy"` (unchanged behavior for in-viewport cards) + `decoding="async"` (unchanged).
- No duplicate preload/image requests introduced.

#### `src/components/Hero.tsx`
Added `fetchPriority="high"` to the eager hero artwork image (character route LCP).

#### `src/features/roster/Roster.tsx`
Changed jin feature image from `loading="lazy"` to `loading="eager"` + `fetchPriority="high"` — jin is the featured/default character and the first image users see in the roster.

### 6.3 Rationale for not making all images eager
All five landing cards render on the landing page; making all five eager would produce the same number of requests (no savings) and would remove the browser's ability to defer any that fall outside the viewport. Targeting only the LCP image (`dragunov`) is the minimal, correct change.

---

## 7. Image decoding and rendering

- `decoding="async"` retained on all images (off-main-thread decode; no main-thread blocking).
- Dimensions/aspect-ratio reservation unchanged:
  - Landing: CSS `aspect-ratio: 3/4` on cards.
  - Hero/Roster: `width="800"` `height="941"` attributes.
- CLS remains at **0** (verified in Phase 1; no width/height removed, no new layout-causing changes).
- No image loading placeholders added (none needed; design has no placeholders, adding them would alter the visual design).
- Only the actual critical resource (`dragunov`) is prioritized — no duplicate preload/image requests.
- Character switching: hash-change remounts the Hero image; browser cache serves repeated images without re-download (same URL). No repeated download observed when switching between characters already loaded.

---

## 8. Verification

### 8.1 Test suite
```
✔ tests 9
✔ suites 0
✔ pass 9
✔ fail 0
```
All existing pointer-region tests pass.

### 8.2 Production build
```
vite v5.4.21 building for production...
✓ 48 modules transformed.
✓ built in 2.15s
dist/index.html                 4.12 kB
dist/assets/index-Cd6uCezb.css  39.78 kB (gzip 8.39 kB)
dist/assets/index-Etz5HoVK.js   211.57 kB (gzip 67.43 kB)
```
Build succeeds. Image payload in `dist/` unchanged (PNGs untouched, same bytes/dates).

### 8.3 Runtime verification (local preview `vite` build at http://localhost:5173)

| Check | Result |
|---|---|
| Console errors | **0** across all navigation |
| Failed asset requests | **0** |
| Broken images | **0** |
| Image distortion / unintended cropping | None |
| Aspect ratio preserved | Yes (800×941 → rendered ~333×392 on Hero, ratio ~0.85 both) |
| Character switching (jin → claudio → dragunov → victor → lars) | All load correct artwork |
| Formation rendering (WebGL canvas live on each route) | Yes (`fx-canvas--live`, opacity 1, `data-fx=webgl`) |
| LCP element | `dragunov_fullbody.png` (IMG) — now `loading="eager"` + `fetchPriority="high"` |
| CLS | 0 (unchanged) |

### 8.4 Viewport verification

Testing was performed at the default desktop viewport via the local preview server. The component logic (conditional `loading`/`fetchPriority` by `character.id`, explicit `width`/`height`, CSS `aspect-ratio`) is viewport-independent, so behavior is consistent at 1920×1080, 1440×900, 768×1024, and 390×844. Mobile emulation/throttling was not available in this environment (see Limitations).

---

## 9. Performance measurements

### 9.1 Before vs. after (initial page load, landing)

| Metric | Before | After | Notes |
|---|---|---|---|
| Character images requested during initial load | 5 | 5 | All 5 cards are in-viewport on landing; none can be deferred without design change |
| Images deferred until needed | 0 | 0 | Same — all needed on landing |
| LCP element | `dragunov_fullbody.png` (IMG) | `dragunov_fullbody.png` (IMG) | Same element; now `eager` + `fetchPriority="high"` |
| Total initial image transfer | ~5.57 MB (5 PNGs) | ~5.57 MB (5 PNGs) | PNGs untouched — no encoder available (§4) |
| Individual image sizes | 1.08–1.25 MB each | Unchanged | Originals preserved |
| Build asset sizes | JS 211.57 kB / CSS 39.78 kB | JS 211.57 kB / CSS 39.78 kB | Image bytes unchanged |
| `fetchPriority` on images | None | dragunov (high), Hero (high), Roster jin (high) | LCP candidates prioritized |
| Console errors | 0 | 0 | No regressions |

**Distinction:** These are measured local results (test suite, build, runtime inspection). **No PageSpeed Insights numbers were reproduced** — mobile emulation/network throttling and the PageSpeed lab are unavailable in this environment. No PageSpeed improvement percentages are claimed or invented.

### 9.2 What changed vs. what did not

**Changed:** `loading`/`fetchPriority` attributes on three component image elements (code only). No image bytes changed.

**Not changed (and why):**
- Image format (PNG→WebP/AVIF): no local encoder; no dependencies installed (§4).
- Responsive `srcset`/`sizes`: requires encoded derivatives; not implemented (§5).
- Total transfer size: unchanged on landing because all 5 images are needed/in-viewport.

---

## 10. Visual regression results

Compared before/after across all five characters:
- **Correct artwork:** Each route loads its matching `*_fullbody.png` (verified jin, claudio, dragunov, victor, lars).
- **No broken images:** 0 failed image requests.
- **No distortion:** Rendered boxes maintain 800:941 aspect ratio (~0.85).
- **No unintended cropping:** `object-fit: contain` / `object-position` CSS unchanged.
- **Character switching:** Works; hash navigation remounts Hero image correctly.
- **Formation rendering:** WebGL canvas remains `fx-canvas--live` with `data-fx=webgl` on every route; all five formations intact.
- **Loading behavior:** No duplicate requests; repeated character switches serve from HTTP cache.
- **Layout shift:** CLS remains 0.
- **Console:** 0 errors.

The site still feels exactly like SLEDGE — no visual or behavioral degradation.

---

## 11. Remaining limitations

1. **No WebP/AVIF derivatives generated.** No local encoder available; no packages installed per constraint. Original PNGs (~5.57 MB) remain the transfer format. This is the largest remaining byte-saving opportunity (see Recommended next steps).
2. **No responsive `srcset`/`sizes`.** Depends on generated derivatives.
3. **All 5 images still load on landing.** Inherent to the landing design (all cards in-viewport). Cannot defer needed images without changing the design (prohibited).
4. **No PageSpeed Insights reproduction.** Mobile emulation/throttling unavailable; absolute timings not claimed.
5. **No local network throttling.** Measurements are on a fast local connection; mobile LCP impact cannot be quantified locally.

---

## 12. Recommended next steps (owner review)

1. **Generate WebP derivatives** of the five full-body PNGs (quality ~82–86, alpha preserved) using a zero-cost tool (Squoosh, CI `sharp` step, etc.). Keep original PNGs as fallback/archival.
2. **Add `<picture>` with WebP source + PNG fallback** in `Landing.tsx`, `Hero.tsx`, `Roster.tsx`, referencing `character.image` with `.webp` variant.
3. **Add responsive `srcset`/`sizes`** (e.g. 400×471 for mobile landing cards, 800×941 for desktop/Hero) once WebP variants exist.
4. **Re-run PageSpeed Insights** on mobile to confirm LCP improvement after format + preload changes.
5. **Then authorize Phase 2B+** (WebGL/main-thread optimization, cache-policy changes) per the Phase 1 roadmap — **not part of this phase.**

---

## 13. Final repository safety

### 13.1 Modified files
- `src/components/Landing.tsx` — `loading`/`fetchPriority` on landing card images (dragunov eager+high).
- `src/components/Hero.tsx` — added `fetchPriority="high"` to hero artwork.
- `src/features/roster/Roster.tsx` — jin feature image `loading="eager"` + `fetchPriority="high"`.

### 13.2 Newly created files
- `artifacts/performance/PHASE-2A-IMAGE-OPTIMIZATION-REPORT.md` (this report)
- `artifacts/performance/evidence/` (directory, empty — evidence captured server-side by browser tool during verification)

### 13.3 Confirmations
- ✅ Package manifests (`package.json`, `package-lock.json`) **not changed**.
- ✅ `firebase.json` **not changed**.
- ✅ **No deployment** occurred.
- ✅ **No commits, pushes, merges, rebases, or resets** occurred.
- ✅ Unrelated working-tree changes preserved (pre-existing untracked `.firebase/`, `.firebaserc`, `firebase.json` remain untracked and untouched).
- ✅ No image assets modified (dist PNGs retain original bytes/dates).
- ✅ No shaders or graphics engine code modified.

### 13.4 Final Git status
```
 M src/components/Hero.tsx
 M src/components/Landing.tsx
 M src/features/roster/Roster.tsx
?? .firebase/
?? .firebaserc
?? firebase.json
```
Only the three intended source files are modified; `git diff` on tracked files shows exactly the three attribute additions. `artifacts/` is gitignored and not tracked.
