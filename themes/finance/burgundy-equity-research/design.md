# Burgundy Equity Research — Design System (`finance/burgundy-equity-research`)

## PART A · Category Craft & Institutional Research Ethos

Institutional sell-side equity research and valuation monograph design system for **DSH SlideStudio**. Built for initiation-of-coverage decks, sector deep dives, earnings previews, valuation bridges, and investment committee briefings.

### Core Product Non-Negotiables

1. **Editorial Financial Print Restraint**: Warm financial newsprint cream (`#FAF6F0`) for analytical reading comfort paired with deep oxblood-burgundy (`#231116` / `#7C1D2E`) for structural authority — never generic SaaS blue (`#2563EB`), never neon fintech gradients, never cluttered boxed cards.
2. **Evidence-First Analytical Density**: Every body slide opens with a direct investment conclusion headline (never generic labels like "公司简介" or "市场分析"), backed by a single primary quantitative exhibit (native chart, waterfall valuation bridge, or three-statement ledger table) and crisp right/bottom analyst commentary.
3. **100% Native Editable PPTX**: All charts (combo bar+line, waterfall bridge with explicit `colors`, peer scatter/column), three-statement tables, rules, and pure SIL OFL bilingual fonts (`Playfair Display`, `Noto Serif SC`, `Barlow Condensed`, `IBM Plex Sans`, `Noto Sans SC`, `Maple Mono`) export natively with `nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`.
4. **Zero AI/UI Slop**: ZERO `ILLUSTRATIVE` / `MOCK` / `仅供演示` / `示例数据` banners or disclaimers on slide canvas (record `basis: "mock"` only in `write_page` `provenance`); ZERO photo overlay badges; ZERO emoji; ZERO hollow buzzwords (`赋能`/`闭环`/`抓手`).

---

## PART B · Visual Law & Execution Spec

【Color Palette】

- `#FAF6F0` — Primary Research Newsprint Cream (light slide background, `lt1`)
- `#F0E9DF` — Secondary Warm Parchment Surface (table headers, analyst verdict callout band, `lt2`)
- `#1A1416` — Primary Claret-Black Charcoal Ink (headlines, high-contrast body text, `dk1`)
- `#231116` — Deep Oxblood Velvet (cover/divider dark ground, dark table total row, `dk2`)
- `#5C5155` — Muted Slate Plum (secondary labels, captions, footnotes)
- `#D8CEC4` — Editorial Hairline Rule (1px table rules, section dividers, subtle gridlines)
- `#7C1D2E` — Signature Claret Burgundy (`accent1` — rating accent, focal chart series, spine rule, downside/cost bridge)
- `#B84A5E` — Burnished Rose Burgundy (`accent2` — secondary highlight on dark oxblood grounds)
- `#1E6B52` — Institutional Botanical Green (`accent3` — positive EPS growth, upside delta, positive waterfall step)
- `#34A37E` — Bright Emerald Signal (`accent4` — dark-ground positive KPI callout)
- `#4A5D73` — Peer Benchmark Slate (`accent5` — peer comparison / waterfall total bar / neutral baseline)
- `#9A7B4F` — Muted Warm Bronze (`accent6` — secondary benchmark line / subtle metadata badge)
- `#FFFFFF` — Crisp White Ink (headlines and primary metrics on `#231116` dark oxblood panels)

【Typography】
All bundled pure SIL OFL 1.1 bilingual faces in `SLIDE_FONTS` (auto subset-embedded as real Regular + Bold EOT into PPTX):

- **Research Masthead, Cover, Divider & Verdict Callouts (WORDS ONLY — NO DIGITS)**: `{ latin: "Playfair Display", ea: "Noto Serif SC" }` — Chinese Cover `46–56px` / English Cover `56–66px` Bold, Divider `36–44px` Bold, Closer `32–38px` Bold (`lineHeight: 1.16–1.24`). Use `Noto Serif SC` 400 Regular (`15–18px`, `lineHeight: 1.6`, light `#FAF6F0` / `#F0E9DF` surfaces only) for core analyst verdict callouts; never render `Noto Serif SC` Regular below `24px` on dark `#231116`. Never place financial digits inside `Playfair Display`.
- **Giant Target Prices, Valuation Multiples & Section Indices**: `{ latin: "Barlow Condensed", ea: "Noto Sans SC Black" }` — Hero Target Price / Rating KPI `64–88px` Bold, Section Index `150–170px` Bold (`lineHeight: 1.05–1.1`); pair figures with CJK units (`亿`/`倍`/`元`) at `40–50%` scale in `Noto Sans SC` 700 Bold.
- **Body Assertion Headlines, Prose, Three-Statement Tables & Charts**: `{ latin: "IBM Plex Sans", ea: "Noto Sans SC" }` — Body Assertion Headlines `22–26px` Bold, Body `13–14px` Regular (`lineHeight: 1.5–1.62` Chinese / `1.38–1.45` English), Table headers `Noto Sans SC` 700 Bold, Table/chart cells auto-inherit `IBM Plex Sans` + `Noto Sans SC`.
- **Tickers, Rating Stamps, Filing Codes & Axis Units**: `{ latin: "Maple Mono", ea: "Noto Sans SC" }` — `10–11px`, `letterSpacing: 0.8–1.4`, `lineHeight >= 1.2`.
- **Chinese Bilingual Micro-Typography Rules**: 6–14 hanzi per display headline line with manual phrase breaks (zero single-hanzi orphans, zero trailing `。`); body lines 18–28 hanzi; single space between hanzi and tickers/digits (none before `%` or full-width punctuation); prefer `「」` over shared `“”`/`——`; never use symbols absent from compact Latin subsets (`≤`/`≥`/`Δ`/`→`) in Latin runs—write authentic Chinese (`低于`/`超过`/`至`) so LibreOffice `pdffonts` keeps 0 fallbacks; never synthetic italic.

【Layout Skeleton】

- **Canvas**: 16:9 (`960x540` px), outer margin `48px` left/right, top masthead rail `y = 22–44`, top rule `y = 48`, bottom citation/disclosure rail `y = 504–524`.
- **Alternating Pacing**: Dark Oxblood Cover (`#231116`, asymmetric split with architectural photo) -> Cream Thesis & Rating Strip (`#FAF6F0`) -> Cream Combo Financial Chart (`#FAF6F0`) -> Dark Oxblood Section Divider (`#231116`) -> Cream Three-Statement Ledger Table (`#FAF6F0`, dark `#231116` total row) -> Cream Native Waterfall Earnings Bridge (`#FAF6F0`, `colors: ["#1E6B52", "#7C1D2E", "#4A5D73"]`) -> Cream Peer Valuation Matrix (`#FAF6F0`) -> Dark Oxblood Catalysts, Risks & Closer (`#231116`).
- **Editorial Hairlines**: Use crisp `1px` `#D8CEC4` rules and `3px` `#7C1D2E` burgundy left accent bars rather than rounded SaaS cards or drop shadows.
