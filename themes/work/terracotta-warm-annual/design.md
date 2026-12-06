# SlideStudio Design System: Terracotta Warm Annual (`work/terracotta-warm-annual`)

## Art-Direction DNA (v1 — Kinfolk / Modern Studio Operating & OKR Review)

- **Theme ID**: `work/terracotta-warm-annual`
- **Display Name**: 陶土暖砂年报 / Terracotta Warm Annual
- **Category**: `work` (Quarterly Work Report, Team OKR Review, Product & Engineering Retrospective, Annual Operating Summary)
- **Visual Ancestry**: Kinfolk editorial reports, Cereal Magazine architectural monographs, and calm human-centered studio reviews. Unbleached **Warm Sand Linen (`#F6F1EA`)** alternating purposefully with rich **Espresso Charcoal (`#1E1916`)**, tactile **Kiln Terracotta (`#B84722` on sand / `#F07C54` on espresso)**, and calm **Studio Sage (`#2B6854` on sand / `#6BC4A6` on espresso)** for delivered OKRs.
- **Unmistakable Warm Studio Craft**:
  1. **Tactile Index Folio Chrome**: Razor-thin `1px` sand/charcoal hairline top bar with left terracotta `6×6px` register block + monospace cycle stamp (`OPS // Q4 2026 · REVIEW`) and right clean 6-section tab rail (`Summary · Velocity · Quality · Team · Plan · OKRs`), adapting cleanly across Sand and Espresso surfaces.
  2. **4-Beat Warm Light / Espresso Polarity Rhythm Across 8 Distinct Layouts**:
     - Slide 1 (`Cover`): Full-bleed **Espresso Charcoal `#1E1916`** + sunlit warm architectural studio photography (`assets/terracotta-studio-interior.jpg`) on right, crisp `3px #F07C54` terracotta vertical seam, bold `Space Grotesk` headline, and 3-KPI bottom studio strip.
     - Slide 2 (`Quarterly OKR Scorecard`): Warm Sand `#F6F1EA` asymmetric spread — giant `Barlow Condensed` `88px` `#2B6854` `86%` OKR attainment + `#B84722` `18 days` median cycle time + clean 4-row hairline-ruled quarterly OKR ledger + full-width `#1E1916` Espresso takeaway strip.
     - Slide 3 (`Delivery Velocity & Reliability`): Warm Sand `#F6F1EA` decoupled 2-panel spread — left naked native column chart of Q1–Q4 shipped releases (`#D4C8BA` baseline + `#1E1916` Q4 peak) + right `99.94%` uptime hero & native line chart with circular markers tracking p95 incident recovery time drop!
     - Slide 4 (`Engineering Capacity Split — POLARITY FLIP #1`): Full-bleed **Espresso Charcoal `#1E1916`** with naked horizontal native bar chart of engineering hours by workstream (`#F07C54` flagship product, `#6BC4A6` platform reliability, `#8F847B` tech debt & ops) + right monumental `14,400 hrs` anchor & dark-mode squad output table!
     - Slide 5 (`Section 02 Divider — Dark Split Transition`): Full-bleed architectural split — `#1E1916` Espresso left slab with colossal `160px #F07C54` `02`, `Space Grotesk` `44px` white `Next-Year Operating Plan`, 3 crisp focus areas + `3px #F07C54` seam + right 42% dedicated architectural detail (`assets/terracotta-atelier-desk.jpg`).
     - Slide 6 (`Three Operational Friction Points — POLARITY FLIP #2`): Warm Sand `#F6F1EA` with full-width `#1E1916` top proportional cycle-time breakdown bar + `#B84722` seam + 3 open numbered diagnostic rows (`01 / 02 / 03`, `Barlow Condensed` `52px`), ZERO boxed cards.
     - Slide 7 (`2027 Quarterly Delivery Cadence`): Warm Sand `#F6F1EA` sculptural rising vector staircase (`Q4'26 -> Q4'27` weekly deploy velocity `14 -> 18 -> 24 -> 30 -> 36`) with terracotta/sage milestone gates and aligned squad ownership tags underneath.
     - Slide 8 (`2027 Commitments & Resource Ask Closer`): Dramatic 62/38 split — left Warm Sand `Space Grotesk` `36px` headline + `Barlow Condensed` `92% TARGET OKR · 4 NEW HEADS` anchor + 3-row hiring/budget table with `#1E1916` total row; right full-bleed `#1E1916` Espresso sign-off monolith with `3px #F07C54` terracotta seam and 3 quarterly guardrails!
  3. **Export Parity Hard Rules**:
     - NEVER set `lineHeight < 1.05` or `fontSize < 10` on ANY text element (`>= 1.08` display, `>= 1.12` giant numerals, `>= 1.38` body); NEVER overlay floating shapes onto chart bars; use `fit: { mode: "fill" }` with aspect-matched `crop` on cropped images; pin explicit `bold` on every element; reconcile 100% of math and strict zero-baseline linear vector scales!

---

## PART A: Category Baseline Craft (`work`)

1. **Actionable Operating Clarity**: Crisp executive takeaways, explicit owners/dates, honest red/amber/green variance tracking without corporate filler prose.
2. **Naked Native Charts & Clean Tables**: Auto-inherited `Inter` typography in tables and charts, circular line markers, bottom value axes on horizontal bars, zero rotated axis labels.
3. **100% Native Editable PPTX**: `nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`, verified in BOTH browser and LibreOffice real `.pptx` renders.

---

## PART B: Visual & Execution Specification

【Color Palette】

- Espresso Charcoal (primary dark ground & hero dark bar): `#1E1916`
- Walnut Elevated (dark table header & surface): `#2C2521`
- Umber Hairline Dark (1px rule on espresso): `#423832`
- Warm Sand Linen (primary light canvas ground): `#F6F1EA`
- Clay Wash Light (light table header / subtle backing): `#EAE2D7`
- Sand Hairline Light (1px rule on sand): `#D6CBC0`
- Kiln Terracotta Light-Mode (primary warm accent on sand; >4.7:1 contrast): `#B84722`
- Kiln Coral Dark-Mode (luminous terracotta on espresso; >6.0:1 contrast): `#F07C54`
- Terracotta Blush Light (alert row tint on sand): `#FAEAE4`
- Studio Sage Light-Mode (achieved OKR accent on sand; >5.1:1 contrast): `#2B6854`
- Studio Sage Dark-Mode (achieved OKR accent on espresso; >7.5:1 contrast): `#6BC4A6`
- Espresso Ink (primary display & body ink on sand): `#1E1916`
- Peat Charcoal Light (secondary prose on sand): `#4A423C`
- Warm Taupe Muted Light (footnotes & inactive nav on sand): `#6E655E`
- Sand Inverse (primary display & body ink on espresso): `#F6F1EA`
- Linen Inverse (secondary prose on espresso): `#D4CBC2`
- Taupe Inverse (footnotes & inactive nav on espresso): `#9C9188`
- Stone Baseline (receded historical series): `#C8BEB3`

【Typography】
All bundled pure SIL OFL 1.1 bilingual faces in `SLIDE_FONTS` (auto subset-embedded as real Regular + Bold EOT into PPTX):

- **Headline, Cover & Reflection Statement Voice (Humanist Warm Kai)**: `{ latin: "Space Grotesk", ea: "LXGW WenKai Lite" }` — English Cover `56–64px` Bold / Chinese Cover `46–56px` Regular (`bold: false` for Chinese WenKai runs — size and terracotta/obsidian contrast carry hierarchy without smearing brush strokes), Divider `36–44px`, Closer quote/statement `32–40px`, `lineHeight: 1.18–1.28`.
- **Giant KPI Numerals & Section Indices**: `{ latin: "Barlow Condensed", ea: "Noto Sans SC Black" }` — Hero KPI `74–92px` Bold, Section Index `150–170px` Bold (`lineHeight: 1.08–1.15`); pair KPI numerals with CJK units (`个`/`项`/`%`/`小时`) at `40–50%` scale in `Noto Sans SC` Bold.
- **Structured Body Headlines, OKR Prose, Notes & Tables**: `{ latin: "Inter", ea: "Noto Sans SC" }` — Structured slide headers `22–26px` `Noto Sans SC` 700 Bold (or `LXGW WenKai Lite` `24–28px` `bold: false` on reflection/narrative slides), Subtitle `13–14px`, Body `13–14px` Regular (`lineHeight: 1.52–1.65` Chinese / `1.38–1.45` English), Table headers `Noto Sans SC` 700 Bold, Table cells auto-inherit `Inter` + `Noto Sans SC`.
- **Cycle Codes, Dates & Tags**: `{ latin: "Maple Mono", ea: "Noto Sans SC" }` — `10–11px`, `letterSpacing: 0.8–1.2`, `lineHeight >= 1.2`.
- **Chinese Bilingual Micro-Typography Rules**: Never set `bold: true` or italic on `LXGW WenKai Lite`; manual phrase breaks on 6–14 hanzi headlines (zero single-hanzi orphans, zero trailing `。`); body measure 18–28 hanzi; single space between hanzi and Latin/digits (none before `%`); prefer `「」` over shared `“”`/`——`; ban hollow OKR slogans (`拉通对齐`/`深度赋能`/`形成闭环`).

【Texture & Imagery】

- `assets/terracotta-studio-interior.jpg` (16:9 sunlit warm terracotta clay & oak timber architectural interior on right 52%, deep espresso-walnut shadow on left 48%; used on Slide 1).
- `assets/terracotta-atelier-desk.jpg` (16:9 close-up architectural detail of fluted unglazed terracotta wall tiles, European white-oak slats, and brushed brass edge in sunlit shadow against espresso dark void on left; used on Slide 5).

【Prohibited Slop】

- ZERO generic gray PowerPoint SmartArt, ZERO muddy beige-on-beige low contrast, ZERO `lineHeight < 1.05`, ZERO floating overlays over chart bars, ZERO boxed 6-card KPI walls.
