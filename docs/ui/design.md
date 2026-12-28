# Relay design system (final)

Binding with `brief.md`. Where this file differs from research, architecture, brand, illustration or motion, this file wins. Where it is silent, those files stand. Line numbers are pre-restyle (`web/styles.css`, 2659 lines); search by selector once they drift.

## 1. Principles

1. Airy and light: cool grey canvas, white working surfaces, soft layered shadows, generous radii.
2. Depth shows hierarchy (canvas, shell, card, inner panel, floating), never decoration.
3. Blue means action and "you". Violet and amber identify data. Green, amber and red mean status, always with an icon or word.
4. Every number is real and clickable into its evidence. No synthesised shapes, no count-ups.
5. Each width (375, 768, 1440) is designed: nothing clipped, no number dropped.

**Match from the references:** sky-backed floating split auth card with translucent frame; dotted-grid panel with node flow; rounded app surface; user card at the top of the sidebar; soft grey active pill, light count badges, "More"-style groups; breadcrumb top bar; greeting header with secondary and primary buttons; three bezel KPI tiles with dotted sparklines; white chart card with dashed grid, soft area, floating tooltip; grey nested tiles in the right column; one small card at the sidebar foot (real channel health).

**Must not fake:** storage meter, bell or notifications, promo or upgrade card, Google or Apple sign-in, "Beta" badge, stock 3D illustration tiles, a top-bar date picker (the range control stays in the page header), any reference name, logo, copy or person.

## 2. Conflicts resolved

| Topic | Decision |
|---|---|
| Primary | Light `#4757F0` fill (white 5.40:1), dark `#4A5BE8` (5.31:1). Replaces `#3D4FE0`, `#4a58ee`, `#4453F0`, and `#4F5FF5` |
| Accent text | Separate `--accent-text`: `#3D49D6` / `#9DA8FF`. Never white on the dark text accent |
| Bezel | Grey `#F1F2F5` / `#101116`, pad 4px, outer 16, inner 12. **KPI tiles only.** Section cards are flat white, as the reference chart card is |
| Radius | 6, 10, 12, 16, 24, pill |
| Control borders | New `--control-line` (3:1). `--rule` and `--rule-2` are decorative only |
| Type units | `:root` is 14px, so architect's `.75rem` would be 10.5px. Sizes below are px; nothing under 12px |
| Chart series 2 | Competitors = violet and dashed (was orange) |
| Nav sliding pill | Not built. Static soft pill |
| Segmented control at 375 | Wraps to a second row. No scroll, no fade, no JS |
| 375 tables | **Stacked label/value rows** (not a sticky first column) |
| Sidebar foot | Channel health card from the `/channels` call the shell already makes |
| Auth headline | Brand's: "Every post approved. Every number explained." Illustration's layout and nodes |
| Auth class names | `.aflow`, `.nchip`: `.flow` is the week board, `.chip` already exists |
| Greeting clock | Workspace timezone via `partsIn()` |
| Summary stat cards on list pages | Not built (new content; revisit after judging) |

## 3. Tokens

### 3.1 Theme mechanism
One definition per token; delete both old dark blocks. Keep the space in `--D: ;`. Do not use `light-dark()` (canvas reads tokens in `intel.js`).

```css
:root { --L: initial; --D: ; color-scheme: light; }
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme='light'])) { --L: ; --D: initial; color-scheme: dark; }
}
:root[data-theme='dark'] { --L: ; --D: initial; color-scheme: dark; }
/* usage */
:root { --paper: var(--L, #F1F2F5) var(--D, #0D0E12); }
```

### 3.2 Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--paper` | #F1F2F5 | #0D0E12 | canvas, sidebar ground |
| `--sheet-2` | #F8F9FB | #13151A | main app surface (frame) |
| `--sheet` | #FFFFFF | #181A21 | card, inner panel, input |
| `--raised` (new) | #FFFFFF | #20232C | menu, tip, toast, dialog, seg thumb |
| `--sunken` (new) | #EBEDF1 | #0D0E12 | seg track, progress track, skeleton |
| `--bezel` (new) | #F1F2F5 | #101116 | KPI outer, nested tiles |
| `--hover` (new) | #F1F2F5 | #20232C | row, ghost, nav hover, active nav pill |
| `--rule` | #E4E6EB | #2A2E38 | hairline (card, divider, bezel border) |
| `--rule-2` | #CDD1DA | #3D4250 | stronger hairline |
| `--control-line` (new) | #858B99 | #6A7183 | input, select, checkbox, switch, secondary button, seg track border |
| `--ink` | #14161C | #EDEEF2 | ink 1 |
| `--ink-2` | #4A4F5C | #B6BAC6 | ink 2 |
| `--ink-3` | #5F6472 | #9AA0AE | ink 3 (meta, labels) |
| `--accent` | #4757F0 | #4A5BE8 | primary fill, selection, progress |
| `--accent-hover` (new) | #3A48D8 | #3F4FD6 | |
| `--accent-active` (new) | #2F3BBB | #3544B8 | |
| `--accent-ink` | #FFFFFF | #FFFFFF | text on accent |
| `--accent-text` (new) | #3D49D6 | #9DA8FF | links, active tab, accent words |
| `--accent-wash` | #ECEEFE | #1C2144 | |
| `--accent-line` | #C3C9FB | #343C7A | |
| `--focus` | #4757F0 | #9DA8FF | |
| `--violet` / `--violet-wash` (new) | #7A3FD1 / #F3EDFC | #C09BF5 / #2A1D42 | |
| `--amber` (new; same as `--warn`) | #8A5300 | #F0B44C | text |
| `--warn` / `--warn-mark` / `--warn-wash` | #8A5300 / #C77700 / #FDF2DC | #F0B44C / #E09A2B / #2D2312 | |
| `--good` / `--good-wash` | #0B7A34 / #E6F5EB | #4CCB76 / #11291B | |
| `--bad` / `--bad-wash` | #C02B2F / #FCEBEB | #F58080 / #321719 | |
| `--bad-fill` / `--bad-fill-hover` (new) | #C02B2F / #A82226 | #C02B2F / #A82226 | solid danger, white text |
| `--hatch` | rgba(20,22,28,.09) | rgba(237,238,242,.10) | awaiting approval, past days |
| `--s1` | #4757F0 | #6F7DFF | series: you |
| `--s2` | #9B5DE5 | #B085F0 | series: competitors |
| `--s3` | #C77700 | #E09A2B | series 3 |
| `--grid` / `--axis` | #E4E6EB / #C5C9D3 | #262A33 / #4A505E | |
| `--seq-0` | #EEF0FE | #1B1E2B | heatmap |
| `--seq-1` | #D5DAFD | #232A5E | |
| `--seq-2` | #AFB8FA | #2F3A8C | |
| `--seq-3` | #7C89F5 | #4453C4 | |
| `--seq-4` | #4757F0 | #6F7DFF | |
| `--seq-5` | #2F3BBB | #B4BCFF | |
| `--scrim` | rgba(14,18,32,.36) | rgba(0,0,0,.60) | |

Auth only:

| Token | Light | Dark |
|---|---|---|
| `--sky-1/2/3` | #3F84C9 / #6FAFE4 / #AFD8F8 | #0A1020 / #111C35 / #1B2A4A |
| `--cloud-1/2` | rgb(255 255 255/.55) / /.35 | rgb(140 165 230/.14) / /.08 |
| `--frame` / `--frame-line` | rgb(255 255 255/.42) / /.55 | rgb(255 255 255/.07) / /.12 |
| `--art-dot` | #D5D9E2 | #2B2F39 |
| `--art-wire` | #C9CDD8 | #454B59 |

Art otherwise aliases main tokens: panel `--sheet-2`, card `--raised`, line `--rule`, accent words `--accent-text`. Icon chips are fixed in both themes (white icon): blue #4757F0, violet #7A3FD1, amber #A96500, green #0B7A34.

### 3.3 Contrast (WCAG ratios)

Text on neutrals. Light columns: `--sheet` / `--sheet-2` / `--paper`, `--bezel`, `--hover` / `--sunken`. Dark: `--paper`, `--sunken` / `--sheet-2` / `--sheet` / `--raised`, `--hover`. Dark `--bezel` sits between the first two columns.

| Text | Light | Dark |
|---|---|---|
| ink | 18.08 / 17.17 / 16.15 / 15.43 | 16.64 / 15.75 / 14.99 / 13.54 |
| ink-2 | 8.19 / 7.77 / 7.32 / 6.99 | 9.95 / 9.42 / 8.96 / 8.09 |
| ink-3 | 5.91 / 5.61 / 5.28 / 5.04 | 7.36 / 6.97 / 6.63 / 5.99 |
| accent-text | 6.73 / 6.38 / 6.01 / 5.74 | 8.71 / 8.24 / 7.84 / 7.08 |
| violet | 6.07 / 5.76 / 5.42 / 5.18 | 8.50 / 8.04 / 7.65 / 6.91 |
| amber, warn | 6.33 / 6.01 / 5.65 / 5.40 | 10.41 / 9.86 / 9.38 / 8.47 |
| good | 5.46 / 5.18 / 4.88 / 4.66 | 9.29 / 8.79 / 8.37 / 7.56 |
| bad | 5.79 / 5.49 / 5.17 / 4.94 | 7.61 / 7.20 / 6.85 / 6.19 |

| Text on fill | Light | Dark |
|---|---|---|
| white on accent / hover / active | 5.40 / 6.78 / 8.52 | 5.31 / 6.36 / 7.86 |
| white on bad-fill / hover | 5.79 / 7.19 | 5.79 / 7.19 |
| accent-text on accent-wash | 5.84 | 7.02 |
| violet on violet-wash | 5.30 | 6.84 |
| warn on warn-wash | 5.70 | 8.33 |
| good on good-wash | 4.84 | 7.45 |
| bad on bad-wash | 5.02 | 6.51 |

Non-text (need 3:1): `--control-line` 3.41 / 3.24 / 3.05 light, 3.95 / 3.74 / 3.56 / 3.22 dark (on `--sunken` light it is 2.91: never place a bordered control directly on `--sunken`). `--focus` ≥4.6 everywhere. `--s2` ≥3.5. `--s3` 3.46 on white, so chart marks stay on `--sheet`. Series colours are never text.

### 3.4 Radius, spacing, layout
- Radius: `--r-sm` 6 (tags, heat cells, menu items), `--r` 10 (buttons, inputs, nav pill, seg), `--r-in` 12 (inner panel, nested tile), `--r-lg` 16 (card, bezel, main frame, dialog, drawer), `--r-xl` 24 (auth frame), `--r-pill` 999.
- Spacing: `--sp-1..8` = 4, 8, 12, 16, 20, 24, 32, 48. Never `--s*` (chart colours).
- `--bezel-pad` 4px. `--rail` 248 (≥1100), 72 (720-1099). `--top` 56.

### 3.5 Type (Manrope only; no second font)
Declare as `--fs-*` in px.

| Token | Size / line | Weight | Tracking | Use |
|---|---|---|---|---|
| `--fs-xs` | 12 / 16 | 500 | 0 | meta, axis, badge, tabbar |
| `--fs-sm` | 13 / 18 | 500 | 0 | labels, table head (600), sm button |
| `--fs-md` | 14 / 20 | 450 | 0 | body, table, button (600) |
| `--fs-card` | 15 / 20 | 600 | -0.01em | card title |
| `--fs-lg` | 18 / 24 | 600 | -0.01em | dialog, drawer title |
| `--fs-h1` | 26 / 32 (22/28 ≤719) | 700 | -0.02em | greeting, page title, auth form heading |
| `--fs-kpi` | 32 / 36 (26/32 second tier and ≤719 2-up) | 600 | -0.02em | KPI number |
| `--fs-display` | 34 / 39 (20/26 <600, 30/35 600-1023) | 700 | -0.025em | auth headline |

`font-variant-numeric: tabular-nums` on KPI, table numbers, deltas, counts, funnel, dates in lists. Inputs 16px on ≤719. No uppercase tracked labels.

### 3.6 Elevation
`--hi`: light `inset 0 1px 0 rgba(255,255,255,.9)`, dark `inset 0 1px 0 rgba(255,255,255,.06)`. Each level includes `var(--hi)` first.

| Token | Light | Dark | Surfaces |
|---|---|---|---|
| `--e0` | none | none | canvas, frame, rows, bezel outer |
| `--e1` | 0 1px 2px rgba(16,24,40,.06), 0 1px 3px rgba(16,24,40,.04) | 0 1px 2px rgba(0,0,0,.40) | card, inner panel, button, input, seg thumb |
| `--e2` | 0 1px 2px rgba(16,24,40,.06), 0 6px 16px -4px rgba(16,24,40,.10) | 0 1px 2px rgba(0,0,0,.40), 0 6px 16px -4px rgba(0,0,0,.45) | hover, tooltip |
| `--e3` | 0 2px 4px rgba(16,24,40,.06), 0 14px 32px -8px rgba(16,24,40,.16) | 0 2px 4px rgba(0,0,0,.40), 0 14px 32px -8px rgba(0,0,0,.55) | menu, toast |
| `--e4` | 0 4px 8px rgba(16,24,40,.08), 0 32px 64px -16px rgba(16,24,40,.28) | 0 4px 8px rgba(0,0,0,.45), 0 32px 64px -16px rgba(0,0,0,.70) | drawer, dialog, auth |

`--press`: `inset 0 1px 3px rgba(16,24,40,.14)` / `rgba(0,0,0,.55)`. Aliases `--shadow: var(--e2)`, `--shadow-lg: var(--e4)`. Borders stay on every surface (dark and forced colours rely on them).

### 3.7 Motion
`--dur-1` 120ms, `--dur-2` 180ms (= `--t`), `--dur-3` 240ms. `--ease` cubic-bezier(.16,1,.3,1), `--ease-move` (.4,0,.2,1), `--ease-exit` (.4,0,1,1). Animate transform, opacity, colour, box-shadow only. Follow `motion.md` §4-5 (button press, input ring, overlay keyframes, delayed loading dim, skeleton sweep, reduced-motion block), except the nav pill.
- Page enter (`.enter > *` rise 6px, 30ms stagger, max 150ms) only when the path changes, never on range, filter or retry.
- Tilt: `motion.md` §3 `tilt()`, max 2.5deg and -2px lift, on overview KPI tiles and the auth flow only; fine pointer and no-preference only. No `will-change`.

### 3.8 Logo
`brand.md` §2 SVG becomes `web/icon.svg`. In app: `.mark` gradient `linear-gradient(#5563F0,#3342C4)`, radius 28%, three bars as inline SVG, same in both themes (dark adds inset 1px rgba(255,255,255,.14)). Sidebar 28px, auth 32, boot 34. Wordmark "Relay" 800, -0.02em. `theme-color` and manifest: #F1F2F5 / #0D0E12.

## 4. Components
Global states: **focus-visible** `outline: 2px solid var(--focus); outline-offset: 2px` (`-2px` inside clipped cards: `.li, .msg, .tbl tr, .tile`), radius follows the element. **disabled** opacity .5, `cursor: not-allowed`, no hover or press. Both themes use the same rules; only tokens change.

### 4.1 Buttons `.btn`
Anatomy: optional leading icon (first child, `busy()` swaps it for the spinner), label. 36px tall, padding 0 14px, gap 8, radius `--r`, 14/600. `.sm` 28px, 0 10px, 13px. `.icon` 36×36 (`.sm` 28×28), needs `title`/`aria-label`. ≤719: primary and form-submit 44px, others 40px.

| Variant | Default | Hover (fine pointer) | Active |
|---|---|---|---|
| primary | `--accent` fill, white, inset top highlight rgba(255,255,255,.22) | `--accent-hover`, lift -1px, `--e2` | `--accent-active`, `--press`, scale .98 |
| secondary (default) | `--sheet`, `--ink`, 1px `--control-line`, `--e1` | `--hover`, lift, `--e2` | `--sunken`, `--press` |
| ghost | transparent, `--ink-2` | `--hover`, `--ink`, no lift | `--sunken` |
| danger | `--sheet`, `--bad` text, 1px `--bad` | `--bad-wash` | `--press` |
| danger solid | `--bad-fill`, white | `--bad-fill-hover` | `--press` |

Loading: `aria-busy`, spinner replaces the leading icon, width held, no hover. Error: none on the button; show form error or toast. Empty: n/a. One primary per view.

### 4.2 Inputs, textarea, select
Anatomy: label (13/600 `--ink-2`), control, hint (12 `--ink-3`), error. 40px (44 and 16px text ≤719), padding 0 12px, `--sheet`, 1px `--control-line`, radius `--r`, `--e1`. Textarea min 96px, padding 10px 12px. Select: native, chevron, padding-right 32px.
- Hover: border `--ink-3`.
- Focus: border `--accent`, `box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 24%, transparent)`, `outline: 2px solid transparent`.
- Disabled: `--sunken` fill, `--ink-3`.
- Error (`.invalid`): border `--bad`, ring 22% `--bad`; message 12/600 `--bad` with alert icon. `.form-error`: `--bad-wash` block, radius `--r`. No shake.
- Loading: form submit button carries it. Placeholder `--ink-3`.
- Checkbox 18px, switch 36×20: off border `--control-line`, on `--accent`; row is at least 24px tall.

### 4.3 Segmented control and tabs `.seg`
Track `--sunken`, 1px `--rule`, radius 12, padding 3, gap 2. Item 30px, 0 12px, radius `--r` minus 1, 13/600 `--ink-2`. Hover `--ink`. Selected (`aria-pressed`/`aria-selected`): `--raised` thumb, `--ink` 700, `--e1`, plus 1px `--rule-2` (cue in forced colours). No sliding thumb. Disabled .5.
**375 fix:** remove `overflow-x:auto`; `.seg { flex-wrap: wrap; max-width: 100% }`, and ≤719 `width:100%; button { flex: 1 1 auto; height: 36px }`. Items wrap; none is ever hidden.

### 4.4 Cards `.sheet` and `.mod`
`.sheet` becomes a gapped grid: transparent, no border, gap 16 (12 ≤719), overflow visible. **`.sheet > *`** is the card: `--sheet`, 1px `--rule`, radius 16, `--e1`, `min-width:0`, `overflow:clip`. Do not change `.ledger`, `.board`, `.mgrid`, `.cad` mosaics in the same step.
Anatomy: `.mh` (min 52px, padding 0 16px, title 15/600, meta 12 `--ink-3`, tools right; no divider, keep one only above flush tables) and `.mb` (16px; `.flush` 0). Header wraps; tools drop below the title rather than clip.
States: loading = `.loading-frame` or skeleton inside `.mb`; error and empty = 4.11 inside `.mb`; cards themselves do not hover or lift.
**Nested tile** (`.tile`, attention and "Coming up" rows): `--bezel` fill, 1px `--rule`, radius 12, padding 12, 8px apart; clickable hover `--hover` + border `--rule-2`; `text-decoration:none; color:inherit`.

### 4.5 KPI tile
```
button.kpi            bezel: --bezel, 1px --rule, radius 16, padding 4, --hi
  span.kl             title row 36px, padding 0 10px: 16px icon, label 13/600 --ink-2, chevron right
  span.kp             inner panel: --sheet, 1px --rule, radius 12, --e1, padding 12 14, flex, space-between, flex-end, wrap
    span              span.kv (32/600) over span.kd (delta + "vs prior", 12)
    svg.spark         only for a real series
```
All children `display:block` spans (inside a button). No ⋮ menu: the whole tile opens the evidence drawer (chevron says so). Hover: tilt, `--e2`, border `--rule-2`. Active: lift 0. Focus: standard ring; parent keeps 4px room. Disabled: n/a. Loading: skeleton block 120px. Unknown value: "No prior data" or "Not available", never 0.
Delta: arrow icon + percent, `--good` up, `--bad` down (inverse respected), `--ink-3` flat.
**Sparkline:** `sparkDots(values, hue, agg)` exactly as `illustration.md` §3 (8 rows; 24 columns, 12 <600; returns `null` under 2 values or all zero; `aria-hidden`). Headline tiles only: followers `--s1`, interactions `--s3`, reach `--s2`. Second-tier tiles have none. Leave the one runnable check it describes.
**Compact tile** (second tier): no bezel; cell in one card, label 12, value 26, delta. Same button behaviour, hover `--hover`.

### 4.6 Tables
Desktop and tablet: head 13/600 `--ink-3`, 40px, 1px `--rule` under, sticky; rows 48px min, padding 10px 16px, `--rule` dividers; numbers right, tabular. Row hover `--hover` tint only; `tr.click` focusable, ring inset. Title cell `.cap` `max-width: 320px` with ellipsis. 720-1099: if wider than the card it scrolls with a CSS scroll shadow at the right edge (`background-attachment: local` pair).

**≤719: stacked label/value rows.** Every column shows; `hide` no longer hides anything.
- `table()` (ui.js:299): add `cards` class on `table`, `data-label` on each `td`, and `role="table|row|columnheader|cell"` (display changes strip native semantics).
- CSS: `thead` visually hidden (sr-only, not `display:none`); `tbody, tr, td` block; `tr` padding 12px 16px with `--rule` divider; first `td` full width, title 14/600, wraps to 2 lines; other `td` `display:flex; justify-content:space-between; gap:12px; padding:2px 0; text-align:right` with `td::before { content: attr(data-label); color: var(--ink-3); text-align:left }`.
- A cell with empty label (actions, toggles): no `::before`, controls left-aligned, ≥24px targets, 8px apart. If the first column is such a control, it sits on its own row.
- Applies only to `.tbl.cards`, so chart table equivalents and `rankBars` keep a normal table.
Empty: `empty()` in place of the table. Loading: skeleton rows. Error: page error state.

### 4.7 Tags and status marks
`.st`: 24px pill, 0 8px, 12/600, 12px icon + text. neutral `--sunken`/`--ink-2`; info `--accent-wash`/`--accent-text`; good, warn, bad use their wash/ink. **Awaiting approval** keeps the hourglass and the hatch: `repeating-linear-gradient(135deg, transparent 0 5px, var(--hatch) 5px 8px)` over the warn wash on flights, chips and calendar blocks, with a dashed `--warn-mark` border on blocks. Dashed also means draft or default slot.
`.tag` (e.g. "You"): 20px, radius 6, `--accent-wash`, `--accent-text`. Chips `.chips .chip`: 28px pill, `--control-line`; selected `--accent-wash` + `--accent` border + check.

### 4.8 Banners
Radius 12, 1px border (status colour at 30% via color-mix), wash fill, padding 10px 14px, icon, `--ink` text, action `.btn.sm` right; wraps on phone with the button below. Variants info, good, warn, bad. Shell banners align with content: `.main > div > .content { padding-block: 12px 0 }`.

### 4.9 Overlays
- **Drawer:** `--sheet`, `--e4`, left corners 16, existing widths, header 56px sticky (title 18/600, close 36px), body 16-24px. ≤719 bottom sheet, top corners 16, grab handle, max 90dvh, safe-area padding. 240ms (timeout in ui.js:440 stays 300). Scrim `--scrim`. Keep focus trap and Esc. Loading = skeleton; error = empty with retry. Nested cards use border only, no shadow.
- **Dialog:** `--raised`, 1px `--rule`, radius 16, `--e4`, width min(440px, 100% - 32px), padding 24; buttons right (stacked full-width 44px ≤719); destructive uses danger solid. Error inline; loading on the confirm button.
- **Menu:** `--raised`, 1px `--rule`, radius 12, `--e3`, padding 4, min 200px; item 34px (44 ≤719), radius 6, 16px icon; hover and focus `--hover`; current item has a check; separator `--rule`; danger item `--bad`; disabled .5. Opens with `pop` 120ms, closes instantly.
- **Toast:** `--raised`, 1px `--rule-2`, radius 12, `--e3`, padding 12 16, `--good` check or `--bad` alert icon + `--ink` text, max 360px; bottom right, above tabbar on phone. 3.2s (errors 6s), fades 180ms; keep the live region.
- **Tooltip:** 4.14.

### 4.10 Lists `.li`
12px 16px, gap 12, `--rule` dividers, `text-decoration:none; color:inherit`. Hover `--hover`, focus inset, current `--accent-wash`. Unread: 600 weight plus dot, not colour alone.

### 4.11 Empty and error states
`svg.art` stacked cards per `illustration.md` §2, `empty(title, text, action, kind='posts')`, kinds posts, inbox, media, reports, 404 (160×112; 120×84 in drawers, table cells and <600). Title 15/600 `--ink`, text 13 `--ink-2` max 44ch, one action, padding 32 20, centred. 404 and both route error states in app.js (~98) call `empty()`. Error: title "Could not load ...", cause, primary "Try again".

### 4.12 Skeleton and boot
`.sk`: `--sunken`, radius 8, transform sweep of `--rule`; keeps `data-w` widths; still under reduced motion. Boot: canvas + 34px mark.

### 4.13 Shell pieces
- **Sidebar:** on `--paper`, no border, padding 12. Order: brand, user card, nav, channel card.
- **User card** (`.who`): `--sheet`, 1px `--rule`, radius 12, `--e1`, padding 8: 32px initials avatar, name 13/700, email 12 `--ink-3` (ellipsis), chevron. Hover `--hover`; opens the user menu. Rail: avatar only.
- **Nav item:** 36px, 0 10px, gap 10, radius `--r`, 18px icon, 14/500 `--ink-2`. Hover `color-mix(in srgb, var(--sunken) 60%, transparent)`, `--ink` (`--hover` equals `--paper` in light). Active (`aria-current`): `--sunken` in light / `--hover` in dark, `--ink` 700; delete the `::before` bar; forced colours add outline. Group label 12/600 `--ink-3`, 16px above, divider between groups on the rail.
- **Count badge:** min 20×20, radius 6, 12/700, `--sheet` fill, 1px `--rule`, `--ink-2` (never black). Rail: `.dot-count` 8px `--accent` with 2px `--paper` ring.
- **Channel card** (new, `buildShell`): under the nav, `--sheet` card 12px padding: "Channels" 13/700, "N of M healthy" 12, 6px bar (`--sunken` track, `--good`; `--warn-mark` if any is broken or expiring), links to `/channels`. Built from the existing `/channels` response; hidden if none, request fails, on rail and phone.
- **Top bar:** 56px, inside the frame, rounded top corners, `color-mix(in srgb, var(--sheet-2) 92%, transparent)` + blur, `--rule` bottom. Left: org picker (ghost) `›` current page name (`span.crumb`, 14/700, set in `mark()`). Right: sync and theme icon buttons. ≤719: org picker, spacer, sync, theme, avatar; no crumb.
- **Mobile tab bar:** `--sheet`, `--rule` top, 56px + safe area, 5 items ≥44px, 22px icon + 12/600 label. Active: `--accent-text` with a 48×28 `--accent-wash` pill behind the icon. Press scale .98. Badge dot `--accent` plus sr text (same as the rail; red means a problem).

### 4.14 Charts
Frame: card with title and metric `.seg` in header. Plot height 240 (200 ≤719), `--sheet` ground, gridlines `--grid` dashed `3 4`, baseline `--axis` solid, axis text 12 `--ink-3`. Lines 2.5px, round joins, no smoothing. You: `--s1` solid with vertical gradient area (.22 to 0; unique gradient id per chart). Competitors: `--s2`, `stroke-dasharray: 6 4`, no area. Hover: 1px `--axis` crosshair, 9px dots with `--sheet` ring.
**Legend:** top left, 12/600, 16px between items, 6px between key and text; key is a line matching the stroke (dashed for competitors).
**Tooltip** (`.tip`): `--raised`, 1px `--rule`, radius 12, `--e2`, padding 10 12, min 140; date 12/700, rows with 3px colour key, name `--ink-2`, value `--ink` 700 right.
**Sparse series (Overview trend only):** when the range is over 14 days, bucket by week counted back from the last day (interactions, reach, leads = sum; audience = last value). Plot full weeks only (a part week reads as a false dip); say so in the note. Note reads "... per week". "Show as table" keeps daily values. Do not bucket 7 days or drawer charts.
States: no data = the existing `.chart-none` sentence in a 200px dashed `--rule-2` box; loading = dim after 120ms; keyboard readout and table toggle stay.
Heatmap cells radius 6, gap 3, legend kept. Funnel and `.meter`: 8px pill bars on `--sunken`, fill `--accent`.

### 4.15 Page header
Left: h1 (`--fs-h1`) and subline 14 `--ink-2`. Right: `.actions` (secondary then primary), aligned to the h1. ≤719: stacked, buttons share a full-width row, 44px; `.seg` full width below.
**Overview greeting:** "Good morning|afternoon|evening, {first word of user.name}" (05-11 / 12-16 / 17-04 from `partsIn(new Date()).h`; no name, no comma). Subline, first true condition, using data already loaded (insights or counts): posts waiting for approval, messages waiting over 12 hours, else "{workspace}: last N days against the N days before." Correct singular and plural. `document.title` stays "Overview". Buttons: "Write executive brief" (secondary, existing permission check) and "New post" (primary, `content.create`, `/posts?new=1`). Range `.seg` on its own row below the header.

### 4.16 Pictures of a post
Built from the parts above; no new colours.
- `.slides`: a post's files at full shape, never cropped. More than one scrolls sideways and snaps; the row takes keyboard focus.
- `.making`: the steps of a picture being made, each an icon and words. The current step is `--ink`, done steps `--good`.
- `.pthumb`: 44×55, in lists and approvals, with a count badge for carousels. `.mcard.tall` is the 4:5 card.
- `.ph.clear`, `.preview.clear`: cutouts sit on small squares, so leftovers and holes at an edge show in both themes.
- Problems found in a picture are a `.banner.warn` above it, in words a person can act on. Approve stays available: the person decides.

## 5. Layouts

### 5.1 Shell
| | 375 (≤719) | 768 (720-1099) | 1440 (≥1100) |
|---|---|---|---|
| Nav | tabbar + More sheet | 72px icon rail | 248px sidebar |
| Main | full bleed `--sheet-2` | frame: margin 8 8 8 0, 1px `--rule`, radius 16 | same |
| Content padding | 12, bottom 84 + safe area | 16 | 24, max 1360, centred |

No `overflow:hidden` on `.main` (breaks sticky top bar).
`.cols-12`: ≤719 one column; 720-1099 spans 7 and 8 are full width, spans 3, 4, 5 are 6, and a half with no partner is full width (e.g. Overview: Trend, Attention, Performance, Position full; Format + Funnel halves, Coming up full). No empty grid cell at any width.

### 5.2 Auth (all routes through `authLayout`)
`div.auth > div.auth-card > [div.auth-art, main.auth-form]`. No separate frame element, no second mobile brand, delete `.plan-sheet`. Change no form wiring.
- `.auth`: min-height 100dvh, centred, padding 24, sky gradient + the six radial clouds (`illustration.md` §1). Static.
- `.auth-card`: width min(1136px,100%), `border: 8px solid var(--frame)`, 1px `--frame-line` outline, radius 24, `background: var(--sheet)`, `background-clip: padding-box`, `--e4`, `overflow:hidden`, min-height min(680px, 100dvh - 64px), never fixed.
- Panel: `--sheet-2` + `radial-gradient(circle, var(--art-dot) 1px, transparent 1.5px) 0 0/16px 16px`; brand top left; centred `p.art-title` "Every post **approved**. Every number **explained**." (accent words `--accent-text`), `p.art-sub` "Plan, publish and measure across seven networks, and see how you compare with competitors."; flow; security footnote at the foot (12 `--ink-2`).
- Flow `.aflow` (`aria-hidden`): geometry, wires and breakpoints of `illustration.md` §1. Nodes: Draft post (blue, pencil), Awaiting approval (amber, clock, dashed, hatched foot), Scheduled (violet, calendar), Measured (blue, eye, "vs. competitors"), Lead captured (green, inbox). No numbers or names. Tilt 2.5deg.
- Form: column max 360px centred; h1 26px; subline "Use your work email to open your workspace." on sign-in; inputs and primary 44px; links `--accent-text`.

| Width | Result |
|---|---|
| ≥1024 | two equal columns, five nodes with wires |
| 600-1023 | one column, max 720: panel on top, three main nodes in a row, footnote hidden |
| <600 | padding 12, top aligned, panel 18px: brand, 20px headline, three 32px pill nodes; sub, footnote, extra nodes hidden; icons hidden at 320; form 24×18 |

Short viewports scroll; nothing is clipped at 375×600.

### 5.3 Overview
DOM order and layout:
1. Page header (greeting), range seg.
2. **Headline KPIs:** Audience, Engagement, Reach. 3 columns ≥720; 1 column at 375. Appended straight to `view`, not wrapped in `.sheet > .mod`.
3. Trend (span 8) + What needs attention (span 4, nested tiles with severity icon and word, two rows tall). The plot keeps the 240 of 4.14; it never stretches to match the tiles. ≤1099 full width; ≤719 attention first (`order:-1`).
4. "More measures" card (span 8, under the trend, in the same grid): the other eight KPIs as compact tiles, 4×2 (≥720), 2×4 (375). If fewer exist, the last stretches.
5. When posts perform (5) + Competitive position (7). ≤1099 both full width.
6. Format performance, Lead funnel, Coming up (4 each; 768: two halves then full). Coming up uses tiles; date `white-space:nowrap`; status chip not underlined.
7. Top posts + Campaign return (≤1099 full width).
Empty workspace: greeting + one card with the existing connect message.

### 5.4 List pages
Pattern: page header (title, one-line subline, one primary), optional banner, filter `.seg` row, content in cards with `table()` / list. No page stretches an empty card to fill height.

| Page | 1440 | 768 | 375 |
|---|---|---|---|
| Posts | week board, two-line flight chips, channel column 170 | day columns min 96, channel column 56 (avatar + sr name) | day picker with status-coloured dots (+ sr text), tiles; approval banner linking to Approvals when any are pending |
| Campaigns | table card | table, scroll shadow | stacked rows |
| Inbox | two panes in one card, 360 list | 280 + reading | list, then reading with Back; bubbles radius 12, own `--accent-wash` |
| Leads | lane columns: `--bezel` lanes radius 16, white `.lcard` radius 12 | horizontal scroll lanes 260 | 82vw lanes, snap, lane head shows "Qualified · 2 of 5" |
| Media | grid min 200, cards radius 12, selected 2px `--accent` + check | 3 columns | 2 columns |
| Channels, Team, Audit | table cards | table | stacked rows; actions reachable |
| Settings | cards max 760; tabs `.seg` under title, left aligned; Save right aligned, not full width | same | tabs wrap; Save full width 44 |
| 404 | `empty(..,'404')` centred in a card | | |

### 5.5 Analytic pages
Pattern: header with controls right, summary first, then charts, then tables; cards gap 16; two-up at ≥1100 only, full width below.

| Page | Specifics |
|---|---|
| Planner | slots solid `--accent` + white text; suggested slots dashed. ≤719 two-line slot label, never truncated to "03-..." |
| Post analytics | seg, two selects on one row ≥720; ≤719 selects stacked full width; "vs typical" ≥1.2 bold `--good`, ≤0.8 `--bad`, else `--ink` |
| Competitors | table card (stacked ≤719 with measured count and last sync), top-posts card below |
| Intelligence | actions first (Suggest a post, Ask), festival list shows 6 with "Show all", compact empty states, orbit canvas radius 12 on `--sheet-2` |
| AI briefs | table card; drawer findings as tiles |

## 6. Bug fixes the build must include

| # | Fix | Where |
|---|---|---|
| 1 | `--s1/--s2` used as spacing drops padding, margin, gap; use `--sp-*`; scope orbit legend as `.orbit-legend` (fixes "You— Competitors") | styles.css:2579-2603, intel.js |
| 2 | Row links underlined and blue | styles.css:175, 1069; dash.js ~200 |
| 3 | Dark white-on-accent 3.7:1 | styles.css dark `--accent` (both blocks) |
| 4 | Planner slot text overridden to ink-3: scope day label to its own class | styles.css:1574, insight.js |
| 5 | Captions take the whole table on phone; `hide` columns vanish | styles.css:1045, 2461; ui.js:299 |
| 6 | Segmented controls clip | styles.css:505 |
| 7 | Grey holes at 720-1099 | styles.css:2206-2214 |
| 8 | Auth art inverts with theme (`--ink` as surface), clips at 768, hidden <720 | styles.css:2048-2105, 2474; app.js:304-337 |
| 9 | Phone week view: approval only a dot | posts.js ~91; styles.css:1405 |
| 10 | Copy: competitors are added on Competitors, not Channels | learn.js:125 |
| 11 | AI off: "or write one now" with no button. Show that clause only when `canRun` | insight.js:350 |
| 12 | Banners each add 48px bottom padding | app.js:163-171 |
| 13 | `.tiny`/small labels below 12px (0.68-0.79rem) | styles.css:227, 1459, 2283, 2487 etc. |
| 14 | Coming up date wraps on phone | dash.js ~200 |

Report to the owner, do not fix (backend): "1 post need attention", lowercase "video posts earn" (`src/modules/analytics.mjs:139,150`).

**Keep:** routes, permissions, `h()` skip rules, state classes and data/aria hooks in `architecture.md` §5, `el.style` only (no `style` attributes), `orbit.js` exports, the `from './orbit.js'` import and `'/intel': ['Intelligence'` text.

## 7. Build order
One commit each. Every task: `node docs/ui/eval/shoot.mjs <label>` and `--dark` (ask the lead to restart the server first), `report.json` clean, `npm test` 480/480.

| # | Task | Files | Done when screenshots at 375 / 768 / 1440 show |
|---|---|---|---|
| B1 | Tokens (§3), toggle mechanism, type, radius, motion vars, logo, theme colour; bug 1, 3, 13 | styles.css, index.html, app.webmanifest, icon.svg, intel.js | cool grey canvas, bright blue primary, new mark; dark and forced-light both correct at all widths; orbit still draws |
| B2 | Buttons, inputs, seg, tags, status, banners (§4.1-4.3, 4.7, 4.8); bug 6, 12 | styles.css, app.js | no clipped segment at 375 (range, trend, settings); 44px primaries on phone; hatch intact |
| B3 | Shell: frame, sidebar, user card, nav, counts, channel card, crumb, top bar, tabbar | styles.css, app.js `buildShell`/`mark` | 1440 matches reference anatomy; 768 rail with inset frame; 375 pill tabbar; user menu and More sheet work |
| B4 | Auth (§5.2); bug 8 | styles.css, app.js `authLayout`/`authArt`, ui.js `tilt` | signin, signup, forgot, mfa: floating framed card on sky; five nodes / three / pills; no overflow at 375, 375×600 scrolls; dark is night sky |
| B5 | Cards, tables, lists, nested tiles (§4.4, 4.6, 4.10); bug 2, 5, 7 | styles.css, ui.js `table` | separate rounded cards everywhere; every table number visible at 375; no grey holes at 768 |
| B6 | Overview: greeting, bezel KPIs, sparklines, layout, charts, attention, funnel; bug 14 | dash.js, charts.js, styles.css | 3 bezel tiles with dotted bars; at 375 attention directly after them; smooth legend, dashed grid, tooltip; KPI click opens drawer |
| B7 | Posts, approvals, composer, campaigns; bug 9 | posts.js, styles.css | 768 shows all seven days or a visible scroll cue; 375 banner for pending approval; all `.flight` states distinct |
| B8 | Inbox | engage.js, styles.css | two panes; 375 list then reading |
| B9 | Post analytics | insight.js, styles.css | controls aligned; all values readable at 375 |
| B10 | Intelligence, planner; bug 4, 10 | intel.js, learn.js, insight.js, styles.css | actions first, 6 festivals, readable slots |
| B11 | Campaigns, leads, competitors | styles.css, engage.js | lanes show position at 375 |
| B12 | AI briefs, media, channels, settings, team, audit; bug 11 | insight.js, admin.js, styles.css | patterns in §5.4 |
| B13 | Overlays, toast, menu, dialog, tooltip, empty art, skeleton, page enter, 404 | styles.css, ui.js, app.js | stacked-card art per kind; bottom sheets on 375; Esc and focus trap work |
| B14 | Sweep: all routes, both themes, 768, reduced motion, forced colours, print, delete dead CSS (`.plan-sheet`, old mosaic, `toast-in`) | styles.css | full shoot clean; no tilt or entrance under reduced motion |
