# Handoff: Relay v2

State as of 24 December 2026. Read `README.md` first for how to run, configure and back up Relay; this file covers where things stand and what is left.

## Where things stand

- **Built:** the v2 rewrite is complete: Postgres multi-tenant backend, every UI page (overview, posts, campaigns, planner, analytics, competitors, AI briefs, inbox, leads, media, channels, team, audit log, settings, auth screens), Docker packaging and docs.
- **Tests:** `npm test` passes 867 of 867 against a local Postgres (setup in `README.md` → Tests), plus 25 for the picture maker and 40 for the ML service, and GitHub Actions runs them on every pull request.
- **Autopilot (24 Dec 2026, branch `claude/relay-autopilot-fl8mks`, stacked on the creator, not merged):** plans, makes, checks and publishes with nobody in between, under one switch that is off. What it does and needs: `README.md` → Autopilot. Details, limits and the go-live steps: the section below. Migration 014 runs by itself on start.
- **Creator (23 Dec 2026, branch `claude/post-reel-creator-n6091b`, not merged):** "Suggest a post" now ends in a finished image or carousel waiting in Approvals, made from the brand's own photos. Setup and limits: `README.md` → Making pictures and carousels. Migration 013 runs by itself on start; an update from the previous version was tested with data in place.
  - **How it works:** code picks up to three designs from the approved photos, one Haiku call writes the words for all of them, code checks the words (length, language, claims, spelling, competitors, prices), the renderer draws and measures the result (text fits, contrast, pack size), and one small Haiku call takes a last look. Anything doubtful is shown on the post and is never approved by itself. "Try another" uses an idea already written, so it costs only the last look.
  - **Publishing fixed on the way:** carousels up to 10 files, reel covers, alt text, the AI label and Instagram music are sent; the temporary link serves video; a slow Instagram upload is picked up again instead of failing after 90 seconds; a crash at any step never posts twice; an edit after a failed attempt no longer reuses the old upload.
  - **Also fixed:** model calls no longer hold a database transaction; two workers could take more jobs than the limit; the free-text brand facts box no longer counts as proof for a health claim.
  - **Not verified live:** real Claude, real Instagram (carousel, cover, music, watch time) and the screens in a real browser. Everything ran against stand-ins.
  - **Waiting on the owner:** pack PNGs with a clear background from the designer (Salt & Pepper, Chocolate and Phool Makhana most of all), the real spelling on the Salt & Pepper pack (the poster says "PAPPER"), proof for any claim, and the choice of a video service.
- **Winning posts (23 Dec 2026, branch `claude/competitor-winners-twam24`):** posts are sorted by purpose, code picks the winners, only winners are read in full (every slide, or frames and speech) and ads can be added by hand. A person can correct the kind of any winner, and check how often the sorting is right on posts picked at random. Design: section 5a of `docs/design/ai-competitor-intelligence.md`. Migration 012 runs by itself on start.
- **Bugs fixed in that round, each with a test:**
  - Relay's own reading and people's requests shared 40 AI requests a day. Every post past the limit failed five quick tries and was given up on for good. The two now have separate allowances (400 and 40), a spent allowance only delays a post, and posts lost this way go back in the queue.
  - Accounts that hide their like counts looked like flops, because only comments were counted.
  - A post's engagement was compared with its account's usual once, often hours after posting, and never again.
  - Weak posts and giveaways could be examples for new captions.
  - Carousel slides 3 and 4 were downloaded and never looked at.
  - The file limit was counted on the app's clock and checked on the database's, so a clock that ran ahead kept files too long.
  - With the database container gone, answers were 500 instead of 503.
  - The playbook page took over a second with 4,000 posts; it now takes about half.
- **December test round:** every route was checked for every role and across two workspaces. Bugs found and fixed, each with a test: Verify integrity failing once any event had several detail fields, lockout re-locking after one typo, an unconfirmed reply losing its "attempted" flag (risk of a double reply), references to another workspace's media or campaign being accepted, private-network Mastodon hosts, sign-up failing when email is down, the database role getting an empty password on Linux when the secret file is unreadable, lead updates wiping omitted fields, and smaller validation gaps.
- **Go-live test round (22 Dec 2026):** `npm test` 480 of 480, three full runs in a row with no flakes; evals, ML service tests and shell checks as in CI. Load: 600 requests/s at 50 concurrent users, 0 errors in 20,000 requests, memory flat at about 215 MB; one request alone takes 1–17 ms (dashboard 35 ms with 2,000 posts). Security probe, 65 of 65: headers, Host and Origin checks, path traversal, cross-workspace access, 650 hostile inputs, rate limits. Chaos: with the database stopped `/health` is 503 within 15 ms and the app recovers without a restart. The new Compose stack was built on a separate project and checked: non-root, read-only, no secrets in env, database with no route out, backup and restore test pass. Fixed, each with a test: jobs never ran when the app clock was ahead of the database clock; "New Year" was read as an offer hook, so New Year festival drafts were held; a planned post's result was credited to the planned time instead of the real one; a NUL character caused a 500; API responses had no `Cache-Control`; an oversize body left the connection half-read; a database outage showed as a 500; `localhost` was refused when `PUBLIC_URL` used 127.0.0.1; the study runner broke on Windows paths.
- **Running locally:** Docker Compose project `relay` on http://127.0.0.1:4180 (http://localhost:4180 works too): db, app and backup all healthy.
- **pgvector upgrade done (22 Dec 2026):** live data moved from `relay_pgdata` (postgres:17-alpine) to `relay_pgdata_v2` (pgvector 0.8.1) by dump and restore. Row counts matched in every table, migrations 004–009 applied, the audit chain verifies, and existing sign-ins still work. Pre-upgrade dump: `backups/before-pgvector.dump`, restore-tested. The old `relay_pgdata` volume is kept as a fallback; remove it with `docker volume rm relay_pgdata` once Relay has run cleanly for a while.
- **Competitor sync retries (22 Dec 2026):** a failed competitor sync is retried after 2, 4, 8 and 16 minutes, then every 30 (`competitors.sync_failures`, migration 011); reconnecting a channel makes its competitors due at once. Before this, a failure counted as a sync and waited 6 hours. Migrations now run with the system context: forced row-level security had silently turned their data updates into no-ops. On the live database only 011's own update was affected, and it was applied by hand.
- **Workspace:** one account (the owner) exists. v1 data has been imported into its workspace: brand voice, the @moomba.231 Instagram channel, 4 competitors, follower history, 101 posts with metric history and 9 library images.
- **v1 is still live:** Compose project `relay-studio` on port 4173, volume `relay-studio_workspace`, code in `legacy-v1/`. It has not been stopped or changed.
- **Not in git:** secrets and private files: `.env`, `.env.relay`, `deploy/secrets/`, `Owner-Setup.txt`, `library/`, `backups/`, `post-ready/`, SQLite files. A fresh clone needs `node scripts/setup.mjs`, which regenerates `.env.relay` and the database passwords.

## Autopilot

### Where a person was needed, and what happens now

| Step | Before | With autopilot on |
| --- | --- | --- |
| What to post | Press Suggest a post | Planner: competitors' results, moved by the brand's own, rising themes and gaps. Themes: taste, ways to eat it, taking some along, festivals. Never health, protein or offers |
| When | Pick a time | The time of day that does best, or fixed hours |
| Festivals | Approve a draft | Greeted from signed lines on the day; moon dates the day after the announced one |
| Caption | Read and approve | Signed lines only |
| Photo and design | Choose, or try another | Signed photos, turn by turn |
| Checking the picture | Approve each one | Measured, last look, made again up to twice, then left out |
| Last look not possible | "Check it yourself" | Waits until it is possible; no look, no post |
| Scheduling | Approve | The signature |
| Failed publish | Press retry | Up to 4 tries within 2 hours, then left out |
| "Check the platform" | Look on Instagram | Relay looks on the account: found is recorded, not found after 30 minutes is left out. Never sent again |
| Safety stop | Turn back on | Starts again after 6, 72 or 48 hours by kind |
| Comments | Sign a second policy | Same switch; the owner's templates |
| Learning | None | Results of its own posts move the next choices |
| Instagram access | New token every 60 days | One system user token without an end date |

Still a person, always: turning it on, complaints (never answered by itself), comments without a template, private messages unless switched on, new products and photos, repeated blocks, 2028 festival dates, and keeping the computer on.

### How it works

- `src/modules/autopilot/lines.mjs` the lines; `words.mjs` the signed copy, putting posts together and the gate; `plan.mjs` what and when, and the stops; `run.mjs` the round every 30 seconds; `routes.mjs` the switch. Page: `web/autopilot.js`.
- The switch is a row in `automation_policies` (action `autopilot`). Its hash covers every signed word, photo and setting. Each planned post carries that hash, and the publisher compares it at the last moment, so a post made before a change cannot go out after it.
- `autopilot_posts` has one row per day and place. The key is the promise of never more than the number set.
- Publishing: every step is written only while the claim still holds the post (`attempts` is the fencing number), so a slow worker that lost its claim cannot publish or undo anything.
- A task of the worker that runs for more than 30 minutes ends the process, and Docker starts it again. The database driver can wait for ever on a connection that was cut in the middle of a transaction (a restarted container, a computer that slept); before this, that would have stopped everything silently.

### Nothing twice

The owner's rule: no repeated post, no repeated caption. `once.mjs` compares what a reader sees (capitals, spacing, marks, emoji and hashtags do not count).

- **Never again:** a whole caption, a first line together with its text, a finished picture (design, photos and words). Compared with every post in Relay, every post synced from the account, and `posted_once`. That table holds each once, by its key, and a post takes its keys in the same step that marks it as being sent. Two servers cannot both have them, and deleting posts or the channel frees nothing.
- **Comes back late:** a first line alone, with another text, product and picture, once all others that fit were used. Planned over 540 days: first after about 290 days at one post a day and 147 at two. With faults, deletions and new signatures, at 9 AM only: after about 250. Never within 150 posts while there is another.
- **Running out:** an email a month before first lines come back, another a month before nothing new is left. Then it stops. About 1,680 texts in each language: more than four years at one a day.
- **Greetings:** three texts for each festival, one a year. After that the day gets an ordinary post.
- **What may still look alike:** the same product photo with other words or in another design, the closing line and the hashtags. Short words on the picture take turns. A person can still post the same thing by hand. Posts on the account that are older than Relay's sync are not known to it.
- Calendar posts that Relay approves by itself are held for a person when their caption or picture was on the account before.

### Decisions worth knowing

- **Lines, not a model.** The claims check caught 16 of 45 unseen risky lines when the creator was built, and 3 of 50 new ones here (`npm run eval` prints both). A check that misses that many cannot stand alone, so nothing is written while it runs. The price is variety: 336 first lines in each language, 5 texts for each. More lines are the cheapest improvement: add them to `lines/<language>.txt`, one a row, then the owner signs again. The unit tests hold every rule for a line.
- **"Superfood" on the pack.** The Moomba pack art itself says "India's Ancient Superfood". Autopilot does not write it, but the pack in the picture shows it.
- **It does not read the news.** It would post a cheerful line on a day of national mourning. Stop now is the only answer to that.

### What was tested, and what only the real account can show

Tested against stand-ins that keep their own record of what went out: the process killed at every step of planning, publishing and replying; four workers at once; uploads that outlive their claim; stop, pause and new settings in the middle of an upload; the database cut off; daylight saving, midnight, moved time zones and wrong clocks; random orders of everything; weeks of running with Instagram, Claude, the picture maker and the computer failing; updating a database from versions 012 and 013; and small deliberate errors in the code, to see that the tests notice.

Not shown yet, because nothing was sent to Instagram or Claude:

- Real publishing, real error answers, and whether Instagram returns a caption exactly as sent (finding a post in doubt depends on it).
- What the real last look accepts and refuses.
- The real pack photos. Hindi close-ups sat just under the contrast limit with a noisy test photo: those are refused and another design is used.
- The never-ending token, in practice.
- How the page looks in a real browser.

### Going live in stages

1. Connect Instagram with the system user token, press Test, and see "Instagram access has no end date" on the Autopilot page.
2. Read the lines and look at the photos on the page. Turn it on with 1 post a day, just before the first planned time.
3. Watch the first three posts: picture, caption, tags, link in the closing line. Comment "price?" from another account and see the answer.
4. Turn the computer off during a planned time once, and see that the post is left out and the next one goes out.
5. Press Stop now once, and see that nothing goes out.
6. After a week without a surprise, leave it alone. Raise the number after looking at the results.

## Blocking: Instagram is disconnected

The Instagram access token expired on 21 Dec 2026 at 00:00 PST (Graph error 190, subcode 463). Both v1 and v2 use it, so neither can sync or publish. v2 now says the token has expired and how to reconnect, and every competitor says it is waiting on that channel, because competitor lookups (`business_discovery`) go through your own account's token. Once reconnected, Relay reads the new token's expiry and warns 7 days ahead.

1. Create a new long-lived token for the same Facebook Page and Instagram professional account: the Meta app dashboard or Graph API Explorer, then exchange it for a long-lived token.
2. In Relay go to Channels, open @moomba.231, Connect channel → Instagram. Enter the account ID, the new token, Graph version `v27.0`, and the Page ID for DMs. Relay validates the token before saving it.
3. If v1 should keep running until cutover, put the same token in `.env` as `IG_TOKEN` and restart v1.

Never paste a token into chat or commit it.

## Remaining tasks

### Product

All six product tasks from the December handoff are done:

1. **Expired tokens explained.** `src/channels/net.mjs` maps Meta error codes (190/463 expired, 460 password changed, 458 app removed, 459 security check, 467 revoked, 10 and 200–299 missing permission, rate limits, policy blocks) to distinct messages with the fix, stored on the channel as `error_code`.
2. **Token expiry warnings.** `debug_token` on connect and daily (`checkTokens` in `src/worker.mjs`); expiry stored on `channels`; banner on every page and a Token column on Channels; email to owners and admins 7 days and 1 day ahead. Threads tokens refresh automatically. Instagram and Facebook tokens made through Facebook Login cannot be refreshed without the app secret and a fresh login, so Relay warns instead. `debug_token` only describes tokens of an app you are a developer of; for others the expiry shows as unknown.
3. **Automated backups.** The `backup` service (README → Backups): daily dumps, 14-day retention, weekly restore test.
4. **HTTPS.** Caddy service behind `--profile https`; `setup.mjs --domain` (README → Serve over HTTPS).
5. **Email.** `SMTP_URL`/`MAIL_FROM` placeholders in `.env.relay`, an SMTP check at startup, Settings → Workspace → Email → Send test email. Mail failures no longer break sign-up, resets or invites.
6. **CI.** `.github/workflows/ci.yml`.

Still open:

- **Fill in email:** set `SMTP_URL` and `MAIL_FROM` in `.env.relay`, restart, then send a test email from Settings.
- **Turn on HTTPS:** needs a domain pointed at the machine (README → Serve over HTTPS).
- **Turn on clip reading:** `docker compose --profile ml up -d --build`, then `ML_URL=http://ml:8090` in `.env.relay` (README → Reading clips). Until then winning reels fall back to their cover.
- **Check the sorting (optional):** Intelligence → Winning posts → Check the sorting. Useful from the first few answers; there is no number to reach.
- **Not verified live:** the winner reads and sorting were tested with stand-ins for Claude and Meta; frames and speech were tested on real clips. `npm run eval -- --live` scores the real sorting on 22 captions.
- **Not verified against live Meta:** everything above was tested against recorded Graph responses only. After reconnecting Instagram, use Test on the channel once and check the Token column shows a date.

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

- Look at the Creator page, the picture screen, the composer's file list and the new Intelligence sections in a real browser at phone, tablet and desktop width: they were tested without one.
- Test on real phones at 360–390 px. Automated checks ran at 500 px (Chrome's minimum window width): all 18 routes, no horizontal overflow, phone layout active.
- The 21st `check` review was skipped (it needs every UI file pasted in). The Impeccable detector ran and flagged two items, both intentional:
  - Hatched "awaiting approval" bars: a non-colour status cue.
  - The logo mark drawn with box-shadows.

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
