# Mochi Bento Workshop — Design System (`academic/mochi-bento-workshop`)

- **Theme ID**: `academic/mochi-bento-workshop`
- **Display Name**: 麻薯便当工作坊 / Mochi Bento Workshop
- **Category**: `academic` (course handbooks, camp and workshop recruitment, community clubs, parent briefings, reading groups, consumer-app onboarding)

## PART A · Category Craft & Soft Bento Ethos

Tactile pastel bento design system for **DSH SlideStudio**. Every slide is a tray of soft rounded cells on milk cream, like clay tiles pressed into a lunchbox. It is the deliberate opposite of a ruled report page.

### Core Product Non-Negotiables

1. **Everything Lives in a Rounded Cell**: Content sits inside `roundRect` cells with one constant `28px` corner radius. ZERO hairline rules, ZERO top or bottom rails, ZERO square corners, ZERO monospace stamps. Metadata goes in stadium pills.
2. **Pastel Is Surface, Saturated Is Punctuation**: Large areas are pastel tints. Saturated hues appear only as pills, stickers, chart series and giant numerals. Standard slides stay within 3 pastel families and 2 saturated hues; sequential rhythm layouts (four-column theme grid or six-capsule timeline) may cycle cleanly across the six declared mochi pastels.
3. **One Idea per Cell, One Hero Cell per Slide**: Each slide has exactly one hero cell of at least 2 columns by 2 rows and at most 6 cells in total. Never 12 equal tiles.
4. **100% Native Editable PPTX**: Cells, pills, stickers, clipped photos, charts and tables export natively with `nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`.
5. **Zero AI/UI Slop**: ZERO `ILLUSTRATIVE` / `MOCK` / `仅供演示` / `示例数据` banners on canvas (record `basis: "mock"` only in `write_page` `provenance`); ZERO emoji; ZERO hollow slogans (`赋能`/`闭环`/`抓手`/`寓教于乐`).

---

## PART B · Visual Law & Execution Spec

【Color Palette】

- `#FFFAF2` — Milk Cream (slide canvas, light text on dark cells, `lt1`)
- `#F1EADF` — Oat Cell (neutral cell for charts and tables, `lt2`)
- `#E7DCCB` — Oat Edge (progress tracks, inactive pills, table row dividers)
- `#262338` — Blueberry Ink (all primary text, dark hero cell, dark divider canvas, shadow colour, `dk1`)
- `#3A3550` — Plum Slab (secondary text on pastel cells, raised cell on dark canvas, `dk2`)
- `#6B6680` — Soft Plum Grey (captions on Milk Cream and Oat Cell only)
- `#F2643D` — Persimmon Pop (`accent1` — primary pill, focal chart series; carries Blueberry Ink text)
- `#4C5BE0` — Blueberry Jam (`accent2` — call-to-action cell, line series; carries Milk Cream text)
- `#2FA37A` — Matcha Leaf (`accent3` — positive values, completed steps; carries Blueberry Ink text)
- `#F5B700` — Sunny Yolk (`accent4` — stickers, numerals on dark; never text on light)
- `#F36FA0` — Bubblegum (`accent5` — stickers, fifth chart series; carries Blueberry Ink text)
- `#7E55CC` — Grape Soda (`accent6` — sixth chart series, pills; carries Milk Cream text)
- `#C9431F` — Persimmon Deep (small accent text on Milk Cream, 4.7:1)
- `#FFE1D2` — Peach Mochi (pastel cell)
- `#DDE4FF` — Sky Mochi (pastel cell)
- `#D5F2E3` — Mint Mochi (pastel cell)
- `#FFEFB8` — Butter Mochi (pastel cell)
- `#FFDDEA` — Blossom Mochi (pastel cell)
- `#E9DFFB` — Lilac Mochi (pastel cell)

【Typography】
All bundled pure SIL OFL 1.1 faces in `SLIDE_FONTS` (subset-embedded into PPTX). This theme never uses `Barlow Condensed` or `Maple Mono`.

- **Cell Headlines, Cover & Divider (Playful Display Voice)**: `{ latin: "Space Grotesk", ea: "Smiley Sans" }` — Chinese Cover `48–58px`, Divider `40–48px`, Hero Cell Headline `32–40px`, Cell Headline `24–30px`, `lineHeight: 1.16–1.24`, `bold: true` pinned. `Smiley Sans` is already oblique; never add italic.
- **Giant Numerals**: `{ latin: "Space Grotesk", ea: "Noto Sans SC" }` — Hero numeral `72–88px` Bold, Cell numeral `48–60px` Bold, `lineHeight: 1.08–1.12`; pair with CJK units (`周`/`人`/`处`/`%`) at `40–45%` scale in `Noto Sans SC` 700 Bold.
- **Body, Cell Notes, Tables & Charts**: `{ latin: "Inter", ea: "Noto Sans SC" }` — Body `13–15px` Regular (`lineHeight: 1.55–1.68` Chinese / `1.4–1.48` English), Cell label `12–13px` Bold, Pill label `11–13px` Bold with `letterSpacing: 0.4`, Table headers `Noto Sans SC` 700 Bold.
- **Chinese Micro-Typography Rules**: 6–12 hanzi per display line with manual phrase breaks (zero single-hanzi orphans, zero trailing `。`); body lines 14–24 hanzi inside cells; single space between hanzi and Latin or digits (none before `%`); prefer `「」`; never `fontSize < 10`, never `lineHeight < 1.05`.
- **Contrast Rules**: Blueberry Ink text on every pastel cell and on Persimmon, Matcha, Sunny, Bubblegum; Milk Cream text on Blueberry Jam, Grape Soda, Blueberry Ink, Plum Slab. Soft Plum Grey only on Milk Cream and Oat Cell; on pastel cells use Plum Slab for secondary text.

【Layout Skeleton】

- **Canvas**: 16:9 (`960x540` px), Milk Cream, outer margin `40px`, gutter `16px`.
- **Bento Grid**: 4 columns at `x = 40 / 264 / 488 / 712`, each `208px` wide. 3 rows at `y = 40 / 196 / 352`, each `140px` tall. Spans: 2 columns `432`, 3 columns `656`, 4 columns `880`; 2 rows `296`, 3 rows `452`. A column of two equal cells over three rows uses `218px` each.
- **Cell Padding**: `24px` (`20px` in `208x140` cells). Text never touches the curved corner zone.
- **Footer**: page-number pill at `[872, 504, 48, 22]` in Oat Cell with `10px` text, and a `10px` Soft Plum Grey wordmark at `[40, 506, 300, 18]`. Nothing else below `y = 492`.
- **Stickers**: at most 2 per slide (`ellipse` or pebble), each overlapping a cell corner by 30–40%, never over text or chart marks.
- **8-Slide Pacing**: Bento Cover (photo cell + headline cell + 4 stat cells) -> Statement (3-column hero cell + dark tall cell) -> Four Tall Theme Cells -> Chart Bento (line chart cell + 2 stat cells) -> Blueberry Night Divider (dark canvas, arch photo) -> Six Vertical Capsules Timeline -> Table Cell + Doughnut Cell -> Closer (hero cell + squircle photo + step cells).

【Organic Geometry & Rounded Component Recipes】

All paths use absolute `M / L / C / Q / Z` only. Keep the `bounds` aspect ratio equal to the `viewBox` aspect ratio.

- **Constant 28px radius**: `adjustments = [round(2800000 / min(w, h))]`. Lookup: short side `140` -> `[20000]`; `208` or `218` -> `[13462]`; `296` -> `[9459]`. Small chips use a 14px radius: `[round(1400000 / min(w, h))]`.
- **Plush cell**: `{ elementType: "shape", shapeName: "roundRect", bounds: [40, 352, 208, 140], adjustments: [20000], fill: { type: "solid", color: "#D5F2E3" } }`. Cells are flat by default.
- **Elevated hero cell** (at most 1 per slide): add `shadow: { blur: 28, offsetX: 0, offsetY: 12, color: "#262338", opacity: 0.1 }`.
- **Stadium pill badge**: `{ elementType: "shape", shapeName: "roundRect", bounds: [64, 64, 132, 30], adjustments: [50000], fill: { type: "solid", color: "#262338" } }` with a separate text element on top. Pill height `26–40px`.
- **Glowing action pill**: Blueberry Jam pill plus `shadow: { blur: 24, offsetX: 0, offsetY: 10, color: "#4C5BE0", opacity: 0.3 }`.
- **Progress track**: Oat Edge pill `[x, y, 400, 12]` with `adjustments: [50000]`, then an accent pill of the filled width on top.
- **Vertical capsule cell**: `roundRect` with `adjustments: [50000]` on a tall cell such as `[40, 196, 134, 296]`; a `80x80` `ellipse` time medallion sits `20px` below the top.
- **Sticker circle**: `{ elementType: "shape", shapeName: "ellipse", bounds: [872, 16, 72, 72], fill: { type: "solid", color: "#F5B700" } }`.
- **Pebble sticker** (`viewBox: [200, 200]`): `M 100 8 C 152 8 190 44 190 92 C 190 146 160 192 112 192 C 56 192 12 162 12 108 C 12 52 46 8 100 8 Z`
- **Rounded photo, exact 28px radius** for a `432x296` cell (`viewBox: [432, 296]`), as `cropShape: { shapeName: "custom", geometry: { viewBox: [432, 296], path } }`: `M 28 0 L 404 0 C 419.46 0 432 12.54 432 28 L 432 268 C 432 283.46 419.46 296 404 296 L 28 296 C 12.54 296 0 283.46 0 268 L 0 28 C 0 12.54 12.54 0 28 0 Z`. For other sizes, the corner control offset is `0.4477 x 28 = 12.54`.
- **Squircle photo** (`viewBox: [200, 200]`): `M 100 0 C 170 0 200 30 200 100 C 200 170 170 200 100 200 C 30 200 0 170 0 100 C 0 30 30 0 100 0 Z`. Add `shadow: { blur: 28, offsetX: 0, offsetY: 12, color: "#262338", opacity: 0.12 }`.
- **Arch window photo** (`viewBox: [300, 400]`, divider slide only): `M 0 400 L 0 150 C 0 67.16 67.16 0 150 0 C 232.84 0 300 67.16 300 150 L 300 400 Z`
- **Folder-tab cell** (`viewBox: [420, 300]`, optional headline cell): `M 0 264 L 0 36 C 0 16.12 16.12 0 36 0 L 150 0 C 172 0 178 12 186 26 C 194 40 200 52 222 52 L 384 52 C 403.88 52 420 68.12 420 88 L 420 264 C 420 283.88 403.88 300 384 300 L 36 300 C 16.12 300 0 283.88 0 264 Z`
- **Scalloped awning band** (`viewBox: [960, 60]`): `M 0 60 L 0 32 Q 60 0 120 32 Q 180 0 240 32 Q 300 0 360 32 Q 420 0 480 32 Q 540 0 600 32 Q 660 0 720 32 Q 780 0 840 32 Q 900 0 960 32 L 960 60 Z`
- **Hard rules**: never put `shadow` on text; always set `shadow.color` to a palette hex; images use `fit: { mode: "fill" }` with an aspect-matched `crop`.

【Chart & Table Language】

- Charts sit inside an Oat Cell with `20px` inset, no chart title, legend off when one series. Line charts use Blueberry Jam with circular markers; bars use Persimmon Pop with one Blueberry Jam focal bar; doughnuts take series colours in the order Persimmon, Blueberry Jam, Matcha, Grape Soda, Bubblegum. Never Sunny Yolk on Butter Mochi.
- Tables sit inside an Oat Cell with `20px` inset: transparent cells, bold header row, crisp neutral gridlines, at most 5 rows. Never float a table directly on the canvas.

【Texture & Imagery】

- `assets/mochi-wetland-clay.jpg` (3:2 handcrafted clay and felt wetland diorama on a Sky Mochi backdrop; Slide 1 rounded photo cell, Slide 8 squircle with centre crop).
- `assets/mochi-field-kit.jpg` (1:1 top-down field-kit flat-lay on Butter Mochi paper; Slide 5 arch window).
- Photos are always clipped to a rounded cell, squircle or arch. Never a square-cornered photo.

【Prohibited Slop】

- ZERO hairline rules or rails, ZERO square-cornered cards or photos, ZERO twelve-equal-tile grids, ZERO more than 3 pastel families per slide, ZERO rainbow gradients, ZERO glossy 3D icons or emoji, ZERO text shadow, ZERO stickers over text or chart marks, ZERO `lineHeight < 1.05`.
