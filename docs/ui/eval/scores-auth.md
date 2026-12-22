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
