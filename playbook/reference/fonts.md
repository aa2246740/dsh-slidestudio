# Font system

## Selection principles

1. Language matching: when the user's query is in Chinese or a Chinese PPT deliverable is requested, specify paired `{ latin: "...", ea: "..." }` fonts so Latin numerals/headings and CJK copy render with matching optical weight; otherwise, specify a Latin font.
2. Offline reproducibility: every built-in family below is bundled locally in static WOFF2 under SIL OFL 1.1 and subset-embedded as TrueType (`fntdata`) into exported `.pptx` files by DSH SlideStudio's native exporter.
3. Weight discipline: OOXML embeds two weight slots per family (`regular` for `<= 500`, `bold` for `> 500`). Pin `bold: true` or `bold: false` explicitly so editor canvas and exported PPTX agree.
4. Name consistency: **make sure font names are exactly identical, including capitalization and spaces**, so both the editor and the exporter match the bundled font file.

## Bundled SIL OFL 1.1 font list

### Latin fonts

| Font name        | Weights            | Style and characteristics                                                              | Suitable scenarios                                            | Stylized font |
| ---------------- | ------------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------- |
| Inter            | 400, 600, 700      | Clean neo-grotesque with straight numerals, high x-height, balanced screen readability | Hardware keynotes, corporate reports, UI tables, body text    | No            |
| IBM Plex Sans    | 400, 700           | Crisp technical neo-grotesque with engineered curves and crisp tabular figures         | Consulting, enterprise PMO, financial analysis, manufacturing | No            |
| Space Grotesk    | 400, 500, 700      | Geometric grotesque with distinctive ink-trap terminals (note hooked numeral `1`)      | Software launches, developer decks, poster headlines          | Yes           |
| Barlow Condensed | 400, 700           | Compact grotesque condensed for monumental KPI numerals and index headers              | Hero metrics, editorial callouts, section numbers             | Yes           |
| Playfair Display | 400, 700           | High-contrast transitional serif for classical display authority                       | Equity research, luxury/editorial covers, annual monographs   | Yes           |
| Unna             | 400                | Neoclassical serif with pronounced vertical rhythm and calm print proportion           | Academic monographs, humanities, literary quotes              | Yes           |
| Maple Mono       | 400, 500, 600, 700 | Clean rounded monospace for coordinates, code, and structured timestamps               | Technical keynotes, folio rails, architecture tables          | Yes           |

### Chinese / CJK fonts

| Font name          | Weights            | Style and characteristics                                                           | Suitable scenarios                                             | Usage note                                  |
| ------------------ | ------------------ | ----------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------- |
| Noto Sans SC       | 400, 700           | Pan-CJK grotesque (Source Han Sans lineage), balanced density, broad glyph coverage | Primary Chinese body text, analytical headings, tables, charts | Prefer `400`/`700` pairing                  |
| Noto Sans SC Black | 400, 700 (Black)   | Ultra-heavy 900-weight display grotesque mapped as its own family slot              | High-impact poster headlines and brutalist covers only         | Avoid on delicate body copy                 |
| Noto Serif SC      | 400, 700           | Pan-CJK songti serif with refined stroke contrast and editorial cadence             | Research monographs, strategy titles, academic defenses        | Pairs cleanly with Playfair Display or Unna |
| LXGW WenKai Lite   | 400                | Gentle kai-fangsong hybrid with warm humanist rhythm (26,115 glyphs)                | Workshops, wellness/health decks, reading notes, quotes        | Regular weight only                         |
| Smiley Sans        | 400, 700 (Oblique) | Tall condensed oblique display grotesque with energetic modern slant                | Creative campaign titles and poster accents                    | Oblique display only; avoid small body text |

## Custom fonts (optional)

When an enterprise deployment or user explicitly requests a font outside the bundled SIL OFL 1.1 list, declare it via `customFonts` in the `.pptd` entry file (see `CustomFont` in [pptd.md](./pptd.md)) or supply the exact installed family name for closed-network environments. Follow the same exact-name rule including spaces and capitalization.
