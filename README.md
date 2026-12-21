# Relay

Plan, approve, publish and measure social content across Instagram, Facebook, Threads, LinkedIn, X, Bluesky and Mastodon, benchmarked against competitors, from one workspace.

## Run it

Needs Docker Desktop and Node 24 (Node only for the one-time setup script).

```sh
node scripts/setup.mjs          # generates secrets; safe to re-run, keeps existing values
docker compose up -d --build    # http://127.0.0.1:4180
```

Open the address, create your account and workspace. The first account owns the workspace.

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
| `AI_MODEL_FAST` / `AI_MODEL_SMART` | `claude-haiku-5-5` / `claude-sonnet-5-5` | Short tasks (captions, replies) use the fast model, analysis and briefs the smart one. |
| `SMTP_URL`, `MAIL_FROM` | unset | Without SMTP, invitation and reset links are shown in the app and new accounts are verified automatically. |

After editing, apply with `docker compose up -d app`.

## Day to day

```sh
docker compose ps                     # both services should say (healthy)
docker compose logs -f app            # one JSON line per request; no bodies, tokens or cookies
docker compose up -d --build app      # deploy a code change; migrations run on start
```

### Backups

```sh
docker compose exec -T db pg_dump -U postgres -Fc relay > backups/relay-$(date +%Y%m%d).dump
```

Restore into an empty volume:

```sh
docker compose exec -T db pg_restore -U postgres -d relay --clean --if-exists < backups/relay-YYYYMMDD.dump
```

### Importing Relay v1

Copy the v1 data out of its container (it keeps running), then import into your v2 workspace. Your workspace id is the `id` returned by http://127.0.0.1:4180/api/v1/org while signed in.

```sh
mkdir -p v1-export && docker cp relay-studio-relay-1:/data/. v1-export/
docker compose run --rm -v "$PWD/v1-export:/import" -v "$PWD/library:/library:ro" -v "$PWD/.env:/v1.env:ro" \
  app node scripts/migrate-v1.mjs --sqlite /import/studio.sqlite --org <workspace id> --v1-env /v1.env --library /library
```

In PowerShell use `${PWD}` in place of `$PWD`; in Git Bash prefix the command with `MSYS_NO_PATHCONV=1`.

It imports the brand voice, the Instagram channel (credentials encrypted), competitors, follower history, every measured post with its metric history, and the library images. Running it twice changes nothing.

## Security

- **Accounts:** scrypt password hashing, passwords of 12+ characters that are not common and do not contain the email name, lockout after 5 failures, optional TOTP two-factor with single-use recovery codes, sessions stored only as SHA-256 hashes in an HttpOnly SameSite cookie with 12-hour idle and 14-day absolute expiry.
- **Roles:** owner, admin, manager, creator, analyst, viewer. Every API route declares the permission it needs; the matrix is in `src/modules/rbac.mjs` and shown on the Team page.
- **Tenancy:** Postgres row-level security is forced on every workspace table, including the audit log. The app connects as `relay_app`, which is not a superuser and cannot bypass it, so a missing filter in code still returns nothing from another workspace.
- **Audit log:** append-only (a trigger rejects updates and deletes) and hash-chained per workspace; Audit log → Verify integrity recomputes the chain.
- **Rate limits:** token buckets checked before a request body is read. Per-IP and per-user buckets live in memory; sign-in, sign-up and other sensitive routes use an atomic Postgres bucket shared by every replica. Responses over the limit get 429 with `Retry-After`.
- **HTTP:** strict CSP with no inline script or style, `frame-ancestors 'none'`, Origin checks on every state-changing request, Host allowlist, no-referrer.
- **Containers:** pinned image digests; the app runs as a non-root user on a read-only filesystem with all Linux capabilities dropped; Postgres has no published port and sits on a network with no internet route.
- **Credentials:** channel tokens are encrypted with AES-256-GCM and never returned by the API.

## Architecture

One Node 24 process (no framework, three dependencies) serves the API, the web app and the background workers; Postgres 17 holds all state.

```
src/server.mjs        wiring: config, database, modules, workers
src/http.mjs          router, security headers, limits, static files with content hashes
src/worker.mjs        publishing, syncing, auto-replies, weekly briefs (FOR UPDATE SKIP LOCKED, safe with replicas)
src/modules/          auth, orgs, rbac, audit, channels, content, analytics, intelligence, inbox, ai
src/channels/         one adapter per network behind a common interface
src/migrations/       plain SQL, applied in order under an advisory lock
web/                  ES modules and one stylesheet, no build step; every file is served with an immutable hash
```

Adding a network means one adapter in `src/channels/index.mjs`: its fields, character limit and `publish` / `profile` / `media` functions. The rest of the product picks it up from the platform catalogue.

## Tests

```sh
docker run -d --name relay-test-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 postgres:17-alpine
docker exec relay-test-pg psql -U postgres -c "create role relay_app login password 'apppw'"
npm test
```

Covers sign-up, sign-in, lockout, two-factor, invitations, roles, workspace isolation, the audit chain, rate limits, encryption, publishing and review, analytics, the planner, campaigns, inbox-to-lead flow and media handling.
