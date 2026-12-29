# CASEFILE Visual Identity

**Positioning:** Independent open-source investigations.
**Design idea:** A modern records room with a live digital evidence trace - precise, restrained, legible, and honest about uncertainty.

CASEFILE uses two deliberate surfaces that share one evidence language:
- **Archival Paper** - public archive, reports, methodology, print/review. Light, editorial, forensic.
- **Matrix Digital Space / Obsidian Record** - live workbench, caseboard, intelligence, review. Dark, phosphor, operational.

## Identity principles

1. Evidence before spectacle.
2. Editorial clarity over decorative complexity.
3. Every visual carries provenance or a clear explanatory purpose.
4. Distinguish fact, allegation, analysis, and unknowns at a glance.
5. Design for screen, print, accessibility, and archival preservation.
6. Motion communicates state (live, changed, linked, risky); never decoration-only.

## Logo

The primary mark is a typographic wordmark paired with a compact file-tab / index motif. Use `assets/casefile-mark.svg` and `assets/casefile-wordmark.svg` as canonical vector masters. Do not redraw, skew, add effects, or place the mark on low-contrast backgrounds.

Clear space: at least the height of the "C" around the mark.
Minimum wordmark width: 150 px digital / 35 mm print.
Use the mark alone only where the CASEFILE name is already visible.

## Brand palette

### Archival Paper (public/light)

| Token | Hex | Role | Usage |
| --- | --- | --- | --- |
| Paper | `#F8F7F4` | Base canvas | Page background |
| Paper Raised | `#FFFFFF` | Raised surface | Cards, tables, panels |
| Paper Muted | `#EEECE6` | Quiet surface | Callouts, secondary blocks |
| Ink | `#111111` | Primary text | Headlines, body |
| Ink Muted | `#555650` | Secondary text | Metadata, captions |
| Rule | `#D8D6CF` | Divider | Borders, table rules |
| Rule Strong | `#AAA79E` | Strong divider | Active borders, emphasis |
| Accent Teal | `#315C55` | Brand accent | Links, focus, documented evidence |
| Signal Red | `#A13D32` | Risk signal | Disputed, warnings, critical |

### Matrix Digital Space (workbench/dark)

| Token | Hex | Role | Usage |
| --- | --- | --- | --- |
| Void | `#040705` | Base canvas | App/page background |
| Obsidian | `#08110B` | Deep surface | Header/footer/side panels |
| Panel | `#0D1B12` | Surface | Cards, inputs, modules |
| Raised | `#13281C` | Raised surface | Hover, active, elevated |
| Grid Line | `#1E3D2B` | Divider | Borders, grid, separators |
| Grid Strong | `#33704D` | Strong divider | Focus-adjacent structure, active |
| Matrix Ink | `#E8FFF1` | Primary text | Headlines, primary values |
| Matrix Muted | `#94C4A6` | Secondary text | Metadata, body support |
| Phosphor | `#2DFF95` | Primary signal | Primary actions, verified/live, key data |
| Trace Cyan | `#4DE8D6` | Secondary signal | Links, documented, data trace |
| Caution Amber | `#F6C453` | Caution | Reported/alleged/pending review |
| Threat Coral | `#FF7B6B` | Danger | Disputed, breach, critical risk |
| Inference Violet | `#B7A6FF` | Analytical | Inference/analyst notes (never fact) |

### Evidence/status semantics (never color-only)

| Status | Color token | Label | Meaning |
| --- | --- | --- | --- |
| Verified | Phosphor / Verified Green | `VERIFIED` | Independently corroborated / directly established |
| Documented | Trace Cyan / Accent Teal | `DOCUMENTED` | Supported by an identifiable primary record |
| Reported | Caution Amber | `REPORTED` | Attributed to a named source; not independently confirmed |
| Alleged | Caution Amber | `ALLEGED` | Claim not established as fact |
| Disputed | Threat Coral / Signal Red | `DISPUTED` | Credible material conflict |
| Unverified | Muted | `UNVERIFIED` | Not independently substantiated |
| Unknown | Muted | `UNKNOWN` | Evidence does not resolve the question |
| Inference | Inference Violet | `INFERENCE` | Analytical conclusion; reasoning shown |

Color is never the sole carrier of meaning. Always pair status colors with text labels/icons. Check contrast for each real foreground/background pairing.

## Typography

- **Display / headings:** Newsreader (serif) for archival/editorial headlines; Inter (sans) for dense workbench UI.
- **Body/UI:** Inter, 14-16 px base; 16-18 px for long-form reading.
- **Data / IDs / timestamps / code:** IBM Plex Mono.
- **Fallback stacks:** `Georgia, "Times New Roman", serif`, `Arial, Helvetica, sans-serif`, `ui-monospace, SFMono-Regular, Consolas, monospace`.

Use sentence case for headings. Use tabular numerals for IDs, dates, and measurements. Avoid all-caps body copy.

## Matrix visual language ("digital space")

- **Atmosphere:** deep obsidian base with subtle phosphor grid/radial glow; no flat pure-black voids without depth.
- **Trace:** phosphor lines/nodes imply evidence links, timelines, and live state; solid = documented, dashed = inferred.
- **Panels:** dark glass/obsidian panels with 1px grid-line borders; raised state uses brighter border/glow, not heavy shadow.
- **Motion:** 120-240ms UI transitions; 2.4s calm pulse for live indicators; scroll/telemetry reveals are subtle. Respect `prefers-reduced-motion`.
- **Data texture:** monospaced IDs, timestamps, hashes, coordinates; scanline/grid texture <= 0.06 opacity and never behind body text.
- **Imagery:** preserve source aspect ratio; disclose crops/redactions; label reconstructed/synthetic/AI visuals prominently.

## Case and exhibit identifiers

- Case: `CF-YYYY-NNN` (example: `CF-2026-001`).
- Exhibit: `CF-YYYY-NNN-EX-NNN`.
- Source: `CF-YYYY-NNN-SRC-NNN`.
- Claim: `CF-YYYY-NNN-CLM-NNN`.
- Timeline event: `CF-YYYY-NNN-EVT-NNN`.

IDs are permanent once published. Never recycle an ID; mark withdrawn records as withdrawn and preserve a change note.

## Accessibility and usage rules

- Minimum contrast: 4.5:1 body text, 3:1 large text/UI components.
- Focus visible is mandatory (phosphor/cyan focus ring on dark surfaces).
- Do not place long-form text on glow/grid textures; use solid panel surfaces for reading.
- Redactions/crops must be explicit. Do not use visual emphasis to imply guilt or certainty beyond evidence.

## Assets and tokens

- Tokens: `brand/tokens.css` (canonical), mirrored for web consumers in `archive/src/styles/tokens.css`.
- Marks: `brand/assets/casefile-mark.svg`, `brand/assets/casefile-wordmark.svg`.
- Theme implementation: `archive/src/styles/matrix-theme.css` (public matrix) and `workbench/styles.css` (Obsidian Record).