# Basalt Optics Keynote — Design System (`promotion/basalt-optics-keynote`)

- **Theme ID**: `promotion/basalt-optics-keynote`
- **Display Name**: 玄石光学发布 / Basalt Optics Keynote
- **Category**: `promotion` (flagship hardware launches, precision optical/audio/instrument reveals, museum-grade product keynotes)

## PART A · Category Craft & Darkroom Keynote Ethos

Minimalist flagship hardware keynote design system for **DSH SlideStudio**, built from optical and rendering first principles. Replaces noisy dark-SaaS neon cards with warm-neutral volcanic basalt surfaces (`#0B0B0D` -> `#161619` -> `#1F1F23`), borderless luminance layering, a single physical multi-coating amber copper accent (`#D4956A`), extreme typographic sparsity, one intentional daylight alabaster polarity flip (`#F2F1ED`), and cohesive large-format darkroom macro photography that bleeds straight to canvas edges and fills over half of the iconic summary Bento grid.

### Core Product Non-Negotiables

1. **Radical Stage Sparsity**: Cover, manifesto, and craft spreads carry zero eyebrow pills, zero header coordinate bars, zero footers, zero bullet lists, and zero bottom spec ribbons. One dramatic focal object plus one quiet assertion per slide (`<= 28` hanzi on stage slides; `>= 50%` open negative space).
2. **Tonal Elevation Over Borders**: Reject stark neon outlines and harsh glowing card rings. Elevate Bento tiles purely by matte luminance step (`#0B0B0D` -> `#161619` -> `#1F1F23` / `#241D17`) with zero card strokes and uniform `12px` gutters at a constant `R = 20px` pixel corner radius.
3. **Visual-First Summary Bento**: Asymmetric 7-tile finale tray where **3 tiles (`> 50%` of grid area)** hold full-bleed studio macro photography authored via `ShapeElement` (`roundRect`, `fill: { type: "image", src }`, exact `adjustments`, pre-cropped to pixel ratio so LibreOffice preserves exact `R = 20px` curvature). Never ship 6 plain text-only boxes.
4. **Engine-Aware Chart Softening**: Keep every chart and table 100% native editable OOXML (`nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`, 0 fallback `pdffonts`). Place dark line charts on `#161619` to soften neutral gridlines, flip horizontal comparison bars onto warm alabaster `#F2F1ED` so light gridlines melt nearly invisible, use zero-gridline native `doughnut` charts for weight/share splits, and ground dark tables in `#161619`/`#1F1F23`.
5. **Zero SaaS / AI Slop**: Zero `Space Grotesk` hooked numerals, zero wall-to-wall 900-weight black headers, zero eyebrow pills, zero third-party trademarks, zero canvas mock/demo banners (`basis: "mock"` only in `write_page` metadata).

---

## PART B · Visual Law & Execution Spec

【Color Palette】

- `#0B0B0D` — Basalt Void (primary warm-obsidian dark canvas, avoids pure-black halation, `dk1`)
- `#161619` — Titanium Charcoal (borderless Bento tier 1, dark chart pad, dark table body, `dk2`)
- `#1F1F23` — Graphite Elevated (borderless Bento tier 2, dark table header & accent row)
- `#2A2A2F` — Machined Bevel (gauge tracks, ultra-subtle footer hairline)
- `#241D17` — Warm Amber Well (hero stat Bento tile & featured price row subtle tint)
- `#F5F5F7` — Optical White (primary headlines, numerals & ink on dark, `lt1`)
- `#F2F1ED` — Alabaster Titanium (mid-deck daylight polarity-flip canvas, `lt2`)
- `#E6E4DE` — Brushed Mist (borderless callout pad on Alabaster `#F2F1ED`)
- `#18181B` — Obsidian Ink (primary ink on Alabaster `#F2F1ED`, `15.7:1`)
- `#525258` — Slate Copy Light (secondary ink & captions on Alabaster `#F2F1ED`, `6.9:1`)
- `#A1A1A6` — Titanium Silver (secondary prose & unit suffixes on dark, `7.0:1+`)
- `#86868D` — Graphite Ash (muted captions & baseline chart series on dark, `4.5:1+` AA)
- `#3D3D42` — Hairline Graphite (quiet open dividers & inactive gauge bars only, never text)
- `#D4956A` — Coated Amber (`accent1` — physical lens multi-coating primary highlight on dark, `7.1:1+`)
- `#94542B` — Burnished Copper (`accent2` — primary hero bar & callout ink on Alabaster `#F2F1ED`, `5.2:1`)
- `#7E97B0` — Fluorite Slate (`accent3` — restrained cool optical glass reflection accent)
- `#44607C` — Deep Fluorite (`accent4` — secondary analytical accent on Alabaster)
- `#C0847E` — Quartz Rose (`accent5` — subtle secondary multi-coating cue)
- `#C8B094` — Raw Sand Titanium (`accent6` — brushed titanium highlight & secondary doughnut ring)

【Typography】
All bundled pure SIL OFL 1.1 static faces in `SLIDE_FONTS` (`exporter-native` embeds `400` Regular and `700` Bold slots cleanly). Explicitly locks binary `bold: false` (`400`) or `bold: true` (`700`) on every run.

- **Poetic Stage Statements (`schemeMajor`, words only, zero digits)**: `{ latin: "Unna", ea: "Noto Serif SC" }` — strictly `bold: false` (`400` Regular), reserved exclusively for 3 rare poetic display phrases at `>= 36px` (`lineHeight: 1.24–1.30`, generous `letterSpacing: 1.0–3.0px`) so thin strokes stay crisp against `#0B0B0D`.
- **Precision Wordmark, Headlines, Numerals, Bento, Charts & Tables (`schemeMinor`)**: `{ latin: "Inter", ea: "Noto Sans SC" }` — `Inter` delivers clean straight-stem neutral `'1'` and wide dark-mode apertures. Wordmark `64–72px` Bold (`letterSpacing: -1.5`), monumental numerals `76–112px` Bold (`lineHeight: 1.05–1.08`), unit suffixes `26–36px` Regular (`36–44%` scale), assertion headlines `26–30px` Bold (`lineHeight: 1.20`), Bento titles `18–22px` Bold, prose `13–15px` Regular (`lineHeight: 1.48`), section cues `11px` Regular (`letterSpacing: 1.4`), footnotes `10.5px` Regular.
- **Forbidden Faces**: Never use `Space Grotesk`, `Noto Sans SC Black`, `Barlow Condensed`, or `Maple Mono`.
- **Chinese Micro-Typography Rules**: Never `fontSize < 10.5`; zero trailing `。` on headlines; single space between hanzi and Latin/digits (none before `%`); avoid symbols absent from compact Latin subsets; never faux italic.

【Layout Skeleton】

- **Canvas**: 16:9 (`960x540` px), outer margin `64px` on stage/data spreads (`44px` on `S7` Bento).
- **Stage Spreads (`S1`, `S2`, `S4`)**: Zero header rail, zero footer bar, zero page numbers; full-bleed or edge-cropped darkroom photography dissolves smoothly into `#0B0B0D` leaving `>= 50%` clean negative space.
- **Analytical Spreads (`S3`, `S5`, `S6`)**: Minimal top section cue (`01  感光动态`) + single-line assertion headline; isolated monumental metric readout on left (`15.6 EV`, `3.5×`, `580 g`) paired with one stripped-down native chart (`legend: false`, inline top legend, no outer box stroke) and single quiet footnote line.
- **Asymmetric 7-Tile Visual Bento (`S7`)**: `x = 44..916` (`w = 872`), `y = 84..508` (`h = 424`), uniform `12px` gutters, unified `R = 20px` pixel radius (`adjustments = [round(2000000 / min(w, h))]`). Three tiles (`55.2%` area) hold real edge-bleed macro photos (`B1` `[304,84,340,280]`, `B2` `[304,376,340,132]`, `C1` `[656,84,260,196]`); four stat tiles (`A1`, `A2`, `C2`, `C3`) hold `<= 6` hanzi + 1 hero number + micro gauge/ring.
- **8-Slide Pacing**: Full-Bleed Lens Cover -> Horizontal Titanium Profile Manifesto (`100 MP`) -> Minimalist Dark Dynamic Range Line Curve (`15.6 EV`) -> Edge-Bleed Leaf Shutter Optical Macro -> **Alabaster `#F2F1ED` Daylight Throughput Flip** (`3.5×` horizontal bars) -> Zero-Gridline Doughnut Weight Balance (`580 g`) -> Asymmetric 7-Tile Visual Summary Bento -> Edition Ledger Table & Poetic Closer.

【Rounded Photo & Geometry Recipes】

- **Exact `R = 20px` Bento Photo Tile** (avoids `ImageElement.cropShape` dropping `roundRect` adjustments): author as `ShapeElement` with `shapeName: "roundRect"`, `adjustments: [round(2000000 / min(w, h))]` (`h=280` -> `[7143]`, `h=132` -> `[15152]`, `h=196` -> `[10204]`, `h=248` -> `[8065]`, `h=164` -> `[12195]`, `h=102` -> `[19608]`), `fill: { type: "image", src: "media/..." }`, pre-cropped on disk to the EXACT target aspect ratio. Zero border.
- **Tonal Stat Bento Tile**: `ShapeElement` `roundRect`, zero stroke, matte solid `#161619` / `#1F1F23` or quiet subtle gradient `#241D17 -> #161619` (`angle: 135`). Zero bright glow shadow.
- **Hard rules**: Never put `shadow` on text; never use `{page} / {pages}` (use pure `{page}` or omit on stage spreads); pre-verify darkroom photo borders dissolve cleanly into `#0B0B0D` (`<= 2` RGB step) or dark `#121215` inside Bento tiles.

【Chart & Table Language】

- All charts set `legend: false` (pair with crisp inline minimal labels above plot), zero chart title, zero axis title, at most 2 series (`#D4956A` / `#94542B` hero vs `#86868D` baseline; doughnut adds `#C8B094` & `#3D3D42`).
- S8 dark native table fills header `#1F1F23`, body `#161619`, featured price row `#241D17`, softening native dark hairlines into an open gallery ledger.

【Texture & Imagery】

All 6 photos share one unified virtual darkroom rig (`5600K` upper-left-back grazing platinum rim light + `3400K` lower-right warm amber-copper lens bounce + matte `#0B0B0D` void), ZERO text/engravings/logos, distinct asset per slide:

- `assets/cover-lens-horizon.jpg` (`16:9`, S1 full-bleed cover)
- `assets/profile-chassis-bleed.jpg` (`16:9`, S2 full-bleed profile)
- `assets/leaf-shutter-macro.jpg` (`564:540`, S4 right bleed macro)
- `assets/bento-lens-coating.jpg` (`340:280`, S7 Bento tile `B1`)
- `assets/bento-cmos-wafer.jpg` (`260:196`, S7 Bento tile `C1`)
- `assets/bento-titanium-dial.jpg` (`340:132`, S7 Bento tile `B2`)

【Prohibited Slop】

- ZERO eyebrow pills, ZERO neon borders or harsh card glow halos, ZERO monospace slash rails, ZERO bullet lists on stage slides, ZERO isolated clipart cutouts, ZERO third-party brand marks, ZERO text shadows, ZERO canvas mock disclaimers.
