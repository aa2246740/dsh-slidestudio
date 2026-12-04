# SlideStudio Design System: Forest Transformation (`consulting/forest-transformation`)

## Art-Direction DNA (v1 — Nordic Clean-Grid & ESG Transformation Editorial)

- **Theme ID**: `consulting/forest-transformation`
- **Display Name**: 北欧深林转型 / Forest Transformation
- **Category**: `consulting` (Climate & Energy Transition, Strategic Transformation, Industrial Decarbonization, Executive Consulting)
- **Visual Ancestry**: Scandinavian architecture annuals, clean-energy engineering monographs, and modern McKinsey/BCG editorial decks. Deep **Nordic Pine (`#0B241E` / `#13382F`)** alternating dramatically with **Chalk Mineral Linen (`#F4F6F1`)**, electric **Grid Lime (`#A8E64A` on dark)** / **Botanical Emerald (`#1C7C54` on light)**, and **Warm Signal Terracotta (`#C64522` on light / `#F26D4B` on dark)** for bottlenecks & transition gaps.
- **Unmistakable Nordic Editorial Craft**:
  1. **Botanical Index Rail Chrome**: Top margin carries a crisp `2px` pine/lime register tick + tracked mono section index (`VKG // 01 · BASELINE`) left and clean 6-tab chapter progress strip (`Overview · Mix · Grid · Policy · Plan · Capital`) right, adapting seamlessly across Linen and Nordic Pine surfaces.
  2. **4-Beat Polarity Rhythm Across 8 Distinct Layouts**:
     - Slide 1 (`Cover`): Full-bleed Nordic fjord & wind-turbine infrastructure photography (`assets/nordic-grid-turbine.jpg`) with solid `#0B241E` left architectural slab (`x=0..500`) + `4px #A8E64A` vertical lime edge seam, commanding `Playfair Display` headline, and 3-metric bottom dark strip.
     - Slide 2 (`Executive Mandate`): Chalk Linen `#F4F6F1` asymmetric spread — colossal `Barlow Condensed` `86px` `#1C7C54` `78%` renewable share + `#C64522` `14.2 GW` grid congestion gap + clean 4-row scorecard table + full-width `#0B241E` directive ribbon.
     - Slide 3 (`Generation Trajectory`): Chalk Linen `#F4F6F1` decoupled 2-panel data spread — left naked native column chart (2023–2026 clean TWh output, `#C5CEC4` baseline + `#0B241E` 2026 bar) + right `+24.6 TWh` hero & clean native line chart of carbon intensity drop (`gCO2/kWh`) with circular markers!
     - Slide 4 (`Regional Congestion — POLARITY FLIP #1`): Full-bleed **Nordic Pine `#0B241E`** with horizontal native bar chart (`#F26D4B` bottleneck corridor, `#A8E64A` upgraded corridors, `#8AA39B` legacy) + monumental `14.2 GW` queue anchor + dark-mode corridor table!
     - Slide 5 (`Part II Divider`): Full-bleed `#0B241E` left / cropped Nordic HVDC substation & transmission corridor photography (`assets/nordic-hvdc-substation.jpg`) right with `4px #A8E64A` vertical seam and colossal `146px #A8E64A` numeral `02` (`Grid Modernization`).
     - Slide 6 (`Three Bottlenecks`): Chalk Linen `#F4F6F1` with full-width `#0B241E` top proportional delay bar + `#A8E64A` horizontal seam + 3 open Swiss numbered rows (`01 / 02 / 03`, `Barlow Condensed` `52px`).
     - Slide 7 (`2027–2030 Phased Buildout`): Chalk Linen `#F4F6F1` sculptural rising vector staircase (`2026 -> 2030` clean-grid capacity `64 -> 72 -> 81 -> 90 -> 96%`) with terracotta/emerald gate diamonds and aligned tranche tags underneath!
     - Slide 8 (`Board Capital Authorization Closer`): Dramatic 62/38 split — left Chalk Linen word-only `Playfair Display` title + `Barlow Condensed` `€3.4B CAPEX · 96% CLEAN GRID` sub-anchor + 3-program table with `#0B241E` total row; right full-bleed `#0B241E` governance monolith with `4px #A8E64A` seam and 3 risk redlines!
  3. **Export Parity Hard Rules**:
     - NEVER set `lineHeight < 1.05` on ANY text element; NEVER overlay floating shapes onto chart bars; NEVER put numeric figures inside `Playfair Display`; pin explicit `bold` on every element; reconcile 100% of math!

---

## PART A: Category Baseline Craft (`consulting`)

1. **Action-Title Pyramid**: Every body slide opens with a direct executive assertion headline supported by one unboxed visual centerpiece and zero filler boxes.
2. **Naked Native Charts & Tables**: Auto-inherited `Inter` / `IBM Plex Sans` typography across tables and charts, zero rotated axis labels, bottom value axes on horizontal bars, circular markers on line charts.
3. **100% Native Editable PPTX**: `nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`, verified in BOTH browser and LibreOffice real `.pptx` renders.

---

## PART B: Visual & Execution Specification

【Color Palette】

- Nordic Pine Deep (primary dark ground & hero dark bar): `#0B241E`
- Pine Elevated (dark table header & card surface): `#143A31`
- Pine Hairline Dark (subtle dark divider): `#244F44`
- Chalk Linen (primary light canvas ground): `#F4F6F1`
- Sage Wash Light (light table header / badge backing): `#E4EAE1`
- Mineral Hairline Light (1px rule on linen): `#CDD6CA`
- Grid Lime Dark-Mode (high-voltage luminous signal on `#0B241E`; >10:1 contrast): `#A8E64A`
- Botanical Emerald Light-Mode (primary green accent on `#F4F6F1`; >4.9:1 contrast): `#1C7C54`
- Deep Forest Accent (secondary structural bar / text on light): `#144D3D`
- Signal Terracotta Light-Mode (bottleneck/alert on linen; >4.6:1 contrast): `#C64522`
- Signal Terracotta Dark-Mode (bottleneck/alert on pine; >5.2:1 contrast): `#F26D4B`
- Terracotta Blush (alert cell tint on light): `#FCEAE4`
- Pine Ink (primary display & body text on linen): `#0F1F1B`
- Moss Charcoal (secondary prose on linen): `#3C4F4A`
- Lichen Muted (footnotes & inactive nav on linen): `#5E706A`
- Chalk Inverse (primary display & body text on pine): `#F4F6F1`
- Mist Inverse (secondary prose on pine): `#BDD0C8`
- Sage Muted Inverse (footnotes & inactive nav on pine): `#8AA39B`
- Stone Baseline (receded historical series): `#B7C2B6`

【Typography】
All bundled pure SIL OFL 1.1 bilingual faces in `SLIDE_FONTS` (auto subset-embedded as real Regular + Bold EOT into PPTX):

- **Editorial Monograph Headlines (WORDS ONLY — NO DIGITS)**: `{ latin: "Playfair Display", ea: "Noto Serif SC" }` — English Cover `60–68px` / Chinese Cover `46–56px` Bold, Divider `36–44px` Bold, Closer `30–36px` Bold, `lineHeight: 1.15–1.24`.
- **Giant Numerals & Section Indices**: `{ latin: "Barlow Condensed", ea: "Noto Sans SC Black" }` — Hero KPI `72–92px` Bold, Section Index `150–170px` Bold (`lineHeight: 1.05–1.1`); CJK units (`亿元`/`%`/`万吨`) at `40–50%` scale in `Noto Sans SC` Bold.
- **Body Headlines, Prose & Tables**: `{ latin: "Inter", ea: "Noto Sans SC" }` — Body Headlines `22–26px` Bold, Body `13–14px` Regular (`lineHeight: 1.5–1.62` Chinese / `1.38–1.45` English), Table headers `Noto Sans SC` 700 Bold.
- **Editorial Pull-Quotes & Field Notes (Classic 宋 + 楷 Pairing)**: `{ latin: "Playfair Display", ea: "LXGW WenKai Lite" }` — `16–20px` Regular (`bold: false`, light surface only, `lineHeight: 1.55–1.65`) for qualitative customer quotes, governance epigraphs, and leadership notes.
- **Telemetry Coordinates & Badges**: `{ latin: "Maple Mono", ea: "Noto Sans SC" }` — `10–11px`, `letterSpacing: 1.0–1.4`, `lineHeight >= 1.2`.
- **Chinese Bilingual Micro-Typography Rules**: 6–14 hanzi per display headline line with manual phrase breaks (zero trailing `。`, zero orphans); body measure 18–28 hanzi; single space between hanzi and Latin/numbers (none before `%`); prefer `「」` over shared `“”`/`——`; never set `bold: true` or italic on `LXGW WenKai Lite`; ban stacked 4-char consulting buzzwords (`赋能`/`闭环`/`抓手`).

【Texture & Imagery】

- `assets/nordic-grid-turbine.jpg` (16:9 high-contrast editorial photograph of sleek white offshore/fjord wind turbines and misty dark Nordic pine coastline at crisp morning light; used on Slide 1).
- `assets/nordic-hvdc-substation.jpg` (16:9 Scandinavian architectural photograph of brushed-steel HVDC converter gantries and receding transmission pylons against misty Nordic pine hills; used on Slide 5).

【Prohibited Slop】

- ZERO cheesy leaf clipart, ZERO green-on-green low contrast, ZERO heavy unstyled spreadsheet dumps, ZERO `lineHeight < 1.05`, ZERO floating overlays over chart bars, ZERO oldstyle digits in Playfair Display.
