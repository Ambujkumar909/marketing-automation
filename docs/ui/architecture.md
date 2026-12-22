# Relay restyle: implementation architecture

For the frontend developer. `brief.md` is binding. Line numbers are from the pre-restyle `web/styles.css` (2659 lines) and will drift after T1; search by selector. One stylesheet, no new CSS files, no dependencies.

## 1. Inventory

| Family (selectors) | styles.css lines | Markup built by |
|---|---|---|
| Font, light tokens | 1-65 | `index.html` preloads manrope |
| Dark tokens (media query, then `[data-theme=dark]`, identical) | 67-140 | `ui.js applyTheme` |
| Base, type, utilities `.muted .faint .small .row .stack .sr .i` | 141-303 | everywhere; `ui.js icon` |
| Buttons `.btn(.primary .ghost .danger .solid .sm .icon)` | 305-388 | `ui.js btn`, `busy`; raw `a.btn` in pages |
| Forms `.field .input .label .check .switch .grid2 .form-error` | 390-502 | `ui.js field, group, input, textarea, select, formError` |
| Segmented/tabs `.seg` | 504-535 | dash, posts, insight, engage, admin (settings tabs), learn |
| Status `.st`, `.tag` | 537-589 | `ui.js statusMark`; pages |
| Shell `.shell .rail .brand .mark .nav .count .rail-foot .who .avatar` | 591-720 | `app.js buildShell`; `ui.js avatar` |
| Topbar `.main .top .orgpick`, page `.content .pagehead .banner` | 722-798 | `app.js buildShell`; `.pagehead` per page module |
| Cards `.sheet .mod .mh .mb .cols-12 .span-N` | 804-874 | `ui.js mod`; pages build `.sheet` |
| KPI `.ledger .kpi .kl .kv .kd .delta` | 876-957 | `dash.js overview`; `ui.js delta` |
| Insights `.insight .sev` | 959-1004 | dash, insight |
| Tables `.tbl-wrap .tbl .bar-cell` | 1006-1060 | `ui.js table`; `charts.js rankBars` |
| Lists `.list .li` | 1062-1085 | dash, posts, admin, `app.js moreSheet` |
| Empty, skeleton `.empty .art .sk .loading-frame` | 1087-1133 | `ui.js empty, skeleton`; `app.js route` (3 inline `.empty`) |
| Charts `.chart .legend .tip .heat .scale .funnel` | 1135-1402 | `charts.js lineChart, columnChart, heatGrid`; `ui.js tip`; dash (funnel) |
| Week board `.flow .flight .daypick` | 1404-1530 | `posts.js weekBoard` |
| Planner `.plan-row .cad .week .slot .reasons` | 1532-1616 | `insight.js planner` |
| Media `.mgrid .mcard .drop` | 1618-1680 | `admin.js media`, `posts.js pickAsset` |
| Leads `.board .lane .lcard` | 1682-1728 | `engage.js leads` |
| Inbox `.split .msg .bubble` | 1730-1780 | `engage.js inbox` |
| Overlays `.scrim .drawer .grab dialog.dlg .menu .toasts .toast` | 1782-1942 | `ui.js drawer, confirmBox, menu, toast` |
| `.facts .quote .meter .counter .chips .chip .code .codes` | 1944-2040 | posts, insight, admin |
| Auth `.auth .auth-art .plan-sheet .auth-form .pw-meter .boot` | 2042-2166 | `app.js authArt, authLayout, pw, authScreen`; `.boot` in index.html |
| Tablet (<=1099), `.dot-count` | 2168-2231 | |
| Phone (<=719) incl. `.tabbar`, bottom sheet | 2233-2494 | `.tabbar` from `buildShell` |
| Motion, forced colors, print | 2496-2522 | |
| Late additions `.plain .preview .chart-none details` | 2524-2571 | |
| Intelligence `.moves .move canvas.orbit .legend .dot .cites` | 2573-2630 | `intel.js` |
| Learning `.linkish .pre svg .wk` | 2632-2659 | `learn.js` |

### Existing bugs to fix on the way
- `.move` and the second `.legend` rule use `var(--s2)`/`var(--s1)` as spacing (lines 2580, 2587, 2602). Those are chart colours, so padding, margin and gap are dropped. Use `--sp-*`.
- `a.li` rows (overview "Coming up", More sheet) are underlined. Add `text-decoration:none; color:inherit` to `.li`.
- Dark `--accent #3d86e0` with white button text is about 3.7:1. Split fill and text accents (below).
- `app.js buildShell` wraps each banner in its own `.content` (48px bottom padding each). Add `.main > div > .content { padding-block: 12px 0 }`.

## 2. Token architecture

### One definition per token, no duplicated dark block
Use two toggle variables. Each token carries both values; only the two toggle lines are repeated.

```css
:root { --L: initial; --D: ; color-scheme: light;
  --paper: var(--L, #f4f5f7) var(--D, #0d0e12); }
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme='light'])) { --L: ; --D: initial; color-scheme: dark; }
}
:root[data-theme='dark'] { --L: ; --D: initial; color-scheme: dark; }
```
`--L: initial` makes `var(--L, x)` yield x; the empty `--D: ;` makes `var(--D, y)` yield nothing. Dark flips them. `applyTheme` and `data-theme` stay as they are, no inline styles. It works with `intel.js`, which reads tokens with `getPropertyValue` for canvas (it gets the substituted colour). Keep the space in `--D: ;`.
Do not use `light-dark()`: canvas would receive the unresolved function string, and it raises the browser floor (Safari 17.5).

### Token groups
Keep existing names (JS and ~2600 lines use them); change values, add the rest. A UI designer spec, if one exists in `docs/ui/`, overrides these starting values.

| Group | Tokens (light / dark) |
|---|---|
| Canvas | `--paper` #f4f5f7 / #0d0e12 |
| Surfaces | `--sheet` #fff / #181a20; `--sheet-2` #f8f9fb / #1e2028; `--bezel` #eef0f3 / #13151a; `--hover` #eef0f3 / #24262f |
| Lines, ink | `--rule` #e6e8ec / #2a2d36; `--rule-2` #d3d6dd / #3d414c; `--ink` #14161c / #eceef3; `--ink-2` #4d515c / #b4b8c4; `--ink-3` #666a74 / #9499a6 |
| Accent | `--accent` (fills) #4a58ee / #4f5ff5; new `--accent-text` (links, active) #4350e0 / #9aa5ff; `--accent-wash`, `--accent-line`, `--focus` |
| Secondary | `--violet` #8b5cf6 / #a78bfa; `--amber` #f0a020 / #f5b544 (marks only, never small text) |
| Status, charts | keep `--good --warn --bad --*-wash --hatch --s1..3 --grid --axis --seq-0..5`; retune `--s1` to the accent family |
| Elevation | `--sh-1` card; `--sh-2` = `--shadow` hover/tip; `--sh-3` = `--shadow-lg` drawer/menu. Levels: paper < bezel < sheet < overlay |
| Bezel | `--bezel-pad: 4px`; bezel = `--bezel` fill + 1px `--rule`; inner panel = `--sheet` + `--sh-1`, radius `calc(var(--r-lg) - var(--bezel-pad))` |
| Radius | `--r-sm` 6, `--r` 10, `--r-lg` 14, `--r-xl` 20, pill 999px |
| Spacing | `--sp-1..8` = 4, 8, 12, 16, 20, 24, 32, 48 (never `--s*`, taken by chart colours) |
| Type | `--fs-xs` .75rem, `--fs-sm` .857, `--fs-md` 1, `--fs-lg` 1.14, `--fs-h1` 1.71, `--fs-kpi` 2; weights 500/600/700 (lighter than today's 750-800). Stay on Manrope |
| Motion | `--t-fast` 120ms, `--t` 180ms, `--t-slow` 240ms, `--ease`. Drawer is 280ms today: use 240 and keep it under the 300ms removal timeout in `ui.js drawer` |

`--shadow` colour parts can use the toggle pair inside one shadow token. Keep the reduced-motion block last-wins.

## 3. Layout

| | 375 (<=719) | 768 (720-1099) | 1440 (>=1100) |
|---|---|---|---|
| Nav | bottom tabbar, More sheet | icon rail `--rail: 72px` | sidebar `--rail: 248px` |
| Main | full bleed on canvas | rounded surface, 8px inset | rounded surface, 8px inset |
| Content | 12px padding, bottom 84px + safe area | 16px | 24px, `max-width: 1360px` |
| KPI grid | 2 cols | 3 cols | 4 cols (`minmax(240px,1fr)`) |
| `.cols-12` | 1 col | spans 3-5 become 6; 7-8 become 12 | as authored |
| Auth | single card, art hidden | split, form min 340px | split card, max 1100x, centred |

Keep the two existing breakpoints (719, 1099).

Shell surface: `.shell` on `--paper`; `.rail` transparent, no border; `.main` gets margin, `--sheet-2` fill, border and `--r-xl`. Do not put `overflow:hidden` on `.main` (kills the sticky `.top`); round `.top`'s top corners.

### Cards: dissolve the mosaic (highest leverage, CSS only)
Today `.sheet` draws hairlines with a grey background and 1px gap. Change to `.sheet { background:transparent; border:0; gap:var(--sp-4); overflow:visible }` and style **`.sheet > *`** as the card (surface, border, radius, shadow, `min-width:0; overflow:clip`). Use `> *`, not `.mod`: leads and others put `.board`/`.split`/`.flow` straight into `.sheet`. Then `.mh` loses its bottom border and `.mb` pads 16px. Inside clipped cards give `.li, .msg, .tbl tr` focus `outline-offset:-2px`. Do not change `.ledger`, `.board`, `.mgrid`, `.cad` mosaics in the same step.

### Reference to Relay mapping

| Reference | How | Change |
|---|---|---|
| Soft grey active pill, count badges | CSS | `.nav a[aria-current]`, `.nav .count`; remove the `::before` bar |
| Group labels / "More" | CSS | `GROUPS` already gives them |
| User card at top | JS, `app.js buildShell` | move the `.who` button from `.rail-foot` to between `.brand` and `navEl`; add email line and `icon('down','sm')`; tablet rule also hides `.who > .i`. `menu()` already flips |
| Breadcrumb top left | JS, `buildShell` | add `span.crumb` in `.top` after `orgBtn`; set its text in `mark(path)` from `PAGES[path]?.[0]`; hide on phone |
| Greeting header | JS, `dash.js overview` | h1 text becomes "Good morning/afternoon/evening, {first name of state.session.user.name}" by local hour. Overview only; `document.title` unchanged. Other pages: CSS only |
| Bezel KPI card | JS, `dash.js overview` | wrap `.kv` and `.kd` in `span.kp` (inner panel); append `.ledger` directly to `view` instead of `.sheet > .mod` |
| Dotted-bar sparkline | JS, new `dotSpark(values)` in `charts.js` | only where real series exist: followers, interactions, reach, leads (`data.series.*`). SVG, `aria-hidden`, colour by class. No series, no sparkline |
| Bezel chart/list cards | CSS | `.sheet > .mod` = bezel, `.mb` = inner panel. Do in T4 only if it reads well with tables; otherwise flat white card |
| Gradient area chart, floating tooltip | CSS + small `charts.js` | `<linearGradient>` with a unique id per chart, `fill="url(#id)"` attribute; `.tip` CSS. No curve smoothing that invents values |
| Art tiles | CSS/SVG | use for `.empty .art` only |
| Storage card, bell, promo card, extra header buttons | omit | Relay has no such data or features; do not fake them |

### Auth (`app.js`)
- `authLayout`: `root > div.auth > div.auth-card > [authArt(), main.auth-form]`. `.auth` = sky gradient plus radial-gradient clouds; `.auth-card` = bezel frame (translucent white border, `--r-xl`), `min-height`, never fixed height.
- `authArt`: replace `.plan-sheet` with 4-5 white node cards joined by CSS or SVG connectors (Draft, Approve, Publish, Measure). `aria-hidden`. Dotted grid = `radial-gradient` on `.auth-art`. Headline: `p.auth-head` with `span.hl` accent words, so each screen has one `h1`. Delete `.plan-sheet` CSS with it.
- `.auth-art` turns light (today it is `--ink`); keep `.auth-art .brand/.mark` overrides in step.
- Change nothing in `authScreen` form wiring: field names, `dataset.field`, `autocomplete`.

## 4. Tasks (one commit each)

Verify every task: `node docs/ui/eval/shoot.mjs <label> [--only=...]` and again with `--dark`; `report.json` has no overflow or console errors; `npm test` 480/480. The dev server caches files at startup, so ask the lead to restart before shooting.

| # | Task | Files | Risk | Extra verification |
|---|---|---|---|---|
| T1 | Tokens (toggle structure), base type, radius, motion; fix `--s1/--s2` spacing bug; theme colours | styles.css, index.html `theme-color`, app.webmanifest, icon.svg | medium | force light, dark, system (OS both ways); Intelligence canvas colours; contrast of new accent |
| T2 | Controls: buttons, inputs, seg, `.st/.tag`, chips | styles.css | low | hover/focus/disabled/busy; 44px primary on phone |
| T3 | Shell: surface, sidebar, user card, crumb, topbar, tabbar | styles.css, app.js `buildShell`/`mark` | medium | 3 widths; user menu from new spot; counts badges; skip link; More sheet; sticky top on scroll; role with few pages |
| T4 | Auth screens | styles.css, app.js `authLayout`/`authArt` | medium | signin, signup, forgot, mfa; short viewport 375x600 scrolls; first input focused; password meter; field errors |
| T5 | Cards: dissolve `.sheet` mosaic, `.mod/.mh/.mb`, tables, lists | styles.css | high (all pages) | shoot every route; `.sheet.grid2` (intel), `.sheet.cols-12` (dash, admin) |
| T6 | Overview: greeting, bezel KPIs, sparklines, charts, insights, funnel | dash.js, charts.js, styles.css | medium | KPI click opens drawer; range seg; empty workspace state; chart table equivalent intact |
| T7 | Posts and campaigns: flow board, flights, daypick, composer | styles.css | medium | all 7 `.flight.*` states, hatched pending approval, forced colors, phone day picker, board scrolls at 1010px min |
| T8 | Planner, analytics, competitors, briefs, intelligence, learning | styles.css | low | orbit drag/tooltip, legend spacing |
| T9 | Inbox, leads | styles.css | medium | phone `.split.reading` toggle; drag and drop; sticky lane headers |
| T10 | Media, channels, team, audit, settings | styles.css | low | upload drop state; media selection outline not clipped |
| T11 | Overlays and states: drawer, dialog, menu, toast, tip, empty, skeleton, boot, 404 | styles.css | low | Esc, focus trap, bottom sheet; error toast |
| T12 | Sweep: dark, 768, reduced motion, print, remove dead CSS | styles.css | low | full shoot, both themes |

## 5. Risk list

**Selectors and attributes JS depends on (do not rename; restyle freely)**
- State classes: `.on` (scrim, drawer, tip, `.flow .cell`), `.reading` (`.split`), `.over` (`.drop`, `.lane`, `.counter`), `.dragging`, `.invalid`, `.loading-frame`, `.pick` (heat).
- Queried: `.field[data-field]`, `.err`, `:scope > .form-error`, `.lcard` (`data-id`), `.menu`, `.toasts`, `.i` inside buttons (`busy` swaps the **first** icon for a spinner, so keep the label icon first), `a[href^="/"]` (router), drawer focus trap (`offsetParent`: hidden controls must be `display:none`).
- Attribute styling hooks: `aria-current`, `aria-pressed`, `aria-selected`, `aria-busy`, `data-s` (pw meter), `data-l` (heat), `data-ch` (phone flow label), `data-theme`, `[hidden]` (nav counts).
- `buildShell` returns `{el, view, counts, mark}`; `badges` holds `[count, dot]` pairs. Keep `.count` and `.dot-count`.
- `intel.js` reads `--accent --good --ink-2 --rule --ink-3` by name. `dash.js`, `analytics`, `rankBars` set `el.style.width` on `.fs .b`, `.meter i`, `.bar-cell i`: those must stay block elements without `width` `!important`.
- `ui.js tip/menu` position with `style.left/top` and measure size: keep `position:fixed`; no `max-width` animation on them.

**Tests that import or read `web/`**
- `test/intel.phase3.unit.test.mjs` imports `web/orbit.js`: leave its exports and keep it DOM-free.
- `test/intel.phase3.db.test.mjs` asserts `intel.js` contains `from './orbit.js'` (single quotes) and `app.js` contains `'/intel': ['Intelligence'`. Do not reformat the `PAGES` table or that import.

**CSP and serving**
- No `style` in `h()` or `svg()` attrs (both use `setAttribute`, which CSP blocks silently apart from a console error); no `innerHTML`, no `<style>` inside inline SVG. `el.style.x =` and presentation attributes (`fill`, `stroke`) are fine.
- CSS `url("data:image/svg+xml,...")` is allowed for images, never for fonts.
- New assets must sit directly in `web/` as `.svg`, `.png` or `.woff2`; the server versions `/name.ext` references at startup.

**CSS order**
- Late rules (lines 2524-2659) and the second `.legend` override earlier ones; the phone block uses `.cols-12 > * { grid-column: 1/-1 !important }`. Put restyles in the original rule, not appended overrides.
- `color-mix` backgrounds with `backdrop-filter` on `.top`/`.tabbar` must keep text at 4.5:1 over scrolled content.
