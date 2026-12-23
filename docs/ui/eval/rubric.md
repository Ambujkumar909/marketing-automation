# UI judge rubric

Scored by an Opus judge from screenshots (`shots/<set>/<route>-<width>.png`, light and `-dark`) plus `report.json` (overflow, console errors). Every screen is scored 1–10 on each criterion, with one or two sentences of reasons that name what is on the screen. A screen's score is the mean; any screen under 8 is reworked.

| Criterion | 10 looks like | 5 looks like |
|---|---|---|
| **Visual quality** | Distinctive, premium, coherent palette and type; depth and light used with restraint; nothing looks templated | Clean but generic; flat; could be any admin template |
| **Hierarchy** | The one thing that matters is obvious in a second; numbers, titles and actions have clear rank | Everything has similar weight; eye wanders |
| **Consistency** | Same tokens, radii, spacing, states and component shapes on every screen and in both themes | Same component styled differently across screens |
| **Responsiveness** | 375, 768 and 1440 each feel designed for that size; no overflow, clipping, cramped or stranded content | Works but desktop squeezed onto phone, or wasted space on wide |
| **Accessibility (WCAG 2.2 AA)** | Text contrast ≥ 4.5:1 (3:1 large/UI), visible focus, touch targets ≥ 24px (44px for primary mobile), colour never sole carrier, reduced motion respected | Low-contrast secondary text, tiny targets, colour-only status |
| **Polish** | Alignment, optical spacing, truncation, empty/loading/error states and dark mode all finished | Rough edges: misaligned baselines, awkward wraps, stray states |
| **Match to reference** | Reads as the same design language as the owner's references (`shots/reference/ref-login.jpg` for auth screens, `ref-main-ui.jpg` for app screens): light airy canvas, white bezel cards (card inside a soft grey frame), bright blue primary with violet/amber secondaries, soft layered shadows, generous radii, greeting-style page header, dotted-bar sparklines, sidebar with user card; login as a floating split card over a sky gradient with a dotted-grid flow illustration. Relay's own name and content, never the reference's brand | Same app with a different coat of paint; the reference's character is missing |

Automatic failures (cap the screen at 5): horizontal overflow at any width, a console error, text that overlaps or is cut off mid-word without an ellipsis, an unreadable state in either theme.

Output: `scores-<set>.md` with a table (screen × criterion), per-screen reasons, and the three highest-impact problems overall.
