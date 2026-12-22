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

## Current state (22 Dec 2026)
- B1 to B14 are done and the branch is pushed, not merged. From B12 on the lead worked alone, without agents, by owner request.
- Final evidence: `eval/scores-final.md`. The scores after B11 are the lead's own, not an independent judge's.
- After B14, at the owner's request, `src/` logic changed for staying signed in and connected: sign-ins last 30 days and every use extends them; channel access renews itself (`freshCreds` in `src/modules/channels.mjs`, migration `010_token_renewal.sql`); one bad channel login no longer stops a sync; a refused request (403) or an outage no longer marks a channel as disconnected.
- In the browser: reads retry after a dropped connection, failed pages reload by themselves, an unsaved new post survives a crash, and choosing media no longer closes the post. Renewal is tested against mocked networks only, never real accounts.
- `src/` changed in B12: message wording only, plus one log line that keeps the cause of AI provider errors.
- Workspace wide rule: no file names, keys, costs, model ids or event codes in anything a user can read.

## Open points for the owner
- Post analytics compares a post over 120 days, the post drawer over 90 days, so the two can differ slightly.
- `test/intel.db.test.mjs` "photo: stores the image with a 7-day hard limit" failed once: `expires_at` uses the app clock and `created_at` the database clock. Clock offset is the likely cause, not proven.
- Not tested: screen readers, a real phone, Firefox and Safari, live networks, AI features with a key.
- AI and email are switched on in the server settings; see the README.
