# Atelier Mineral Daylight — Design System (`consulting/atelier-mineral-daylight`)

- **Theme ID**: `consulting/atelier-mineral-daylight`
- **Display Name**: 晨光原石产品战略 / Atelier Mineral Daylight
- **Category**: `consulting` (industrial design & portfolio strategy, hardware platform cost-down briefings, flagship retail architecture transformation, executive board resolutions)

## PART A · Category Craft & Daylight Gallery Ethos

5500K neutral-warm mineral daylight presentation system for **DSH SlideStudio**, distilled from Dieter Rams functionalism, Swiss 12-column mathematical grids, and tactile architectural monographs. Replaces sterile bleached-white SaaS templates and ecommerce landing-page tropes with subtle plaster-and-limestone tonal whites (`#F8F7F4` / `#F4F3EF` / `#EAE8E2`), **inverted daylight luminance layering** (bright `#FCFBF9` plinths rising above receded `#EAE8E2` stone ground), a surgical `<= 1.5%` Signal Cinnabar micro-accent (`#BF3911`), open borderless paper layouts (6 of 8 slides carry zero cards), horizontal-rule-only Swiss tables, and cohesive 5500K low-angle morning shadow photography.

### Core Product Non-Negotiables

1. **Inverted Daylight Luminance Layering**: On Bento material spreads (`S3`), recede the canvas to Anodized Limestone (`#EAE8E2`) so elevated plinth cards rise brighter in Sunlit Plinth White (`#FCFBF9`) with whisper-soft diffused shadow (`opacity: 0.05`)—never sink grey input-form boxes onto bleached white.
2. **Open Paper & Architectural Restraint**: 6 of 8 slides use **zero cards** (pure open mineral paper structured by a 12-column Swiss grid and `1px #D9D5CC` hairlines). Only `S3` carries 3 asymmetric `R = 16px` Bento plates.
3. **Surgical Signal Micro-Accent (`<= 1.5%`)**: `95%+` of every canvas stays calm achromatic mineral alabaster, limestone, aluminum, and carbon ink. Signal Cinnabar (`#BF3911` on light, `#E8663C` on S5 dark flip) is reserved exclusively for `6x6px` index dots, one decisive variance metric, or one winning chart curve.
4. **Directional Morning Sunlight Physics**: Replace flat isolated cutouts with 5 cohesive `5500K` natural-daylight photographs featuring crisp parallel cast shadows across plaster and limestone, cropped edge-bleed (`35–58%` of frame area). Zero ecommerce CTA buttons or shrunken centered thumbnails.
5. **100% Native Editable OOXML**: Horizontal-rule-only open Swiss table (`<a:tbl>`), stripped dual-series native charts (`#C4C0B6` baseline vs `#18181B`/`#BF3911` hero, zero outer box, inline dot legend), exact `R = 16px` `ShapeElement` image-fill Bento plates, pure SIL OFL 1.1 fonts (`nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`, 0 fallback `pdffonts`).

---

## PART B · Visual Law & Execution Spec

【Color Palette】

- `#FCFBF9` — Sunlit Plinth White (elevated Bento plinth surface, inverse ink on dark divider, `lt1`)
- `#F8F7F4` — Gallery Alabaster (primary 5500K daylight canvas for data/ledger/closer spreads, `lt2`)
- `#F4F3EF` — Warm Plaster Air (cover plaster match & vernier roadmap canvas)
- `#EAE8E2` — Anodized Limestone (receded ground on S3 Bento spread enabling bright `#FCFBF9` lift)
- `#D9D5CC` — Architectural Seam (`1px` horizontal structural rules & open table row hairlines)
- `#C4C0B6` — Brushed Aluminum (prior/baseline chart series & vernier minor ticks, never small text)
- `#18181B` — Anodized Carbon Ink (primary headlines, KPI numerals, hero bars, S5 dark divider ground, `dk1`)
- `#27282D` — Machined Graphite (secondary dark structural block, `dk2`)
- `#484A50` — Titanium Secondary (body prose, subtitles, regular table cells, `8.27:1` on `#F8F7F4`)
- `#606268` — Micron Muted (headers, coordinates, axis units, footnotes, `5.79:1` on `#F8F7F4`)
- `#BF3911` — Signal Cinnabar (`accent1` — surgical `<= 1.5%` accent dot, focal variance & trend line, `5.15:1` on `#F8F7F4`)
- `#E8663C` — Luminous Ember (`accent2` — dark-ground signal index strictly on `#18181B` S5, `5.40:1`)
- `#2F5678` — Anodized Cobalt Slate (`accent3` — optional multi-series technical chart series, `7.20:1`)
- `#2E6858` — Oxidized Mineral Sage (`accent4` — positive yield/sustainability metric cue, `6.06:1`)
- `#875E18` — Caliper Raw Brass (`accent5` — tolerance reference accent, `5.38:1`)
- `#564580` — Smoked Quartz Violet (`accent6` — sixth OOXML chart accent slot, `7.66:1`)
- `#B5B2AA` — Inverse Mist (secondary prose on `#18181B` S5 dark divider, `8.36:1`)

【Typography】
All bundled pure SIL OFL 1.1 static faces in `SLIDE_FONTS` (`exporter-native` embeds `400` Regular and `700` Bold slots). Avoids `Space Grotesk` hooked `'1'` and heavy `900`-weight CJK black ink blots.

- **Curatorial Leads & Colophon (`schemeMajor`)**: `{ latin: "Unna", ea: "Noto Serif SC" }` — strictly `bold: false` (`400` Regular), used solely for calm curatorial cover leads, architectural chapter philosophy, and closing colophon (`13.5–16px`, `lineHeight: 1.60`).
- **Primary Headlines, Action Titles, Numerals, Body, Tables & Charts (`schemeMinor`)**: `{ latin: "Inter", ea: "Noto Sans SC" }` — crisp straight-stem neutral `'1'`. Cover title `44–46px` Bold (`lineHeight: 1.18`), chapter title `32px` Bold, action headline `23–24px` Bold (`8–22` hanzi, single line preferred, zero trailing `。`), KPI monuments `44–68px` Regular (`400`) or Bold (`700` on signal metric), body prose `13–13.5px` Regular (`lineHeight: 1.58`), footnotes `10.5px` Regular.
- **Technical Indices & Coordinates (non-seed helper)**: `{ latin: "Maple Mono", ea: "Noto Sans SC" }` — `10–10.5px` Regular (`letterSpacing: 0.8`), used sparingly for plate codes (`SR-2027 · ...`) without repetitive terminal slashes.
- **Chinese Micro-Typography Rules**: Never `fontSize < 10`; single space between hanzi and Latin/digits (none before `%`); avoid symbols absent from compact Latin subsets (use Chinese `至`/`净降`/`高于`/`低于`); never faux italic; use pure `{page}` field for slide numbers.

【Layout Skeleton】

- **Canvas**: 16:9 (`960x540` px), strict 12-column Swiss grid: outer margin `56px` (`x = 56..904`, net width `848px = 12 × 56px + 11 × 16px` gutter). Enforce asymmetric splits (`5:7`, `4:8`, `7:5`, `62.5:37.5`).
- **Continuous Negative Space**: `>= 50%` on cover/divider; `>= 42%` on analytical/ledger slides.
- **Content Header Rail**: `y = 28..42` quiet index label on left (`01 · 组合收敛诊断`), pure `{page}` on right, `1px #D9D5CC` hairline at `y = 46`.
- **8-Slide Pacing**: Morning Cast-Shadow Asymmetric Cover (`S1`, `#F4F3EF`) -> Portfolio Pruning & Dual-Series Clustered Bar (`S2`, `#F8F7F4`) -> **Inverted-Luminance 3-Plate Mineral Bento (`S3`, `#EAE8E2` ground + `#FCFBF9` lifted plinth)** -> Open Horizontal-Rule BOM Table & Stacked Commonality Bar (`S4`, `#F8F7F4`) -> **Darkroom Split Polarity Divider (`S5`, `#18181B` left 42% + sunlit listening corridor right 58%)** -> Spatial Yield Dual-Line Chart (`S6`, `#F8F7F4`) -> 24-Month Precision Vernier Scale Roadmap (`S7`, `#F4F3EF`) -> Board Resolution Ledger & Orthogonal Knolling Closer (`S8`, `#F8F7F4` 62.5% + portrait overhead tray right 37.5%).

【Exact Rounded Photo, Vernier & Open-Table Recipes】

- **Constant `R = 16px` Bento Plates (`S3`)**: Author BOTH photo plates (`A` `[56,112,488,368]` -> `adj: [4348]`, `B` `[560,112,344,176]` -> `adj: [9091]`) as **`ShapeElement` (`shapeName: "roundRect"`, `fill: { type: "image", src: "media/..." }`)** pre-cropped to exact pixel ratio (never preset `ImageElement.cropShape`, which drops `adjustments` in OOXML export!). Elevated Plinth `C` `[560,304,344,176]` (`adj: [9091]`, `#FCFBF9`, `shadow: { blur: 24, offsetX: 0, offsetY: 8, color: "#18181B", opacity: 0.05 }`).
- **Horizontal-Rule-Only Open Swiss Table (`S4`)**: Keep a real native `TableElement` (`<a:tbl>`) with every cell filled `#F8F7F4` and right-aligned numeral columns. Verify vertical-rule suppression cleanly across BOTH the native editor canvas and LibreOffice renders (align measured `columnWidths` cleanly; keep text strictly unobstructed and pass layout gate cleanly). Top/bottom/header borders `1.5px #18181B`, inner row borders `1px #D9D5CC`.
- **Precision Vernier Scale (`S7`)**: Full-width `1.5px #18181B` horizontal datum bar (`y = 238`), 24 fine `6px` vertical `#C4C0B6` ticks (`1px` wide) representing 24 months, 3 circular gate nodes (`10x10px` `ellipse`: active `#BF3911`, second `#18181B`, third `#F4F3EF` w/ `1.5px #18181B` border).
- **Hard rules**: Never put `shadow` on text; avoid `0px`-height line boxes where LibreOffice clips (`height >= 1` or thin crisp `rect` rules for axis hairlines).

【Chart & Table Language】

- Single-series bar charts repeat swatch 0 in `chart-map.ts`, so always declare **2-series clustered or stacked** native charts (`colors: ["#C4C0B6", "#18181B"]` or `["#C4C0B6", "#BF3911"]`) to separate receded baseline from focal target.
- Zero outer chart frames, `legend: false` (use compact `8x8px` dot + `11px` inline legend top-left of plot), clean `labels: true` without collisions.

【Texture & Imagery】

All 5 photographs share one cohesive `5500K` low-angle natural morning sunlight rig with authentic directional cast shadows, zero text/logos, pre-cropped to exact target aspect ratios:

- `assets/atelier-monolith-shadow-hero.jpg` (`16:9`, S1 full-bleed cover)
- `assets/atelier-cnc-chamfer-macro.jpg` (`488:368`, S3 Bento plate A)
- `assets/atelier-ceramic-oak-joinery.jpg` (`344:176`, S3 Bento plate B)
- `assets/atelier-gallery-plinth-corridor.jpg` (`560:540`, S5 right full-bleed divider)
- `assets/atelier-exploded-material-tray.jpg` (`360:540`, S8 right portrait knolling closer)

【Prohibited Slop】

- ZERO ecommerce pill CTA buttons, ZERO shrunken centered floating thumbnails, ZERO uniform grey rounded cards across slides, ZERO vertical Excel table cages, ZERO `Space Grotesk` hooked digits, ZERO heavy 900-weight ink-blot headings, ZERO third-party trademarks, ZERO canvas mock disclaimers.
