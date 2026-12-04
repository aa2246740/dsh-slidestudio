# SlideStudio Design System: Obsidian Gold Ledger (`finance/obsidian-gold-ledger`)

## Art-Direction DNA (v1 — Swiss Private Bank & Institutional Earnings Monograph)

- **Theme ID**: `finance/obsidian-gold-ledger`
- **Display Name**: 鎏金黑曜财报 / Obsidian Gold Ledger
- **Category**: `finance` (Quarterly Earnings, Private Equity LP Letter, Institutional Asset Management, CFO Board Pack)
- **Visual Ancestry**: Zurich private-banking annual reports, Financial Times special dossiers, and Swiss architectural bullion monographs. Deep matte **Obsidian Slate (`#0B0F17` / `#121824`)** alternating with **Warm Archival Ivory (`#F7F4EC`)**, precision **Brushed Champagne Gold (`#D4AF5A` on dark / `#8C6920` on ivory)**, **Swiss Emerald (`#1B7A56` / `#34C78B`)**, and **Alert Crimson (`#D64545`)**.
- **Unmistakable Private-Bank Monograph Craft**:
  1. **Gold-Hairline Folio Chrome**: Every body slide carries a razor-thin top gold rule (`1px`) with left monospace filing code (`HCP // Q4 2026 · EARNINGS`) and right folio navigation (`Summary · AUM · Yield · Risk · Outlook`), switching polarity cleanly between Obsidian and Ivory slides.
  2. **Intentional 4-Beat Dark / Ivory Polarity Rhythm (Zero 4-in-a-Row Same Ground!)**:
     - Slide 1 (`Cover`): Full-bleed dark Obsidian `#0B0F17` with right-bleed moody Zurich bronze/glass architectural tower (`assets/zurich-bronze-tower.jpg`), vertical gold spine rule, monumental `Playfair Display` title, and engraved bottom financial ribbon.
     - Slide 2 (`Executive Highlights`): Warm Ivory `#F7F4EC` with giant `Barlow Condensed` hero AUM (`$142.8B`) + Swiss booktabs earnings ledger + Obsidian bottom guidance strip.
     - Slide 3 (`Revenue & Fee Mix`): Warm Ivory `#F7F4EC` asymmetric 2-panel spread — left naked native column chart (Q1–Q4 fee revenue, muted stone + gold/obsidian Q4 highlight) + right `Net Margin` hero & native line chart with circular markers!
     - Slide 4 (`Portfolio Allocation — POLARITY FLIP #1`): Full-bleed **Obsidian `#0B0F17`** with horizontal native allocation bar chart (`#D4AF5A` gold leader, `#34C78B` core, `#64748B` defensive) + crisp dark-mode regional yield table!
     - Slide 5 (`Section 02 Divider — Dark Architectural Split`): Full-bleed dark architectural split (`assets/zurich-bronze-tower.jpg` right 42% cropped to warm bronze facade + `#0B0F17` left slab separated by `3px #D4AF5A` vertical gold seam + monumental `160px` gold `02`).
     - Slide 6 (`Risk & Liquidity Stress — POLARITY FLIP #2`): Warm Ivory `#F7F4EC` with full-width Obsidian top stress-coverage header bar (`184% LCR`) + 3 open Swiss numbered risk pillars (`01 / 02 / 03`).
     - Slide 7 (`Capital Deployment Waterfall / Staircase`): Full-bleed **Obsidian `#0B0F17`** with sculptural gold/emerald vector capital-deployment staircase (`$920M` distributable cash flow -> dividends, buybacks, co-invest, reserve) and crisp quarterly tranches!
     - Slide 8 (`2027 Institutional Guidance Closer`): Dramatic 60/40 split — left Ivory `Playfair Display` word-only guidance headline + `Barlow Condensed` `$158B AUM TARGET · 21.5% FY26 ROE` anchor + 4-row guidance table; right full-bleed Obsidian `#0B0F17` governance monolith with `3px #D4AF5A` gold left seam!
  3. **Export Parity Hard Rules**:
     - NEVER set `lineHeight < 1.05` on ANY text element (`>= 1.08` display, `>= 1.2` captions, `>= 1.4` body).
     - NEVER overlay free-floating callouts directly on top of bars inside a native `<c:chart>`.
     - NEVER put financial digits like `$142.8B` or `21.5%` inside `Playfair Display` (oldstyle `0` looks tiny!) — render all financial numerals in `Barlow Condensed` or `IBM Plex Sans`.
     - Pin explicit `bold` on every text element and table cell; verify ALL arithmetic reconciles to exact decimal totals!

---

## PART A: Category Baseline Craft (`finance`)

1. **Audit-Grade Precision**: Every sum, weighted average, basis-point delta, CAGR, and ratio must reconcile exactly by hand. Include transparent basis/derivation in footnotes.
2. **Naked-on-Surface Native Charts**: Zero outer bounding boxes, quiet hairlines, zero rotated axis titles, zero floating badges over bars; rely on native OOXML charts (`IBM Plex Sans` auto-inherited!).
3. **100% Native Editable PPTX**: `nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`, verified in BOTH browser and LibreOffice real `.pptx` renders.

---

## PART B: Visual & Execution Specification

【Color Palette】

- Obsidian Vault (primary dark slide ground): `#0B0F17`
- Midnight Surface (elevated dark panel & table header): `#141B29`
- Slate Border Dark (subtle hairline on obsidian): `#263142`
- Archival Ivory (primary light slide ground): `#F7F4EC`
- Parchment Tint (subtle light table header / badge backing): `#ECE6D8`
- Warm Hairline Light (1px rule on ivory): `#D6CEBC`
- Champagne Gold Dark-Mode (primary luminous accent on obsidian; >8:1 contrast): `#D4AF5A`
- Burnished Gold Light-Mode (high-contrast gold accent on ivory; 4.60:1 WCAG AA contrast): `#8C6920`
- Gold Wash Dark (subtle highlighted row backing on dark): `#241E12`
- Swiss Emerald Light-Mode (positive attainment on ivory): `#1B7A56`
- Swiss Emerald Dark-Mode (positive attainment on obsidian): `#34C78B`
- Alert Crimson Light-Mode (adverse variance on ivory): `#B83232`
- Alert Crimson Dark-Mode (adverse variance on obsidian): `#F06464`
- Crimson Wash Light (blush alert cell tint on ivory): `#FBE8E8`
- Obsidian Ink (primary display & body ink on ivory): `#10151F`
- Slate Ink Light (secondary prose on ivory): `#424B5A`
- Muted Pewter Light (footnotes & inactive nav on ivory): `#646D7A`
- Ivory Inverse (primary display & body ink on obsidian): `#F5F2EA`
- Silver Inverse (secondary prose on obsidian): `#B8C0CC`
- Muted Inverse (footnotes & inactive nav on obsidian): `#8A94A6`
- Stone Bar (receded historical series): `#B9B2A3`

【Typography】
All bundled pure SIL OFL 1.1 bilingual faces in `SLIDE_FONTS` (auto subset-embedded as real Regular + Bold EOT into PPTX):

- **Monograph Cover, Divider & Closer Headlines (WORDS ONLY — NO DIGITS)**: `{ latin: "Playfair Display", ea: "Noto Serif SC" }` — English Cover `60–68px` / Chinese Cover `46–56px` Bold (wide-tracked gold/ivory editorial dignity, `letterSpacing: 1.5–2.5` on Chinese cover/divider), Divider `36–44px` Bold, Closer `30–36px` Bold, `lineHeight: 1.16–1.24`. Use `Noto Serif SC` 400 Regular ONLY on light ivory panels (`>= 16px`); never render `Noto Serif SC` Regular below `24px` on dark obsidian ground.
- **Giant Financial Numerals & Section Indices**: `{ latin: "Barlow Condensed", ea: "Noto Sans SC Black" }` — Hero KPI `72–92px` Bold, Section Index `150–170px` Bold, Sub-anchor `28–34px` Bold (`lineHeight: 1.05–1.1`); render CJK financial units (`亿元`/`万`/`bp`) at `40–50%` of numeral size in `Noto Sans SC` Bold.
- **Body Headlines, Prose & Tabular Ledgers**: `{ latin: "IBM Plex Sans", ea: "Noto Sans SC" }` — Body Headlines `22–26px` Bold, Body `13–14px` Regular (`lineHeight: 1.5–1.62` Chinese / `1.38–1.45` English), Table headers `Noto Sans SC` 700 Bold, Table cells auto-inherit `IBM Plex Sans` + `Noto Sans SC` Regular.
- **Filing Codes, Tickers & Metadata Rails**: `{ latin: "Maple Mono", ea: "Noto Sans SC" }` — `10–11px`, `letterSpacing: 1.0–1.5`, `lineHeight >= 1.2`.
- **Chinese Bilingual Micro-Typography Rules**: Keep institutional titles 6–14 hanzi per line with deliberate phrase breaks (zero single-hanzi orphans, zero trailing `。`); single space between hanzi and Latin tickers/numbers (none before `%` or full-width punctuation); prefer `「」` over shared `“”`/`——`; never synthetic italic or faux bold; ban retail marketing slogans.

【Texture & Imagery】

- `assets/zurich-bronze-tower.jpg` (16:9 moody dark glass-and-bronze architectural tower facade at blue hour; used on Slide 1 full-bleed right hero and Slide 5 cropped architectural split).

【Prohibited Slop】

- ZERO generic blue Office charts, ZERO boxed-in card grids, ZERO `lineHeight < 1.05`, ZERO floating overlays over chart bars, ZERO oldstyle digits in Playfair Display, ZERO unreconciled financial math.
