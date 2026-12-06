# Verdigris Ledger Monthly — Design System (`work/verdigris-ledger-monthly`)

- **Theme ID**: `work/verdigris-ledger-monthly`
- **Display Name**: 松青月报 / Verdigris Ledger Monthly
- **Category**: `work` (high-density corporate monthly operating reports, manufacturing & delivery KPI reviews, regional ranking summaries, multi-chart executive briefings)

## PART A · Category Craft & Executive Monthly Report Ethos

High-density bilingual corporate monthly operating report design system for **DSH SlideStudio**. Built for operational leadership meetings that demand rapid figure comparison without decorative clutter: crisp pure-white analytical sheets, architectural stepped diagonal facet framing on structural spreads paired with pale limestone and deep verdigris glass photography, conclusion-first executive takeaway strips with numbered findings, and three-up cool-slate-versus-verdigris year-over-year native charts.

### Core Product Non-Negotiables

1. **Stepped Diagonal Facet Structural Spreads**: Cover, table of contents, section dividers, and closing slide pair sunlit limestone-and-glass architectural photography with sharp straight-edged stepped polygon facets in deep verdigris pine (`#0D5C54` / `#083A35`) and a crisp warm bronze hairline slash (`#B7791F`)—never curved ribbons, never noisy vignette overlays, never bitmapped masks.
2. **Conclusion-First High-Density Body Skeleton**: Every analytical slide opens with a thin `#0D5C54` top hairline header rail (`[01] 章节标题`), followed immediately by a mist-tagged (`#E7F1EE`) executive conclusion band (diamond shape marker + bold single-line takeaway + `1 / 2 / 3` compact numbered findings with verdigris/bronze/emerald figure callouts), anchoring 2–3 framed native charts below.
3. **Slate vs. Verdigris YoY Comparison Rule**: Prior-period baseline series ALWAYS render in cool mineral slate (`#9AA6A4` / `#CBD4D2`); current-period focal series ALWAYS render in deep verdigris pine (`#0D5C54`). Executives read direction across three adjacent charts in under two seconds.
4. **100% Native Editable PPTX**: Stepped polygon facets, top header rules, numbered circle markers, radar evaluations, clustered YoY bars, trend lines, dual-column ranking tables, and bundled pure SIL OFL 1.1 bilingual fonts export natively with `nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`.
5. **Zero AI/UI Slop**: ZERO pasted screenshots, ZERO fluorescent yellow highlighter fills, ZERO default Office blue boxes, ZERO mock/illustrative disclaimer banners on canvas (`basis: "mock"` belongs strictly in `write_page` `provenance`), ZERO overlapping data labels, ZERO emoji, ZERO hollow buzzwords.

---

## PART B · Visual Law & Execution Spec

【Color Palette】

- `#FFFFFF` — Pure Paper White (primary canvas on every slide, light text on verdigris bars/headers, `lt1`)
- `#F4F7F6` — Mineral Paper Wash (subtle alternating table row, quiet panel fill, `lt2`)
- `#D5DFDC` — Hairline Panel Slate (`1px` chart frame border, subtle horizontal gridlines)
- `#CBD4D2` — Light Mineral Baseline (secondary neutral comparison bar, soft dividers)
- `#162220` — Deep Pine Ink (primary headlines, section titles, crisp table values, `dk1`)
- `#3D4F4B` — Slate Charcoal Body Ink (analytical bullet prose, subtitles, `dk2`)
- `#657773` — Muted Caption Slate (footnotes, axis units, page numbers)
- `#0D5C54` — Signature Verdigris Pine (`accent1` — stepped facet band, top rail line, current-period bar/line series, table header fill, focal KPI callouts)
- `#083A35` — Abyssal Pine Shadow (`accent2` — inner facet fold, deep gradient anchor, cover badge fill)
- `#9AA6A4` — Prior-Period Mineral Slate (`accent3` — prior-year baseline bar/line/radar series)
- `#157A70` — Luminous Teal Edge (`accent4` — subtle upper facet gradient stop, active dot)
- `#B7791F` — Warm Bronze Ochre (`accent5` — razor-thin cover hairline slash, secondary highlight, target reference line)
- `#15803D` — Favorable Emerald (`accent6` — restrained readable emerald for favorable cost reduction / target beat)
- `#B91C1C` — Alert Brick Red (restrained negative variance indicator in YoY table/pills only)
- `#E7F1EE` — Celadon Mist Tag (left topic label box behind bold module name, soft summary strip tint)
- `#FBF3E4` — Warm Parchment Chip (amber/bronze highlight chip fill)
- `#E8F5EE` — Soft Mint Badge (favorable rank chip fill)
- `#FCECEC` — Soft Rose Alert Wash (unfavorable delta pill fill)

【Typography】
All bundled pure SIL OFL 1.1 faces in `SLIDE_FONTS` (subset-embedded as real TrueType outlines into PPTX). Never depends on proprietary OS fonts.

- **Cover Title & Major Section Headings**: `{ latin: "Space Grotesk", ea: "Noto Sans SC Black" }` — Cover title `40–48px` Bold, TOC/Divider title `30–38px` Bold, Closer `38–44px` Bold (`lineHeight: 1.16–1.24`).
- **Hero Condensed Numerals & Chapter Indices**: `{ latin: "Barlow Condensed", ea: "Noto Sans SC Black" }` — Divider giant index `72–92px` Bold, TOC digits `26–30px` Bold, Hero KPI callouts `30–42px` Bold.
- **Executive Body Header, Tables & Charts**: `{ latin: "IBM Plex Sans", ea: "Noto Sans SC" }` — Slide header `[01] 章节标题` `19–22px` Bold (`#162220`), Left topic tag `12–13px` Bold (`#083A35` on `#E7F1EE`), Main conclusion `13–14px` Bold (`#083A35` / `#162220`), Numbered takeaways `10.5–11.5px` Regular (`#3D4F4B`, `lineHeight: 1.48–1.56`), Chart titles `12px` Bold, Table headers `10–11px` Bold `#FFFFFF` on `#0D5C54`, Footnotes `10px` (`#657773`).
- **Chinese Micro-Typography Rules**: Never allow `fontSize < 10`; single space between hanzi and Latin/digits (none before `%`); avoid symbols absent from compact Latin subsets (use native diamond/circle shapes and Chinese words `至`/`低于`/`超过`); keep decimal precision consistent (`1` or `2` decimal places); never synthetic italic.

【Layout Skeleton】

- **Canvas**: 16:9 (`960x540` px), pure `#FFFFFF`, outer margin `36px` left/right.
- **Analytical Top Rail**: `y = 14..44` — bold verdigris `[01]` tag + dark chapter-topic title on left (`x = 36..640`), quiet muted running header on right (`x = 680..924`), crisp `1.5px` `#0D5C54` full-width rule at `y = 48` with a short `72px` `#B7791F` accent cap at left (`x = 36..108`).
- **Conclusion Summary Band**: `y = 58..158` — celadon mist `#E7F1EE` tag box `[36, 58, 92, 26]` + native `8x8` rotated `#0D5C54` diamond shape + bold assertion spanning `x = 140..924`, followed by 2–3 crisp numbered rows (`16x16` stroked `#0D5C54` `ellipse` badges `1`/`2`/`3` + bold `#0D5C54` lead phrase + concise metric sentence).
- **Multi-Exhibit Data Deck**: `y = 174..490` — 2-up (`436px` each, `16px` gutter) or 3-up (`286px` each, `15px` gutter) crisp `1px #D5DFDC` framed chart panels, each topped with a numbered circle + title + unit + clean native Slate-vs-Verdigris chart.
- **Bottom Footnote & Page Number**: `y = 502..524` — `10px` `#657773` source/definition line on left, `10px` page index on right.
- **8-Slide Pacing**: Stepped Diagonal Facet Cover (limestone & glass photo right + verdigris facet seam + bronze slash) -> TOC Spread (`目录 CONTENTS`, 4 chapters left + vertical faceted photo strip right) -> Five-Dimension Executive Radar Overview (left dimension bars + dual-period native radar + 5 score pills) -> Three-Up YoY Operations Bar Deck -> Horizontal Stepped Horizon Section Divider (`02`) -> Three-Up Cost, Automation & Quality Multi-Chart (2 clustered bars + 1 trend line with clean period readout bar) -> Dual-Column Regional Ranking Table + Right Observation Rail -> Symmetric Left-Photo Stepped Facet Closer (`感谢审阅`).

【Architectural Facet Geometry Recipes】

All custom paths use straight absolute `M / L / Z` commands only (`viewBox: [960, 540]`, zero curved ribbons, zero `H`/`V`/`A`). Overlap white masks by `4px` beneath facet blades to eliminate hairline anti-alias gaps in both the native editor canvas and LibreOffice.

- **Cover Left White Stepped Mask** (over full-bleed `assets/verdigris-ledger-arch.jpg` `[0,0,960,540]`): `M 0 0 L 548 0 L 456 290 L 488 290 L 412 540 L 0 540 Z`, solid `#FFFFFF`.
- **Cover Deep Verdigris Stepped Blade** (gradient `#083A35` -> `#0D5C54` -> `#157A70`, `angle: 45`): `M 544 0 L 578 0 L 486 290 L 518 290 L 442 540 L 408 540 L 484 290 L 452 290 Z`.
- **Cover Bronze Hairline Accent** (upper & lower `#B7791F` slashes): upper `M 585 0 L 591 0 L 499 290 L 493 290 Z`; lower `M 525 290 L 531 290 L 455 540 L 449 540 Z`.
- **TOC Right Vertical Facet Strip**: photo full-bleed on right `[420, 0, 540, 540]` (pre-cropped square `1:1` or full-bleed `16:9` behind mask); white left mask `M 0 0 L 638 0 L 552 540 L 0 540 Z`; verdigris blade `M 634 0 L 656 0 L 570 540 L 548 540 Z`; bronze slash `M 663 0 L 668 0 L 582 540 L 577 540 Z`.
- **Horizontal Stepped Section Divider**: top photo `[0, 0, 960, 310]` (`16:9` cropped cleanly); white lower mask `M 0 282 L 588 282 L 642 228 L 960 228 L 960 540 L 0 540 Z`; verdigris stepped band `M 0 264 L 580 264 L 634 210 L 960 210 L 960 232 L 644 232 L 590 286 L 0 286 Z`; bronze hairline step `M 0 256 L 576 256 L 630 202 L 960 202 L 960 206 L 632 206 L 578 260 L 0 260 Z`.
- **Closer Symmetric Left-Photo Mask**: photo full-bleed behind right white mask `M 424 0 L 960 0 L 960 540 L 348 540 L 408 310 L 376 310 Z`; verdigris stepped blade `M 390 0 L 428 0 L 380 310 L 412 310 L 352 540 L 314 540 L 374 310 L 342 310 Z`; bronze slash upper `M 378 0 L 384 0 L 336 310 L 330 310 Z`.
- **Numbered Circle Marker**: `16x16` or `18x18` `ellipse`, `#FFFFFF` fill, `1.25px` `#0D5C54` border, centered bold `#0D5C54` numeral.
- **Diamond Marker**: `7x7` `diamond` shape filled `#0D5C54` (never raw Unicode geometric dingbat characters).
- **Hard rules**: never put `shadow` on text; never place body text over raw gradients without solid `#FFFFFF` canvas behind it; use distinct imported media copies per slide to prevent duplicate cover asset warnings; pre-crop images to match target box aspect ratio when placed beside masks.

【Chart & Table Language】

- Charts use native OOXML series: **prior period `#9AA6A4`**, **current period `#0D5C54`** (optional third series `#CBD4D2`, reference/target `#B7791F`). Gridlines `#D5DFDC`, data labels `10px` clean without collisions. Place radar legends at bottom; pair compact line charts with a neat 5-period value strip underneath if endpoint labels risk touching the border.
- Native tables use `#0D5C54` solid header row with `#FFFFFF` bold text, crisp `#FFFFFF` / `#F4F7F6` zebra rows, `#D5DFDC` borders, semantic `#15803D` / `#B91C1C` variance cells, right-aligned numerals.

【Texture & Imagery】

- `assets/verdigris-ledger-arch.jpg` (16:9 original zero-text minimalist limestone & verdigris-glass architectural facade; used behind native stepped diagonal masks on Cover, TOC, Divider, and Closer only).

【Prohibited Slop】

- ZERO curved Bezier ribbons, ZERO fluorescent yellow highlighters, ZERO default Office blue boxes, ZERO sub-10px cramped text, ZERO overlapping chart labels, ZERO text shadows, ZERO third-party logos, ZERO synthetic canvas disclaimer banners.
