# Self-hosted fonts — SLEDGE (My Tekken 8 Mains)

These WOFF2 files are **self-hosted copies of fonts served by Google Fonts**
(Phase 2B.5B, font delivery optimization). They replace the previous
`fonts.googleapis.com` stylesheet + cross-origin delivery with same-origin
files; typography is unchanged.

## Font families

| Family | Upstream repository | Version | Weights included |
|---|---|---|---|
| **Anton** | <https://github.com/googlefonts/AntonFont> (distributed via [Google Fonts](https://fonts.google.com/specimen/Anton)) | **v27** (per Google Fonts CDN path `/s/anton/v27/`) | 400 (single-weight family) |
| **Barlow** | <https://github.com/jpt/barlow> (distributed via [Google Fonts](https://fonts.google.com/specimen/Barlow)) | **v13** (per Google Fonts CDN path `/s/barlow/v13/`) | 400, 600 |

## Files in this directory

| File | Bytes | Family / weight |
|---|---:|---|
| `anton-400-latin.woff2` | 18,612 | Anton 400, `latin` subset |
| `barlow-400-latin.woff2` | 22,196 | Barlow 400, `latin` subset |
| `barlow-600-latin.woff2` | 22,772 | Barlow 600, `latin` subset |
| `licenses/Anton-OFL.txt` | 4,484 | Anton's original license + copyright notice |
| `licenses/Barlow-OFL.txt` | 4,377 | Barlow's original license + copyright notice |

Only the weights actually used by the stylesheet are included. Barlow 500 was
requested by the previous Google Fonts URL but was never used or downloaded
and is intentionally absent.

## Subset

All three files are the **`latin` subset** exactly as defined by Google Fonts'
`unicode-range` (preserved verbatim in `src/styles/tokens.css`):

```
U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC,
U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193,
U+2212, U+2215, U+FEFF, U+FFFD
```

Characters outside this range (e.g. `←` U+2190, `→` U+2192) intentionally fall
back to system fonts, exactly as they did with the previous Google Fonts
delivery.

## Licensing

Both font families are licensed under the **SIL Open Font License, Version 1.1
(OFL 1.1)**. The original, unmodified license texts — including each family's
own copyright notice — are kept alongside the binaries:

- `licenses/Anton-OFL.txt` — `Copyright 2020 The Anton Project Authors (https://github.com/googlefonts/AntonFont.git)`
- `licenses/Barlow-OFL.txt` — `Copyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow)`

(The two families have **different** copyright holders; neither text was edited,
rewritten, or replaced with a generic license.)

## Provenance & integrity

- The binaries are **unmodified, byte-identical** copies of the files served by
  `fonts.gstatic.com` (the URLs are recorded in
  `artifacts/performance/phase-2b.5b/google-fonts-css-baseline.txt`), obtained
  directly from Google's CDN during Phase 2B.5B. No font was regenerated,
  re-encoded, or subsetted locally.
- License texts are **SHA-256-identical** to the `OFL.txt` files in the upstream
  repositories listed above.
- They are declared via `@font-face` rules in `src/styles/tokens.css` and
  preloaded (two critical files) from `index.html`. This README and the
  `licenses/` directory are static assets only and do not affect application
  behavior.
