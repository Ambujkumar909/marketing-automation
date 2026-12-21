# Handoff: Relay v2

State as of 21 December 2026. Read `README.md` first for how to run, configure and back up Relay; this file covers where things stand and what is left.

## Where things stand

- **Built:** the v2 rewrite is complete: Postgres multi-tenant backend, every UI page (overview, posts, campaigns, planner, analytics, competitors, AI briefs, inbox, leads, media, channels, team, audit log, settings, auth screens), Docker packaging and docs.
- **Tests:** `npm test` passes 33 of 33 against a local Postgres (setup in `README.md` → Tests).
- **Running locally:** Docker Compose project `relay` on http://127.0.0.1:4180, both containers healthy.
- **Workspace:** one account (the owner) exists. v1 data has been imported into its workspace: brand voice, the @moomba.231 Instagram channel, 4 competitors, follower history, 101 posts with metric history and 9 library images.
- **v1 is still live:** Compose project `relay-studio` on port 4173, volume `relay-studio_workspace`, code in `legacy-v1/`. It has not been stopped or changed.
- **Not in git:** secrets and private files: `.env`, `.env.relay`, `deploy/secrets/`, `Owner-Setup.txt`, `library/`, `backups/`, `post-ready/`, SQLite files. A fresh clone needs `node scripts/setup.mjs`, which regenerates `.env.relay` and the database passwords.

## Blocking: Instagram is disconnected

The Instagram access token expired on 21 Dec 2026 at 00:00 PST (Graph error 190, subcode 463). Both v1 and v2 use it, so neither can sync or publish. The channel shows "Instagram rejected the credentials", and every competitor shows the same error, because competitor lookups (`business_discovery`) go through your own account's token.

1. Create a new long-lived token for the same Facebook Page and Instagram professional account: the Meta app dashboard or Graph API Explorer, then exchange it for a long-lived token.
2. In Relay go to Channels, open @moomba.231, Connect channel → Instagram. Enter the account ID, the new token, Graph version `v27.0`, and the Page ID for DMs. Relay validates the token before saving it.
3. If v1 should keep running until cutover, put the same token in `.env` as `IG_TOKEN` and restart v1.

Never paste a token into chat or commit it.

## Remaining tasks

### Product

1. **Explain expired tokens properly.** `src/channels/net.mjs` maps every 401/403 to "rejected the credentials". Meta's error body says why: code 190 with subcode 463 means expired, subcode 460 means the password changed, code 10/200 means a permission is missing. Map these to distinct messages and recovery steps.
2. **Warn before tokens expire.** On connect and daily, call Graph `debug_token` (or read `expires_at`) for Meta channels. Store the expiry on `channels`, show a banner and email owners 7 days ahead. Where Meta allows it, refresh long-lived tokens automatically.
3. **Automate backups.** `pg_dump` is manual today (README → Backups). Add a scheduled job: a small sidecar container or host task with retention, plus an occasional restore test.
4. **Serve over HTTPS for public use.** Put a TLS reverse proxy (Caddy or nginx) in front of port 4180 and set `PUBLIC_URL=https://…`. Cookies then become `__Host-`/Secure, and Instagram fetches media from Relay directly instead of through the temporary Cloudflare quick-tunnel link.
5. **Configure email.** Set `SMTP_URL` and `MAIL_FROM`. Until then, invite and reset links are shown in the app and new accounts skip email verification.
6. **Set up CI.** There is none. A GitHub Actions workflow with a Postgres 17 service container, `npm ci` and `npm test` would cover it; create the `relay_app` role first, as the README shows.

### Cutover from v1 (needs the owner's explicit go-ahead)

1. Fix the Instagram token (above).
2. Confirm v2 shows current data after a sync.
3. Stop v1: `docker compose -p relay-studio down`. **Do not** pass `-v`; keep the `relay-studio_workspace` volume as a fallback until v2 has run cleanly for a while.
4. Optionally archive the v1 volume with `docker run --rm -v relay-studio_workspace:/d -v "$PWD/backups:/b" alpine tar czf /b/v1-final.tgz -C /d .`.

### Owner housekeeping

- **Rotate the Anthropic API key:** it was pasted into a chat session. Create a new key, put it in `.env.relay`, run `docker compose up -d app`, and revoke the old key.
- **Rename the workspace:** browser autofill named it "The LNM Institute of Information Technology Jaipur". Rename it in Settings → Workspace.
- **Check the extra competitor:** @boat.nirvana was in the workspace before the import. Remove it on the Competitors page if it was added by mistake.
- **Delete the stray `.env` backup:** an `env.bak` copy of `.env` was left in the Claude Code session scratchpad (`%LOCALAPPDATA%\Temp\claude\s\…\scratchpad\env.bak`). Delete it.

### Design and QA follow-ups

- Test on real phones at 360–390 px. Automated checks ran at 500 px (Chrome's minimum window width): all 18 routes, no horizontal overflow, phone layout active.
- The 21st `check` review was skipped (it needs every UI file pasted in). The Impeccable detector ran and flagged two items, both intentional:
  - Hatched "awaiting approval" bars: a non-colour status cue.
  - The logo mark drawn with box-shadows.
- Optional: generate `DESIGN.md` with the Impeccable documenter so the design system (tokens, the media-plan flowchart language, chart palette) is written down.

## Things to know before changing code

- **Tenancy is enforced by the database.**
  - Every workspace table, including `audit_log`, has forced row-level security.
  - The app connects as `relay_app`, which is not a superuser.
  - Query workspace data only inside `tenant(sql, orgId, fn)`. Use `system(sql, fn)` only in background workers.
  - A query outside a context returns nothing rather than failing; tests rely on this.
- **Cross-tenant tables:** `users`, `orgs`, `sessions`, `auth_tokens` and `memberships` are cross-tenant by design, because sign-in reads them before any workspace is known.
- **Time zones:** validate with `validZone()` from `src/http.mjs`. Do not check membership in `Intl.supportedValuesOf('timeZone')`: that list leaves out names such as `Asia/Kolkata` and `UTC`.
- **DOM insertion:** `h()` skips `null` and `false` children. Native `append`/`replaceChildren` do not; they render the text "null". Pass `''` instead.
- **Migrations:** plain SQL in `src/migrations/`, applied in filename order on startup under an advisory lock. Add new files; never edit applied ones.
- **AI models:** Haiku 5.5 for small tasks, Sonnet 5.5 for analysis. Do not configure a model above Sonnet 5.5.
- **Licences:** `postiz-app` and `postmill-app` (reference clones outside this repo) are AGPL. Do not copy their code.
