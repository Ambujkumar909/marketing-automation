# Relay AI competitor intelligence: research and system design

As of 21 December 2026. Status: approved direction, built in phases (section 13). Revised the same day after the owner's decisions and his three goals.

## 1. Goals and summary

Three goals, in this order: spend as few tokens as possible, answer fast, and be accurate to the point. Every choice below is judged against them, and anything that does not serve them at Moomba's real scale (one brand, about 4 competitors, tens of posts a week) is cut (section 2).

The system in one paragraph: Relay reads competitor and own posts through the official APIs, computes everything that is plain arithmetic in SQL and JavaScript at zero tokens, sends each post's image and caption to Claude Haiku 5.5 exactly once to fill a fixed structured record, then deletes the raw files. Categories, alerts, the gap map, the 3D view and retrieval all work from those compact records. Sonnet 5.5 is used only where its judgement pays: the weekly strategy brief, counter-posts and naming new categories. Replies to simple comments and posts from the content calendar run automatically under owner-signed policies; DMs to buying-intent users ship behind a switch that is off until the owner turns it on.

Owner decisions (21 December 2026):

| Question | Decision |
| --- | --- |
| What runs fully automatic first | Replies to simple comments ("price?", "where to buy?") and publishing posts from the content calendar |
| DMs to buying-intent users | Built, behind an owner on/off switch, off by default |
| Sales attribution | Not now; left out of this round |
| Raw competitor media | Deleted right after analysis; 3 days (reel covers) and 7 days (photos) as hard limits |
| Where models run | Claude through the API; any local model on the owner's own server, set up after the build |

Where the original ask was changed, and why:

| Ask | What this design does | Why |
| --- | --- | --- |
| Capture reels as video | Capture the reel's cover and caption; never the video | Since 30 July 2026 Instagram omits `media_url` for reels with licensed audio or downloads off ([Meta changelog](https://developers.facebook.com/documentation/instagram-platform/changelog), [summary](https://bir.ch/ad-api-changes/changes/meta-ads-instagram-media-url-copyright-omission/index.md)). Getting the video otherwise means scraping, which risks the brand's Meta app. |
| Use "jev" (V-JEPA 2) | Not used | It has no text side and needs a trained probe and a GPU to say anything about a post ([paper](https://arxiv.org/abs/2506.09985)). Haiku's one-pass record already says what a post shows. No measured gap needs it. |
| Competitor comment sentiment | Not possible through the API | Business Discovery returns other accounts' media only by field expansion; a direct request for one of their posts, comments included, is refused ([guide](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/business-discovery)). Relay uses comment counts and their growth instead. |
| Trending audio | Not available | Meta's API has no trending-audio feed and withholds audio on most reels. Relay flags rising audio-led competitor reels from captions and covers. |
| 100% automatic | Automatic where a mistake is cheap and checkable; switch-gated or reviewed elsewhere | See section 9. |

## 2. Cut and why

| Cut | Why | What would bring it back |
| --- | --- | --- |
| V-JEPA 2, any video model | No text output; GPU cost; nothing it answers that the one-pass record does not | A measured eval gap on reel style that captions and covers cannot close |
| Image embeddings (SigLIP and similar) | The one-pass record describes visuals in words, and those words are embedded; a second visual space doubles storage and code for no measured gain at this size | Visual near-duplicate detection needed across thousands of posts |
| Semantic response cache, exact response cache | Requests rarely repeat: each post is analysed once and stored; briefs change weekly | A repeated question pattern measured above 20% of calls |
| Message Batches API (for now) | Saves 50% of about $0.10 a month at Moomba's size and adds up to 24 hours of delay | Backfills of more than ~500 posts, or 10+ workspaces |
| Discovery clustering service | With tens of posts a week, a weekly Sonnet pass over the "other" bucket names new categories better than density clustering | Several thousand posts a month in one workspace |
| Separate vector database | pgvector in the existing Postgres covers far beyond this scale | Tens of millions of vectors |
| Sales attribution | Owner's decision | Owner asks for it |
| Speech-to-text on competitor reels | Audio is withheld | Never for competitors; for own reels, when hook lab needs it |

What stays local on the owner's server: one small multilingual text-embedding model (section 6) on CPU, because embeddings are needed for retrieval and categorising and running them locally costs no tokens. No GPU.

## 3. Where Relay is today

Relay v2 is a Node 24 modular monolith on Postgres 17 with forced row-level security, a no-build ES-module front end and a strict CSP. Competitor posts are read through `business_discovery` with the brand's own token; `media` stores every observed post with metrics; `intelligence.mjs` computes cadence, time slots and format lift; `ai.mjs` calls Claude with JSON-schema outputs, a per-workspace daily cap and a usage log (Haiku 5.5 and Sonnet 5.5 only); `inbox.mjs` auto-replies by keyword rule; the worker claims work with `FOR UPDATE SKIP LOCKED`; the audit log is append-only and hash-chained. The Instagram token expired on 21 December 2026; everything here is tested with mocked Meta responses.

## 4. Capture

Official API only. Instagram's terms bar "collecting information you aren't supposed to have access to" ([terms FAQ](https://about.instagram.com/blog/announcements/instagram-community-terms-of-use-faqs)), and scraping would put at risk the Meta app that also publishes and answers DMs.

- Instagram: one discovery call per competitor asks for everything at once: `id, caption, like_count, comments_count, media_type, media_product_type, permalink, timestamp, media_url, thumbnail_url, children{media_type,media_url,thumbnail_url}` ([reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/business_discovery)). `media_url` is optional everywhere. Business Discovery counts against Platform Rate Limits ([rate limiting](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/)); Moomba's 4 competitors every 6 hours is far inside them.
- Bluesky: image thumbnails and full-size links, video covers. Mastodon: attachments with `url` (null while processing) and `preview_url` ([MediaAttachment](https://docs.joinmastodon.org/entities/MediaAttachment/)).
- What is fetched: a photo's image, a reel's cover, up to four carousel slides. Never a video.
- How: https only, port 443, a CDN host allow-list per platform, every resolved address checked public inside the socket's own lookup (no DNS rebinding), at most 3 redirects each re-checked, 8 MB cap enforced while streaming, file type taken from magic bytes, 30-second timeout.
- Terms ([Meta Platform Terms](https://developers.facebook.com/terms/dfc_platform_terms/)): no surveillance (3.a.iii), no user profiles without consent (3.a.v), re-review before materially changing processing (3.a.vii), delete when no longer needed (3.d.i). Relay reads business accounts' posts only and trains no model on them. See the Meta app checklist (`docs/design/meta-app-checklist.md`).

## 5. One-pass analysis (the only per-post model call)

Each post is analysed once, by Haiku 5.5, with its image or cover (shrunk to at most 768 px on the long side by the local ML service when it runs; otherwise sent as received, about 1,900 tokens for a 1080 px post) and caption, into a fixed JSON schema. The record is never regenerated unless the schema version changes.

Computed in code first, so the model is not asked (zero tokens): posting time and weekday in the workspace's zone, hashtags and mentions, caption length, emoji count, first line, links, format and product type, engagement relative to the account's median at the same post age, cadence shifts per account (posts a week, 4-week vs 12-week), share of formats.

Filled by Haiku, closed lists wherever possible so answers are short and checkable:

| Field | Type |
| --- | --- |
| `summary` | one sentence, at most 30 words |
| `format_detail` | enum: static, carousel, reel, UGC, recipe, meme, before-after, unboxing, talking head, product close-up |
| `hook` | first words or visual, at most 12 words; `hook_type` enum: question, bold claim, number, visual surprise, trend, offer |
| `themes` | up to 3 from the workspace taxonomy, each with confidence 0–1; `other` with a 3-word label when none fits |
| `products` | names seen or said |
| `offer` | enum none, discount, bundle, free shipping, giveaway, launch; `offer_text` |
| `cta` | enum: buy, link in bio, comment, DM, follow, save, share, none |
| `on_screen_text` | text visible in the image, at most 20 words |
| `visual` | dominant colours (up to 3), people present (none/one/group, no identities), setting enum |
| `festival_or_event` | name or null |
| `claims` | health or nutrition claims made, verbatim, at most 3 |
| `language` | e.g. en, hi, hinglish |
| `confidence` | 0–1 for the whole record |

Token budget per post (estimated from the request, checked in CI): about 2,100 input tokens with a 768 px image (of which about 630 are the cached instructions), 3,100 with a full 1080 px image, 1,100 for a text-only post; at most 400 output tokens. Prompt caching covers the fixed instructions and the workspace taxonomy, which come first in every call. Competitor captions are untrusted data: the system prompt says so, and nothing in a record can trigger an action directly.

After the record is stored, the raw files are deleted at once (owner's decision); the 3- and 7-day expiry stays as the hard limit for anything not yet analysed.

## 6. Retrieval (RAG) over compact records

Questions like "what did rivals post about Diwali gifting last month, and what worked?" are answered from records, never raw captions.

1. Embedding: one vector per post, from the record's text (summary, hook, themes, products, offer, on-screen text), by a small multilingual model on the owner's server (multilingual-e5-small, 384 dimensions, CPU). Stored in `media_embeddings` with pgvector in the existing Postgres ([pgvector 0.8](https://www.postgresql.org/about/news/pgvector-0.8.0-released-2952/)); row-level security applies to vectors like any row.
2. Hybrid search: Postgres full-text rank on the same text plus vector similarity, merged by reciprocal rank fusion, with structured filters applied first (account, date range, format, theme, engagement band). If the embedding service is down, full-text alone still answers.
3. Context: the top 8 records (about 120 tokens each) plus the computed numbers for them. No raw captions unless the question quotes one.
4. Answer: Haiku by default; every claim cites the post ids it rests on, and the response is rejected and retried once if a cited id is not in the context.

Latency target: retrieval under 50 ms at p95; full answer under 2.5 s.

## 7. Categories

Starter taxonomy per workspace (themes such as taste, health, protein, festival, gifting, behind the scenes, offer, education, collab). Haiku assigns up to 3 per post inside the one-pass call, with confidence; nothing extra is spent. Posts labelled `other` gather; once a week, Sonnet reads those records (not images) and proposes new categories with a definition. A proposal becomes active when it holds in two consecutive weeks with at least 6 posts from at least 2 accounts; earlier posts in `other` are re-labelled by nearest embedding, without a model call. Each change is an audit event.

## 8. Model routing and caching

| Task | Model | Escalation | Output cap |
| --- | --- | --- | --- |
| One-pass post analysis | Haiku 5.5, effort low | Sonnet 5.5 if the schema check fails twice or confidence < 0.5 | 400 tokens |
| Comment intent (unusual comments only) | Haiku 5.5, effort low | none; unknown → no automatic reply | 60 tokens |
| RAG answers | Haiku 5.5 | Sonnet 5.5 when the user asks for strategy or Haiku's citations fail | 600 tokens |
| Caption and counter-post drafts | Haiku 5.5 for captions; Sonnet 5.5 for counter-posts | review fails → one rewrite | 400 tokens |
| Weekly brief, new categories | Sonnet 5.5 | none | 2,000 tokens |

Rules: Sonnet 5.5 is the ceiling (repository rule). Code before models: anything computable is computed. Comments are first matched against intent templates in code (word lists in English, Hindi and Hinglish); only what does not match goes to Haiku. Prompt caching: system prompt, schema and brand facts first, variable data last, so repeated calls hit the cache. Hard limits: per-call `max_tokens`, per-workspace daily request cap (exists), and per-task token budgets checked in CI against recorded calls (the build fails if a prompt change pushes a task over its budget).

Latency targets (p95): dashboard and lists under 150 ms (single indexed query); retrieval under 50 ms; RAG answer under 2.5 s; caption draft under 4 s. Comment replies are bounded by how fast comments arrive: Relay polls every 30 minutes today. Meta webhooks would make replies near-instant but need the public HTTPS address (Caddy, added in PR 2) and webhook setup in the Meta app; that is the biggest speed lever, not the model.

## 9. Automation

| Level | Meaning |
| --- | --- |
| L0 observe | Capture, analyse, store |
| L1 recommend | Alerts, briefs, gap map |
| L2 draft | Writes a draft for approval |
| L3 act | Publishes or replies, under an owner-signed policy |

| Action | Level | Guardrails |
| --- | --- | --- |
| Reply to simple comments (price, where to buy, availability) | L3 (owner's decision) | Approved templates and links only; one reply per person per day; complaints and anything unmatched never auto-replied; daily cap |
| Publish posts from the content calendar | L3 (owner's decision) | Only calendar items whose caption passed the review checks: no health or nutrition claim outside approved facts, no competitor names, not a near-copy of a competitor caption, limits and link allow-list; daily cap; quiet hours |
| DM buying-intent users | Built, switch off by default | Inside Meta's messaging window only; templates; one per person per day |
| Counter-posts, festival posts | L2 | Drafts for approval |
| Everything else | L0–L1 | |

"Nothing publishes without an approved post" stays true: for L3 actions the approver is the signed policy, and each act's audit entry names the policy, the checks it passed and the model and prompt versions. `orgs.paused` stops every L2 and L3 action at once; each action also has its own switch. A circuit breaker drops an action back to L2 when its errors pass 10% in an hour, an automatic post draws 3 negative replies, or 3 automatic posts in a row get under half the account's usual engagement.

## 10. Evaluation and judgement

Each AI step has a labelled golden set in `test/evals/`, run in CI against recorded model outputs (no live calls, no cost), and weekly against the live model.

| Step | Metric | Threshold |
| --- | --- | --- |
| One-pass analysis | field accuracy on closed fields; invented claims | ≥ 0.9; zero invented claims |
| Theme labels | macro F1 | ≥ 0.8 |
| Comment intent | precision at the auto-reply threshold; recall reported | ≥ 0.97 |
| Retrieval | recall@8 and MRR on labelled questions | recall@8 ≥ 0.85 |
| RAG answers | citation validity; groundedness by Sonnet judge on a 10% sample | 100% valid ids; ≥ 0.9 grounded |
| Move alerts | precision against labelled spikes | ≥ 0.9 |
| Tokens and latency | per-task budgets from section 8 | build fails above budget |

Sonnet acts as judge only on samples, never on every call. An action may stay at L3 only while its eval passes.

## 11. The other features

- Competitor move alerts: a competitor post at least 2× its account's median at the same age, and a robust z-score of 3 or more, triggers an alert. The explanation comes from comparing record fields with the account's usual post (code, not a model); a counter-post draft is the only model call.
- Content gap map: per theme, own vs competitor share and engagement lift; gap = lift × (1 − own share). Code only.
- Hook lab: a draft's first 125 characters scored against past hooks with the same `hook_type` and nearest embeddings (lift of the 20 nearest), plus a Haiku rubric only when asked. Shown as a prediction only after its eval passes (Spearman ≥ 0.3).
- Festival calendar: a reviewed table of each year's Indian festival dates plus the brand's own events; drafts 7 days ahead at L2, and those approved enter the calendar that L3 publishing uses.
- 3D category view: categories as rings at fixed positions on a sphere; posts enter at the centre and settle into their rings by confidence. Drawn on a canvas with Relay's own code (no three.js, CSP unchanged), up to 2,000 posts, 30 fps, paused when hidden, still when reduced motion is set, with a table equivalent.

## 12. Data model, APIs, costs

Tables (all with `org_id` under forced row-level security): `media` (extended with file links, product type, capture level), `media_assets` (raw files with expiry), `media_understanding` (the one-pass record), `media_embeddings` (one 384-d vector per post), `categories`, `media_categories`, `jobs` (durable queue). Modules: `src/modules/intel/` (fetch, capture, understand, retrieve, categories, alerts, gaps), `src/modules/automation.mjs`, `src/jobs.mjs`, and `ml/` for the embedding service.

| Item | Moomba (~150 posts/month) | 100 brands (~18,000 posts/month) |
| --- | --- | --- |
| One-pass analysis (~2,100 in, 250 out, Haiku) | about $0.05 | about $5 |
| Comment intent (unmatched only) | under $0.05 | about $3 |
| Briefs, counter-posts (Sonnet) | about $0.30 | about $30 |
| Embedding model (CPU, owner's server) | no API cost | no API cost |

Prices: Haiku 5.5 $0.10 / $0.50 and Sonnet 5.5 $2 / $10 per million input / output tokens (Anthropic API, November 2026).

## 13. Build plan

| Phase | Builds | Status |
| --- | --- | --- |
| 1 | Schema with RLS, capture of file links, guarded fetch, job queue, retention, pgvector upgrade path | Built and tested |
| 2 | One-pass analysis, deletion after analysis, computed fields, embedding service, hybrid retrieval, eval harness with golden sets and token budgets | Built and tested with a stand-in model; live model eval waits for an API key |
| 3 | Move alerts, gap map, categories, 3D view | Next |
| 4 | Automation policies, comment replies, calendar publishing, DM switch, circuit breaker | |
| 5 | Hook lab, festival calendar | |

## 14. Risks

| Risk | Mitigation |
| --- | --- |
| Meta withholds more fields | Capture level per post; captions and counts still work |
| Meta app review treats AI analysis as new processing | Checklist before launch |
| Prompt injection in competitor captions | Untrusted-data prompt; records never trigger actions |
| Wrong public auto-reply | Templates, precision gate, caps, circuit breaker |
| Embedding service down | Full-text retrieval alone; analysis unaffected |
| Collation change when switching the database image | Dump and restore (README), tested here |

Legal points (not legal advice): India's DPDP Rules were notified on 14 November 2025 with 18 months of phased compliance ([PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2190655)). Faces in competitor posts are personal data, so records note only whether people appear, never who.
