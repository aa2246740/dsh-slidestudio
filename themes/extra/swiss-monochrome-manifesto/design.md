# SlideStudio Design System: Swiss Monochrome Manifesto (`extra/swiss-monochrome-manifesto`)

## Art-Direction DNA (v1 — Josef Müller-Brockmann Swiss International Typographic Poster)

- **Theme ID**: `extra/swiss-monochrome-manifesto`
- **Display Name**: 瑞士黑白宣言 / Swiss Monochrome Manifesto
- **Category**: `extra` (Brand Manifesto, Architecture & Design Monograph, Creative Pitch, Flagship Series-A/B Vision Deck)
- **Visual Ancestry**: Josef Müller-Brockmann Zurich Tonhalle posters, Lars Müller architecture monographs, and Dieter Rams functional minimalism. Stark **Gallery Paper (`#F5F5F2`)** and **Jet Obsidian (`#0D0D0D`)** in bold high-contrast polarity swings, punctuated by ONE surgical **Signal Vermilion Red (`#D9261C` on paper / `#FF453A` on jet)** reserved strictly for focal indices, vertical datum rules, and peak highlights.
- **Unmistakable Swiss Poster Craft**:
  1. **12-Column Swiss Grid Chrome**: Crisp `1.5px` solid jet/white structural top rule with left tracked monospace archive stamp (`KV // 01 · MANIFESTO`) + tiny `6×6px` vermilion square and right folio counter (`02 / 08`), shifting polarity cleanly between Gallery Paper and Jet Obsidian.
  2. **High-Contrast Black/White Polarity Rhythm Across 8 Distinct Layouts**:
     - Slide 1 (`Cover`): Full-bleed **Jet Obsidian `#0D0D0D`** + dramatic monochrome architectural concrete photography with surgical red beam (`assets/swiss-concrete-monolith.jpg`) on right, monumental white `Space Grotesk` `64px` stacked poster title on left, and crisp `#FF453A` vermilion exhibition footer!
     - Slide 2 (`Design Thesis & Scale`): Gallery Paper `#F5F5F2` stark typographic spread — colossal `Barlow Condensed` `104px` `#D9261C` `-42 dB` acoustic attenuation anchor + `#0D0D0D` `118` landmark installations + razor-clean 4-row Swiss hairline table (minimal `#EAEAE5` header, crisp structural hairlines) + full-width `#0D0D0D` manifesto footer strip.
     - Slide 3 (`Acoustic Absorption Curve`): Gallery Paper `#F5F5F2` decoupled 2-panel spread — left naked native column chart of installed surface area 2023–2026 (`#C4C4BE` historical + `#0D0D0D` 2026 bar) + right `NRC 0.95` hero & crisp native line chart with circular markers tracking absorption across 5 frequency bands!
     - Slide 4 (`Material Portfolio Mix — POLARITY FLIP #1`): Full-bleed **Jet Obsidian `#0D0D0D`** with naked horizontal native bar chart of architectural commission revenue by typology (`#FF453A` flagship civic halls, `#F5F5F2` museums & galleries, `#737373` studios/offices/transit) + right monumental `€84.0M` order-book anchor & crisp monochrome table!
     - Slide 5 (`Section 02 Divider — Dark Split Transition`): Full-bleed **Jet Obsidian `#0D0D0D`** poster split — colossal `196px` stark white `Barlow Condensed` `02` with a `4px #FF453A` vertical vermilion datum line + `Space Grotesk` `46px` white `Modular Systems` + right 45% dedicated monochrome acoustic baffles photography (`assets/swiss-acoustic-baffles.jpg`)!
     - Slide 6 (`Three Engineering Principles — POLARITY FLIP #2`): Gallery Paper `#F5F5F2` with full-width `#0D0D0D` top proportional embodied-carbon reduction bar + `#D9261C` seam + 3 strict open Swiss numbered columns/rows (`01 / 02 / 03`, `Barlow Condensed` `56px`), ZERO shaded boxes.
     - Slide 7 (`2027–2030 Studio Expansion Staircase`): Gallery Paper `#F5F5F2` sculptural black/red vector staircase (`2026 -> 2030` modular production output `48 -> 64 -> 86 -> 112 -> 140k m²`) with vermilion gate ticks and European fabrication hubs underneath.
     - Slide 8 (`Exhibition & Commissioning Closer`): Dramatic 58/42 Swiss Split — left Gallery Paper monumental `Space Grotesk` `42px` headline + `Barlow Condensed` `140K M² · ZERO VOC` sub-anchor + 3-row specification index; right full-bleed **Jet Obsidian `#0D0D0D`** commissioning monolith with `4px #FF453A` left seam and studio contact/milestones!
  3. **Export Parity Hard Rules**:
     - NEVER set `lineHeight < 1.05` or `fontSize < 10` on ANY text element (`>= 1.08` display, `>= 1.12` giant numerals, `>= 1.38` body); NEVER overlay floating badges onto native chart bars; use `fit: { mode: "fill" }` with aspect-matched `crop` on cropped images; pin explicit `bold` on every element; reconcile 100% of math and strict zero-baseline linear vector scales!

---

## PART A: Category Baseline Craft (`extra`)

1. **Swiss Typographic Discipline**: Extreme scale contrast (`4x–10x`), disciplined monochrome restraint (black, off-white, mid-gray, ONE surgical vermilion accent), generous negative space (`>= 38%`).
2. **Naked Native Charts & Hairline Tables**: Auto-inherited `Inter` typography in tables and charts, circular line markers, bottom value axes on horizontal bars, zero rotated axis clutter.
3. **100% Native Editable PPTX**: `nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`, verified in BOTH browser and LibreOffice real `.pptx` renders.

---

## PART B: Visual & Execution Specification

【Color Palette】

- Jet Obsidian (primary dark ground & structural rule): `#0D0D0D`
- Graphite Elevated (dark table header & surface): `#1A1A1A`
- Charcoal Hairline Dark (1px rule on jet): `#333333`
- Gallery Paper (primary light ground): `#F5F5F2`
- Chalk Tint Light (minimal light header/band backing): `#EAEAE5`
- Ink Hairline Light (crisp 1px rule on paper): `#CCCCCC`
- Signal Vermilion Light-Mode (surgical focal accent on paper; >4.9:1 contrast): `#D9261C`
- Signal Vermilion Dark-Mode (surgical focal accent on jet; >5.6:1 contrast): `#FF453A`
- Vermilion Wash Light (minimal alert cell tint): `#FDECEB`
- Jet Ink (primary display & body ink on paper): `#0D0D0D`
- Charcoal Ink Light (secondary prose on paper): `#3D3D3D`
- Ash Muted Light (footnotes & inactive nav on paper): `#666666`
- Stark White Inverse (primary display & body ink on jet): `#F5F5F2`
- Silver Inverse (secondary prose on jet): `#CCCCCC`
- Muted Gray Inverse (footnotes & inactive nav on jet): `#8C8C8C`
- Concrete Baseline (receded historical series): `#B8B8B2`

【Typography】
All bundled pure SIL OFL 1.1 bilingual faces in `SLIDE_FONTS` (auto subset-embedded as real Regular + Bold + Black EOT into PPTX — one CJK sans family, two extreme weights: Black display vs Regular body):

- **Swiss Poster Headlines**: `{ latin: "Space Grotesk", ea: "Noto Sans SC Black" }` — English Cover `58–68px` / Chinese Cover `48–60px` (tight tracking `-0.5` to `-1.5` on `>= 44px` Chinese display), Divider `38–46px`, Body Assertion Headline `22–26px`, `lineHeight: 1.14–1.22`.
- **Colossal Poster Numerals & Indices**: `{ latin: "Barlow Condensed", ea: "Noto Sans SC Black" }` — Hero KPI `84–112px` Bold, Section Index `180–204px` Bold (`lineHeight: 1.08–1.15`); pair giant numerals with CJK units (`秒`/`分贝`/`米`) at `40–50%` scale in `Noto Sans SC` Bold.
- **Body Copy, Specs & Tables**: `{ latin: "Inter", ea: "Noto Sans SC" }` — Subtitle `13–14px` Regular, Body `13–14px` Regular (`lineHeight: 1.52–1.65` Chinese / `1.38–1.45` English), Table headers `Noto Sans SC` 700 Bold, Table cells auto-inherit `Inter` + `Noto Sans SC` Regular.
- **Archive Codes, Grid Coordinates & Specs**: `{ latin: "Maple Mono", ea: "Noto Sans SC" }` — `10–11px`, `letterSpacing: 1.0–1.4`, `lineHeight >= 1.2`.
- **Chinese Bilingual Micro-Typography Rules**: Pure monochrome Typographic Discipline — contrast comes from extreme scale and Black-vs-Regular weight polarity, NEVER faux bold or italic; 4–12 hanzi Swiss poster headlines with deliberate phrase breaks (zero trailing `。`, zero orphans); body lines 18–28 hanzi; single space between hanzi and Latin/digits (none before `%`); prefer `「」` over shared `“”`/`——`.

【Texture & Imagery】

- `assets/swiss-concrete-monolith.jpg` (16:9 high-contrast monochrome brutalist poured-concrete acoustic architecture with one diagonal vermilion edge on right, jet-black shadow void on left; used on Slide 1).
- `assets/swiss-acoustic-baffles.jpg` (16:9 stark monochrome close-up of suspended perforated brushed-aluminum and ribbed white acoustic ceiling baffles with one razor-thin vertical signal vermilion structural rod on right, deep jet-black void on left; used on Slide 5).

【Prohibited Slop】

- ZERO pastel gradients, ZERO decorative rounded pill clouds, ZERO generic multi-color rainbow charts, ZERO `lineHeight < 1.05`, ZERO floating badges overlaid on chart bars.
