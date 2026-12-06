# SlideStudio Design System: Oxford Meridian Defense (`academic/oxford-meridian-defense`)

## Art-Direction DNA (v1 — Peer-Reviewed Scientific Monograph & Doctoral Defense)

- **Theme ID**: `academic/oxford-meridian-defense`
- **Display Name**: 牛津经纬学术 / Oxford Meridian Defense
- **Category**: `academic` (Doctoral Defense, Top-Journal Paper Talk, Computational Science Seminar, University Research Review)
- **Visual Ancestry**: Nature / Science review monographs, Oxford University Press scientific treatises, and ETH Zurich symposium folios. Warm rag paper **Archival Cream (`#FAF8F4`)** alternating deliberately with deep **Prussian Navy (`#13294B`)**, surgical **Oxford Burgundy (`#8C1D40` on paper / `#F0718D` on navy)** for hypotheses & critical thresholds, and **Mineral Slate (`#2E6B7E` / `#5BC0DE`)** for experimental baseline series.
- **Unmistakable Scholarly Monograph Craft**:
  1. **Running Citation Rail Chrome**: Crisp `1px` top hairline with left monospace manuscript coordinate (`ETHZ // FIG. 01 · HYPOTHESIS`) and right 6-chapter defense progress rail (`Context · Method · Kinetics · Imaging · Ablation · Impact`), flipping ink polarity cleanly between Archival Cream and Prussian Navy surfaces.
  2. **4-Beat Scholarly Polarity Rhythm Across 8 Distinct Layouts (Zero 4-in-a-Row Same Ground)**:
     - Slide 1 (`Cover`): Full-bleed **Prussian Navy `#13294B`** with right-bleed scientific dark-field crystalline macro photograph (`assets/crystalline-electrolyte-macro.jpg`), `3px #F0718D` vertical rose-burgundy spine rule, monumental `Playfair Display` word-only thesis title, and engraved institutional defense footer (`ETH Zurich · Materials Lab · 2026`).
     - Slide 2 (`Research Question & Abstract`): Archival Cream `#FAF8F4` asymmetric spread — colossal `Barlow Condensed` `86px` `#13294B` `99.4%` Coulombic efficiency anchor + `#8C1D40` `4.8×` dendrite threshold multiplier + crisp 4-row experimental summary table + `#13294B` bottom hypothesis ribbon.
     - Slide 3 (`Electrochemical Cycling Curves`): Archival Cream `#FAF8F4` decoupled 2-panel empirical spread — left naked native column chart of ionic conductivity across 4 dopant ratios (`#CBD2DA` baselines + `#13294B` optimal LLZO-Ta) + right `+1.42 mS/cm` hero & native line chart with circular markers tracking capacity retention over 1,000 cycles!
     - Slide 4 (`Interfacial Impedance Breakdown — POLARITY FLIP #1`): Full-bleed **Prussian Navy `#13294B`** with naked horizontal native bar chart of resistance components (`#F0718D` bottleneck interface, `#5BC0DE` bulk electrolyte, `#8CA1BA` cathode contact) + right monumental `12.4 Ω·cm²` impedance anchor & dark-mode EIS parameter table!
     - Slide 5 (`Section 02 Divider — Dark Split Transition`): Full-bleed architectural split — `#13294B` left slab with colossal `160px #F0718D` `02`, `Playfair Display` word-only title `Ablation & Validation`, 3 experimental verification lines + `3px #F0718D` vertical seam + right 42% dedicated cross-sectional micrograph (`assets/battery-cryo-microscopy.jpg`).
     - Slide 6 (`Ablation Matrix & Failure Modes — POLARITY FLIP #2`): Archival Cream `#FAF8F4` with full-width `#13294B` top thermal-stability window header bar (`-20°C to +90°C`) + `#8C1D40` seam + 3 open numbered scientific findings (`01 / 02 / 03`, `Barlow Condensed` `52px`), ZERO boxed cards.
     - Slide 7 (`Scale-Up Pathway & Cost Curve`): Archival Cream `#FAF8F4` sculptural descending vector cost-staircase (`$184 -> $142 -> $115 -> $94 -> $78 / kWh`) with burgundy/teal milestone diamonds and synthesis stages underneath.
     - Slide 8 (`Conclusions & Open Questions Closer`): Dramatic 62/38 split — left Archival Cream word-only `Playfair Display` title + `Barlow Condensed` `1,000 CYCLES · 99.4% RETENTION` sub-anchor + 3-row publication/artifact ledger; right full-bleed `#13294B` committee defense monolith with `3px #F0718D` seam and 3 open follow-up experiments!
  3. **Export Parity Hard Rules**:
     - NEVER set `lineHeight < 1.05` or `fontSize < 10` on ANY text element; NEVER overlay floating shapes onto chart bars; NEVER put numeric figures inside `Playfair Display` (put all numbers in `Barlow Condensed`, `IBM Plex Sans`, or `Maple Mono`); use `fit: { mode: "fill" }` with aspect-matched `crop` on cropped images; pin explicit `bold` on every element; reconcile 100% of math and strict linear vector bar/staircase scales!

---

## PART A: Category Baseline Craft (`academic`)

1. **Verifiable Empirical Rigor**: Every percentage, ratio, impedance sum, capacity drop, and cost delta reconciles mathematically; cite units (`mS/cm`, `Ω·cm²`, `mAh/g`, `$/kWh`) consistently in subtitles/headers.
2. **Naked-on-Paper Charts & Hairline Scientific Tables**: Zero chart bounding boxes, auto-inherited `IBM Plex Sans` table/chart typography, circular line markers, bottom horizontal bar axes, zero rotated axis clutter, crisp hairline-ruled tables with zero heavy spreadsheet shading.
3. **100% Native Editable PPTX**: `nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`, verified in BOTH browser and LibreOffice real `.pptx` renders.

---

## PART B: Visual & Execution Specification

【Color Palette】

- Prussian Navy (primary dark ground & hero bar): `#13294B`
- Navy Elevated (dark panel & table header): `#1C3863`
- Navy Hairline Dark (1px rule on navy): `#2E4D7B`
- Archival Cream (primary light paper ground): `#FAF8F4`
- Linen Tint (light table header / callout tint): `#EFECE4`
- Paper Hairline Light (1px rule on cream): `#D8D3C7`
- Oxford Burgundy Light-Mode (primary scholarly accent on cream; >7.0:1 contrast): `#8C1D40`
- Rose Signal Dark-Mode (high-contrast accent on navy; >5.5:1 contrast): `#F0718D`
- Burgundy Blush (light alert cell backing): `#F9E8ED`
- Mineral Teal Light-Mode (secondary data accent on cream; >5.2:1 contrast): `#1E6073`
- Ice Teal Dark-Mode (secondary data accent on navy; >7.5:1 contrast): `#5BC0DE`
- Deep Ink (primary display & body ink on cream): `#111827`
- Slate Ink Light (secondary prose on cream): `#424D5C`
- Muted Ink Light (footnotes & inactive nav on cream): `#646F7D`
- Ivory Inverse (primary display & body ink on navy): `#FAF8F4`
- Mist Inverse (secondary prose on navy): `#C7D3E3`
- Muted Inverse (footnotes & inactive nav on navy): `#8EA2BC`
- Baseline Stone (receded historical/control series): `#BFC7D1`

【Typography】
All bundled pure SIL OFL 1.1 bilingual faces in `SLIDE_FONTS` (auto subset-embedded as real Regular + Bold EOT into PPTX):

- **Monograph Cover, Divider, Closer & Scholarly Abstract (WORDS ONLY — NO DIGITS)**: `{ latin: "Playfair Display", ea: "Noto Serif SC" }` — English Cover `58–66px` / Chinese Cover `44–54px` Bold, Divider `36–44px` Bold, Closer `30–36px` Bold (`lineHeight: 1.15–1.24`). Use `Noto Serif SC` 400 Regular (`15–18px`, `lineHeight: 1.6`, light ivory ground only) for Chinese monograph abstracts and thesis ledes.
- **Giant Quantitative Anchors & Section Indices**: `{ latin: "Barlow Condensed", ea: "Noto Sans SC Black" }` — Hero KPI `72–90px` Bold, Section Index `150–170px` Bold (`lineHeight: 1.08–1.15`); pair numbers with CJK scientific units at `40–50%` scale in `Noto Sans SC` Bold.
- **Body Headlines, Prose, Tables & Charts**: `{ latin: "IBM Plex Sans", ea: "Noto Sans SC" }` — Body Headlines `22–26px` Bold, Body `13–14px` Regular (`lineHeight: 1.5–1.62` Chinese / `1.38–1.45` English), Table headers `Noto Sans SC` 700 Bold, Table/chart cells auto-inherit `IBM Plex Sans` + `Noto Sans SC`.
- **Epigraphs & Peer Citations (Classic 宋 + 楷 Academic Pairing)**: `{ latin: "Playfair Display", ea: "LXGW WenKai Lite" }` — `15–18px` Regular (`bold: false`, light paper ground only, `lineHeight: 1.55–1.65`).
- **Citations, Units & Manuscript Indices**: `{ latin: "Maple Mono", ea: "Noto Sans SC" }` — `10–11px`, `letterSpacing: 0.8–1.2`, `lineHeight >= 1.2`.
- **Chinese Bilingual Micro-Typography Rules**: 6–14 hanzi per display line with manual phrase breaks (zero orphans, zero trailing `。`); single space between hanzi and Latin symbols/units (none before `%` or full-width punctuation); prefer `「」` over shared `“”`/`——`; never set `bold: true` or italic on `LXGW WenKai Lite`.

【Texture & Imagery】

- `assets/crystalline-electrolyte-macro.jpg` (16:9 dark-field macro photograph of crystalline ceramic electrolyte geometry against a Prussian navy `#13294B` void on the left; used on Slide 1).
- `assets/battery-cryo-microscopy.jpg` (16:9 dark-field cross-sectional micrograph of sintered solid-state ceramic electrolyte lamellae and platinum foil interfaces against Prussian navy shadow on the left; used on Slide 5).

【Prohibited Slop】

- ZERO generic university clip-art logos, ZERO cluttered 4-quadrant text walls, ZERO `lineHeight < 1.05`, ZERO floating badges over chart bars, ZERO oldstyle digits in Playfair Display.
