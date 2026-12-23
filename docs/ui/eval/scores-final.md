# Final scores

**Scored by the lead who built the work, not by an independent judge.** Treat them as a self-check. Evidence: `shots/final`, `shots/final-dark`, `shots/sweep`, the two references. No automatic failures.

| Screen | Visual | Hierarchy | Consistency | Responsive | A11y | Polish | Match ref | **Mean** |
|---|---|---|---|---|---|---|---|---|
| Sign in, sign up, forgot | 9 | 8 | 9 | 9 | 8 | 8 | 9 | **8.6** |
| Overview | 9 | 8 | 8 | 8 | 8 | 8 | 9 | **8.3** |
| Posts | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| Campaigns | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| Planner | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| Post analytics | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| Competitors | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| Intelligence | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| AI briefs | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| Inbox | 8 | 9 | 8 | 8 | 8 | 8 | 8 | **8.1** |
| Leads | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| Media | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| Channels | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| Team | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| Audit log | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| Settings | 8 | 8 | 8 | 8 | 8 | 8 | 8 | **8.0** |
| Not found, no access, load error | 8 | 9 | 8 | 8 | 8 | 8 | 8 | **8.1** |

## What was checked
- 480 of 480 server tests; 114 final screenshots, none with sideways overflow or console errors.
- 30 routes at 320, 360, 600, 768, 844x390, 1024, 1440 and 1920 in both themes (480 states): no overflow, cut text, failed contrast, unnamed control or duplicate id. Remaining small targets are checkboxes and switches with clear space around them.
- Every main action through the screen in a new workspace at 375, 768 and 1440: accounts, two-factor, posts, campaigns, leads, rules, media, team, settings, dates, audit, workspaces.
- High contrast, reduced motion, print, keyboard use of menus, panels and confirmations.

## Known and accepted
- Sign up scrolls on phones held sideways and on 320x568: five fields do not fit.
- Lead lanes scroll sideways below about 1100px, by design.
- Planner has empty space under Weekly slots on wide screens.
