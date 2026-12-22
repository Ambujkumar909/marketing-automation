# Scores — BEFORE set

Judge: reality-checker (agency-agents), run on Opus as the independent UI judge. Evidence: `shots/before/*.png` (light), `shots/before-dark/*.png` (dark), both `report.json`, and the owner's references. Every route seen at 1440 and 375 light; 768 for overview, posts, inbox, settings, signin; dark 1440 and 375 for overview, posts, inbox, leads, settings, signin. Contrast measured from pixel samples.

report.json: 0 horizontal overflow, 0 console errors in both themes. Inner scrollers clip content with no visible cue on overview-375, posts-768, leads-375/768, settings-375.

Auto-fail cap (5) applied where text/data is cut mid-word with no ellipsis or scroll cue, or a state is unreadable.

**Status: NEEDS WORK.** Every screen is below 8; the best is 5.1.

| Screen | Visual | Hierarchy | Consistency | Responsive | A11y | Polish | Match ref | **Mean** |
|---|---|---|---|---|---|---|---|---|
| overview ⛔ | 5 | 5 | 6 | 3 | 5 | 4 | 3 | **4.4** |
| posts | 6 | 6 | 6 | 5 | 5 | 5 | 2 | **5.0** |
| campaigns ⛔ | 4 | 5 | 6 | 3 | 5 | 4 | 2 | **4.1** |
| planner ⛔ | 5 | 5 | 5 | 3 | 2 | 4 | 2 | **3.7** |
| analytics ⛔ | 4 | 3 | 5 | 2 | 5 | 4 | 2 | **3.6** |
| competitors | 4 | 5 | 6 | 6 | 6 | 5 | 2 | **4.9** |
| intel ⛔ | 4 | 3 | 4 | 3 | 5 | 3 | 2 | **3.4** |
| reports | 4 | 5 | 6 | 6 | 6 | 4 | 2 | **4.7** |
| inbox | 5 | 6 | 6 | 6 | 5 | 5 | 2 | **5.0** |
| leads | 5 | 6 | 6 | 6 | 6 | 5 | 2 | **5.1** |
| media | 4 | 4 | 6 | 6 | 6 | 4 | 2 | **4.6** |
| channels ⛔ | 4 | 5 | 6 | 3 | 5 | 5 | 2 | **4.3** |
| team | 5 | 6 | 5 | 6 | 5 | 5 | 2 | **4.9** |
| audit | 4 | 5 | 5 | 5 | 5 | 4 | 2 | **4.3** |
| settings | 5 | 5 | 5 | 4 | 4 | 5 | 2 | **4.3** |
| nope (404) | 3 | 4 | 6 | 6 | 6 | 4 | 2 | **4.4** |
| signin | 5 | 6 | 5 | 5 | 5 | 5 | 2 | **4.7** |
| signup | 5 | 6 | 5 | 5 | 5 | 5 | 2 | **4.7** |
| forgot | 5 | 6 | 5 | 5 | 5 | 5 | 2 | **4.7** |
| **Set mean** | | | | | | | | **4.5** |

⛔ = auto-fail trigger (cut text or unreadable state), capped at 5.

## Per-screen reasons

- **overview (4.4)**
  - Visual: a flat hairline card grid that reads as a generic template.
  - Hierarchy: 11 KPIs share equal weight; "What needs attention" is pushed to the side.
  - Consistency: the dark heatmap and funnel scales invert relative to light.
  - Responsive: at 768, half-width cards sit next to dead grey blocks, with medians clipped to "92/91/65" and the "ROI" header to "RO". At 375 the range control is cut at "12 month", the trend tabs at "Lead", and Top posts lose all metric columns.
  - A11y: funnel percentage text is about 3.9:1.
  - Polish: an empty sixth KPI cell; the legend's "You—" marker collides with "Competitors"; "Coming up" underlines everything, pills included; about 200px of blank space at the bottom of three cards.
  - Match: no bezel, sparklines, greeting, date picker or bright primary.
- **posts (5.0)**
  - Visual: a functional week grid; the hatched "awaiting approval" chip is good. The flat slab chips read as generic.
  - Consistency: the black "published" chip turns white in dark.
  - Responsive: at 768 the grid is cut after Thursday with no scroll cue.
  - A11y: dark chips and the primary button are white on #3D86E0, 3.69:1.
  - Polish: about 45% empty canvas at 1440.
- **campaigns (4.1)**
  - Visual: a bare table.
  - Hierarchy: no spend or return summary.
  - Consistency: the outline and filled status pills are styled inconsistently.
  - Responsive: at 375 the table is cut at "Reven" and "₹9(" with no cue, and the status column is gone.
  - Polish: about 60% empty space.
- **planner (3.7)**
  - Hierarchy: "Recommended 2 posts/week" has the same weight as "You now".
  - A11y: Instagram slot chips are grey on blue at about 1.5:1, unreadable.
  - Responsive: at 375 the format-lift values are clipped to "1."/"0." and "Stronger competitors" wraps onto three lines.
  - Polish: the square bullets do not match the icon language.
- **analytics (3.6)**
  - Visual and hierarchy: a 60+ row undifferentiated table with no summary.
  - Consistency: native `<select>` controls sit beside the custom segmented control.
  - Responsive: at 375 only the titles show, and every metric is hidden.
  - Polish: the page is 3,365px tall with no pagination.
- **competitors (4.9)**
  - Visual: a 4-row table with nothing that visualises the benchmark.
  - Responsive: the 375 view drops columns cleanly.
  - Polish: about 55% empty space and uneven column spacing.
- **intel (3.4)**
  - Visual: five repeated empty-state illustrations.
  - Hierarchy: "Suggest a post" is buried in a paragraph.
  - Consistency: native checkboxes and date inputs are mixed with custom controls, and the button weights are inconsistent.
  - Responsive: at 375 the backtest table wraps one word per line and the header is cut to "Top th".
  - A11y: input borders are about 1.6:1.
  - Polish: a misaligned input and checkbox, and an empty 580×900 column.
- **reports (4.7)**
  - Visual: sparse.
  - Polish: the empty state says "or write one now" but shows no button, and at 375 the alert icon sits alone on its own line.
- **inbox (5.0)**
  - Visual: a clean two-pane layout, but no avatars or unread markers.
  - Responsive: at 768 the Messages/Auto-replies toggle is stranded on its own row.
  - A11y: the dark "Send reply" button is 3.69:1 and the textarea border about 1.6:1.
  - Polish: about 400px of dead space in the detail pane.
- **leads (5.1)**
  - Responsive: the kanban carousel works at 375.
  - A11y: the dark "Add lead" button is 3.69:1.
  - Polish: lanes are oversized for one or two cards, and meta text truncates to "2 minut…".
- **media (4.6)**
  - Hierarchy: four competing upload affordances plus a redundant empty card.
  - Match: the reference's illustration tiles would fit here.
- **channels (4.3)**
  - Responsive: at 375 "Test" is cut to "Tes" and the delete action is hidden.
  - A11y: the trash target is about 24px.
  - Polish: the token expiry has no urgency cue, and about 60% of the page is empty.
- **team (4.9)**
  - Consistency: native role selects (46px tall) sit beside a 22px chip, and "Leave" is bare text.
  - A11y: the 2FA "Off" text is about 4.3:1 and the select borders about 1.6:1.
- **audit (4.3)**
  - Consistency: the native select is 38px tall and the buttons 36px.
  - Responsive: at 375 the email butts against the card edge and the hidden columns have no cue.
  - Polish: the Detail column is empty in every row.
- **settings (4.3)**
  - Hierarchy: the only page header without a subline, and it sits about 10px lower than other pages; the full-width save bar is the heaviest element on screen.
  - Responsive: the 768 dead block; at 375 two of the tabs are off-screen.
  - A11y: the off-toggle track and input borders are about 1.6:1, and the dark save button 3.69:1.
- **nope / 404 (4.4)**
  - Visual: a generic placeholder.
  - Hierarchy: the heading is body-sized.
  - Polish: the tab bar shows "More" as active.
- **signin, signup and forgot (4.7 each)**
  - Visual: a dark full-bleed slab, the opposite of the reference mood.
  - Consistency: the panels invert in dark mode.
  - Responsive: at 768 the illustration is clipped at "Sun"; at 375 the logo is misaligned with the heading and the form floats.
  - A11y: input borders are about 1.6:1, the dark button 3.69:1, and the mobile button 42px.
  - Polish: an orphaned last word in the subline, and about 400px of dead space.
  - Signup also has a password meter with no label.
  - Match: only the split concept carries over.

## Five highest-impact problems

1. **The reference design language is absent.** Match scores 2–3 everywhere: no bezel KPI cards, greeting, sparklines, sidebar user card, bright primary, or floating auth card over sky.
2. **Mobile tables clip data mid-word with no cue.** This happens on 6 screens: campaigns, analytics, channels, overview, planner and intel. A responsive table pattern is needed.
3. **The 768 grid collapses.** Overview and settings show dead blocks and clipped values, and the posts week grid is cut after Thursday.
4. **Contrast failures:**
   - Input, select and toggle borders are about 1.6:1.
   - Dark primary buttons and chips are 3.69:1.
   - Planner chips are about 1.5:1.
   - Mobile primary buttons are 40–42px tall.
5. **Flat hierarchy and dumped content:**
   - Analytics is a 60-row table.
   - Overview has 11 equal KPIs and an empty cell.
   - Intel repeats five empty states.
   - 50–60% of the canvas is empty on list pages.
   - Native controls are mixed with custom ones.
   - The 404 heading is body-sized.

Not visible in static captures: focus, hover, loading/error states and reduced motion. The after-set needs interaction captures to justify an accessibility or polish score above 7.
