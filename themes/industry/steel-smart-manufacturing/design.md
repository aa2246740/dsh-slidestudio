# Steel Smart Manufacturing — Design System (`industry/steel-smart-manufacturing`)

## PART A · Category Craft & Industrial Engineering Ethos

Precision industrial automation, robotics, and smart-factory operations design system for **DSH SlideStudio**. Built for lighthouse-factory reviews, production-line upgrades, OEE diagnostics, supply-chain engineering, and industrial hardware architecture briefings.

### Core Product Non-Negotiables

1. **Machined Steel Blueprint Precision**: Cool machined-aluminum light sheets (`#F2F5F9`) alternating with deep steel-navy engineering blueprints (`#0D1826`), anchored by precision steel blue (`#1D5FA8`), telemetry cyan (`#38BDF8`), and safety signal amber (`#D97706`) — zero soft consumer pastels, zero generic SaaS purple gradients.
2. **Engineering Rigor & Tactile Hierarchy**: Every slide pairs crisp industrial typography (`Space Grotesk` + `Noto Sans SC Black` headlines, `Barlow Condensed` OEE/takt-time numerals, `Maple Mono` line codes) with structured native data exhibits (grouped shop-floor OEE charts, cycle-time waterfalls, production cell spec tables, energy-cost combo curves).
3. **100% Native Editable PPTX**: All charts, tables, vector line schematics, and pure SIL OFL bilingual fonts export natively with `nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`.
4. **Zero AI/UI Slop**: ZERO `ILLUSTRATIVE` / `MOCK` / `仅供演示` / `示例数据` banners on canvas (`basis: "mock"` belongs strictly in `write_page` `provenance`); ZERO photo watermark boxes; ZERO emoji; ZERO hollow slogans (`赋能`/`闭环`/`抓手`).

---

## PART B · Visual Law & Execution Spec

【Color Palette】

- `#F2F5F9` — Machined Aluminum Surface (primary light sheet background, `lt1`)
- `#E5ECF4` — Cool Steel Wash (table headers, structured spec strips, `lt2`)
- `#0D1826` — Deep Steel Blueprint Navy (cover/divider/dark exhibit background, `dk1`)
- `#16263A` — Machined Slate Panel (elevated dark callout panels & dark table rows, `dk2`)
- `#111C2B` — Cast Iron Ink (primary text on light aluminum surfaces)
- `#52647A` — Industrial Grey-Blue (muted metadata, axis captions, footnotes)
- `#CBD5E1` — Blueprint Hairline Grid (`1px` light-ground table & chart gridlines)
- `#1D5FA8` — Precision Steel Blue (`accent1` — primary engineering series, structural bars, key spec highlight)
- `#38BDF8` — Telemetry Sensor Cyan (`accent2` — dark-ground primary series & high-contrast accent)
- `#D97706` — Safety Signal Amber (`accent3` — bottleneck highlight, changeover warning, thermal alert)
- `#F59E0B` — Bright Safety Amber (`accent4` — dark-ground signal highlight)
- `#15803D` — Operational Yield Green (`accent5` — pass-rate / OEE gain / positive delta on light ground)
- `#34D399` — Bright Operational Emerald (`accent6` — dark-ground yield & completion delta)
- `#FFFFFF` — Pure White Ink (high-contrast display & body text on `#0D1826` / `#16263A`)

【Typography】
All bundled pure SIL OFL 1.1 bilingual faces in `SLIDE_FONTS` (auto subset-embedded as real Regular + Bold + Black EOT into PPTX):

- **Industrial Display Headlines & Engineering Assertions**: `{ latin: "Space Grotesk", ea: "Noto Sans SC Black" }` — Chinese Cover `46–56px` / English Cover `56–66px`, Divider `38–44px`, Body Assertion Title `22–26px`, `lineHeight: 1.14–1.22` (tight architectural discipline, slight `-0.5` tracking on `>= 44px` Chinese poster display).
- **Giant OEE, Takt-Time & Tolerance Numerals**: `{ latin: "Barlow Condensed", ea: "Noto Sans SC Black" }` — Hero KPI `72–96px` Bold, Section Index `160–190px` Bold (`lineHeight: 1.05–1.1`); pair figures with CJK engineering units (`秒`/`分钟`/`台`/`%`) at `40–50%` scale in `Noto Sans SC` 700 Bold.
- **Technical Specs, Shop-Floor Tables & Charts**: `{ latin: "IBM Plex Sans", ea: "Noto Sans SC" }` — Subtitle `13–14px`, Body `13–14px` Regular (`lineHeight: 1.5–1.62` Chinese / `1.38–1.45` English), Table headers `Noto Sans SC` 700 Bold, Table/chart cells auto-inherit `IBM Plex Sans` + `Noto Sans SC`.
- **Line Codes, ISO Standards, Tolerances & Coordinates**: `{ latin: "Maple Mono", ea: "Noto Sans SC" }` — `10–11px`, `letterSpacing: 0.8–1.4`, `lineHeight >= 1.2`.
- **Chinese Bilingual Micro-Typography Rules**: 6–14 hanzi per display headline line with manual phrase breaks (zero single-hanzi orphans, zero trailing `。`); body lines 18–28 hanzi; single space between hanzi and metric units/numbers (none before `%` or full-width punctuation); prefer `「」` over shared `“”`/`——`; avoid Unicode symbols missing from compact Latin subsets (`≤`/`≥`/`Δ`/`→`) in Latin runs—write crisp Chinese (`低于`/`至`/`缩减`) so LibreOffice `pdffonts` stays at 0 fallbacks; never synthetic italic.

【Layout Skeleton】

- **Canvas**: 16:9 (`960x540` px), outer margin `48px` left/right, top engineering rail `y = 20–42` (`LINE-A04 // 华东灯塔工厂`), top rule `y = 46`, bottom telemetry/source rail `y = 504–524`.
- **Alternating Pacing**: Deep Steel Navy Cover (`#0D1826`, full-bleed robotic line hero photo on right/scrim) -> Aluminum OEE & Productivity KPIs (`#F2F5F9`) -> Aluminum Shop-Floor Clustered Column Chart (`#F2F5F9`) -> Deep Steel Section Divider (`#0D1826`, precision CNC macro detail photo) -> Aluminum Five-Cell Production Spec Table (`#F2F5F9`, dark `#0D1826` summary row) -> Aluminum Changeover Time Waterfall/Bridge (`#F2F5F9`, `colors: ["#15803D", "#1D5FA8", "#D97706"]`) -> Deep Steel Energy & Unit-Cost Combo Chart (`#0D1826`) -> Deep Steel Commissioning & Rollout Closer (`#0D1826`).
- **Blueprint Geometry**: Sharp `0–2px` corners, crisp `1px` `#CBD5E1` / `#263B54` dividers, `3px` `#1D5FA8` or `#D97706` structural accent bars.
