# SlideStudio Design System: Cobalt Product Launch (`promotion/cobalt-product-launch`)

## Art-Direction DNA (v1 — Linear / Stripe / Apple Web Keynote Launch Editorial)

- **Theme ID**: `promotion/cobalt-product-launch`
- **Display Name**: 克莱因蓝产品发布 / Cobalt Product Launch
- **Category**: `promotion` (SaaS Platform Launch, Developer Product Keynote, Series B/C Product Showcase, Design-Led Announcement)
- **Visual Ancestry**: Stripe Sessions, Linear flagship release pages, and Swiss international typographic posters. Crisp **Pure Gallery White (`#FFFFFF` / `#F3F6FC`)** colliding boldly with full-bleed **International Klein Cobalt (`#1741E8`)** and **Deep Carbon Navy (`#090E1A`)**, punctuated sharply by **Laser Coral (`#D93626` on light / `#FF5C4D` on dark)** and **Signal Mint (`#0B7A54` on light / `#34D399` on dark)**.
- **Unmistakable High-Voltage Launch Craft**:
  1. **Precision Release Header Bar**: Clean top hairline + left mono release badge (`K4 // 01 · LATENCY`) with a solid `6×6px` Cobalt/Coral register mark + right slide counter (`RELEASE 4.0 · 02/08`), inverting cleanly across White, Cobalt, and Deep Navy surfaces.
  2. **Dramatic 3-Surface Polarity Rhythm (White + Full-Bleed Cobalt + Deep Carbon Navy)**:
     - Slide 1 (`Cover`): Full-bleed **Deep Carbon Navy `#090E1A`** with right-bleed sculptural frosted-glass & cobalt-blue 3D architectural prism (`assets/cobalt-prism-hero.jpg`), giant `Space Grotesk` + `Barlow Condensed` `KESTREL 4.0` headline, vibrant `#1741E8` cobalt badge + `#FF5C4D` latency strip at bottom!
     - Slide 2 (`Why Now — The Latency Wall`): Pure Gallery White `#FFFFFF` with colossal `Barlow Condensed` `110px` `#1741E8` `18 ms` global p99 sync anchor + clean native line chart comparing `Kestrel 4.0` (`#1741E8`) vs `Legacy Cloud` (`#94A3B8`) across 5 regions with circular markers!
     - Slide 3 (`Benchmark Proof — POLARITY FLIP #1`): Full-bleed **Deep Carbon Navy `#090E1A`** asymmetric split — left cobalt-accented `#1741E8` monolith (`4.2×` peak throughput + crisp hairline multiplier rows) + right clean naked 2-series clustered column chart (`#4D8BFF` vs `#475569`, native `labels: true`, ZERO floating boxes over bars!).
     - Slide 4 (`Core Architecture`): Pure Gallery White `#FFFFFF` — left 32% full-bleed cropped `assets/cobalt-prism-hero.jpg` with `3px #1741E8` seam + right 3-stage crisp architectural flow (`Edge Sync` -> highlighted `#1741E8` `CRDT Delta Engine` -> `Zero-Copy Canvas`) + proportional `18 ms` latency budget bar!
     - Slide 5 (`Section 02 Divider — POLARITY FLIP #2`): **FULL-BLEED INTERNATIONAL KLEIN COBALT (`#1741E8`)** poster slide! Colossal `200px` stark white `Barlow Condensed` `02` + crisp `#FF5C4D` coral slash + `Space Grotesk` `46px` white `Enterprise Scale` + 3 clean agenda items — ZERO clutter, pure Swiss poster voltage!
     - Slide 6 (`Pricing & Tier Economics`): Pure Gallery White `#FFFFFF` — left elevated `#090E1A` Enterprise Hero Card (`$38 / seat`, `99.99% SLA`) + right clean hairline-ruled comparison table & linear SLA downtime bars (`Starter / Team / Enterprise / Dedicated`) with vertical `#D93626` SLA threshold marker!
     - Slide 7 (`Customer Adoption — POLARITY FLIP #3`): Pure Gallery White `#FFFFFF` + full-bleed-left **38% Cobalt Monolith (`#1741E8`)** with colossal white `Barlow Condensed` `3.4M` active workspaces + right horizontal native bar chart of adoption by vertical (`Fintech`, `AI Labs`, `E-Commerce`, `Media`, `Biotech` — bottom axis, zero clipping!).
     - Slide 8 (`Launch CTA & Developer Quickstart Closer`): Full-bleed **Deep Carbon Navy `#090E1A`** — left `Space Grotesk` `50px` white `Ship in 18 ms today.` + vibrant `#1741E8` solid CTA command plate (`$ npx create-kestrel-app`) + 3 crisp spec strips; right dark terminal console showing 3 non-duplicated steps (`kestrel login`, `kestrel deploy --edge`, `kestrel bench`) + 4-cell live telemetry footer!
  3. **Export Parity Hard Rules**:
     - NEVER set `lineHeight < 1.05` on ANY text element (`>= 1.1` display, `>= 1.2` captions, `>= 1.35` body).
     - NEVER overlay floating shapes/pills onto individual bars inside a native `<c:chart>`.
     - Pin explicit `bold` on every text element and table cell; verify ALL arithmetic reconciles 100%!

---

## PART A: Category Baseline Craft (`promotion`)

1. **Product Keynote Punch**: Giant `4x–10x` typographic scale jumps, unmistakable electric Cobalt brand ownership, generous whitespace (`35%+`), zero cluttered feature walls.
2. **Naked Native Charts & Crisp Vectors**: Auto-inherited `Inter` typography in tables and charts, circular line markers, bottom value axes on horizontal bars, zero rotated axis clutter.
3. **100% Native Editable PPTX**: `nativeCoverage: 1`, `degradations: []`, `skippedFonts: []`, verified in BOTH browser and LibreOffice real `.pptx` renders.

---

## PART B: Visual & Execution Specification

【Color Palette】

- Pure Gallery White (primary light canvas ground): `#FFFFFF`
- Cloud Surface (soft cool tint for light panels/headers): `#F3F6FC`
- Hairline Light (1px rule on white): `#DCE3F0`
- Deep Carbon Navy (primary dark canvas ground): `#090E1A`
- Navy Elevated (dark console & card surface): `#121A2B`
- Hairline Dark (1px rule on dark navy): `#23304A`
- Klein Cobalt (flagship brand blue for light accents & full-bleed Cobalt monolith): `#1741E8`
- Sky Cobalt Dark-Mode (luminous high-contrast blue on `#090E1A`; 5.9:1 AA contrast): `#4D8BFF`
- Cobalt Tint Light (subtle highlighted row tint on white): `#EBF0FF`
- Laser Coral Light-Mode (high-energy accent/threshold on white; >4.5:1 contrast): `#D93626`
- Laser Coral Dark-Mode (high-energy accent/threshold on navy; >5.5:1 contrast): `#FF5C4D`
- Signal Mint Light-Mode (verified positive metric on white): `#0B7A54`
- Signal Mint Dark-Mode (verified positive metric on navy): `#34D399`
- Ink Navy (primary display & body ink on white): `#0B1220`
- Slate Prose Light (secondary prose on white): `#475569`
- Muted Slate Light (footnotes & ticks on white): `#64748B`
- Stark White (primary display & body ink on dark navy / cobalt): `#F8FAFC`
- Cool Silver Inverse (secondary prose on dark navy / cobalt): `#CBD5E1`
- Muted Silver Inverse (footnotes & ticks on dark navy): `#8B9BB4`
- Baseline Slate (receded baseline series): `#64748B`

【Typography】
All bundled pure SIL OFL 1.1 bilingual faces in `SLIDE_FONTS` (auto subset-embedded as real Regular + Bold + Display EOT into PPTX):

- **Giant Launch Numerals & Stat Callouts**: `{ latin: "Barlow Condensed", ea: "Noto Sans SC Black" }` — Hero KPI `84–116px` Bold, Section Index `180–210px` Bold, Monolith Stat `92–108px` Bold (`lineHeight: 1.08–1.15`); pair giant numerals with CJK unit suffixes (`毫秒`/`个节点`/`倍`) at `40–50%` scale in `Noto Sans SC` Bold.
- **Keynote Headlines & Product Statements (High-Velocity Launch Voice)**: `{ latin: "Space Grotesk", ea: "Smiley Sans" }` — English Cover `56–68px` / Chinese Cover `46–56px`, Divider `36–46px`, Body Assertion Headline `24–28px`, `lineHeight: 1.16–1.24` (`Smiley Sans` is a condensed oblique display voice; keep headlines punchy at 6–14 hanzi per line, zero trailing `。`).
- **Body Prose, Labels & Tables**: `{ latin: "Inter", ea: "Noto Sans SC" }` — Subtitle `13–14.5px`, Body `13–14px` Regular (`lineHeight: 1.5–1.62` Chinese / `1.38–1.45` English), Table headers & feature tags `Noto Sans SC` 700 Bold; Table cells auto-inherit `Inter` + `Noto Sans SC`.
- **Release Chrome, Coordinates & CLI Console**: `{ latin: "Maple Mono", ea: "Noto Sans SC" }` — `10–12px`, `letterSpacing: 0.8–1.2`, `lineHeight >= 1.2`.
- **Chinese Bilingual Micro-Typography Rules**: Single space between hanzi and Latin/digits (none before `%` or full-width punctuation); prefer `「」` over shared `“”`/`——`; never set italic on CJK; keep launch headlines concise and technical (zero vague buzzwords like `全面赋能`/`生态闭环`).

【Texture & Imagery】

- `assets/cobalt-prism-hero.jpg` (16:9 studio-lit architectural frosted-glass & Klein-cobalt optical prism monolith emerging on the right half against a pure deep carbon navy `#090E1A` void on the left 45%; used on Slide 1 full-bleed and Slide 4 cropped vertical strip).

【Prohibited Slop】

- ZERO generic purple-pink AI gradients, ZERO cluttered 6-card SaaS grids, ZERO `lineHeight < 1.05`, ZERO floating pills overlaid on native chart bars, ZERO duplicated CLI commands.
