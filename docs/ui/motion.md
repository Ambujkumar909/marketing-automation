# Relay depth and motion

Scope: `web/styles.css`, `web/ui.js`, `web/app.js`. Colours, type and layout belong elsewhere; this file owns elevation and movement.

## 1. Tokens
Add to `:root`. Put the colour and shadow values in BOTH dark blocks too (`prefers-color-scheme` and `[data-theme='dark']`).
```css
:root {
  --dur-1: 120ms; --dur-2: 180ms; --dur-3: 240ms;
  --ease: cubic-bezier(0.16, 1, 0.3, 1);        /* enter, hover (existing) */
  --ease-move: cubic-bezier(0.4, 0, 0.2, 1);    /* pill, on-screen travel */
  --ease-exit: cubic-bezier(0.4, 0, 1, 1);
  --t: var(--dur-2);
  --r: 10px; --r-in: 12px; --r-lg: 16px;
  /* light */
  --hi: inset 0 1px 0 rgba(255,255,255,.9);
  --e0: 0 0 0 0 transparent;
  --e1: var(--hi), 0 1px 2px rgba(16,24,40,.06), 0 1px 3px rgba(16,24,40,.04);
  --e2: var(--hi), 0 1px 2px rgba(16,24,40,.06), 0 6px 16px -4px rgba(16,24,40,.10);
  --e3: var(--hi), 0 2px 4px rgba(16,24,40,.06), 0 14px 32px -8px rgba(16,24,40,.16);
  --e4: var(--hi), 0 4px 8px rgba(16,24,40,.08), 0 32px 64px -16px rgba(16,24,40,.28);
  --press: inset 0 1px 3px rgba(16,24,40,.14);
  --bezel-bg: #f2f3f5; --bezel-line: #e7e8ec;
  --shadow: var(--e2); --shadow-lg: var(--e4);  /* existing users keep working */
}
/* dark (only what differs) */
--hi: inset 0 1px 0 rgba(255,255,255,.06);
--e1: var(--hi), 0 1px 2px rgba(0,0,0,.40);
--e2: var(--hi), 0 1px 2px rgba(0,0,0,.40), 0 6px 16px -4px rgba(0,0,0,.45);
--e3: var(--hi), 0 2px 4px rgba(0,0,0,.40), 0 14px 32px -8px rgba(0,0,0,.55);
--e4: var(--hi), 0 4px 8px rgba(0,0,0,.45), 0 32px 64px -16px rgba(0,0,0,.70);
--press: inset 0 1px 3px rgba(0,0,0,.55);
--bezel-bg: #131417; --bezel-line: #2b2d32;
```

## 2. Depth system
Levels: **0** canvas, bezel outer, rows. **1** inner panel, buttons, inputs, nav pill, seg thumb. **2** section cards, hovered KPI, tooltip. **3** menu, toast. **4** drawer, dialog, auth split card.
One level per surface; hover raises by one level at most. Borders stay (they carry the edge in dark and forced-colors).
```css
.bezel { background: var(--bezel-bg); border: 1px solid var(--bezel-line); border-radius: var(--r-lg); padding: 5px; box-shadow: var(--hi); }
.bezel > .panel { background: var(--sheet); border: 1px solid var(--bezel-line); border-radius: var(--r-in); box-shadow: var(--e1); }
.auth-card { border: 8px solid rgba(255,255,255,.45); border-radius: 24px; box-shadow: var(--e4); background-clip: padding-box; }
:root[data-theme='dark'] .auth-card { border-color: rgba(255,255,255,.08); }  /* plus the media-query twin */
```
KPI cards: `button.kpi.bezel` with title row on the grey and number/delta/sparkline in `.panel` (use `span`s with `display:block`; no nested ⋮ button inside the card button). Never add `overflow:hidden` to a focusable card's parent without 4px room for the focus ring.

## 3. Subtle 3D (KPI cards, auth illustration only)
`ui.js`:
```js
const canTilt = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)')
export function tilt(el, { max = 3, signal } = {}) {
  let frame = 0
  const reset = () => {
    cancelAnimationFrame(frame)
    el.style.removeProperty('--rx')
    el.style.removeProperty('--ry')
  }
  el.classList.add('tilt')
  el.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || !canTilt.matches) return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      const r = el.getBoundingClientRect()
      const x = (e.clientX - r.left) / r.width - 0.5
      const y = (e.clientY - r.top) / r.height - 0.5
      el.style.setProperty('--rx', (-y * 2 * max).toFixed(2) + 'deg')
      el.style.setProperty('--ry', (x * 2 * max).toFixed(2) + 'deg')
    })
  }, { signal })
  el.addEventListener('pointerleave', reset, { signal })
  signal?.addEventListener('abort', reset, { once: true })
  return el
}
```
Calls: `tilt(card, { max: 3, signal })` in `dash.js`; `tilt(flow, { max: 2.5 })` in `authArt()`. No document or window listeners, so listeners die with the node; `signal` covers route changes.
```css
@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) {
  .tilt { transform: perspective(900px) rotateX(var(--rx,0deg)) rotateY(var(--ry,0deg)) translateY(var(--ly,0px));
          transition: transform var(--dur-2) var(--ease), box-shadow var(--dur-2) var(--ease); }
  .tilt:hover { --ly: -2px; }
  .kpi.tilt:hover { box-shadow: var(--e2); }
  .kpi.tilt:active { --ly: 0px; transition-duration: var(--dur-1); }
}
```
No `will-change` (blurs text), no glare layer, no translateZ parallax. Charts, tables, forms and drawers never tilt.

## 4. Micro-interactions
**Buttons.** Replace the current `.btn` transition and `:active`.
```css
.btn { box-shadow: var(--e1); transition: transform var(--dur-1) var(--ease), box-shadow var(--dur-2) var(--ease), background-color var(--dur-1), border-color var(--dur-1); }
.btn.primary { box-shadow: inset 0 1px 0 rgba(255,255,255,.22), 0 1px 2px rgba(16,24,40,.20); }
.btn.ghost { box-shadow: none; }
.btn:active:not(:disabled,[aria-busy='true']) { box-shadow: var(--press); }
@media (prefers-reduced-motion: no-preference) {
  @media (hover: hover) and (pointer: fine) { .btn:not(.ghost,:disabled,[aria-busy='true']):hover { transform: translateY(-1px); box-shadow: var(--e2); } }
  .btn:not(:disabled,[aria-busy='true']):active { transform: translateY(0) scale(.98); }
}
```
Keep the hover rule's primary inner highlight by adding `.btn.primary:hover { box-shadow: inset 0 1px 0 rgba(255,255,255,.22), var(--e2); }`. Same press (`scale(.98)`) for tabbar buttons.

**Nav sliding pill.** The shell persists across routes, so this can really slide. In `buildShell`: `const pill = h('span', { class: 'nav-pill', 'aria-hidden': 'true' })`, `navEl.append(pill)`, then:
```js
const place = () => {
  const a = navEl.querySelector('a[aria-current="page"]')
  pill.hidden = !a?.offsetHeight
  if (pill.hidden) return
  pill.style.height = a.offsetHeight + 'px'
  pill.style.transform = `translateY(${a.offsetTop}px)`
  requestAnimationFrame(() => pill.classList.add('ready'))  // no slide on first paint
}
new ResizeObserver(place).observe(navEl)   // breakpoints; shell lives as long as its nav
// call place() at the end of mark()
```
```css
.nav { position: relative; }
.nav-pill { position: absolute; top: 0; left: 8px; right: 8px; border-radius: var(--r); background: var(--bezel-line); box-shadow: var(--hi); pointer-events: none; }
.nav-pill.ready { transition: transform var(--dur-3) var(--ease-move); }
.nav a { position: relative; z-index: 1; transition: color var(--dur-1), background-color var(--dur-1); }
.nav a[aria-current='page'] { background: transparent; color: var(--ink); }  /* delete the ::before bar */
@media (forced-colors: active) { .nav a[aria-current='page'] { outline: 1px solid; } }
```
**Segmented control.** No sliding thumb: most `.seg`s are rebuilt on navigation or redraw, so a slide would work on some and not others. Raised thumb instead:
```css
.seg { background: var(--bezel-bg); border-color: var(--bezel-line); }
.seg button { transition: background-color var(--dur-1), color var(--dur-1), box-shadow var(--dur-2) var(--ease); }
.seg button[aria-pressed='true'], .seg button[aria-selected='true'] { background: var(--sheet); color: var(--ink); box-shadow: var(--e1); font-weight: 750; }
```
**Inputs.**
```css
.input { box-shadow: var(--e1); transition: border-color var(--dur-1), box-shadow var(--dur-2) var(--ease); }
.input:focus { border-color: var(--accent); outline: 2px solid transparent; box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 24%, transparent); }
.field.invalid .input:focus { border-color: var(--bad); box-shadow: 0 0 0 3px color-mix(in srgb, var(--bad) 22%, transparent); }
```
No shake on errors.

**Rows and cards.** `.tbl tbody tr.click td { transition: background-color var(--dur-1) }`; hover is tint only, no lift or shadow. `.flight`, `.lcard`: `translateY(-1px)` + `--e2`, inside the fine-pointer and no-preference queries.

**Overlays.**
```css
.drawer { box-shadow: var(--e4); transition: transform var(--dur-3) var(--ease); }  /* was 280ms; setTimeout in close(): 260 */
.scrim { transition: opacity var(--dur-3) var(--ease); }
.menu { box-shadow: var(--e3); animation: pop var(--dur-1) var(--ease) backwards; }
dialog.dlg[open] { animation: pop var(--dur-2) var(--ease) backwards; }
.toast { box-shadow: var(--e3); animation: rise var(--dur-3) var(--ease) backwards; }
.toast.out { opacity: 0; transition: opacity var(--dur-2) var(--ease-exit); }
.tip { box-shadow: var(--e2); }  /* keeps its 120ms */
@keyframes pop  { from { opacity: 0; transform: translateY(-4px) scale(.98); } }
@keyframes rise { from { opacity: 0; transform: translateY(6px); } }
```
`toast()`: `setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 180) }, bad ? 6000 : 3200)`. Menus close instantly. Delete `toast-in`.

**Page enter.** Only on a real path change. `route()` also runs for range, filter, sync and retry; those must swap without motion. In `app.js`: module `let shown = ''`, and before `view.replaceChildren(page)`: `if (path !== shown) page.className = 'enter'; shown = path`. Internal redraws never add the class.
```css
@media (prefers-reduced-motion: no-preference) {
  .enter > * { animation: rise var(--dur-3) var(--ease) backwards; }
  .enter > :nth-child(2) { animation-delay: 30ms; }  .enter > :nth-child(3) { animation-delay: 60ms; }
  .enter > :nth-child(4) { animation-delay: 90ms; }  .enter > :nth-child(5) { animation-delay: 120ms; }
  .enter > :nth-child(n+6) { animation-delay: 150ms; }
}
```
Auth: `.auth-form { animation: rise var(--dur-3) var(--ease) backwards }` in the same query.

**Loading.** Delay the dim so quick refreshes do not blink: `.loading-frame { opacity:.55; transition: opacity var(--dur-2) var(--ease) 120ms; }`. Skeleton moves to a transform sweep (keeps `data-w` widths):
```css
.sk { position: relative; overflow: hidden; background: var(--bezel-bg); animation: none; }
.sk::after { content: ''; position: absolute; inset: 0; transform: translateX(-100%); background: linear-gradient(90deg, transparent, var(--bezel-line), transparent); animation: sk 1.4s linear infinite; }
@keyframes sk { to { transform: translateX(100%); } }
```
**Number count-up: do not build it.** It shows values that were never true, replays on refresh, and fights screen readers and money formatting. KPIs, deltas, sparklines, charts and progress bars render at their final value.

## 5. Rules
- Interaction durations 120 to 240ms. Loops (spinner .8s, skeleton 1.4s, boot pulse 1.2s) are status indicators only.
- Animate `transform` and `opacity`; colour and `box-shadow` fades are allowed. Never width, height, top, left, margin, padding. No `transition: all`.
- No motion on data refresh, live counts, badges or status changes. No bounce, overshoot, confetti or idle floating.
- Motion never delays input: no waiting on `animationend`, content is interactive at once.
- Keep the global reduced-motion rule, and add after it, since 0.01ms infinite loops can still flicker:
```css
@media (prefers-reduced-motion: reduce) {
  .btn[aria-busy='true'] .i, .sk::after, .boot .mark { animation: none !important; }
  .sk::after { display: none; }
  *, *::before, *::after { animation-delay: 0s !important; transition-delay: 0s !important; }
}
```
- CSP: no `style` attributes; only `el.style.*` / `setProperty` from JS.

## 6. Check
At 1440 and 375, both themes: tilt absent on touch emulation and reduced motion; range change on Overview shows no entry animation; nav pill lands on the right item after resize; Tab shows focus rings on tilted cards; no console errors and no horizontal overflow from `shoot.mjs`.
