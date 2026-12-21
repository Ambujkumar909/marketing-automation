# Relay AI competitor intelligence: research and system design

As of 21 December 2026. Status: proposal, built in phases (section 12).

## 1. Summary

Relay can capture competitor photos and reels, understand them, sort them into categories, show them settling into those categories in an animated 3D view, keep only embeddings and summaries after 3 days (reels) and 7 days (photos), and run most marketing work without a person in the loop. The design below does all of that, with five corrections to the original ask:

| Ask | What this design does instead | Why |
| --- | --- | --- |
| Capture reels as video | Take the video only when Instagram gives a file, cut it into a few frames straight away, and never keep the video itself | Since 30 July 2026 Instagram leaves out `media_url` for reels with licensed or copyrighted audio and for reels whose owner turned downloads off, on exactly the endpoint Relay uses for competitors ([Meta changelog](https://developers.facebook.com/documentation/instagram-platform/changelog), [summary](https://bir.ch/ad-api-changes/changes/meta-ads-instagram-media-url-copyright-omission/index.md)). Most food-brand reels use trending audio, so many reels arrive as thumbnail + caption only. |
| Use "jev" (V-JEPA 2) to categorise | SigLIP 2 for visual embeddings, Claude Haiku 5.5 vision for the semantic summary and labels; V-JEPA 2 stays an optional later experiment | V-JEPA 2 has no text side: it gives motion-aware video features, and turning them into categories needs a trained probe and labelled reels ([paper](https://arxiv.org/abs/2506.09985)). It answers "how does this clip move", not "what is this post about". |
| Delete reels after 3 days, photos after 7 | Keep the windows as hard limits, but delete the raw file as soon as it is processed; only small frames and thumbnails wait out the window | Less copied content held, less storage, and it fits Meta's rule to delete Platform Data once it is no longer needed ([Platform Terms 3.d.i](https://developers.facebook.com/terms/dfc_platform_terms/)). |
| A "mind-blowing" 3D churn | Yes, drawn on a plain canvas with Relay's own code, posts entering at the centre and settling into fixed category "brackets" | No new library, works under the strict CSP, fast on phones; a fixed layout means a post stays where people last saw it. |
| 100% automatic, 0% human | Four autonomy levels per action. Observing, recommending and drafting run fully automatic from day one. Publishing and replying run automatic only for actions that pass an evaluation gate and a standing policy the owner signs | Auto-publishing food content carries legal risk (health claims, ASCI ad rules), Meta account risk, and brand risk. "Nothing publishes without an approved post" stays true: a policy, not a person, approves, and the audit log names the policy. |

Top recommendations:

1. Use the official Graph API only. No scraping of Instagram (section 3).
2. One Postgres: `pgvector` inside the existing database, so row-level security, backups and deletes cover vectors too (section 6).
3. Claude Haiku 5.5 does per-post understanding (about ₹0.04 a post); Sonnet 5.5 only writes counter-posts and briefs (section 10).
4. Every AI step ships with a labelled golden set and a pass threshold, run in CI. An action cannot move up an autonomy level until its eval passes (section 8.4).

## 2. Where Relay is today

Relay v2 is a Node 24 modular monolith with Postgres 17, forced row-level security on every workspace table, a vanilla ES-module front end with no build step, and a strict CSP (`script-src 'self'`, `img-src 'self' data: blob:`). The parts this design builds on:

- `src/channels/index.mjs` reads competitor profiles. Instagram uses `business_discovery` through the brand's own token and asks for `id, caption, like_count, comments_count, media_type, permalink, timestamp` on the last 25 posts. No image or video is fetched.
- `media` holds every observed post (own and competitor) with metrics; `media_metrics` keeps the history.
- `src/modules/intelligence.mjs` computes cadence, best time slots and format lift from those numbers.
- `src/modules/ai.mjs` wraps Claude with JSON-schema outputs, a daily request cap per workspace (`orgs.ai_daily_limit`) and an `ai_usage` log. Haiku 5.5 for small tasks, Sonnet 5.5 for analysis, nothing higher (HANDOFF rule).
- `src/modules/inbox.mjs` detects buying intent with a keyword list and auto-replies to DMs by keyword rule when the workspace is not paused (`orgs.paused` is the existing kill switch).
- `src/worker.mjs` claims jobs with `FOR UPDATE SKIP LOCKED`, so several replicas are safe.
- The audit log is append-only and hash-chained.

The Instagram token expired on 21 December 2026, so live competitor sync is down until the owner reconnects. Everything below is built and tested against mocked Meta responses.

## 3. Capturing competitor photos and reels

### 3.1 Instagram (the main source)

Relay reads competitors through `business_discovery`, which needs a token with `instagram_basic`, `instagram_manage_insights` and `pages_read_engagement` ([reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/business_discovery)). Facts that shape the design:

- It returns other accounts' media through field expansion only; "performing a GET on any returned IG Media will fail" ([guide](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/business-discovery)). So every field must be asked for in the one discovery call: add `media_url`, `thumbnail_url`, `media_product_type`, `children{media_type,media_url,thumbnail_url}` to today's field list.
- `media_url` is missing for videos with copyrighted or licensed audio and for reels whose owner disabled downloads. The response is still 200 and `permalink`, `caption`, `timestamp` are unchanged ([changelog summary](https://bir.ch/ad-api-changes/changes/meta-ads-instagram-media-url-copyright-omission/index.md)). Design consequence: `media_url` is optional everywhere; a reel without it is understood from thumbnail + caption + metrics, and the record says so (`capture_level = 'thumbnail'`).
- Age-gated accounts return nothing (a liquor brand would be invisible).
- Business Discovery counts against Platform Rate Limits, not the per-account Business Use Case limit ([rate limiting](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/)). Moomba's load (4 competitors every 6 hours, 25 posts each) is tiny. At 100 workspaces each workspace uses its own token, so the per-user part scales with workspaces.
- CDN links in `media_url` are signed and expire, so the fetch must happen in the same sync, not later.

Terms. The Meta Platform Terms forbid processing Platform Data "to perform, facilitate, or provide tools for surveillance" (3.a.iii), to "build or augment user profiles" without consent (3.a.v), and "materially changing the scope of Processing" without re-review (3.a.vii); data must be deleted when no longer needed (3.d.i) ([Platform Terms](https://developers.facebook.com/terms/dfc_platform_terms/)). Reading business accounts' public posts to benchmark them is the documented purpose of Business Discovery; profiling the people who comment on them is not. So:

- Relay captures posts of business accounts only, never commenters' identities from competitor posts.
- No model is trained on competitor content. Embeddings are computed by off-the-shelf models; the categoriser is nearest-neighbour plus prompting, not fine-tuning.
- If the Meta app went through App Review for "competitor benchmarking", adding AI analysis of images may count as a material change: re-check the app's use case description before launch (open decision D3).

Scraping. Instagram's terms bar "collecting information you aren't supposed to have access to" ([Instagram terms FAQ](https://about.instagram.com/blog/announcements/instagram-community-terms-of-use-faqs)), and the Platform Terms bind the app. Scraping reels to get the audio that the API withholds would risk the brand's Meta app and account, which also runs publishing and DMs. Recommendation: no scraping. Where audio matters (hook lab), Relay works from the brand's own reels, which it can read in full.

### 3.2 Bluesky and Mastodon

Both already have public competitor reads in Relay.

- Mastodon: each status has `media_attachments` with `url`, `preview_url` and `type` (`image`, `gifv`, `video`, `audio`); `url` "may be null if the file is still being processed" ([MediaAttachment](https://docs.joinmastodon.org/entities/MediaAttachment/)). Instance rules vary; fetch at most what the post shows, from the post's own server.
- Bluesky: the public AppView already used by Relay returns image embeds with thumbnail and full-size CDN links and video embeds as an HLS playlist plus thumbnail. (This environment could not reach the Bluesky API to confirm the field names; Phase 1 checks them against a recorded response before relying on them.)

### 3.3 Capture pipeline

```
sync (every 6 h) ──► media row (+ media_url, thumbnail_url, product_type)
       │
       └─► capture job per new post ──► fetch image / video (size-capped, https only, CDN host allow-list)
                                         ├─ image ─► resize to 512 px WebP (analysis) + 256 px (UI)
                                         └─ video ─► 8 frames at even times + 1 cover, video bytes dropped
                                       ──► understand job (section 4)
retention job (hourly) ──► delete media_assets past expiry: frames 3 days, photos 7 days
```

Rules: fetch only `https` URLs on Meta, Bluesky or the competitor's Mastodon host; cap 8 MB per image and 60 MB per video; time out after 30 s; never follow a redirect off the allow-list; store bytes in Postgres (`media_assets.bytes`), because the app container is read-only and the volumes are small at these windows.

## 4. Understanding each post

### 4.1 The models, compared

| Model | What it gives | Text side | Fit for Relay |
| --- | --- | --- | --- |
| [V-JEPA 2](https://github.com/facebookresearch/vjepa2) (Meta, MIT code; ViT-L 300M to ViT-g 1B) and [V-JEPA 2.1](https://arxiv.org/abs/2603.14482) | Self-supervised video features: motion, actions, physics | None; needs a trained probe or an LLM alignment step ([paper](https://arxiv.org/abs/2506.09985)) | Later experiment for reel "style" (cuts, motion). Not the categoriser. Needs a GPU for 64-frame clips. |
| [SigLIP 2](https://arxiv.org/abs/2502.14786) (Google; B 86M, L 303M, So400m 400M, g 1B) | Image embeddings aligned with text, multilingual, zero-shot labels | Yes | Main visual embedding. So400m runs on CPU at about a second per image. |
| Claude Haiku 5.5 vision | Reads the image and caption, returns structured fields and a summary | Yes | Main semantic layer: format, hook, product, offer, festival, on-screen text (so no separate OCR), language. |
| Whisper-class ASR | Speech to text | Yes | Own reels only (competitor audio is usually withheld). Hindi/Hinglish accuracy must be checked on real Moomba reels before trusting it. |

### 4.2 Chosen stack

1. Visual embedding: SigLIP 2 So400m, one vector per image or frame, stored as `halfvec(1152)`; a reel also gets the mean of its frames.
2. Semantic summary: Claude Haiku 5.5 with the image (or up to 4 frames) and the caption, output forced to a JSON schema: `summary` (2 sentences), `format`, `hook` (opening words and visual), `themes[]`, `products[]`, `offer`, `cta`, `festival`, `emotion`, `on_screen_text`, `language`, `claims[]` (health or nutrition claims, flagged for the gap map and for our own drafts). The existing system prompt already says the JSON is untrusted data; competitor captions can carry prompt-injection text, so the summary never feeds an action directly.
3. Text embedding: a multilingual text embedder on `summary + caption` for semantic search ("posts about protein for gym-goers"). SigLIP 2's own text tower is short (64 tokens), so a separate text model is planned; the pick (for example BGE-M3) is decided by the eval in Phase 2.
4. All model calls go through one `embedder` interface with three backends: `hash` (deterministic, tests and dev), `sidecar` (a small Python container on the internal network running SigLIP 2 and the text model on CPU), and `off`.

GPU: none needed at Moomba scale or at 100 brands (about 18,000 posts a month, section 10). A GPU only enters if V-JEPA 2 is adopted.

## 5. Auto-categorisation

Two layers, because a fixed list is reliable and a discovered list finds what nobody planned for.

1. Starter taxonomy (closed lists, from the Haiku summary): format (reel, carousel, static, UGC, recipe, meme), theme (taste, health, protein, festival, gifting, behind-the-scenes, offer, education, collab), hook type (question, bold claim, visual surprise, trend audio, number list), offer type. Each label carries a confidence.
2. Discovered clusters: weekly, per workspace, cluster the last 90 days of visual + text embeddings (density clustering, minimum cluster size 5). For each cluster, Haiku names it from its 8 most central posts and writes a one-line definition.

Assignment is multi-label: a post belongs to every category whose score clears its threshold, ranked by confidence; nearest-centroid cosine for discovered clusters, model confidence for starter labels.

Promotion without a person: a discovered cluster becomes an active category when it appears in two consecutive weekly runs (centroid cosine ≥ 0.9), has at least 8 posts from at least 2 accounts, and does not duplicate an existing category (cosine < 0.85 to all). Retirement: no new post for 60 days. Each promotion, rename and retirement is an audit event, so a person can review the history without approving each step.

Drift: track, per category, the share of new posts and the mean assignment confidence; when confidence falls 20% below its 4-week median, re-run discovery early and raise an alert.

## 6. Vector store, tenancy and retention

Choice: `pgvector` in the existing Postgres 17, with the `pgvector/pgvector:pg17` image replacing `postgres:17-alpine`. Reasons: row-level security applies to vectors like any other row; one backup; a delete of a competitor removes its vectors in the same transaction; version 0.8 adds iterative index scans so filtered searches keep returning enough results ([pgvector 0.8.0](https://www.postgresql.org/about/news/pgvector-0.8.0-released-2952/)). A separate vector database is only worth it past tens of millions of vectors; 100 brands reach about 1.3 million a year.

Schema (all tables carry `org_id` and the standard `tenant` policy):

| Table | Holds |
| --- | --- |
| `media` (existing, extended) | `media_url_available`, `thumbnail_url`, `product_type`, `capture_level` (`none`, `thumbnail`, `image`, `frames`) |
| `media_assets` | `media_id`, `role` (`image`, `frame`, `thumb`), `position`, `mime`, `bytes`, `width`, `height`, `sha256`, `expires_at` |
| `media_understanding` | `media_id`, `summary`, `fields` (jsonb), `model`, `prompt_version`, `created_at` |
| `media_embeddings` | `media_id`, `space` (`visual`, `text`), `model`, `vec halfvec`, primary key (`media_id`, `space`) |
| `categories` | `slug`, `label`, `definition`, `source` (`starter`, `discovered`), `status` (`candidate`, `active`, `retired`), `centroid`, `anchor` (x, y, z), `seen_runs` |
| `media_categories` | `media_id`, `category_id`, `confidence`, `method` |
| `jobs` | generic queue for capture, understand, categorise, purge (`kind`, `run_after`, `attempts`, `locked_until`) |

Retention: `expires_at` is set on insert (frames and video thumbnails 3 days, photos 7 days, configurable per workspace down to 0). An hourly job deletes expired rows in batches of 500 and writes one audit event per run with counts. The `media` row, the summary, the labels and the embeddings stay. The UI then shows a generated tile (category colour + first words of the caption) and the permalink.

Legal points (not legal advice): India's DPDP Rules were notified on 14 November 2025 with an 18-month phased compliance period ([PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2190655)); competitor posts are business content, but faces of people in them are personal data, so Relay does not run face recognition and the summary prompt says not to name or describe identifiable people. Copies of competitor creative are held only for analysis and deleted on schedule.

## 7. The 3D category view

What people see: categories sit as glowing rings ("brackets") on a slowly turning sphere. A newly captured post enters at the centre, swirls for about a second, and glides to its category ring; a multi-label post sits between its rings, pulled by confidence. Own posts and competitor posts use different marks (filled vs outlined), not only colours. Clicking a post opens its summary, labels and metrics; clicking a ring filters the table below.

How it is built:

- Positions are computed on the server: each active category gets a fixed `anchor` on a sphere (Fibonacci spacing, so new categories never move old ones); a post's position is the confidence-weighted mix of its anchors plus a small seeded offset. The layout is stable between visits, unlike UMAP, which reshuffles on every run.
- Drawing uses a canvas with Relay's own projection code: depth-sorted sprites with thumbnails (served from Relay, so `img-src 'self'` holds), up to 2,000 posts. No three.js, no WebGL requirement, no `eval`, so the CSP stays unchanged.
- Phones: device pixel ratio capped at 2, 30 fps cap, animation pauses when the tab is hidden or the view scrolls away.
- `prefers-reduced-motion`: no churn, posts appear in place. Every view has a table equivalent (category, posts, share own vs competitors, engagement lift), as Relay's charts already do.

## 8. Automation architecture

### 8.1 Event flow

Everything runs in the existing worker, using a `jobs` table with `FOR UPDATE SKIP LOCKED`:

```
sync ─► capture ─► understand ─► categorise ─► (move alert check) ─► draft counter-post
inbox sync ─► intent ─► auto-reply / lead
weekly ─► discovery ─► promote/retire categories ─► gap map ─► brief
daily ─► calendar ─► drafts for festivals 7 days ahead
hourly ─► retention purge
```

### 8.2 Autonomy levels per action

| Level | Meaning | Who acts |
| --- | --- | --- |
| L0 observe | Capture, analyse, store | Automatic |
| L1 recommend | Alerts, briefs, gap map | Automatic |
| L2 draft | Writes a post or reply into `pending_approval` | Automatic; a person or a policy approves |
| L3 act | Publishes or replies | Automatic within an owner-signed policy |

Defaults: capture, understanding, categorising, alerts, gap map and briefs at L1. Counter-posts and festival posts at L2. Buying-intent replies that use an approved template and product link may go to L3 once their eval passes. Original creative posts stay at L2 until the owner raises them.

### 8.3 Guardrails for L3

- Policy approval: the owner signs a policy (action, level, templates or content bank allowed, daily cap, quiet hours). Each automatic act records `policy_id`, the checks it passed, and the model and prompt versions in the audit log. The principle "nothing publishes without an approved post" holds: the approver is the policy.
- Pre-publish checks: caption review (already in `ai.mjs`), no health or nutrition claim outside the brand's approved facts (FSSAI and ASCI exposure for a food brand), no competitor brand names, no copied competitor caption (text-embedding similarity < 0.9 to any competitor post), character limits, link on the allow-list.
- Caps: per action per day, plus the existing `ai_daily_limit`.
- Kill switch: `orgs.paused` stops every L2 and L3 action at once; a per-action switch stops one.
- Circuit breaker: drop to L2 automatically when error rate > 10% in an hour, negative-sentiment replies on an auto post exceed 3, or engagement on auto posts falls below half the account median for 3 posts in a row.

Why not "0% human" for publishing on day one: an auto-posted health claim, a reply that promises stock that isn't there, or a reel with unlicensed audio is public, permanent and in the brand's name. Meta also restricts accounts that post or message in bulk. The levels let a workspace move each action to full automation once its own record proves it, which is the honest way to reach "runs the company".

### 8.4 Evaluation

Every AI step has a golden set (JSON fixtures in `test/evals/`), a metric and a threshold. CI runs them against recorded model outputs (no live calls); a scheduled job re-runs them against the live model weekly and stores results in `eval_runs`.

| Step | Metric | Gate to raise the level |
| --- | --- | --- |
| Starter labels | macro F1 | ≥ 0.8 |
| Summaries | field accuracy vs labels; no invented claims | ≥ 0.9, zero invented claims |
| Discovered clusters | purity on a labelled sample | ≥ 0.75 |
| Buying intent | precision at the auto-reply threshold | ≥ 0.97 for L3, recall reported |
| Hook score | Spearman correlation with engagement lift on held-out posts | ≥ 0.3 before showing scores as predictions |
| Move alerts | precision of "beat usual by 2×" vs a robust baseline | ≥ 0.9 |

An action also needs 30 days in shadow mode (the system decides, a person also decides, agreement ≥ 95%) before L3.

## 9. The six added features

1. Competitor move alerts. For each new competitor post, compare interactions with that account's median of its last 30 posts, adjusted for post age (a post 6 hours old is compared with others at 6 hours, from `media_metrics`). Alert at ≥ 2× and a robust z-score ≥ 3 (median absolute deviation). The alert explains the difference using the summary fields (hook, format, time slot, offer) against the account's typical post, and drafts a counter-post at L2 with Sonnet 5.5.
2. Content gap map. Per category: share of posts by own account vs each competitor, and median engagement lift. Gap score = lift × (1 − own share), high when a theme works for others and the brand isn't there. Shown as dim rings in the 3D view and as a ranked table.
3. Hook lab. Scores a draft's opening line (first 125 characters, what shows before "more") and, for own reels, the first 2 seconds (first two frames plus transcript). Score = nearest-neighbour estimate of engagement lift from the 20 most similar past hooks, plus a Haiku rubric (clarity, curiosity, specificity). Competitor reels without video still contribute their caption hooks and thumbnails. Shown as a prediction only after its eval passes (section 8.4).
4. Comment-to-lead engine. Replaces the keyword regex with a Haiku intent classifier (`buy`, `price`, `where_to_buy`, `complaint`, `other`) plus the regex as a fast pre-filter. Leads keep the source post. Auto-replies use approved templates with the product link, one per person per day, DMs only inside Meta's messaging window; complaints never get an automatic reply.
5. Revenue attribution. Every published post gets a tracked link (`/r/{code}` on Relay's public HTTPS address, redirecting with UTM parameters). Orders arrive by signed webhook or CSV upload from the store (Shopify, WooCommerce or a sheet). Attribution: last tracked click within 7 days, shown as rupees per post and per category, labelled as last-click so leadership doesn't read it as full causal impact. Needs `PUBLIC_URL` on HTTPS first (HANDOFF task 4).
6. Festival and trend calendar. A curated table of Indian festival dates per year (dates move with the lunar calendar, so each year's list is loaded from a reviewed source and checked, never guessed), plus brand-added events (launches, cricket fixtures by CSV). Drafts are made 7 days ahead at L2. Trending audio cannot be read through Meta's API, so Relay shows which audio-led competitor reels are rising, not an audio feed.

## 9a. APIs

| Method and path | Permission | Purpose |
| --- | --- | --- |
| `GET /api/v1/intel/posts?category=&account=&q=` | `analytics.view` | Captured posts with summary, labels; `q` is semantic search |
| `GET /api/v1/intel/posts/:id` | `analytics.view` | One post: summary, fields, labels, similar posts |
| `GET /api/v1/intel/assets/:id` | `analytics.view` | Thumbnail or frame bytes while retained (404 after purge) |
| `GET /api/v1/intel/space` | `analytics.view` | Categories with anchors, posts with positions, for the 3D view |
| `GET /api/v1/intel/categories` | `analytics.view` | Categories with share and lift |
| `GET /api/v1/intel/alerts` | `analytics.view` | Competitor move alerts |
| `GET /api/v1/intel/gaps` | `analytics.view` | Gap map rows |
| `PUT /api/v1/automation/policies/:action` | `automation.manage` | Set level, caps, templates |
| `GET /api/v1/automation/log` | `audit.view` | Automatic decisions with checks |
| `POST /api/v1/hooks/score` | `content.create` | Hook lab score for a draft |
| `POST /api/v1/attribution/orders` | signed webhook | Store orders |
| `GET /api/v1/calendar` | `content.view` | Festivals and events with draft status |

Module boundaries: `src/modules/intel/` (`capture.mjs`, `understand.mjs`, `embed.mjs`, `categorise.mjs`, `space.mjs`, `moves.mjs`, `gaps.mjs`, `retention.mjs`), `src/modules/automation.mjs`, `src/modules/hooks.mjs`, `src/modules/attribution.mjs`, `src/modules/calendar.mjs`, and `ml/` for the Python sidecar. Each module exports pure functions for the maths (tested without a database) and thin route and job wrappers.

## 10. Costs

Claude prices used (Anthropic API, November 2026): Haiku 5.5 $0.10 input and $0.50 output per million tokens; Sonnet 5.5 $2 and $10. Image cost assumes about 1,600 tokens per 512 px image.

| Item | Moomba (5 accounts, ~150 posts/month) | 100 brands (~18,000 posts/month) |
| --- | --- | --- |
| Haiku understanding (≈3,000 in, 400 out per post; reels 4 frames) | about $0.10 | about $12 |
| Intent classification (≈2,000 messages/brand/month) | about $0.05 | about $5 |
| Sonnet counter-posts and briefs (≈15/brand/month) | about $0.30 | about $30 |
| Embedding sidecar (CPU, ~90,000 images/month at 100 brands) | runs on the existing host | 1 extra 4-vCPU machine |
| Storage (vectors + 7 days of assets) | < 50 MB | ~3 GB a year of vectors, ~5 GB rolling assets |

Total model spend is roughly $0.5 a month for Moomba and about $50 a month for 100 brands, before the 50% batch discount, which applies to everything except alerts.

## 11. Risks

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Meta withholds more media fields | Less visual data | Capture level recorded per post; captions and metrics still work |
| Meta app review treats AI analysis as a new use | App restricted | Re-check use case before launch (D3) |
| Prompt injection in competitor captions | Wrong summary or label | Untrusted-data system prompt; summaries never trigger publishing; claims checker on our own drafts |
| Auto-reply says something wrong in public | Brand harm | Templates only, precision gate, caps, circuit breaker |
| Category churn | Confusing view | Fixed anchors, promotion needs two runs |
| Embedding model change | Old vectors incomparable | `model` column; re-embed job; search filters on model |

## 12. Phased build plan

Each phase lands as commits on the design branch with its own report. Nothing is merged without the owner.

| Phase | Builds | Tests and evals |
| --- | --- | --- |
| 1 | Migration (pgvector, new tables, RLS), extended Instagram/Bluesky/Mastodon capture fields, asset fetch with allow-list and size caps, `jobs` queue, retention purge, embedder interface | Unit, RLS isolation, purge timing, fetch abuse cases (redirects, oversize, wrong host), race on job claims |
| 2 | Haiku understanding, starter taxonomy, discovery clustering, promotion rules, semantic search | Eval harness, golden sets for labels and summaries, injection cases |
| 3 | Move alerts, gap map, 3D view and table | Alert precision eval, layout stability, UI checks |
| 4 | Automation policies, levels, guardrails, circuit breaker; intent classifier and comment-to-lead | Intent precision eval, policy and kill-switch tests, audit coverage |
| 5 | Hook lab, tracked links and attribution, festival calendar | Hook correlation eval, webhook signature tests, attribution maths |

## 13. Open decisions for the owner

- D1. Retention: keep 3 days for reel frames and 7 for photos, or shorten to "until processed" (recommended), with only 256 px thumbnails kept for the window?
- D2. Embedding sidecar: run it on the same host (fine for Moomba) or a separate machine from the start?
- D3. Meta app: who checks that the app's stated use covers AI analysis of competitor posts?
- D4. Which actions may reach L3 first? Recommended: buying-intent replies with templates only.
- D5. Store for attribution: Shopify, WooCommerce, or a sheet?
- D6. Festival source: who reviews each year's festival dates before they drive drafts?
