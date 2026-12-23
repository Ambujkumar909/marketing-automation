# Scores: Overview after B6 (round 1, `4b19a46`)

Judge: reality-checker on Opus 5.6. Evidence: `shots/b6`, `b6-dark`, `b6-states`, the main UI reference. No automatic failures.

| Visual | Hierarchy | Consistency | Responsive | A11y | Polish | Match ref | **Mean** | Before |
|---|---|---|---|---|---|---|---|---|
| 8 | 8 | 8 | 7 | 8 | 7 | 8 | **7.7** | 4.4 |

## Required (task B6b)
1. Sparklines sum unequal buckets (31 days in 24 or 12 columns), so an even series shows false spikes; reproduced by the lead. Use the mean per day; check that an even 31-day series gives equal columns.
2. Trend: full weeks only; note "Full weeks only; the table has every day."
3. 375: range and trend segmented controls strand one option on a second line; tighten padding.
4. 720-1099: sparklines shrink to 75px; allow full width.
5. "Coming up" shows 3, so Format rows are not stretched to 95px.
6. Empty state: "New post" not primary; subline without a comparison; buttons centred at 375.
7. Audience dots: full strength only for the top dot, .35 below.
8. Attention buttons are all named "Open": name them by content.

## Polish (B6b)
Attention text wraps early, making Trend 480px tall; 2x2 metrics in stacked rows of Competitive position and Top posts at 375; crosshair uses `--axis`; round both ends of bars; "New post" aligned to the heading; tab bar dots red but rail dots blue; Share of voice drawer chart title (it plots daily interactions).

## Accepted
Gap under Campaign return at 1440; range control on its own row at 768 and 1440; Trend and Attention matching in height.

## Not judged
Page below 6,000px at 375, "Write executive brief" (AI off), loading and error states, touch, screen readers, 320 and 1100 widths, zoom, forced colours.

---

# Round 2: after B6b (`0f7d653`) — PASS, no margin

| Visual | Hierarchy | Consistency | Responsive | A11y | Polish | Match ref | **Mean** | Round 1 |
|---|---|---|---|---|---|---|---|---|
| 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** | 7.7 |

All 7 of the judge's required fixes are resolved. Even series of 7 to 366 days draw level columns at 24 and 12. No regressions found on 15 other routes at 375 and 1440 (light).

Leftovers for B14: "Avg engagement" wraps at 375 (`.pairs` column gap 12px); "Carousel album · 11 posts" wraps in Format performance; "vs typical" alone in its row; whole Attention tile clickable (§4.4); Trend still about 430px tall at 1440.

Not judged: stubbed states beyond layout, other routes in dark by eye, screen readers, loading and error states, 320 and 1100 widths, zoom, forced colours, "Write executive brief".
