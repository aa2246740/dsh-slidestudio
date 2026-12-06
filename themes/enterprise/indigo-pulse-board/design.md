# Indigo Pulse Board — Design System (`enterprise/indigo-pulse-board`)

- **Theme ID**: `enterprise/indigo-pulse-board`
- **Display Name**: 靛脉看板 / Indigo Pulse Board
- **Category**: `enterprise` (quarterly/monthly initiative progress boards, R&D & engineering PMO updates, platform architecture briefings, workflow automation reviews, milestone & risk ledgers)

## PART A · Category Craft & Executive Progress Board Ethos

Structured bilingual enterprise initiative-tracking and digital-engineering briefing system for **DSH SlideStudio**. Built around crisp pure-white analytical precision, deep royal indigo (`#3730A3`) and cool silver-slate (`#94A3B8`) hierarchy, **modular offset architectural frame covers**, **two-column split progress boards** (left 2×2 or 2+1 grouped rounded module cards with overhanging top header tabs + right dedicated progress-tracking rail with chevron banner and horizontal capsule progress bar), **clean native vector layered system architecture diagrams**, **before-and-after workflow automation comparisons**, and **three-state governance milestone ledgers**.

### Core Product Non-Negotiables

1. **Modular Grid-Frame Structural Spreads**: Cover and closing slide pair pure white editorial typography (anchored by a crisp vertical `#3730A3` structural rail) with contemporary cool-aluminum R&D campus photography nestled inside an offset stepped indigo modular backing frame (`#1E1B4B` / `#3730A3` + `#0284C7` datum accent)—zero diagonal ribbons, zero Bezier slashes.
2. **Split Progress Board Signature**: Topic progress slides pair a `64%` left workspace (`2×2` or `2+1` rounded grouped module cards, `roundRect` with dashed `#3730A3` for active tracks or solid `#CBD5E1` for steady tracks, each crowned by an overhanging top header tab) with a `32%` right **「工作进度」** tracking rail containing a chevron `homePlate` banner, horizontal capsule progress bar (`#DDE2FA` track + `#3730A3` fill + elevated `%` badge), and four evenly divided sub-track rows with `#EEF0FB` summary pills.
3. **Native Diagrams Over Screenshot Collages**: Platform, cloud, and AI progress slides use clean layered vector architecture bands, native rounded nodes, crisp straight `line` connectors (`M x1 y1 L x2 y2` with explicit `>= 12px` viewBox span on vertical connectors), and a compact bottom live-metrics strip—never blurry pasted screenshots.
4. **100% Native Editable PPTX**: Rounded cards, dashed borders, chevron/pill headers, capsule progress bars, native charts, layered vector architecture blocks, connector lines, and bundled pure SIL OFL 1.1 bilingual fonts export natively with `nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`.
5. **Zero AI/UI Slop**: ZERO pasted screenshots, ZERO fluorescent yellow highlighters, ZERO text shadows, ZERO mock/illustrative disclaimer banners on canvas (`basis: "mock"` belongs strictly in `write_page` `provenance`), ZERO emoji, ZERO third-party logos.

---

## PART B · Visual Law & Execution Spec

【Color Palette】

- `#FFFFFF` — Pure Paper White (primary canvas, card interior, white text on indigo/dark headers, `lt1`)
- `#F5F6FA` — Cool Cloud Surface (architecture layer backing, manual-flow column, subtle zebra row, `lt2`)
- `#D8DCE8` — Crisp Structural Rule (solid card border, horizontal dividers, chart gridlines)
- `#CBD5E1` — Secondary Cool Silver (steady card border, muted horizontal separators)
- `#181A2A` — Midnight Slate Ink (headlines, card titles, primary body text, `dk1`)
- `#3F455D` — Graphite Secondary Ink (bullet descriptions, architecture notes, `dk2`)
- `#646B84` — Muted Metadata Slate (footnotes, phase dates, page numbers)
- `#3730A3` — Signature Royal Indigo (`accent1` — active header tabs, chevron progress banner, filled progress bars, current-period chart bars, focal architecture nodes)
- `#1E1B4B` — Deep Midnight Indigo (`accent2` — cover offset modular backing block, high-contrast takeaway ink, deep gradient stop)
- `#94A3B8` — Neutral Pewter Baseline (`accent3` — supporting inactive tab with `#181A2A` ink, prior-period bar series)
- `#4F46E5` — Bright Indigo Edge (`accent4` — upper gradient stop on chevron banner & capsule accent)
- `#0284C7` — Technical Cyan Blue (`accent5` — hero KPI counts, secondary target highlights, cover datum block)
- `#15803D` — On-Track Emerald (`accent6` — completed/normal governance status border & ink on white/mint badge)
- `#B45309` — Pilot Amber (pilot/in-review governance status indicator on `#FEF3C7` soft wash)
- `#BE123C` — Attention Rose (at-risk governance status indicator on `#FFE4E6` soft wash)
- `#EEF0FB` — Lavender Mist Wash (right-column sub-track pills, automated-flow column wash, topic callouts)
- `#DDE2FA` — Progress Track Periwinkle (unfilled capsule progress track, soft indigo borders)
- `#E8F5EE` — Soft Mint Wash (normal status summary box tint)
- `#FEF3C7` — Soft Amber Wash (pilot status summary box tint)
- `#FFE4E6` — Soft Rose Wash (attention status summary box tint)

【Typography】
All bundled pure SIL OFL 1.1 faces in `SLIDE_FONTS` (subset-embedded as real TrueType outlines into PPTX). Never depends on proprietary OS fonts.

- **Cover, Divider & Section Headlines**: `{ latin: "Space Grotesk", ea: "Noto Sans SC Black" }` — Cover `38–46px` Bold, Closer `32–38px` Bold (`lineHeight: 1.16–1.24`).
- **Slide Header, Module Tabs & Progress Labels**: `{ latin: "Inter", ea: "Noto Sans SC" }` — Top bar title `19–22px` Bold (`#181A2A`), Active overhang tab `11.5–12.5px` Bold `#FFFFFF` on `#3730A3`, Supporting inactive tab `11.5–12.5px` Bold `#181A2A` on `#94A3B8` (WCAG `>= 4.5:1`), Takeaway line `12.5–13.5px` Bold `#1E1B4B`, Body bullets `10.5–11.5px` Regular `#3F455D` (`lineHeight: 1.48–1.56`), Sub-track pill `10–11px` Bold `#1E1B4B` on `#EEF0FB`.
- **KPI Numerals & Completion Percentages**: `{ latin: "Space Grotesk", ea: "Noto Sans SC" }` — Big KPI `32–44px` Bold (`#0284C7` or `#3730A3`), Mini KPI `22–28px` Bold, Progress `%` badge `11–12px` Bold (`#1E1B4B`), Footnotes `10px` (`#646B84`).
- **Chinese Micro-Typography Rules**: Never `fontSize < 10`; keep 1–2 concise lines per bullet inside right progress rail; single space between hanzi and Latin/digits (none before `%`); avoid symbols absent from compact Latin subsets (use native arrow connectors, native diamond shapes, and Chinese words `至`/`低于`/`超过`); never synthetic italic.

【Layout Skeleton】

- **Canvas**: 16:9 (`960x540` px), pure `#FFFFFF`, outer margin `32–36px` left/right.
- **Top Header Rail**: `y = 14..44` — solid `#3730A3` rounded category pill (`专题进展` / `研发看板`) + crisp `#181A2A` bold title on left, quiet running label on right, `1.5px` `#3730A3` full-width rule at `y = 48` with a `60px` `#0284C7` right cap.
- **Takeaway Strip**: `y = 58..86` — solid `#3730A3` rounded module pill (`[36, 58, 94, 26]`, `adj: 24000`) + native `7x7` `#3730A3` diamond shape + single-line bold executive conclusion spanning `x = 144..924`.
- **Signature Split Progress Board (`y = 102..494`)**:
  - **Left Workspace (`x = 36..614`, width `578px`)**: `2×2` or `2+1` grid of rounded module cards (`roundRect`, `adj: 8500–12000`, `1.25px` dashed `#3730A3` for active tracks, solid `#CBD5E1` for steady tracks), each crowned by an overlapping centered rectangular/rounded header tab (`height: 26px`, protruding `13px` above the card's top border).
  - **Right Progress Tracker (`x = 634..924`, width `290px`, height `388px`)**: Rounded dashed `#3730A3` container (`adj: 5500`), top row holding indigo `homePlate` chevron badge (`工作进度`, `[642, 110, 92, 26]`) + capsule progress bar (`#DDE2FA` track + `#3730A3` fill + elevated white `%` callout pill), below which 4 evenly spaced rows separated by dashed `#CBD5E1` horizontal lines (`#EEF0FB` left tag pill + concise action bullets on right).
- **8-Slide Pacing**: Modular Grid-Frame Cover (left white typographic rail + right offset indigo-framed campus photo) -> Portfolio KPI & Progress Summary (4 top KPI cards + horizontal track-completion bar chart + cumulative delivery line chart) -> Split Progress Board A (`2×2` platform & ecosystem cards + right `工作进度` rail) -> Four-Tier Native Vector R&D Platform Architecture Diagram (bottom live-metrics bar) -> Before vs. After Release Automation Workflow Comparison (manual lane -> automation hub -> automated lane + bottom 3 impact KPIs) -> Split Progress Board B (`2+1` industry delivery cards + right `工作进度` rail) -> Milestone, Ownership & Risk Governance Table (bottom 3-state summary strip) -> Next-Quarter Top 3 Priorities & Modular Photo Closer.

【Modular Geometry & Component Recipes】

- **Cover Offset Modular Frame** (ZERO ribbons): Background vertical `#F5F6FA` grid wash on right half `[516, 0, 444, 540]`; deep midnight offset frame `{ shapeName: "roundRect", bounds: [560, 62, 356, 424], adjustments: [3933], fill: { type: "solid", color: "#1E1B4B" } }`; subtle `#0284C7` datum accent block `[536, 442, 56, 56]` `roundRect` (`adj: 17857`); pre-cropped vertical-ratio `assets/indigo-pulse-campus.jpg` `[542, 44, 356, 424]` cleanly bordered (`1.5px #FFFFFF`); left vertical `#3730A3` structural accent bar `[36, 68, 5, 404]`.
- **Overhanging Module Card**: Outer card `roundRect` `adjustments: [8500]`, `#FFFFFF` fill, `1.25px` dashed `#3730A3` border (or solid `#CBD5E1` for steady track), paired with centered top tab `rect` or `roundRect` (`height: 26px`) overlapping the card top border by `13px`. Active tab fill `#3730A3` with `#FFFFFF` bold text; inactive/supporting tab fill `#94A3B8` with `#181A2A` bold text (guaranteed `>= 4.5:1` contrast).
- **Progress Chevron Banner**: `homePlate` `[642, 110, 92, 26]`, linear gradient `angle: 0` `#3730A3` -> `#4F46E5`, centered `#FFFFFF` bold `工作进度`.
- **Overall Capsule Progress Bar**: Track `roundRect` `[742, 117, 170, 12]` `adj: 50000` fill `#DDE2FA`; fill `roundRect` `[742, 117, W, 12]` `adj: 50000` fill `#3730A3`; white readout badge `roundRect` `adj: 24000` fill `#FFFFFF` border `#D8DCE8` shadow `{ blur: 6, offsetX: 0, offsetY: 2, color: "#181A2A", opacity: 0.12 }` with bold `#1E1B4B` percentage.
- **Sub-Track Lavender Pill**: `roundRect` `adjustments: [22000]`, `[648, y, 76, 36]`, fill `#EEF0FB`, two crisp centered lines (`子项名` in `#3730A3` Bold + `%` in `#1E1B4B` Bold).
- **Status Governance Pill (WCAG `>= 4.5:1`)**: Normal = `#FFFFFF` fill + `1px #15803D` border + `#15803D` bold text (`正常`); Pilot = `#FEF3C7` fill + `1px #B45309` border + `#B45309` bold text (`试点中`); Attention = `#FFE4E6` fill + `1px #BE123C` border + `#BE123C` bold text (`需关注`).
- **Vertical Arrow Connectors**: Always author vertical `line` connectors with explicit `M x1 y1 L x2 y2` paths and `>= 12px` viewBox width so Web SVG arrowheads orient vertically in parity with LibreOffice.
- **Hard rules**: never put `shadow` on text; never place body text over raw gradients without solid backing; pre-crop cover/closer photos to exact target frame aspect ratio before `import_material`, using distinct copies per slide.

【Chart & Table Language】

- Mini native charts inside `2×2` / `2+1` module cards use compact margins, no redundant chart title (the overhanging card header tab names the chart), `#94A3B8` baseline vs `#3730A3` current period (optional `#0284C7` third accent), clean `10px` labels.
- Milestone & risk governance tables use `#3730A3` header (`#FFFFFF` bold text), crisp zebra `#FFFFFF` / `#F5F6FA`, `#D8DCE8` rules, high-contrast status pills (`正常` / `试点中` / `需关注`).

【Texture & Imagery】

- `assets/indigo-pulse-campus.jpg` (16:9 original zero-text cool white-aluminum & slate-indigo glass R&D headquarters facade; Cover & Closer modular frames only so all analytical progress boards remain pure white).

【Prohibited Slop】

- ZERO diagonal or curved red ribbons, ZERO pasted blurry screenshots, ZERO fluorescent yellow highlights, ZERO default blue draft stickers, ZERO third-party logos, ZERO text shadows, ZERO synthetic canvas disclaimer banners.
