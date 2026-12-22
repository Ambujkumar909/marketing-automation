# Relay visual story: auth page, empty art, KPI dot sparklines

All art is CSS or inline SVG via `svg()` / `h()`. No images, no `style=""`. Colour comes from classes and custom properties, never from hex in JS.
Story: a post is drafted (start), held for approval (the tension), then scheduled, benchmarked and turned into a lead (payoff).

## 0. Art tokens (add to both dark blocks too)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--art-panel` | #FAFAFB | #15171C | left panel |
| `--art-dot` | #DADDE5 | #2B2F39 | dotted grid |
| `--art-card` | #FFFFFF | #1D2027 | node / card face |
| `--art-line` | #E4E6EC | #30343F | card border, dividers |
| `--art-wire` | #C9CDD8 | #454B59 | connectors |
| `--art-ink` / `--art-meta` | #17181C / #5B606B | #ECEDF1 / #A9AEBA | text |
| `--art-accent` | #4453F0 | #93A0FF | headline accent words, links |
| `--art-blue` / `--art-violet` | #2F7BF6 / #7C5CF0 | #3F86F5 / #8B6DF5 | chips, dots |
| `--art-amber` / `--art-green` | #B86A0A / #12855A | #C77A18 / #1F9A6C | chips, dots |

If the main token sheet already has equivalents, alias to them.

## 1. Auth page composition

Applies to `/signin /signup /forgot /reset /verify /invite /mfa /welcome`: all go through `authLayout()`, so build it once.

### DOM (`authArt()` and `authLayout()` in app.js)

```
div.auth                         sky backdrop, centres the card
  div.auth-bezel                 translucent frame
    div.auth-card                2-column grid
      div.auth-art               brand, p.art-title, p.art-sub, div.flow, p.tiny
      main.auth-form             the existing kids, unchanged
```

- Delete the `.plan-sheet` markup and CSS, and the extra `.brand.show-sm` inside `main` (the panel now shows at every width, so one brand).
- The panel headline is a `p`, not `h1`; each form already owns the page `h1`.
- Headline: `Plan, approve and measure ` + `span.accent` "every post". Subline: "Relay schedules across seven networks, benchmarks competitors and captures leads." Keep the existing security line as `.tiny` at the panel foot.

### Sky backdrop (`.auth`)

`min-height:100dvh; display:grid; place-items:center; padding:24px`. Layers, top first:

```css
.auth { background:
  radial-gradient(38% 12% at 12% 26%, var(--cloud-1), transparent 70%),
  radial-gradient(26% 16% at 4% 44%,  var(--cloud-2), transparent 70%),
  radial-gradient(34% 14% at 94% 34%, var(--cloud-1), transparent 70%),
  radial-gradient(30% 20% at 88% 74%, var(--cloud-2), transparent 70%),
  radial-gradient(48% 14% at 42% 92%, var(--cloud-1), transparent 70%),
  radial-gradient(22% 10% at 60% 8%,  var(--cloud-2), transparent 70%),
  linear-gradient(180deg, var(--sky-1), var(--sky-2) 55%, var(--sky-3)); }
```

Light: sky `#3F84C9 / #6FAFE4 / #AFD8F8`, clouds `rgb(255 255 255/.55)` and `/.35`.
Dark (night): sky `#0A1020 / #111C35 / #1B2A4A`, clouds `rgb(140 165 230/.14)` and `/.08`. Static, no drifting. No text sits directly on the sky.

### Bezel and card

- `.auth-bezel`: `width:min(1120px,100%); padding:8px; border-radius:24px; background:rgb(255 255 255/.42); border:1px solid rgb(255 255 255/.55); box-shadow:0 2px 6px rgb(16 36 72/.10), 0 32px 72px -16px rgb(16 36 72/.38)`. Dark: bg `rgb(255 255 255/.07)`, border `rgb(255 255 255/.12)`, shadow black/.6.
- `.auth-card`: `border-radius:16px; overflow:hidden; background:var(--sheet); display:grid; grid-template-columns:1fr 1fr; min-height:min(680px, calc(100dvh - 66px))`.
- `.auth-art`: `background: radial-gradient(circle, var(--art-dot) 1px, transparent 1.5px) 0 0/16px 16px, var(--art-panel); color:var(--art-ink); border-right:1px solid var(--art-line); display:flex; flex-direction:column; align-items:center; text-align:center; gap:16px; padding:28px 32px`. `.brand` gets `align-self:flex-start`; `.tiny` gets `margin-top:auto; color:var(--art-meta)`.
- `.art-title`: 1.875rem/1.15, 750, -0.03em, `max-width:18ch`. `.art-title .accent{color:var(--art-accent)}`. `.art-sub`: .875rem, `--art-meta`, `max-width:44ch`.
- `.auth-form`: `display:grid; align-content:center; justify-content:center; grid-template-columns:minmax(0,360px); padding:40px 32px; gap:18px`.

### The flow (`div.flow`, `aria-hidden="true"`, `pointer-events:none`)

```css
.flow { position:relative; width:408px; height:384px; display:grid; margin:12px 0;
  grid-template-columns:188px 32px 188px; grid-template-rows:repeat(4,72px); row-gap:32px; text-align:left; }
.fnode { width:188px; height:72px; position:relative; z-index:1; border-radius:10px; background:var(--art-card);
  border:1px solid var(--art-line); box-shadow:0 1px 2px rgb(20 30 60/.06), 0 8px 20px -8px rgb(20 30 60/.18); }
.n-draft,.n-approval,.n-sched { grid-column:1/4; justify-self:center; }
.n-draft{grid-row:1} .n-approval{grid-row:2} .n-sched{grid-row:3}
.n-bench{grid-area:4/1} .n-lead{grid-area:4/3}
```

Each node: `div.fnode.n-* > div.fh (span.chip.c-* > icon, span.ft, i.st?) + div.ff (span, icon('right'))`.
`.fh`: 40px flex, gap 8, padding 0 10px, 12.5px/650, nowrap; bottom border `--art-line`. `.ff`: 30px flex, space-between, padding 0 10px, 11.5px, `--art-meta`, nowrap. `.chip`: 22x22, radius 6, white 13px icon.

| Node | Chip (icon) | Title | Foot | Extra |
|---|---|---|---|---|
| n-draft | `c-blue` (pencil) | Draft post | Caption and media | |
| n-approval | `c-amber` (clock) | Approval | Awaiting a manager | dashed border in `--art-amber`; foot keeps the hatch: `repeating-linear-gradient(135deg, transparent 0 5px, rgb(242 166 0/.22) 5px 8px)` |
| n-sched | `c-violet` (calendar) | Scheduled | Instagram · Threads | |
| n-bench | `c-blue` (eye) | Benchmark | vs. competitors | full title "Competitor benchmark" does not fit 188px |
| n-lead | `c-green` (inbox) | Lead captured | From a message | `i.st`: 6px green dot |

No numbers, names or metrics in the art: it must never look like real customer data.

Wires: first child of `.flow`, `svg.wires` (`viewBox="0 0 408 384"`, `position:absolute; inset:0; width:408px; height:384px`), paths with `fill:none; stroke:var(--art-wire); stroke-width:1.5`:

```
M204 72V104            M204 176V208
M204 280V296           M204 296H102Q94 296 94 304V312
                       M204 296H306Q314 296 314 304V312
```

Plus `circle cx=204 cy=296 r=3.5` (fill `--art-card`, stroke wire) and four `circle r=2.5` ports at (204,72) (204,176) (94,312) (314,312). No animation.

### Breakpoints

**1440 (and >=1024).** Exactly as above. Card 1120 wide, halves about 552; panel content 408 fits down to 1024.
At `max-height:760px` and width >=1024, set row-gap 32 to 24 only if you also redraw the wire Ys; otherwise leave it and let the page scroll. Default: leave it.

**768 (600 to 1023).** Card becomes one column, bezel `max-width:720px`, panel on top (border-right becomes border-bottom), `min-height:0`, padding 24px. Sub stays, `.tiny` hidden. `svg.wires` hidden. The flow condenses to the three main steps in one row:

```css
.flow { width:100%; max-width:600px; height:auto; grid-template-columns:repeat(3,minmax(0,1fr)); grid-template-rows:72px; column-gap:20px; }
.n-draft{grid-area:1/1} .n-approval{grid-area:1/2} .n-sched{grid-area:1/3}
.n-draft,.n-approval,.n-sched { width:100%; }
.n-bench,.n-lead { display:none; }
.n-approval::before,.n-sched::before { content:''; position:absolute; right:100%; top:50%; width:21px; height:1.5px; background:var(--art-wire); }
```

Truncate `.ft` and `.ff span` with ellipsis (`min-width:0`).

**375 (<600).** `.auth` padding 12px, `place-items:start center`; bezel padding 6, radius 20. Panel padding 18px, gap 12: brand, title at 1.25rem, then the flow as a chip rail. `.art-sub`, `.tiny`, `.ff`, `.st`, benchmark and lead are hidden. Each `.fnode` is `height:32px; border-radius:999px` with `.fh` 30px, no divider, padding 0 8px 0 4px, chip 18px, text 11px. Grid `repeat(3,auto)`, rows 32px, column-gap 14px, connector width 15px. Titles read Draft post, Approval, Scheduled. At 320 hide the chips' icons (`.flow .chip{display:none}`) so it fits. Form padding 24px 18px. No horizontal overflow; inputs and buttons >=44px.

Per screen: the panel is identical everywhere (no per-route variants). Short forms (forgot, verify, mfa, welcome) stay vertically centred in the right half; `min-height` keeps the card from jumping between routes. Error and success banners stay inside `.auth-form`. Forced colours: nodes keep their borders; wires `stroke:CanvasText`.

## 2. Empty-state art ("stacked cards")

One function in ui.js; `empty(title, text, action, kind = 'posts')` replaces the `div.art` background with it. The 404 in app.js line 98 should call `empty(..., '404')` instead of hand-building the markup.

`svg.art` (`viewBox="0 0 160 112"`, `width=160 height=112`, `aria-hidden="true"`, `focusable="false"`), painted back to front:

1. Floor shadow: `ellipse.a-floor cx=80 cy=102 rx=52 ry=6`.
2. Back card: `g transform="rotate(-10 62 58)"` > `rect.a-back x=30 y=24 w=66 h=64 rx=10`.
3. Middle card: `g transform="rotate(8 100 56)"` > `rect.a-mid x=68 y=20 w=64 h=66 rx=10`.
4. Front card thickness: `rect.a-edge x=40 y=25 w=80 h=70 rx=12` (4px below the face; this is the 3D).
5. Front face: `rect.a-face x=40 y=21 w=80 h=70 rx=12`.
6. Glyph `g.a-glyph`, per kind (below).
7. Floating badge: `circle.a-edge cx=120 cy=28 r=12`, `circle.a-badge cx=120 cy=25 r=12`, then `icon(name)` nested as svg with `x=113 y=18 width=14 height=14`, white stroke.

| kind | Glyph inside the face | Badge icon / hue |
|---|---|---|
| `posts` | rect 50,31 60x26 rx6 (tint); rects 50,64 44x5 and 50,74 30x5 rx2.5 (bar); dots at 52,83 and 61,83 r3 | calendar / blue |
| `inbox` | bubble rect 50,32 46x20 rx8 (tint) + tail path `M56 52l-3 7 10-7z`; rect 66,62 44x18 rx8 (accent); two 3px lines in the first bubble | msg / violet |
| `media` | rect 49,30 62x50 rx7 (tint); circle 63,44 r6 (amber); path `M49 74l18-20 12 13 9-9 23 22v0H49z` (accent) | image / amber |
| `reports` | baseline 50,80 60x1.5; columns x=54,68,82,96 width 9, heights 18,28,22,40, rx3, alternating tint/accent; polyline `58,56 72,46 86,50 100,34` | report / green |
| `404` | dashed rect 50,31 60x50 rx8 (no fill, `stroke-dasharray:4 4`); `text x=80 y=64 text-anchor=middle` "404" 18px 800 | compass / blue |

Classes: `.a-floor{fill:rgb(20 30 60/.10)} .a-back{fill:var(--art-blue);opacity:.22} .a-mid{fill:var(--art-violet);opacity:.28} .a-edge{fill:var(--art-wire)} .a-face{fill:var(--art-card);stroke:var(--art-line)}`; glyph fills tint (`--art-blue` at .16), bar (`--art-line`), accent (`--art-blue`). Badge circle takes `.c-*` fill. Depth: `svg.art{overflow:visible; filter:drop-shadow(0 10px 14px rgb(20 30 60/.12))}`. Flat fills only, so no gradient ids to collide. Dark uses the same tokens; floor becomes `rgb(0 0 0/.4)`.
Size 160x112; inside drawers, table cells and widths <600 use 120x84. No motion.

Call-site kinds: inbox, auto-replies and leads use `inbox`; media library and picker `media`; analytics, competitors, intel, AI briefs, planner and audit use `reports`; everything else keeps the default `posts`. Error states ("could not load") keep the default art but their title carries the meaning.

## 3. KPI dot sparklines

### Which KPIs get one
Only those with a daily series already in the dashboard payload (`data.series`): `followers`, `interactions`, `reach`, `posts`, `leads`. The other KPIs (growth, engagement rate, share of voice, revenue, pipeline, response time) show **no sparkline**. Never synthesise a shape and never add a request for it.

| KPI | Hue class | Bucket rule |
|---|---|---|
| followers, reach | `sp-blue` | followers: last non-null per bucket (a level); reach: mean per day |
| interactions, posts | `sp-amber` | mean per day |
| leads | `sp-violet` | mean per day |

Mean, never sum: buckets hold unequal numbers of days (31 days in 24 columns), so a sum draws peaks that are not in the data.

Hue only groups; it never signals good or bad (the delta does that).

### Build (`sparkDots(values, hue, agg)` in charts.js)

- Columns: `N = min(values.length, matchMedia('(max-width: 599px)').matches ? 12 : 24)`. Bucket i is `values.slice(floor(i*len/N), floor((i+1)*len/N))`; all-null bucket stays null.
- Rows: 8. `max = Math.max(0, ...buckets)`. Filled rows: null or `v<=0` gives 0; otherwise `max(1, round(v/max*8))`. Zero baseline always, so a flat audience looks flat. Level series (followers): the top filled dot of each column at full strength, those below at .35.
- `svg.spark`, `viewBox="0 0 N*5 40"`, `width=N*5 height=40`. For column c and row r (0 at the bottom): `circle cx=c*5+2.5 cy=37.5-r*5 r=1.6`, class `on` if `r < filled`, else `off`. Null column: draw only the bottom dot as `off`. Maximum 192 circles.
- Return `null` (render nothing) when `values.length < 2` or every value is null or 0.
- CSS: `.spark{flex:none;max-width:45%;height:auto} .spark circle{fill:var(--hue)} .spark .off{opacity:.14} .sp-blue{--hue:var(--art-blue)} .sp-amber{--hue:#E89A1C} .sp-violet{--hue:var(--art-violet)}`; dark `.off{opacity:.2}`, amber `#F0AA3A`. Forced colours: `.on{fill:CanvasText}`, `.off{display:none}`.
- Placement: in the KPI card's white inner panel, bottom right, value and delta on the left (`display:flex; justify-content:space-between; align-items:flex-end; gap:8px`, left side `min-width:0`). If the card is under about 180px wide (2-up at 375), put the spark below the delta instead of shrinking the number.
- Accessibility: `aria-hidden="true"` and `focusable="false"`. No title, tooltip or hover. The KPI button's `aria-label` (label and value) plus the drill-down chart and its table carry the meaning. No animation.

Check to leave behind (developer): bucket/level helper is pure; assert that `[0,0]` yields no SVG, a single positive value in a series fills 8 rows in its column and 0 elsewhere, 90 days gives 24 (12) columns, and an even 31-day series gives equal columns.
