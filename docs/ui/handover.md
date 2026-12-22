# Handover: Relay UI upgrade, for the next lead session

Start Claude Code in `C:/Users/ambuj/Downloads/marketing_automation/relay-ui` so the 12 agents in `.claude/agents/` load by name. Read `brief.md`, `plan.md` (status table), `design.md` (§7 is the build order) and `eval/scores-auth.md`, then continue from the first unfinished row in `plan.md`.

## Owner's instructions
- Login page and main UI should look just like the two reference images (`eval/shots/reference/`; the originals are in `marketing_automation/` and must not be moved, edited or committed). Match the design language, never the MailPilot brand.
- Use only the agency agents, by name. Workers on Sonnet 5.6; lead and judge (`reality-checker`) on Opus 5.6.
- Subtle 3D, strong palette, 375/768/1440, zero bugs, nothing else disturbed. The owner is often away: do not wait for approval between tasks.
- Push `ui-ux-upgrade` at the end. Do not merge and do not touch `main`.

## Loop per task
1. Send `frontend-developer` one row of `design.md` §7 with goal, files, constraints, acceptance criteria and hand-back format. Reuse the same agent between tasks so it keeps its context.
2. Before accepting: read the diff, check for inline styles or external URLs (CSP), check both `report.json` files, run `npm test` yourself (baseline 480/480), and look at the screenshots.
3. The lead commits, not the builder. Send exact findings back on failure; three failures stop the task and go in the final report.
4. `reality-checker` scores against `eval/rubric.md`: auth again after B4b, overview after B6, every screen at the end. Iterate on anything below 8. Reviewers cannot write files, so save their reports in `eval/`.
5. End: `accessibility-auditor`, `ui-finish-gate-reviewer`, `code-reviewer`, `evidence-collector` on the full diff; fix real defects; re-test; final scores; reference vs result side by side in `eval/`; push; short report.

## Practical notes
- Every git command needs `git -c safe.directory=*` (the folder belongs to another Windows user). Do not change the global git config.
- App for the lead: `node docs/ui/eval/dev.mjs` (port 4290). Builder: the same with `UI_PORT=4291`. Files are read at startup, so restart after edits. Both use the throwaway database `relay_ui` in the `relay-test-pg` container; `docs/ui/eval/seed-demo.mjs` recreates the data.
- `shoot.mjs` uses Chrome debugging port 9333, so run only one at a time. `eval/shots/` and `.claude/` are not committed.
- `report.json` misses content clipped inside a container; check scrollWidth against clientWidth as well.
- Agent files mention `qa-playwright-capture.sh`, `ai/memory-bank`, `npx` and outside sites. Tell each worker to ignore those and follow `brief.md`.
- Tests read web files: keep `'/intel': ['Intelligence'` in `app.js`, `from './orbit.js'` in `intel.js`, and the exports of `orbit.js` free of DOM use.
- Never touch ports 4180/4173, Docker projects `relay`/`relay-studio`, the `studio` folder or live APIs.

## For the final report to the owner (backend, not fixed here)
- "1 post need attention" and lowercase "video posts earn" come from `src/modules/analytics.mjs:139,150`.

## State at handover
- Committed: B1 to B5. Next: B4b, then B6 (overview), then judge the overview.
- Two checks are open from B5. Have `frontend-developer` do them at the start of B4b:
  1. The clipped-content check at 375 and 768 on every route (scrollWidth over clientWidth, overflow hidden, no ellipsis). The builder's B5 report never reached the lead, so there is no result on record. The lead looked at overview-768, campaigns-375 and channels-375 only.
  2. Confirm the dots on the auth left panel no longer run behind the small text (requested with B5, not verified).
- Tests: one full run during B5 gave 478 of 480. The names of the two failures were not captured, and the builder may have been working at the same time. Three later runs on the same files passed 480 of 480. If it happens again, save the full output and find the cause.
- Faster test run: split `test/*.test.mjs` into three groups and run them side by side, each with `node --test --test-concurrency=1` (about 13 seconds).
- Both dev servers were stopped at handover; start them again as described above.

## Added during B7
- Intermittent test failure: `test/intel.db.test.mjs` "photo: stores the image with a 7-day hard limit" (6 instead of 7). `expires_at` uses the app clock, `created_at` the database clock, and the test truncates to whole days, so it fails when the database runs about 0.5s or more ahead. Measured offset on 22 Dec: 0.1s ahead, so this is the likely cause, not proven. Not a web/ problem; report to the owner.
- B13 owns the drawer styling of `design.md` §4.9 (surface, 16px corners, 90dvh); B7 left it alone.
