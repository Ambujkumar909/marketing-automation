# UI/UX upgrade plan

Owner goal: Relay's login and main UI should look like the owner's two reference images (`eval/shots/reference/`, not committed), with subtle 3D depth, a strong palette and type, at 375/768/1440, with zero bugs and WCAG 2.2 AA. Frontend only.

## Team (agency-agents, installed in `.claude/agents/`)
| Role | Agent | Output |
|---|---|---|
| Lead + judge | Opus (this session); judging by **reality-checker** run on Opus | plan, acceptance, `eval/scores-*.md` |
| Designers | ux-researcher, ux-architect, brand-guardian, visual-storyteller, whimsy-injector, ui-designer | `research.md`, `architecture.md`, `brand.md`, `illustration.md`, `motion.md`, `design.md` (final authority) |
| Builder | frontend-developer (only agent that edits code; `web/` only) | one commit per task |
| Checks | evidence-collector, accessibility-auditor, ui-finish-gate-reviewer, code-reviewer (read-only) | reports to the lead |

Worker agents run with their agent file as their brief, because this session started before the agents were installed. Shared brief: `brief.md`.

## Inputs
- Ranked problems: `research.md`. Before scores: `eval/scores-before.md` (set mean **4.5/10**; every screen < 8; 6 screens auto-fail on clipped mobile data).
- Design system and build order: `design.md` §7 (B1–B14).

## Loop per task
1. frontend-developer implements one task from `design.md` §7 on its own dev instance (port 4291, same throwaway DB `relay_ui`).
2. Must hand back: commit-ready diff, `npm test` totals (baseline **480/480**), `node --check` of changed JS, `shoot.mjs` light and `--dark` runs with a clean `report.json`.
3. Lead looks at the screenshots and diff and accepts (then commits) or returns exact findings. Three failures stop the task, and it is noted in the report.
4. After B4 (auth) and B6 (overview), the reality-checker on Opus judges against the rubric, including "match to reference". Any screen under 8 is iterated.
5. Final: accessibility-auditor, ui-finish-gate-reviewer, code-reviewer and evidence-collector on the full diff; fix real defects; re-test; final judge; push `ui-ux-upgrade` (no merge).

## Guardrails
Strict CSP and no build are kept. Manrope is self-hosted and is the only font. No new dependencies. No `src/`, `test/` or deploy changes. Never touch ports 4180/4173, Docker projects `relay`/`relay-studio`, the studio folder, or live APIs.

## Status
| Task | State | Commit |
|---|---|---|
| Audit, design, before scores | done | 0d68241 |
| B1 tokens | done | ead47cf |
| B2 controls | done | 25f4cbc |
| B3 app shell | done | c9f2c41 |
| B4 auth | done; judge: signin 8.4, signup 8.1, other six 7.0-7.7 | 56afe60 |
| B4b auth fix round | done; round 2: six of eight pass, reset 7.9, verify 7.7 | 886482a |
| B4c expired links and result boxes | done; round 3: all eight auth screens 8.0 to 8.7 | ebe4073 |
| B5 cards and tables | done; both open checks closed in B4b | 0bbd586 |
| B6 overview | done; judge 7.7 | 4b19a46 |
| B6b overview fixes | done; round 2: 8.0 | 0f7d653 |
| B7 posts and campaigns | done; judged at the end | this commit |
| B8 inbox | done; judged at the end | this commit |
| B9 post analytics | done; judged at the end | this commit |
| B10 intelligence and planner | done; judged at the end | this commit |
| B11 campaigns, leads, competitors | done; judged at the end | this commit |
| B12 AI briefs, media, channels, settings, team, audit; login fit; plain wording | done (lead builds from here, no subagents, by owner request) | this commit |
| B13 overlays, empty states, 404; actions after a confirmation work again | done | this commit |
| B14 sweep, then final checks (`eval/scores-final.md`) | done | this commit |
| Final checks, scores (by the lead), push | done; not merged | this commit |
