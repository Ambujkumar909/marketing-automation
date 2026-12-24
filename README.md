# Relay

Plan, approve, publish and measure social content across Instagram, Facebook, Threads, LinkedIn, X, Bluesky and Mastodon, benchmarked against competitors, from one workspace.

## Run it

Needs Docker Desktop and Node 24 (Node only for the one-time setup script).

```sh
node scripts/setup.mjs          # generates secrets; safe to re-run, keeps existing values
docker compose up -d --build    # http://127.0.0.1:4180
```

Open the address, create your account and workspace. The first account owns the workspace.

On a Linux host, run setup with `sudo` (or run the two `chown` commands it prints): the database and app containers read their secret files as their own users. Docker Desktop on Windows and macOS needs nothing extra. After updating from a version that used the `postgres:17-alpine` database image, run setup again: the new image runs Postgres as a different user (uid 999, was 70), and setup moves the file to it.

`setup.mjs` writes three files that never leave this machine and are git-ignored:

| File | Holds |
| --- | --- |
| `.env.relay` | App settings and secrets (mounted into the container as a secret file, never as environment variables) |
| `deploy/secrets/db_root` | Postgres superuser password, used only by the database container |
| `deploy/secrets/db_app` | Password for `relay_app`, the role the app connects as |

### Settings in `.env.relay`

| Key | Default | Notes |
| --- | --- | --- |
| `APP_SECRET` | generated | 32 random bytes, base64. Encrypts channel credentials and signs links. Changing it makes stored credentials unreadable. |
| `DATABASE_URL` | generated | Points at the `db` service. |
| `PUBLIC_URL` | `http://127.0.0.1:4180` | The address people use. With `https://` cookies become `__Host-` and Secure, and Instagram fetches media from Relay directly. |
| `ALLOWED_HOSTS` | `localhost:4180` | Extra `Host` values to accept, comma separated. Requests for any other host get 421. |
| `SIGNUP` | `open` | `invite` closes public sign-up; people join through invitations only. |
| `ANTHROPIC_API_KEY` | copied from `.env` | Enables AI drafts, replies, post explanations and briefs. Without it those buttons explain that AI is not configured. |
| `INTEL_ANALYSIS` | `lean` | How each post is analysed: `lean` (504 px image, one Haiku retry; the cost study's pick) or `full` (768 px, all fields, Sonnet on a second failure). Already-analysed posts are not redone when this changes. |
| `AI_MODEL_FAST` / `AI_MODEL_SMART` | `claude-haiku-5-5` / `claude-sonnet-5-5` | Short tasks (captions, replies) use the fast model, analysis and briefs the smart one. |
| `ML_URL` | unset | Address of the local ML service (`ml/`), for example `http://ml:8090`. Turns on text embeddings for hybrid search, image shrinking before analysis, and reading winning clips (frames and speech). Without it, search uses full text alone and clips fall back to their cover. |
| `RENDERER_URL` | `http://renderer:8091` in Docker | Address of the picture maker. `off` turns it off: posts then get a brief for the picture, as before. |
| `SMTP_URL`, `MAIL_FROM` | empty | For example `smtps://user:password@smtp.example.com:465` and `Relay <relay@example.com>`. Without SMTP, invitation and reset links are shown in the app and new accounts are verified automatically. The app checks the SMTP login at startup and logs the result; Settings → Workspace → Email sends you a test message. |
| `TRUST_PROXY` | unset | `1` when a reverse proxy (the Caddy service) sits in front, so rate limits and the audit log use the visitor's address. `setup.mjs --domain` sets it. |

After editing, apply with `docker compose up -d app`.

## Day to day

```sh
docker compose ps                     # every service should say (healthy)
docker compose logs -f app            # one JSON line per request; no bodies, tokens or cookies
docker compose up -d --build app      # deploy a code change; migrations run on start
```

### Backups

The `backup` service dumps the database to `./backups/relay-YYYYMMDD-HHMMSS.dump` when it starts and every 24 hours after, deletes dumps older than 14 days (always keeping the 3 newest), and once a week restores the newest dump into a scratch database to prove it works. The result of the last restore test is in `backups/last-restore-test.txt`; the service shows `(unhealthy)` in `docker compose ps` if no recent dump exists. Copy `./backups` somewhere off this machine too.

| Setting (shell or `.env`) | Default |
| --- | --- |
| `BACKUP_INTERVAL_HOURS` | `24` |
| `BACKUP_KEEP_DAYS` | `14` |
| `BACKUP_RESTORE_TEST_DAYS` | `7` |

```sh
docker compose exec backup sh /usr/local/bin/relay-backup.sh once           # back up now
docker compose exec backup sh /usr/local/bin/relay-backup.sh restore-test   # test the newest dump now
```

Restore a dump (this replaces the current data):

```sh
docker compose stop app
docker compose exec -T db pg_restore -U postgres -d relay --clean --if-exists < backups/relay-YYYYMMDD-HHMMSS.dump
docker compose start app
```

### Serve over HTTPS

For public use, put the bundled Caddy service in front. It gets and renews a certificate by itself.

1. Point a domain's DNS at this machine and open ports 80 and 443.
2. `node scripts/setup.mjs --domain relay.example.com`. This writes `deploy/caddy/site.env`, sets `PUBLIC_URL=https://relay.example.com` and `TRUST_PROXY=1` in `.env.relay`.
3. `docker compose --profile https up -d --build`

With an `https://` address, cookies become `__Host-` and Secure, the browser gets HSTS, and Instagram fetches media from Relay through short-lived signed links instead of a temporary tunnel. Use the domain from then on: `127.0.0.1:4180` still answers on this machine but is no longer an allowed address unless you add it to `ALLOWED_HOSTS`.

### Importing Relay v1

Copy the v1 data out of its container (it keeps running), then import into your v2 workspace. Your workspace id is the `id` returned by http://127.0.0.1:4180/api/v1/org while signed in.

```sh
mkdir -p v1-export && docker cp relay-studio-relay-1:/data/. v1-export/
docker compose run --rm -v "$PWD/v1-export:/import" -v "$PWD/library:/library:ro" -v "$PWD/.env:/v1.env:ro" \
  app node scripts/migrate-v1.mjs --sqlite /import/studio.sqlite --org <workspace id> --v1-env /v1.env --library /library
```

In PowerShell use `${PWD}` in place of `$PWD`; in Git Bash prefix the command with `MSYS_NO_PATHCONV=1`.

It imports the brand voice, the Instagram channel (credentials encrypted), competitors, follower history, every measured post with its metric history, and the library images. Running it twice changes nothing.

### Upgrading to pgvector

Competitor intelligence needs the `pgvector` extension, so the database image changed from `postgres:17-alpine` to `pgvector/pgvector:0.8.1-pg17`. New volumes get the extension automatically. An existing volume must be moved with a dump and restore, not by switching the image in place: the new image uses a different C library, so text sort order changes and existing indexes would be wrong.

Run step 1 before pulling this version; the rest after.

```sh
# 1. With the old version still running: dump the database.
docker compose exec -T db pg_dump -U postgres -Fc relay > backups/before-pgvector.dump
# 2. Pull the new version, then start only the database. It uses a new volume (pgdata_v2);
#    the old one (relay_pgdata) is left as it was.
docker compose stop app
docker compose up -d db
# 3. Restore into the new database. initdb already created relay, relay_app and the extension.
docker compose exec -T db pg_restore -U postgres -d relay --no-owner --role relay_app < backups/before-pgvector.dump
# 4. Start everything; the new migration runs on start.
docker compose up -d --build
```

If the app stops at start with "The pgvector extension is missing", run `docker compose exec db psql -U postgres -d relay -c 'create extension vector'` and start it again. Keep the old `relay_pgdata` volume until Relay has run cleanly for a while; to go back, restore the earlier compose file.

### Reading clips and searching by meaning (the ML service)

```sh
docker compose --profile ml up -d --build   # first build downloads about 2 GB
# add ML_URL=http://ml:8090 to .env.relay, then:
docker compose up -d app
```

It runs on the processor, needs up to 3 GB of memory and has no route to the internet. Text embeddings, image shrinking and clip reading happen here; nothing is stored. Speech in a 30-second clip takes a few seconds on 4 cores. `WHISPER_MODEL=base` (set before the build) is faster and less exact; `off` reads frames only.

### Making pictures and carousels

The `renderer` service draws them. It starts with everything else, uses up to 1.5 GB of memory and two processor cores (`RENDERER_CPUS`, set in the shell or `.env`), and has no internet, no keys and no database access.

Set it up once under **Creator**:

1. **Products:** one entry per flavour, spelled as on the pack, with the pack's main colour.
2. **Photos:** upload in Media. The best pack picture is the designer's PNG with a clear background: it needs no cutting out. Close-ups, bowls and people eating add more kinds of posts. A finished poster is not used, because its words are part of the picture.
3. **Claims:** add only what a lab report, certificate or label proves. The list starts empty. Words such as healthy, natural or high protein are refused without an entry; words no food may use (cures, detox) are refused always.
4. **Look:** logo, company line and the language on pictures.

Then **Suggest a post** writes the caption, makes the picture and puts the post in Approvals. In the picture screen a person can try another idea, change the words or approve. Packs, food and people always come from your photos; AI only writes words and takes a last look at the result. A picture takes under a second to draw, and one or two seconds with the AI calls (about $0.0003 with Haiku).

A person approves every picture. Creator → Look has a switch that lets calendar publishing schedule finished ones; it is off.

**Cutting packs out of ordinary photos** is optional, because the model needs about 7 GB of memory while it works. A person approves every cutout.

```sh
CUTOUT=on ML_MEMORY=9g docker compose --profile ml up -d --build ml
```

**Reels:** upload a finished MP4 or MOV of up to 200 MB in Media. Relay converts it to what Instagram accepts, warns about black or silent stretches, and offers cover pictures. In the post you can add a song from Instagram's own library. Relay does not generate video; `src/modules/creative/video.mjs` is the one place where a video service would plug in, and none is connected.

### Autopilot: posting with nobody in between

**Autopilot** (in the menu) plans, makes, checks and publishes image posts and carousels by itself, greets festivals and answers simple comments. One switch turns it on. It is off until an owner or admin does that, and **Stop now** ends it at once.

What it needs once:

1. **Instagram:** connected under Channels with access that does not run out (see below).
2. **Photos:** at least one approved pack picture per product, best a PNG with a clear background; close-ups, bowls and people eating make the posts vary.
3. **Names:** brand name, closing line (Settings → Brand voice), product names, company line, logo and language (Creator → Look). No claim, price or percentage may be in them.
4. **Replies:** your answers to common comments (Settings → Automation). A topic without one is never answered.
5. **Email:** `SMTP_URL`, so you hear about it when it stops.
6. **The switch:** choose 1 to 4 posts a day, times (or leave them to Relay), pictures or carousels and products. Look at the photos and lines on the page, take the tick off any line you do not like, and turn it on.

How it stays safe without a reviewer:

- **Words:** no model writes anything. Posts are put together from a fixed list of lines (English, Hinglish or Hindi) and your names. Switching it on signs a copy of the lines, names, photos, logo and account, and a post that cannot be rebuilt from that copy letter for letter is refused. New photos or changed names are used only after you save the settings again.
- **Pictures:** the pack always comes from your photo. Relay measures the result, and Claude takes one last look. Anything doubtful is made again with other words and photos, at most three times, and then left out.
- **Numbers:** never more than you set on one day, three hours apart, and nothing more than two hours late, so there is no burst after the computer was off.
- **Nothing twice:** no caption, no first line with its text and no finished picture is ever posted a second time, compared with everything posted through Relay or synced from the account. Capitals, emoji and hashtags make no new caption. Each language has 336 first lines and 5 texts for each: at one post a day a first line comes back after about nine months, at two a day after about five, always with another text. Relay tells you a month before. Deleting a post does not free its words, and when nothing new is left it stops instead of repeating. A person can still post the same thing by hand.
- **Stops:** it pauses by itself after three failed posts in a row (6 hours), three weak posts (3 days) or a block by Instagram (2 days), and then starts again. It waits for you after three complaints on one post, the third stop for failed posts in a week, or the third block in a month.

A person who changes one of its posts takes that post over. Private messages stay off; they have their own switch under Settings → Automation.

**Instagram access that lasts.** A token from a normal Facebook login ends after about 60 days; with the app ID and secret Relay renews it, but Meta still ends access to the data 90 days after you last used the app. A **system user** token from Meta Business settings (Users → System users → Generate token, expiry "Never", with the Page and the app assigned) has neither end. Relay shows on the Autopilot page which kind you have.

**The computer must be on.** Relay posts from the machine it runs on. After a restart it carries on by itself if Docker starts with the machine: Docker Desktop → Settings → General → Start Docker Desktop when you sign in. Posts missed while it was off are left out.

**Cost:** one Haiku look per picture, about 1,050 tokens in and 30 out, $0.00012. With retries about 1.5 looks a post: under ₹1 a month at one post a day.

### Winning posts and ads

Intelligence → Winning posts lists the competitor posts worth copying, each with its shot list. When Instagram keeps a video back, open the post and upload a screen recording or screenshots. Rules for a winner holds the numbers. Ads worth a look takes ads you copy from Meta's Ad Library by hand.

### Correcting the sorting (optional)

Relay sorts every post by itself. If a winner is the wrong kind, open it and change Kind of post. To see how often the sorting is right, use Intelligence → Winning posts → Check the sorting: Relay picks posts at random and shows the result from your first answer on. Your answers replace Relay's at once.

## Security

- **Accounts:** scrypt password hashing, passwords of 12+ characters that are not common and do not contain the email name, lockout after 5 failures, optional TOTP two-factor with single-use recovery codes, sessions stored only as SHA-256 hashes in an HttpOnly SameSite cookie with a 30-day expiry that every use extends, so people stay signed in until they sign out or stay away for 30 days. Changing or resetting a password ends the other sessions.
- **Roles:** owner, admin, manager, creator, analyst, viewer. Every API route declares the permission it needs; the matrix is in `src/modules/rbac.mjs` and shown on the Team page.
- **Tenancy:** Postgres row-level security is forced on every workspace table, including the audit log. The app connects as `relay_app`, which is not a superuser and cannot bypass it, so a missing filter in code still returns nothing from another workspace.
- **Audit log:** append-only (a trigger rejects updates and deletes) and hash-chained per workspace; Audit log → Verify integrity recomputes the chain.
- **Rate limits:** token buckets checked before a request body is read. Per-IP and per-user buckets live in memory; sign-in, sign-up and other sensitive routes use an atomic Postgres bucket shared by every replica. Responses over the limit get 429 with `Retry-After`.
- **HTTP:** strict CSP with no inline script or style, `frame-ancestors 'none'`, Origin checks on every state-changing request, Host allowlist, no-referrer.
- **Containers:** pinned image digests; the app runs as a non-root user on a read-only filesystem with all Linux capabilities dropped; Postgres has no published port and sits on a network with no internet route.
- **Credentials:** channel tokens are encrypted with AES-256-GCM and never returned by the API.
- **Token health:** for Instagram and Facebook, Relay asks Meta (`debug_token`) when the token expires, on connect and daily. Owners and admins get an email 7 days and 1 day ahead, and every page shows a banner. Threads access is renewed automatically. Instagram, Facebook, LinkedIn and X are too when the optional renewal details (Meta app ID and secret, or refresh token and client details) are given on connect; without them the network's own expiry applies. When Meta rejects a token, the channel says why (expired, password changed, permission missing, app removed) and what to do.

## Architecture

One Node 24 process (no framework, three dependencies) serves the API, the web app and the background workers; Postgres 17 holds all state. Drawing runs in a second, sealed container.

```
src/server.mjs        wiring: config, database, modules, workers
src/http.mjs          router, security headers, limits, static files with content hashes
src/worker.mjs        publishing, syncing, auto-replies, weekly briefs (FOR UPDATE SKIP LOCKED, safe with replicas)
src/modules/          auth, orgs, rbac, audit, channels, content, analytics, intelligence, inbox, ai
src/modules/creative/ pictures: which design, words and their checks, the job, the renderer client
renderer/             the picture maker: a separate container that only draws (Skia, FFmpeg)
src/channels/         one adapter per network behind a common interface
src/migrations/       plain SQL, applied in order under an advisory lock
web/                  ES modules and one stylesheet, no build step; every file is served with an immutable hash
```

Adding a network means one adapter in `src/channels/index.mjs`: its fields, character limit and `publish` / `profile` / `media` functions. The rest of the product picks it up from the platform catalogue.

## Tests

GitHub Actions runs the suite on every push to `main` and every pull request (`.github/workflows/ci.yml`). Locally:

```sh
docker run -d --name relay-test-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 pgvector/pgvector:0.8.1-pg17
docker exec relay-test-pg psql -U postgres -c "create role relay_app login password 'apppw'"
npm test
```

The picture maker has its own tests, run in its container with no network:

```sh
docker compose build renderer
docker run --rm --network none --tmpfs /tmp -v "$PWD/renderer/test:/app/renderer/test:ro" -v "$PWD/src:/app/src:ro" relay-renderer:1 node --test "test/*.test.mjs"
```

They compare every design with a saved picture. After a wanted change, raise the design's `version` in `src/modules/creative/templates.mjs` and save new ones with `npm run golden` in `renderer/`.

Covers sign-up, sign-in, lockout, two-factor, invitations, roles, workspace isolation, the audit chain, rate limits, encryption, publishing and review, analytics, the planner, campaigns, inbox-to-lead flow and media handling. Instagram, Threads and token-health code runs against a mocked Graph API (`test/graph-mock.mjs`), and email against an in-process SMTP catcher; no test needs a live token or network access.
