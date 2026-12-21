# Relay system design

Relay runs one Node process and one SQLite writer per brand deployment. Browser requests and timed jobs share the same application services. There is one container, one release and one backup boundary.

```mermaid
flowchart LR
    UI[Browser UI] -->|Same-origin REST| API[HTTP and access control]
    API -->|Reads| Store[Storage]
    API -->|Validated writes| Worker[Automation coordinator]
    Timer[Timers] --> Worker
    Worker --> Campaigns[Campaigns and leads]
    Worker --> Instagram
    Worker --> Claude
    Campaigns --> Mastodon
    Campaigns --> Claude
    Worker --> Store
    Store --> DB[(SQLite volume)]
```

## Boundaries

- **frontend** renders the dashboard, sign-in, history and editing forms. The browser receives no API credentials. The HTTP adapter serves only explicitly mapped files.
- **contract.mjs** defines REST paths, verbs, allowed fields and request serialization. Browser and server share this contract. Server-side checks apply independently of the UI.
- **server.mjs** loads configuration, selects the account, assembles dependencies and coordinates shutdown.
- **modules/http.mjs** implements the resource API, request limits, conditional reads and revision checks. **access.mjs** stores a salted scrypt digest, throttles login attempts and manages in-memory HttpOnly, SameSite=Strict cookies.
- **modules/automation.mjs** serializes changes and timers. Competitor sync reads up to three accounts concurrently. Timers coalesce when a previous task is pending. Slow upstream requests can delay subsequent writes. Cached dashboard reads remain available.
- **modules/campaigns.mjs** handles planning, bulk approvals, leads, assets, rule state and Mastodon posts. **instagram.mjs** and **claude.mjs** isolate provider requests.
- **modules/storage.mjs** commits workspace JSON, revision, daily audience observations, post archive, changes and Claude briefs in the same SQLite transaction. WAL and full synchronization are enabled. Each account has a distinct workspace key. A permalink identifies a post when available, followed by the provider ID or timestamp. Follower samples use the final observation of each UTC date. Unchanged interactions do not add measurements. Missing counts are nullable. A post leaving the recent feed stays archived.

- **editorial.mjs** checkpoints strategy, writing, review and one possible revision with a second review. The worker uses separate model calls with bounded attempts. Generated text passes through application checks before scheduling. A review cannot guarantee factual accuracy.
- **intelligence.mjs** derives observed posting patterns and recurring hashtags. **benchmarks.mjs** ranks posts against earlier examples of the same format.
- **photos.mjs** maps local JPEGs to content hashes. **image-link.mjs** starts a separate temporary server for a single image during publication. The dashboard stays bound to loopback. Compose mounts configuration as a read-only file and media as a read-only directory.

## REST contract

All paths below use the prefix `/api/v1`. GET `/health` is outside that prefix. The session status and health endpoints require no login. All workspace data requires an authenticated session. Send JSON for writes, including an empty object for actions without fields. Use the exact browser origin from the loopback URL. Use one hostname consistently because 127.0.0.1 and localhost have separate cookies.

| Method | Resource | Purpose |
|---|---|---|
| GET | /session | Check authentication and first-run status |
| POST | /session | Create the owner with setup=true and code when required or sign in with setup=false and password |
| DELETE | /session | Invalidate this session |
| GET | /workspace | Current dashboard, revision, capabilities and history index |
| GET | /posts, /campaigns, /brand, /competitors, /assets, /messages, /leads, /rules | Read one workspace collection or brand |
| POST | /posts, /campaigns, /competitors, /assets, /rules | Create a resource |
| PUT | /posts/{id}, /leads/{id}, /brand | Update an editable post, deal or brand |
| DELETE | /posts/{id}, /competitors/{handle}, /assets/{id}, /rules/{id} | Remove an item or stop tracking |
| POST or DELETE | /campaigns/{id}/approvals | Approve drafts or return scheduled posts to drafts |
| POST | /messages/{id}/replies, /demo/messages | Send a reply or simulate inbound text |
| POST | /syncs, /reports | Refresh profiles or generate a billable Claude brief |
| PUT | /reports/schedule, /automation | Set weekly reports with enabled boolean or pause with value yes/no |
| GET | /photos/{hash}, /comments | Authenticated JPEG or comments |
| POST | /comments/{id}/replies | Submit a public comment reply |
| POST | /captions | Start a Claude draft for an asset |
| PUT or DELETE | /editorial | Configure or stop a series |
| GET | /archive?handle=NAME&offset=0 | Read 25 archived posts with first and latest changed counts |
| GET | /archive?brief=TIMESTAMP | Read a saved report by creation time in milliseconds |

GET workspace returns an ETag. Supply it as If-Match on all workspace mutations. A successful write returns the refreshed workspace. If-None-Match allows an unchanged dashboard read to return 304. The server checks the expected version again inside the serialized writer. Re-read and review changes on 412. A missing precondition produces 428. The browser keeps the editor open on conflicts.

Invalid bodies return 400, expired sessions 401, oversized bodies 413 and rate limits 429. Writes accept up to 20,000 bytes. One server permits eight pending commands, 100 writes per minute, four user-triggered AI operations and two manual syncs per minute. Do not automatically retry external side effects after a lost response.

## Reliability and scope

Publishing checkpoints are saved before outbound calls. An interrupted publish requires verification on the platform. An attempted reply stays marked after an uncertain outcome. The application does not guarantee exactly-once delivery. Do not scale this service to multiple replicas. The full workspace document is still rewritten on state changes, and the dashboard includes all current messages and queued posts. Monitor growth before large deployments. A public service would need a separate threat model, access roles, TLS, retention rules, monitoring and load testing.

Compose publishes only to IPv4 loopback. Use a trusted single-user machine. The first owner registration has no external identity verification. Other local processes and Docker administrators are inside the trust boundary. Database files, backups and environment secrets require host-level protection. Session cookies use local HTTP. Never expose this installation through a public tunnel. Treat competitor captions and AI output as untrusted. Review generated posts, especially offers, pricing and factual claims, before scheduling them.
