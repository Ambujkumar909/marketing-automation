# Scores: auth screens after B4 (round 1)

Judge: reality-checker on Opus 5.6, using `rubric.md`. Evidence: `shots/b4`, `b4-dark`, `b4-auth` and the login reference. No automatic failures. reset, verify, invite, mfa and welcome had no 768 capture.

| Screen | Visual | Hierarchy | Consistency | Responsive | A11y | Polish | Match ref | **Mean** | Before |
|---|---|---|---|---|---|---|---|---|---|
| signin | 8 | 9 | 8 | 9 | 8 | 8 | 9 | **8.4** | 4.7 |
| signup | 8 | 8 | 8 | 9 | 7 | 8 | 9 | **8.1** | 4.7 |
| forgot | 8 | 8 | 7 | 9 | 7 | 7 | 8 | **7.7** | 4.7 |
| welcome | 8 | 8 | 8 | 8 | 7 | 7 | 8 | **7.7** | n/a |
| invite | 8 | 8 | 7 | 8 | 7 | 7 | 8 | **7.6** | n/a |
| mfa | 8 | 8 | 7 | 8 | 7 | 7 | 8 | **7.6** | n/a |
| reset | 8 | 8 | 7 | 8 | 7 | 6 | 8 | **7.4** | n/a |
| verify | 8 | 7 | 6 | 8 | 6 | 6 | 8 | **7.0** | n/a |

## Must fix (task B4b)
1. reset and invite (new users) do not state the 12-character rule: pass signup's hint to `pwField`.
2. Password hint and meter are not tied to the input: add `aria-describedby` in `pwField`.
3. verify success: heading stays "Confirm email", banner is blue. Use "Email confirmed", useful text and `banner good`.
4. verify, invite and forgot swap content without a live region: `role="status"`, and `role="alert"` on hand-built errors.
5. Reduced motion leaves looping animations running: set `animation-iteration-count: 1`.
6. forgot, reset, verify, invite, mfa and welcome have the bare page title "Relay".

## Polish
7. Uneven heading gap on forgot, invite, welcome: use the `stack tight` block.
8. mfa "Use a recovery code instead" looks like stray text: left-align, link style.
9. reset has no "Back to sign in".
10. Dots run through small text (already sent with B5).
11. Dark hatch behind "Manager reviews" about 4.3:1: lighten the stripes.
12. Headline is crowded at 1440.
13. Orphaned last words: `text-wrap: pretty`.
14. Error icon sits 2px high.
15. forgot and invite do not focus their first input.
16. Top-centre cloud looks like a smudge.

Not yet captured: busy button, link sent, expired verify/invite link, existing-user invite, field errors, recovery-code mode, focus on buttons and links, error states in dark and on phones.

---

# Round 2: after B4b (`886482a`)

Judge: reality-checker on Opus 5.6. Evidence: `shots/b4b`, `b4b-dark`, `b4b-auth` (25 states). No automatic failures. The captured error texts were mocked and differ from the live server's wording.

| Screen | Visual | Hierarchy | Consistency | Responsive | A11y | Polish | Match ref | **Mean** | Round 1 |
|---|---|---|---|---|---|---|---|---|---|
| signin | 8 | 9 | 9 | 9 | 8 | 8 | 9 | **8.6** | 8.4 |
| signup | 8 | 8 | 9 | 9 | 8 | 8 | 9 | **8.4** | 8.1 |
| welcome | 8 | 8 | 9 | 9 | 8 | 8 | 8 | **8.3** | 7.7 |
| forgot | 8 | 8 | 8 | 9 | 8 | 8 | 8 | **8.1** | 7.7 |
| invite | 8 | 8 | 8 | 9 | 8 | 8 | 8 | **8.1** | 7.6 |
| mfa | 8 | 8 | 8 | 9 | 8 | 8 | 8 | **8.1** | 7.6 |
| reset | 8 | 8 | 8 | 9 | 8 | 6 | 8 | **7.9** | 7.4 |
| verify | 8 | 8 | 7 | 8 | 8 | 7 | 8 | **7.7** | 7.0 |

Of the 16 round 1 items, 14 are resolved; 12 (headline crowding) and 13 (orphans in banners) are partly resolved.

## Required (task B4c)
1. reset: permanent "Link expired? Request a new one" link to `/forgot`.
2. verify error: add how to get a new email (sign in, then Resend email).
3. Result boxes: same heading gap as the error box, icon aligned to the first line, `text-wrap: pretty` on their spans.

## Polish (B4c)
invite expired next step; focus after forgot is sent; `.linkish:focus-visible` uses `--focus`; busy button opacity; `aria-invalid` in `formError`; verify loading spinner; more air above the 1440 headline; re-capture with the real server messages.

## Not judged
Real server round trips, screen readers, motion, hover and pressed states, 320 and 1024 widths, 200% zoom, forced colours.

---

# Round 3: after B4c (`ebe4073`) — PASS

Judge: reality-checker on Opus 5.6. Evidence: `shots/b4c`, `b4c-dark`, `b4c-auth`. No automatic failures, no regressions found.

| Screen | signin | signup | welcome | forgot | invite | mfa | reset | verify |
|---|---|---|---|---|---|---|---|---|
| Round 3 | 8.7 | 8.4 | 8.3 (carried over) | 8.3 | 8.3 | 8.3 | **8.1** | **8.0** |
| Round 2 | 8.6 | 8.4 | 8.3 | 8.1 | 8.1 | 8.1 | 7.9 | 7.7 |

reset: Visual 8, Hierarchy 8, Consistency 8, Responsive 9, A11y 8, Polish 8, Match 8. verify: 8 on all seven.

Optional, for B14: on reset, put "Link expired?" above "Back to sign in"; no focus outline on the forgot heading (not interactive); same border and radius for success and error boxes.

Not judged: a real field error with `aria-invalid`, screen readers, reduced motion, dark at 768 for these states.
