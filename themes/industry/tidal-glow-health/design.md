# Tidal Glow Health — Design System (`industry/tidal-glow-health`)

- **Theme ID**: `industry/tidal-glow-health`
- **Display Name**: 潮汐微光健康 / Tidal Glow Health
- **Category**: `industry` (sleep and wellness programmes, digital health, biotech and medtech follow-up briefings, clinical partnership decks, humane health-product storytelling)

## PART A · Category Craft & Luminous Humane Ethos

Luminous, calm health-technology design system for **DSH SlideStudio**. An open porcelain canvas washed with mint and lilac light, one glowing orb per slide, thin ripple rings, and a tide line along the bottom. Light serif words, thin round numerals.

### Core Product Non-Negotiables

1. **Circles and Tides, Never Boxes**: The vocabulary is `ellipse` orbs, thin `ellipse` stroke ripple rings, circular photo medallions, capsule photo crops and Bezier tide ribbons. ZERO cards, ZERO rails, ZERO hairline frames, ZERO square photos.
2. **Light Carries Hierarchy, Not Weight**: Display type is Regular weight only. Size, colour and glow create emphasis. ZERO bold display headlines, ZERO condensed industrial numerals.
3. **One Orb per Slide**: Exactly one focal orb (a gradient ellipse, a photo medallion, or a round native chart), at most 2 small satellites, and rings always concentric with the orb.
4. **Evidence Stays Legible**: Every data slide states a plain conclusion in the headline and shows one native exhibit (area or line chart, doughnut, radar, or an open table) with the cohort size and method in a footnote.
5. **100% Native Editable PPTX**: Gradients, translucent ellipses, shadows used as glow, clipped photos, charts and tables export natively with `nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`.
6. **Zero AI/UI Slop**: ZERO `ILLUSTRATIVE` / `MOCK` / `仅供演示` / `示例数据` banners on canvas (record `basis: "mock"` only in `write_page` `provenance`); ZERO emoji; ZERO stock stethoscope or DNA-helix clichés; ZERO hollow slogans (`赋能`/`闭环`/`全方位守护`).

---

## PART B · Visual Law & Execution Spec

【Color Palette】

- `#F5FAF9` — Porcelain Mist (primary canvas, light text on dark, `lt1`)
- `#E6F1EF` — Sea Glass Wash (table total row, pale tide ribbon, `lt2`)
- `#CFE0DD` — Sea Glass Edge (neutral doughnut remainder, secondary text on dark)
- `#0E2A30` — Deep Lagoon Ink (all primary text, dark divider ground, wave footer, `dk1`)
- `#17383F` — Tidal Slate (dark gradient end, raised surface on dark, `dk2`)
- `#4F6B70` — Kelp Grey (captions and footnotes on light)
- `#0A7A78` — Lagoon Teal (`accent1` — primary series, ring strokes, tags and accent text on light, 4.9:1)
- `#5ED6CF` — Aqua Glow (`accent2` — orb fill, glow colour, accent on dark)
- `#8C7AE6` — Iris Violet (`accent3` — orb gradient end, second series; fills and large type only)
- `#C3B8F5` — Lavender Mist (`accent4` — satellites, baseline series, accent on dark)
- `#F0806A` — Coral Pulse (`accent5` — the single warm signal: sunrise dome, one alert value)
- `#EDBE5A` — Pollen Gold (`accent6` — sunrise gradient end, sixth series)
- `#D7F3EA` — Mint Wash (canvas gradient middle, medallion fill)
- `#CFEDF2` — Aqua Wash (medallion gradient, pale ribbon)
- `#E6E0FA` — Lilac Wash (canvas gradient end)
- `#FBE6DF` — Dawn Blush Wash (closer canvas gradient middle)

【Typography】
All bundled pure SIL OFL 1.1 faces in `SLIDE_FONTS` (subset-embedded into PPTX). This theme never uses `Barlow Condensed` or `Maple Mono`.

- **Headlines, Cover, Divider & Closer (WORDS ONLY — NO DIGITS)**: `{ latin: "Unna", ea: "Noto Serif SC" }` — Chinese Cover `44–52px`, Divider `38–44px`, Closer `40–46px`, Assertion Headline `26–32px`, all Regular with `bold: false` pinned (`Unna` ships 400 only), `lineHeight: 1.24–1.32`. Write numbers as hanzi inside serif headlines (`十二周`) or move them to a numeral element. On dark grounds use this voice at `28px` or larger only.
- **Thin Luminous Numerals**: `{ latin: "Space Grotesk", ea: "Noto Sans SC" }` — Hero numeral `64–96px` Regular (`bold: false`), Medallion numeral `44–60px` Regular, `lineHeight: 1.08–1.12`; pair with CJK units (`分钟`/`次`/`%`/`人`) at `36–42%` scale in `Noto Sans SC` 400 Regular.
- **Body, Footnotes, Tables & Charts**: `{ latin: "Inter", ea: "Noto Sans SC" }` — Body `13–15px` Regular (`lineHeight: 1.6–1.7` Chinese / `1.42–1.5` English), Row title `15–16px` Bold, Tag label `11px` Bold with `letterSpacing: 0.6`, Footnote `10–11px`, Table headers `Noto Sans SC` 700 Bold.
- **Chinese Micro-Typography Rules**: 6–14 hanzi per display line with manual phrase breaks (zero single-hanzi orphans, zero trailing `。`); body lines 18–26 hanzi; single space between hanzi and Latin or digits (none before `%`); prefer `「」`; write `提高`/`缩短`/`至` instead of arrows or mathematical signs; never italic; never `fontSize < 10`, never `lineHeight < 1.05`.
- **Contrast Rules**: Deep Lagoon Ink or Lagoon Teal for text on light. Iris Violet, Aqua Glow, Lavender Mist, Coral Pulse and Pollen Gold are fills, never small text on light. On dark use Porcelain Mist, Aqua Glow or Lavender Mist.

【Layout Skeleton】

- **Canvas**: 16:9 (`960x540` px), outer margin `64px` left and right. No grid of cards; one text column and one celestial zone.
- **Text Column**: `x = 64–480`. Tag pill at `y = 56–86` or `96–126` on the cover, headline below it, body below that.
- **Celestial Zone**: right side, orb centre near `(700, 250)`, orb diameter `300`, rings at diameters `380` and `460`. Data slides replace the orb with a round or soft native chart.
- **Tide Line**: light slides carry a pale ribbon across `y = 380–540` and may carry a wave footer across `y = 440–540`. Footer text sits at `y = 496–514` in `11px`.
- **Backgrounds**: light gradient (`angle: 45`, where PPTD `0` = left-to-right clockwise, so `45` runs top-left Porcelain Mist to bottom-right Mint/Lilac Wash); data slides use solid Porcelain Mist; dark flips use `angle: 315` from Deep Lagoon Ink to Tidal Slate; the closer uses `angle: 45` from Porcelain Mist through Dawn Blush Wash to Lilac Wash. Keep a flat Porcelain/Deep Lagoon stretch behind text columns so text contrast stays unambiguous.
- **8-Slide Pacing**: Gradient Cover (photo medallion in ripple rings, wave footer) -> Insight (three overlapping translucent circles) -> Trend (medallion numeral + native area chart) -> Deep Lagoon Divider (glowing orb) -> Mechanism (capsule photo + three circle-numbered rows) -> Evidence (open table + native doughnut) -> Profile (native radar + two medallions) -> Dawn Closer (sunrise dome over the tide).

【Organic Geometry & Rounded Component Recipes】

All paths use absolute `M / L / C / Q / Z` only. Keep the `bounds` aspect ratio equal to the `viewBox` aspect ratio for domes and capsules; tide shapes may stretch to full canvas width.

- **Light canvas gradient**: `background: { type: "gradient", gradientType: "linear", angle: 45, stops: [{ position: 0, color: "#F5FAF9" }, { position: 0.45, color: "#F5FAF9" }, { position: 0.78, color: "#D7F3EA" }, { position: 1, color: "#E6E0FA" }] }`
- **Dark canvas gradient**: same shape with `angle: 315` and stops `#0E2A30` at `0`, `#17383F` at `1`.
- **Glowing orb**: `{ elementType: "shape", shapeName: "ellipse", bounds: [550, 100, 300, 300], fill: { type: "gradient", gradientType: "linear", angle: 135, stops: [{ position: 0, color: "#5ED6CF" }, { position: 1, color: "#8C7AE6" }] }, shadow: { blur: 48, offsetX: 0, offsetY: 0, color: "#5ED6CF", opacity: 0.55 } }`
- **Ripple ring**: `{ elementType: "shape", shapeName: "ellipse", bounds: [510, 60, 380, 380], border: { style: "solid", width: 1.5, color: "#0A7A78" }, opacity: 0.28 }` (unfilled stroked ellipse guarantees exact 1.5px stroke parity in both Web and PPTX; outer ring `460x460` at `opacity: 0.18`; on dark use `#5ED6CF`).
- **Photo medallion**: `{ elementType: "image", src: "assets/tidal-ripple-macro.jpg", bounds: [550, 100, 300, 300], fit: { mode: "fill" }, cropShape: { shapeName: "ellipse" }, shadow: { blur: 48, offsetX: 0, offsetY: 0, color: "#5ED6CF", opacity: 0.5 } }`
- **Satellite**: `ellipse` of `60–112px` in Lavender Mist at `opacity: 0.8`, or Coral Pulse at `opacity: 0.9`. At most 2.
- **KPI medallion**: `ellipse` of `132–176px` with gradient Mint Wash to Lilac Wash, `shadow: { blur: 36, offsetX: 0, offsetY: 0, color: "#5ED6CF", opacity: 0.45 }`, numeral and unit centred in Deep Lagoon Ink.
- **Overlapping circles exhibit**: three `220px` ellipses in Aqua Glow, Lavender Mist and Pollen Gold at `opacity: 0.5–0.55`, centres about `130px` apart, labels placed in the non-overlapping zones.
- **Outline tag pill**: `roundRect` with `adjustments: [50000]`, height `30`, `border: { style: "solid", width: 1.5, color: "#0A7A78" }` and a Porcelain Mist fill; text on top in Lagoon Teal.
- **Vertical capsule photo** (`viewBox: [200, 360]`): `M 0 100 C 0 44.77 44.77 0 100 0 C 155.23 0 200 44.77 200 100 L 200 260 C 200 315.23 155.23 360 100 360 C 44.77 360 0 315.23 0 260 Z`, with `shadow: { blur: 40, offsetX: 0, offsetY: 16, color: "#0E2A30", opacity: 0.14 }`.
- **Lens photo** (`viewBox: [500, 360]`): `M 0 180 C 0 80.59 80.59 0 180 0 L 320 0 C 419.41 0 500 80.59 500 180 C 500 279.41 419.41 360 320 360 L 180 360 C 80.59 360 0 279.41 0 180 Z`
- **Tidal ribbon** (`viewBox: [960, 160]`, Aqua Glow at `opacity: 0.35` or Sea Glass Wash solid): `M 0 60 C 180 0 300 110 480 70 C 660 30 780 120 960 50 L 960 110 C 780 180 660 90 480 130 C 300 170 180 60 0 120 Z`
- **Soft wave footer** (`viewBox: [960, 120]`, Deep Lagoon Ink on light, Tidal Slate on dark): `M 0 48 C 160 8 320 8 480 44 C 640 80 800 84 960 36 L 960 120 L 0 120 Z`
- **Long swell** (`viewBox: [960, 140]`, alternate footer): `M 0 70 C 120 20 240 20 360 60 C 480 100 600 100 720 60 C 800 33.33 880 24 960 40 L 960 140 L 0 140 Z`
- **Sunrise dome** (`viewBox: [200, 100]`, gradient Coral Pulse to Pollen Gold, glow in Coral Pulse at `opacity: 0.4`): `M 0 100 C 0 44.77 44.77 0 100 0 C 155.23 0 200 44.77 200 100 Z`
- **Hard rules**: never put `shadow` on text; always set `shadow.color` to a palette hex; images use `fit: { mode: "fill" }` with an aspect-matched `crop`; draw order is rings, glow shapes, ribbons, wave footer, then text.

【Chart & Table Language】

- Preferred exhibits are round or soft: doughnut, radar, area and line with circular markers. Use bars only when unavoidable, horizontal and thin.
- Series colours: Lagoon Teal primary, Aqua Glow fill for area, Lavender Mist for baseline or comparison, Sea Glass Edge for remainder, Coral Pulse for at most one alert value. Solid fills only.
- A doughnut may carry one centred numeral whose text bounds stay within 40% of the chart diameter. Never overlay anything on plotted marks.
- Tables are open: no outer frame, bold header row in Lagoon Teal, at most 5 rows, optional Sea Glass Wash total row. Every data slide ends with an `10–11px` Kelp Grey footnote giving cohort size and method.

【Texture & Imagery】

- `assets/tidal-ripple-macro.jpg` (1:1 macro of concentric water ripples on pale porcelain in aqua, mint and lilac; Slide 1 photo medallion).
- `assets/tidal-seaglass-still.jpg` (9:16 still life of frosted sea-glass pebbles and one clear glass sphere on porcelain; Slide 5 vertical capsule).
- Photos are always clipped to a circle, capsule or lens. Never a rectangular photo, never a device render with markings.

【Prohibited Slop】

- ZERO cards or boxed panels, ZERO rails or hairline frames, ZERO bold display type, ZERO more than one orb per slide, ZERO rainbow or neon gradients, ZERO purple-to-blue SaaS hero gradients behind text, ZERO glassmorphism panels, ZERO medical clip-art, ZERO text shadow, ZERO small coloured text below 4.5:1 contrast, ZERO `lineHeight < 1.05`.
