# Relay UI: problem list (current build vs owner goals and references)

Method: expert review of `docs/ui/eval/shots/before*/`, the two reference images, PRODUCT.md and `web/` source. No user sessions, analytics or live testing were available. User-value and traffic judgements are inferred from PRODUCT.md. Hover, focus, drawers, menus, toasts and loading states are not in the shots and were not assessed. `report.json` shows no page overflow and no console errors, but several screens clip content inside scroll or hidden boxes, which that check misses.

## Ranked problems

### 1. Sign-in, sign-up, forgot are a flat two-tone split, not the reference card
- Screens: signin, signup, forgot; 1440, 768, 375; light and dark.
- Evidence: full-bleed near-black left panel and white right panel. In dark it flips to a cream left panel and charcoal right, so half the screen glares. At 768 the calendar art is cut off after Sun's left edge. At 375 the form floats on plain white with 12vh of empty top and no brand expression.
- Cause: `.auth-art { background: var(--ink); color: var(--sheet) }` uses text tokens as surfaces, so it inverts with theme (styles.css:2048-2063). `.plan-sheet` has fixed columns under `overflow:hidden` (styles.css:2057, 2073). Art is hidden below 720 (styles.css:2474).
- Fix: floating 16px-radius card with bezel on a sky CSS-gradient with soft clouds. Left: pale dotted-grid panel, two-line headline with blue accent words, flowchart of node cards (Draft, Approve, Publish, Measure) as inline SVG/DOM. Right: "heading + subline + form". Dedicated auth tokens for both themes. At 375 keep the sky and card, drop or shrink the flowchart. No Google/Apple buttons (no such feature).

### 2. Mobile tables clip or drop the numbers
- Screens: 375 overview (Top posts), analytics, campaigns, channels, audit, team, planner.
- Evidence: Top posts and Post analytics show only the caption column, cut mid-word; engagement and "vs typical" are off-screen. Campaigns shows "Reven", "₹9", ROI gone. Channels shows half a "Test" button, delete gone. Audit actor is cut. Planner format-lift values read "1." and "0.". Competitors silently drops measured count and last sync; overview competitive position drops engagement rate off-screen.
- Cause: `.tbl td.cap {max-width:420px}` (styles.css:1045) lets `.clip` captions take the full width; `.tbl-wrap` scrolls with no cue (styles.css:1007); columns flagged `hide` vanish with no other way to read them (ui.js:299-320, styles.css:2461).
- Fix: in `table()`, a stacked card-row layout under 720 (title, then label/value pairs). One change in ui.js + CSS fixes every table. This is the founder's phone path.

### 3. No depth, bezel or colour: the app reads as a ruled spreadsheet
- Screens: all app routes, both themes.
- Evidence: warm paper background, 1px hairline "sheets" packed edge to edge, 6-10px radii, black pills for selection, no shadows on cards. Reference: cool grey canvas, app as a rounded white surface, separate cards with soft shadow, bezel KPI cards, bright blue primary.
- Cause: design system is explicitly "hairline modules packed edge to edge" (styles.css:1-3); `.sheet` is a `--rule` background with 1px gaps (styles.css:805-821); `--paper #f6f5f1`, `--accent #1b5fb8`, `--r 6px` (styles.css:12-57).
- Fix: new tokens (cool canvas, #4F5FF5-family accent with AA text, violet and amber chart companions, 10-16px radii, layered shadows); `.sheet` becomes a gapped card grid. Most of the reference look comes from tokens + `.sheet/.mod/.mh`.

### 4. Overview hierarchy: eleven equal KPIs, action list buried
- Screens: overview 1440, 768, 375.
- Evidence: 11 identical small stats with no primary, no sparkline, and an empty 12th cell. "What needs attention" sits beside the chart at 1440, below it at 768, and about 1.5 screens down at 375. Heading is just "Overview"; no greeting, no primary action.
- Cause: auto-fill ledger (styles.css:877-885); order in dash.js:44-140.
- Fix: greeting + subline + New post/secondary button; 3-4 bezel KPI cards with dotted-bar sparkline (series already in the dashboard payload, used by `metricDrawer`, dash.js:269), the rest in a compact second tier; all stay clickable. At 375 put attention right after the headline KPIs.

### 5. Trend chart is unreadable, and its legend collides
- Screens: overview (all widths, both themes), metric drawers.
- Evidence: per-day values drop to zero between posting days, giving a sawtooth of spikes; competitors (orange) visually dominates "You". Legend renders "You— Competitors" jammed together. Reference has smooth area, dashed grid, floating tooltip card.
- Cause: raw daily series (dash.js:109, charts.js:30). Legend: a second `.legend` rule sets `gap: var(--s2)`, but `--s2` is the orange series colour, so the gap is invalid and becomes 0 (styles.css:2601-2604).
- Fix: rename/scope the orbit legend rule. Bucket sparse daily data by week for display (keep the daily table equivalent), area under "You", dashed gridlines, card tooltip.

### 6. Tablet grid leaves large grey holes
- Screens: overview and settings 768 (any 720-1099).
- Evidence: "What needs attention", "When posts perform" and settings "Automation" each take half a row; the other half is a solid grey block.
- Cause: at <=1099 `.span-3/4/5 -> span 6` while `.span-7/8 -> span 12` (styles.css:2206-2214), leaving unpaired halves; `.sheet` background shows through.
- Fix: pair spans sensibly or make them full width; with gapped cards the grey blocks disappear too.

### 7. Segmented controls and phone headers clip
- Screens: 375 overview (range "12 month", trend "Lead"), settings (only 3 of 5 tabs visible; Automation and AI usage look nonexistent), leads lanes.
- Cause: `.seg {overflow-x:auto}` with no fade or wrap (styles.css:505-514); `.board` 78vw lanes (styles.css:2455).
- Fix: wrap or shorten labels, or add an edge fade and scroll the selected item into view; show lane position/count on leads.

### 8. Planner weekly slots: unreadable text in solid slots
- Screens: planner all widths.
- Evidence: "03-06" is grey on blue at 1440 and truncates to "03-..." at 375.
- Cause: `.week .d > span` (ink-3, specificity 0,3,0) beats `.week .slot` accent-ink (styles.css:1571-1590). Fails 4.5:1.
- Fix: scope the day-label rule to its own class; two-line or short slot label on phone.

### 9. Posts calendar: founder and manager cannot see the week or act from it
- Screens: posts 768 (Fri-Sun hidden, no cue; legend wraps to two rows), 375 (Week shows one day, opens on today's drafts; the approval awaiting on the 26th is only a dot), 1440 (titles truncate to 10-15 characters, lower half of viewport empty).
- Cause: `.flow` fixed `170px repeat(7, minmax(120px,1fr))` = 1010px minimum (styles.css:1405-1408); phone day picker posts.js:91-93.
- Fix: narrower columns/channel avatar at tablet, taller two-line chips at desktop, status-coloured dots and an "awaiting approval" banner linking to Approvals on phone. Keep the hatch.

### 10. Intelligence is a 3,900px (375: 6,000px+) pile of equal panels
- Screens: intel.
- Evidence: five large empty states before content; a 25-row festival table stretches its row and leaves Hook lab's column blank for ~700px; "Suggest a post" and "Ask" (the useful actions) sit at opposite ends. Empty copy says "Track competitors in Channels", but competitors are added on /competitors.
- Cause: learn.js:125 (copy); festival table intel.js:102; page composition in intel.js.
- Fix: group into tabs or sections with actions first; collapse festival list to the next 6 with "show all"; compact empty states; fix copy.

### 11. Navigation and shell lack the reference's anatomy
- Screens: all app routes; 768 rail; 375.
- Evidence: user sits at the bottom, workspace in the top bar, no breadcrumb, black count badges, 768 is an unlabeled 17-icon rail (titles only, no touch equivalent).
- Cause: app.js:128-182; styles.css:2169-2205.
- Fix: logo + user/workspace card on top, soft grey active pill, light count badges, group labels, a bottom card with real data (channel health or AI usage; not fake storage/upsell), breadcrumb top bar.

### 12. Desktop screens feel unfinished and sparse
- Screens: campaigns, competitors, channels, audit, leads, reports, media 1440.
- Evidence: 3-4 row tables with 60%+ blank canvas and no summary; the audit "Detail" column is empty; empty states use a tiny two-bar glyph; reports says "write one now" with no such button when AI is off.
- Cause: empty() ui.js:281; insight.js:350 (copy).
- Fix: add summary stat cards above tables from data already loaded; better inline-SVG empty art; AI-off copy without the dead instruction.

### 13. Smaller bugs
- "Coming up" rows are blue, underlined link text throughout, including status chips (`a.li.click` inherits global `a` style; dash.js ~195, styles.css:175, 1069).
- Coming up date wraps "26 Dec, 6:00 / pm" at 375.
- Settings: title and tab control misaligned; full-width Save button reads heavier than any page action.
- Post analytics: 100+ undifferentiated rows, no summary or paging; "vs typical" is the insight but is faint. Its two native selects wrap onto two lines at 375.
- "1 post need attention" and lowercase "video posts earn" come from `src/modules/analytics.mjs:139,150`. Outside frontend scope; report to the owner.

## Screen priority for the rebuild
1. Shell + tokens + shared components (sheet/mod/mh, table, seg, btn, inputs, empty). Fixes most screens at once.
2. Sign-in / sign-up / forgot (owner's explicit target, first impression).
3. Overview (founder, daily, phone and desktop).
4. Posts, including Approvals (manager and creators, daily).
5. Inbox (daily, quick phone checks).
6. Post analytics (analysts).
7. Intelligence and Planner.
8. Campaigns, Leads, Competitors.
9. AI briefs, Media, Channels, Settings, Team, Audit, 404.

## Reference gap: what to adapt, not copy
| Reference | Relay equivalent |
|---|---|
| Greeting header, two buttons | Greeting with session user name; New post + Plan |
| Three bezel KPI cards with sparklines | Audience, Engagement, Engagement rate (rest in second tier) |
| Area chart with tooltip card | Trend, You vs Competitors |
| Right column progress cards | What needs attention, Lead funnel, Campaign return |
| Illustration tiles | Format performance or top posts, only where data exists |
| Gradient promo card | AI brief / Planner call to action, not an upgrade upsell |
| Storage card | Channel health or AI usage |

Date picker: keep the existing range control. Bell: do not add one without a notification feature.

## Must keep
- Every KPI clickable into an explanation (product principle 1); sample sizes, "vs typical", "No prior data", "too few" and the "why" lists.
- Chart "Show as table" equivalents, heatmap legend, severity icon + screen-reader word, status icon + text.
- Hatched "awaiting approval" pattern and past-day hatching; dashed = draft or default slot.
- "What needs attention" with direct drill-through.
- Phone bottom tab bar with More, bottom-sheet drawers, 44px inputs at 16px, phone day picker, inbox list-then-reading flow.
- Skip link, focus rings, reduced-motion and forced-colors blocks, print styles.
- Same routes, roles (nav hides by permission), INR/en-IN formatting, Manrope, strict CSP.
- Inbox two-pane layout, leads board with per-lane value, plain-language role table, dark theme's calm contrast.
