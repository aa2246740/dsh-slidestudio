# SlideStudio Design System: Architectural Editorial Strategy (`enterprise/slate-executive-strategy`)

## Art-Direction DNA (v2 — Pentagram / Monocle Monograph Standard)

- **Theme ID**: `enterprise/slate-executive-strategy`
- **Display Name**: 建筑刊物战略 / Architectural Editorial Strategy
- **Category**: `enterprise` (Board Strategy, Annual Monograph, Management Consulting, Capital Allocation)
- **Visual Ancestry**: Swiss architectural monographs, Monocle special reports, and Financial Times weekend magazines. Warm sunlit gallery travertine paper (`#F6F3EC`), razor-sharp jet ink (`#111315`), deep architectural spruce (`#0F3D3C`), and unapologetic vivid editorial vermilion (`#E54624`).
- **Unmistakable Book-Binding Chrome (ZERO generic BI-dashboard header wireframes!)**:
  1. **Right-Edge Book Spine (`Cover` & `Closer`)**: Full-height `34px` jet-ink spine (`#111315`) along the right edge (`x = 926..960`) bordered on its left by a `4px` vivid vermilion seam (`#E54624`), carrying rotated tracked spine typography (`ANNUAL STRATEGY MONOGRAPH · 2026`).
  2. **Top-Right Inline Chapter Progress Strip (`Body Slides`)**: Every body slide (`2, 3, 4, 6, 7, 8`) uses clean floating top-right 6-item chapter tabs (`Summary · Growth · Mix · Diagnostic · Plan · Capital`) with ONLY the active tab bolded in vivid `#E54624`, consistent part numbering (`01` = Slides 2–4, `02` = Slides 6–8), paired with an open-paper bold assertion headline (`26–30px`) and `35–45%` breathing negative space!
  3. **Full-Width Jet-Black Thesis Ribbon (`Select Body Slides`)**: Anchor high-impact summary slides with a full-width `#111315` editorial focus strip along the lower margin (`h = 38px`) slashed on the left by a `5px #E54624` vermilion bar — instantly giving editorial authority without boxing the content above it!
  4. **Naked-on-Paper Charts**: Native OOXML charts float directly on `#F6F3EC` gallery paper with ZERO outer bounding boxes. Muted travertine-stone bars (`#D3CCC0`) recede so ONLY the current/hero bar lights up in `#111315` or `#E54624`!
  5. **Extreme Typographic Scale (4x–6x) & Editorial Photography**: `Playfair Display` Bold (`54–68px`) cover headlines, `Barlow Condensed` Bold (`72–110px`) giant KPI numerals and pale architectural year watermarks (`2026` at `120px` `#E5DFD3`), plus full-bleed architectural photography (`assets/arch-editorial-divider.jpg`) on the Section Divider and cropped editorial accent spreads!

---

## PART A: Category Baseline Craft (`enterprise`)

1. **Assertion Headline + Open Paper**: Every body slide carries a direct, high-impact executive conclusion headline (`26–30px`) directly on open `#F6F3EC` paper with generous air above and below. Never trap every block inside rectangular cards.
2. **4x–6x Scale Hierarchy & 35–45% Breathing Whitespace**: Let one hero artifact (a giant `84px` number, a naked wide chart, a full-bleed architectural photograph, or a crisp editorial ledger) dominate each slide. Never stuff filler boxes into empty space just to make columns equally tall!
3. **Dramatic Cross-Slide Rhythm**: Alternate boldly across the 8 slides — Book-Spine Editorial Cover → High-Impact Stat Poster + Thesis Ribbon → Full-Width Naked Combo Chart → Asymmetric Mix + Client Ledger → Full-Bleed Architectural Photo Divider → Open Swiss Numbered Diagnostic (`01/02/03` giant vermilion numerals) → Sculptural Horizontal Milestone Track → Split Paper + Full-Bleed Jet-Ink Capital Decision Monolith!
4. **100% Native Editable PPTX**: Zero rasterized text or fake hand-drawn charts; all headlines, charts, tables, vector shapes, and rotated book-spine typography export cleanly to PowerPoint/WPS with embedded subset fonts.

---

## PART B: Visual & Execution Specification

【Color Palette】

- Gallery Paper (warm sunlit travertine gallery canvas ground): `#F6F3EC`
- Pure Paper (clean inset highlight for selected table cells when needed): `#FFFFFF`
- Sand Wash (soft warm stone tint for subtle table headers or callout bands): `#EAE4D8`
- Watermark Stone (oversized pale display year/numeral watermark): `#DDD6C7`
- Stone Bar (receded historical/baseline chart bars): `#C8C0B2`
- Jet Ink (primary display headlines, book spine, bottom thesis ribbon, hero dark bar): `#111315`
- Charcoal Secondary (body prose, subtitles, explanatory copy; contrast > 8:1 on paper): `#3F444A`
- Warm Muted (footnotes, source lines, inactive chapter nav, axis ticks; contrast > 5.0:1 on paper): `#645E54`
- Hairline Warm (crisp horizontal editorial rules and table lines): `#D5CEC0`
- Deep Spruce (secondary structural dark accent, alternate dark bar series): `#0F3D3C`
- Spruce Muted (secondary chart series / supporting track bar): `#4E7472`
- Vivid Vermilion (high-chroma editorial signature accent: spine seam, active nav, focal inflection, hero alert): `#E54624`
- Vermilion Soft (subtle warm blush row tint for critical alert row): `#FAE7E1`
- Vermilion Text (deepened vermilion for small text on soft blush, contrast > 5.3:1): `#B83214`
- Pine Confirm (verified positive attainment status only): `#1F6E4A`
- Paper Inverse (crisp off-white display text over `#111315` spine, ribbon, or dark architectural photo): `#F6F3EC`
- Inverse Muted (secondary caption text over dark `#111315` or dark architectural photo): `#B8B2A6`

【Typography】
Bundled pure SIL OFL 1.1 bilingual typography (all in `SLIDE_FONTS`, automatically subset-embedded as real Regular + Bold EOT into PPTX):

- **Cover & Editorial Monograph Headlines (WORDS ONLY — NO DIGITS)**: `{ latin: "Playfair Display", ea: "Noto Serif SC" }` — English Cover `54–66px` Bold / Chinese Cover `44–56px` Bold (`lineHeight: 1.15–1.24`), Section Divider `36–46px` Bold, Ivory Pull-Quotes `Noto Serif SC` Regular (`>= 16px` light ground only). Never put financial digits in `Playfair Display` (oldstyle numerals); render KPI figures in `Barlow Condensed` or `IBM Plex Sans` Bold.
- **Giant Poster Numerals & Watermarks**: `{ latin: "Barlow Condensed", ea: "Noto Sans SC Black" }` — Hero KPI figures `68–96px` Bold (`lineHeight >= 1.0`), oversized cover/divider numerals `96–160px` Bold, paired with CJK units (`亿元`/`%`) at `40–50%` size in `Noto Sans SC` Bold.
- **Body Slide Assertion Headlines**: `{ latin: "IBM Plex Sans", ea: "Noto Sans SC" }` — English `24–28px` Bold / Chinese `22–26px` Bold (`#111315`, `lineHeight: 1.18–1.26`).
- **Body Copy, Subtitles & Editorial Tables**: `{ latin: "IBM Plex Sans", ea: "Noto Sans SC" }` — Subtitle `13–14px` Regular (`#3F444A`); Body `12.5–14px` Regular (`#111315` / `#3F444A`), generous leading `1.5–1.65` for Chinese (`1.45–1.55` English).
- **Book Spine, Chapter Progress Strip & Footnotes**: `{ latin: "IBM Plex Sans", ea: "Noto Sans SC" }` — `10–11px` Regular/Bold (`letterSpacing: 1.2–2.2` for Latin caps or short 2–6 char CJK eyebrows `#645E54` / `#E54624`).
- **Chinese Bilingual Micro-Typography Rules**: Manual phrase line-breaks on 6–14 char headlines (zero single-hanzi orphans); body lines 18–28 chars; never synthetic italic on CJK; full-width Chinese punctuation (`，。：；（）`) in sentences, zero trailing `。` on titles, prefer `「」` over shared `“”`/`——` to prevent Latin half-width seams; single space between hanzi and Latin/digits (none before `%` or full-width punctuation); ban stacked 4-char corporate slogans (`赋能`/`闭环`/`抓手`).

【Layout Skeleton】
Canvas `960 × 540` px (16:9). Open margins `x = 48..912` (content width `864px`, except full-bleed cover spine `x = 926..960`, full-bleed divider photo `[0,0,960,540]`, and closer right dark monolith `x = 610..960`).

- **NO uniform box-in-a-box header across slides!** Use these 6 bespoke editorial page architectures:
  1. **Book-Spine Editorial Cover (`1_cover`)**: Warm `#F6F3EC` open paper; right-edge `34px` `#111315` full-height spine (`x=926..960`) with `4px #E54624` left seam (`x=922..926`) and rotated vertical label; giant pale `2026` (`Barlow Condensed` `128px` `#DDD6C7`) anchored upper-right; massive `Playfair Display` Bold `60px` headline on left + vivid `#E54624` short slash (`64×4px`) + crisp 1-sentence thesis; clean 4-column Swiss newspaper metadata footer rail separated by `1px #111315` rule at `y=456`.
  2. **Giant-Stat Editorial Spread + Jet-Black Focus Ribbon (`2_exec_summary`)**: Top-right inline chapter nav (`Summary` in `#E54624`); left 38% open paper dominated by a massive `Barlow Condensed` `86px` `#111315` hero revenue figure (`$4.82B`) + concise stacked KPI proof; right 58% airy 4-row Swiss borderless-vertical ledger highlighting ONLY the `64-day` delivery miss in `#FAE7E1` + `#B83214`; anchored along `y=456..494` by a full-width `#111315` thesis ribbon (`#E54624` left slash + `#F6F3EC` single-line board mandate).
  3. **Decoupled Revenue + Margin Editorial Spread (`3_revenue_trend`)**: Zero bounding box around charts and ZERO overlapping dual-axis line-through-bars or white-halo sticker labels! Left 58% (`x=48..556`): clean naked native OOXML column chart of FY2023–FY2026 Consolidated Revenue (`$3,100M` -> `$4,820M`, muted `#C8C0B2` bars + bold `#111315` FY2026 bar, native clean top labels, zero rotated axis titles); Right 38% (`x=584..912`): dedicated Gross Margin Leverage column anchored by giant `Barlow Condensed` `72px` `#E54624` `+340 bps` hero readout + crisp native OOXML line chart (`29.4% -> 30.6% -> 31.5% -> 32.8%`) with clean open air, followed by 2 concise editorial driver bullets (`+46.8% Direct Export`, `89% Line Utilization`).
  4. **Dark-Obsidian Polarity Flip: Segment Mix + DSO Monument (`4_segment_mix`)**: Break the 3-light-slides run decisively with a full-bleed `#111315` obsidian canvas (`#F6F3EC` paper-inverse ink, `#E54624` vermilion breakout bar & `68d` monument, `#4E7472` spruce core bars, `#C8C0B2` tail bars)! Left 53% (`x=48..516`): naked dark-surface horizontal bar chart aligned flush-left with crisp inline legend (`Leader · Core · Legacy` under subtitle, `legend: false`, ZERO redundant `axis.x` / `axis.y` labels); Right 43% (`x=544..912`): monumental `Barlow Condensed` `76px` `#E54624` `68d` DSO anchor (`$260M in EU integrator receivables; $115M excess vs 38d OEM terms`) seated directly above the concise dark-mode Swiss client-tier table (`IBM Plex Sans`, tier margins weighted exactly to `32.8%`).
  5. **Full-Bleed Architectural Monograph Divider (`5_section_divider`)**: Full-bleed `assets/arch-editorial-divider.jpg` `[0,0,960,540]` split cleanly into a dark obsidian architectural left column (`x=0..560`, hard vertical cut with `3px #E54624` architectural seam — NO muddy gradient haze!) revealing crisp sunlit travertine architecture on the right 42%; monumental `Barlow Condensed` `160px` `#E54624` `02`, `Playfair Display` Bold `44px` `#F6F3EC` chapter headline, and 3 crisp unboxed agenda lines.
  6. **Open Swiss Diagnostic / Falling Staircase Track / Split Monolith Closer (`6`, `7`, `8`)**:
     - `6_root_cause_matrix`: NO table grid cages! Three dramatic horizontal editorial strips on open paper (or deep obsidian contrast strip for polarity!) led by giant `Barlow Condensed` `52px` `#E54624` / `#111315` indices (`01 / 02 / 03`), clean `1px #D5CEC0` dividers, generous breathing air.
     - `7_roadmap_2027`: Sculptural **falling lead-time staircase** (`64d -> 56d -> 47d -> 42d -> 38d`) spanning `x=48..912` built from crisp descending vector steps, prominent `14px` `#E54624` gate diamonds, `Barlow Condensed` `Q1 / Q2 / Q3 / Q4` markers, and tranche releases (`$55M`, `$105M`, `$60M`, `$40M`) aligned directly under their matching quarters with zero stem collisions and zero orphan words!
     - `8_board_decisions`: Dramatic 62/38 split — left `#F6F3EC` open paper with right-aligned chapter nav (`Capital` active), `02 · BOARD RESOLUTION`, word-only `Playfair Display` editorial title paired with `Barlow Condensed` `$260M CAPEX · 38-DAY DELIVERY` hero sub-line (eliminating oldstyle `$26oM`!), clean 3-item CapEx ledger (`IBM Plex Sans`, jet-black total row with `#27303A` hairlines); right full-bleed `#111315` jet-ink monolith (`x=600..960, y=0..540`) with `4px #E54624` left seam, 3 high-contrast stop-loss redlines in `#F6F3EC`, and crisp two-line Zurich committee sign-off!

【Chart & Table Language】

- **Naked-on-Paper Native OOXML Charts**: Transparent / `#F6F3EC` plot area, zero outer box borders, ultra-quiet `0.5pt #D5CEC0` horizontal gridlines only, zero 3D/shadows. Highlight ONLY the hero bar/series in `#111315` or `#E54624`, keeping baseline bars quiet in `#C8C0B2` / `#4E7472`.
- **Editorial Monograph Tables**: Crisp `1.5pt #111315` top/bottom book rules, `#EAE4D8` or transparent header, `#D5CEC0` row hairlines, generous row height and padding, right-aligned tabular figures.

【Texture & Imagery】

- `assets/arch-editorial-divider.jpg` (16:9 sunlit travertine concrete & dark steel facade) used full-bleed on `5_section_divider` with a clean dark left-scrim gradient so the right 42% sunlit architecture shines cleanly.

【Prohibited Slop】

- ZERO repetitive grey-line BI headers across slides, ZERO card-inside-card boxes, ZERO boxed-in charts, ZERO timid 30px cover titles, ZERO muddy low-contrast muted palettes, ZERO generic "Thank You" closing slides.
