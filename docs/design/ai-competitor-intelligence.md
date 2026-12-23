# Relay AI competitor intelligence: research and system design

As of 23 December 2026. Status: approved direction, built in phases (section 13). First written 21 December; sections 1, 2, 4, 5, 8, 10 and 12 were revised and section 5a added on 23 December, when sorting, the winner filter, full reads of winners and picked ads were built.

## 1. Goals and summary

Three goals, in this order: spend as few tokens as possible, answer fast, and be accurate to the point. Every choice below is judged against them, and anything that does not serve them at Moomba's real scale (one brand, about 4 competitors, tens of posts a week) is cut (section 2).

The system in one paragraph: Relay reads competitor and own posts through the official APIs, computes everything that is plain arithmetic in SQL and JavaScript at zero tokens, sends each post's image and caption to Claude Haiku 5.5 exactly once to fill a fixed structured record, then deletes the raw files. Code then picks the few posts worth copying, and only those get a second, full read of every slide or of the clip's frames and speech. Categories, alerts, the gap map, the 3D view and retrieval all work from those compact records. Sonnet 5.5 is used only where its judgement pays: the weekly strategy brief and naming new categories. Counter-posts go through the normal Haiku caption pipeline, only when someone asks for one. Replies to simple comments and posts from the content calendar run automatically under owner-signed policies; DMs to buying-intent users ship behind a switch that is off until the owner turns it on.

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
| Capture reels as video | Cover and caption for every reel; the video only for winners, and only when Instagram shares the file | Since 30 July 2026 Instagram omits `media_url` for reels with licensed audio or downloads off ([Meta changelog](https://developers.facebook.com/documentation/instagram-platform/changelog), [summary](https://bir.ch/ad-api-changes/changes/meta-ads-instagram-media-url-copyright-omission/index.md)). Getting the video otherwise means scraping, which risks the brand's Meta app, so a person can upload a screen recording instead. |
| A separate model for sorting posts | Haiku does it in the read it does anyway | About 170 extra input tokens a post. A second model would cost more than that, add a vendor, and still need the same check against posts a person labelled. |
| Competitor comment sentiment | Not possible through the API | Business Discovery returns other accounts' media only by field expansion; a direct request for one of their posts, comments included, is refused ([guide](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/business-discovery)). Relay uses comment counts and their growth instead. |
| Trending audio | Not available | Meta's API has no trending-audio feed and withholds audio on most reels. Relay flags rising audio-led competitor reels from captions and covers. |
| 100% automatic | Automatic where a mistake is cheap and checkable; switch-gated or reviewed elsewhere | See section 9. |

## 2. Cut and why

| Cut | Why | What would bring it back |
| --- | --- | --- |
| Dedicated video models | GPU cost; eight frames and the speech as text answer the questions a post plan needs | A measured gap on motion or editing style that frames cannot close |
| Image embeddings (SigLIP and similar) | The one-pass record describes visuals in words, and those words are embedded; a second visual space doubles storage and code for no measured gain at this size | Visual near-duplicate detection needed across thousands of posts |
| Semantic response cache, exact response cache | Requests rarely repeat: each post is analysed once and stored; briefs change weekly | A repeated question pattern measured above 20% of calls |
| Message Batches API (for now) | Saves about $0.05 a month at Moomba's size, adds up to 24 hours of delay, and keeps competitors' files that much longer | Backfills of more than ~500 posts, or 10+ workspaces |
| Discovery clustering service | With tens of posts a week, a weekly Sonnet pass over the "other" bucket names new categories better than density clustering | Several thousand posts a month in one workspace |
| Separate vector database | pgvector in the existing Postgres covers far beyond this scale | Tens of millions of vectors |
| Sales attribution | Owner's decision | Owner asks for it |
| Reading every video in full | About twice the cost per post, and minutes of processor time each, for posts nobody should copy | Nothing foreseen: weak posts teach only through their numbers |
| Scraping Meta's Ad Library | Against its terms, and its official API leaves out ordinary commercial ads in India | An official API that covers them |
| Haiku "hook rubric" in the hook lab | An opinion with no way to check it; the lab's code comparison has a backtest, a rubric would not | A labelled set showing the rubric predicts results |

What stays local on the owner's server: one small multilingual text-embedding model (section 6) on CPU, because embeddings are needed for retrieval and categorising and running them locally costs no tokens. No GPU.

## 3. Where Relay is today

Relay v2 is a Node 24 modular monolith on Postgres 17 with forced row-level security, a no-build ES-module front end and a strict CSP. Competitor posts are read through `business_discovery` with the brand's own token; `media` stores every observed post with metrics; `intelligence.mjs` computes cadence, time slots and format lift; `ai.mjs` calls Claude with JSON-schema outputs, a per-workspace daily cap and a usage log (Haiku 5.5 and Sonnet 5.5 only); `inbox.mjs` auto-replies by keyword rule; the worker claims work with `FOR UPDATE SKIP LOCKED`; the audit log is append-only and hash-chained. The Instagram token expired on 21 December 2026; everything here is tested with mocked Meta responses.

## 4. Capture

Official API only. Instagram's terms bar "collecting information you aren't supposed to have access to" ([terms FAQ](https://about.instagram.com/blog/announcements/instagram-community-terms-of-use-faqs)), and scraping would put at risk the Meta app that also publishes and answers DMs.

- Instagram: one discovery call per competitor asks for everything at once: `id, caption, like_count, comments_count, media_type, media_product_type, permalink, timestamp, media_url, thumbnail_url, children{media_type,media_url,thumbnail_url}` ([reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/business_discovery)). `media_url` is optional everywhere. Business Discovery counts against Platform Rate Limits ([rate limiting](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/)); Moomba's 4 competitors every 6 hours is far inside them.
- Bluesky: image thumbnails and full-size links, video covers. Mastodon: attachments with `url` (null while processing) and `preview_url` ([MediaAttachment](https://docs.joinmastodon.org/entities/MediaAttachment/)).
- What is fetched for every post: a photo's image, a reel's cover, the first two carousel slides (the two the first read looks at). For winners: every slide up to ten, or the clip up to 50 MB and 5 minutes, held in memory while frames and speech are taken and never stored.
- How: https only, port 443, a CDN host allow-list per platform, every resolved address checked public inside the socket's own lookup (no DNS rebinding), at most 3 redirects each re-checked, 8 MB cap enforced while streaming, file type taken from magic bytes, 30-second timeout (a clip: 50 MB, 90 seconds).
- Terms ([Meta Platform Terms](https://developers.facebook.com/terms/dfc_platform_terms/)): no surveillance (3.a.iii), no user profiles without consent (3.a.v), re-review before materially changing processing (3.a.vii), delete when no longer needed (3.d.i). Relay reads business accounts' posts only and trains no model on them. See the Meta app checklist (`docs/design/meta-app-checklist.md`).

## 5. One-pass analysis (the only per-post model call)

Each post is analysed once, by Haiku 5.5, with its image or cover (shrunk to at most 504 px on the long side by the local ML service when it runs; otherwise sent as received) and caption, into a fixed JSON schema. The record is never regenerated, also when the analysis set-up changes.

The lean set-up is the default, from the cost study (PR 3): 504 px images, no `colours` or `language` fields (nothing reads them), and one Haiku retry when a record fails its checks instead of a Sonnet escalation; a record that still fails is dropped, not asked for again. What code can put right costs no retry: a claim that is not word for word is left out, and of more than three themes the surest three stay. `products` stays (search reads it) and so does `claims` for now. `INTEL_ANALYSIS=full` switches back to the earlier set-up (768 px, all fields, Sonnet on a second failure or low confidence), so `npm run study -- --live` can confirm or revert the choice with measured accuracy.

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
| `purpose` | enum: brand push, brand content, creator or customer, casual; with its own confidence |
| `confidence` | 0–1 for the whole record |

Token budget per post (estimated from the request, checked in CI): about 2,100 input tokens with a 768 px image (of which about 630 are the cached instructions), 3,000 with a full 1080 × 1350 image, 4,500 with Instagram's largest 1440 × 1800 image when the resize service is not running, 1,100 for a text-only post; about 260 output tokens (capped at 900, so a longer answer in Hindi is not cut off, paid for and lost). Image tokens follow Anthropic's high-resolution rule for Claude 4.7 and later: one token per 28 × 28 pixel patch, after scaling to a long edge of at most 2,576 px and at most 4,784 tokens. The fixed instructions and the workspace taxonomy come first in every call, so posts that arrive together can share them (section 8). Competitor captions are untrusted data: the system prompt says so, and nothing in a record can trigger an action directly.

After the record is stored, the raw files are deleted at once (owner's decision); the 3- and 7-day expiry stays as the hard limit for anything not yet analysed.

## 5a. Sorting, winners, full reads and ads

**Sorting.** Every post gets a purpose. Brand push sells (product, price, offer, launch). Brand content is planned but does not sell (recipe, tip, festival, meme). Creator or customer posts were made with or by someone outside. Casual is everything that is not marketing. What happens to each:

| Purpose | Scores and trends | Can be an example |
| --- | --- | --- |
| Brand push, brand content | yes | yes, when it wins |
| Creator or customer | yes, compared only with the account's other creator posts, because the creator's audience lifts them | no |
| Casual | left out (still counts for posting rate) | no |

Posts read before this existed are sorted from their stored notes, 20 to a call. A person's label always wins. Below a certainty of 0.6 a post still scores but is never an example.

**Winner filter** (code, `winners.mjs`; every number is a workspace setting). A post is judged once it is 3 days old. It is a winner when it did at least 1.5 times the median of the account's 30 posts closest in time, has at least 20 interactions, is not a giveaway, and is among the account's best 5 of its month. When an account hides its likes, its posts are compared on comments with each other. Fewer than 5 comparable posts means no verdict. Weak posts are kept for the scores: "8 of 10 winners open with a question" means nothing if 8 of 10 flops do too. On simulated accounts with known idea strength, 73% of the filter's winners were truly strong ideas, against 35% when picking by raw likes and 23% by chance (`npm run eval`). That simulation sets its own luck level, so it compares methods; it does not predict real accuracy.

**Full read** (`deep.mjs`; winners of the last 90 days and picked ads, once each). Photos and carousels: every slide, at 1,008 px (756 px when there are more than four; whole 28 px tiles, because a cut-off tile is billed in full). Clips: up to 8 frames, four of them in the first 3 seconds because the opening decides whether people stay, with repeats dropped, plus the speech written down by Whisper on the owner's server, using the caption as a spelling hint. One Haiku call returns the hook, a shot list (`from`, `to`, `role`, `shows`, `text`, `said`), where the product appears, layout, text style, ending and why the idea works; code checks that every shot points at a picture that was sent. The shot list is plain data, so a later image or reel generator can start from it.

| What Instagram gives | Result |
| --- | --- |
| The file | Read in full |
| An expired link | The competitor's pages are read again for a fresh link, then as above |
| No file (often licensed music) | The cover's notes stand in, marked less certain, never passed to the caption writer; a person can upload a screen recording or screenshots |

**Ads.** A person adds an ad from Meta's Ad Library by hand: picture or clip, text, link, start date. Relay never visits the library. Nobody outside the company can see an ad's results, so ads stay out of every score. One that ran 30 days or more gives the writer its structure only, never its words or the advertiser's name.

**Labels.** Optional. On the Intelligence page a person can change the kind of a winner where they see it, or go through posts Relay picks at random (Check the sorting). A label replaces Relay's answer and every post is judged again at once. The random ones also show how often the sorting is right, from the first answer on, with the range the true share most likely lies in (Wilson, 95%): 7 of 8 reads as "probably between 53% and 98%". Corrections made in passing do not count toward it, because people correct what is wrong. A warning shows once even the best end of that range is under 90%.

## 6. Retrieval (RAG) over compact records

Questions like "what did rivals post about Diwali gifting last month, and what worked?" are answered from records, never raw captions.

1. Embedding: one vector per post, from the record's text (summary, hook, themes, products, offer, on-screen text), by a small multilingual model on the owner's server (multilingual-e5-small, 384 dimensions, CPU). Stored in `media_embeddings` with pgvector in the existing Postgres ([pgvector 0.8](https://www.postgresql.org/about/news/pgvector-0.8.0-released-2952/)); row-level security applies to vectors like any row.
2. Hybrid search: Postgres full-text rank on the same text plus vector similarity, merged by reciprocal rank fusion, with structured filters applied first (account, date range, format, theme, engagement band). If the embedding service is down, full-text alone still answers.
3. Context: the top 8 records (about 120 tokens each) plus the computed numbers for them. No raw captions unless the question quotes one.
4. Answer: Haiku by default; every claim cites the post ids it rests on, and the response is rejected and retried once if a cited id is not in the context.

Latency target: retrieval under 50 ms at p95; full answer under 2.5 s.

## 7. Categories

Starter taxonomy per workspace (themes such as taste, health, protein, festival, gifting, behind the scenes, offer, education, collab). Haiku assigns up to 3 per post inside the one-pass call, with confidence; nothing extra is spent. Posts labelled `other` gather. Once a week, and only when at least 6 of them from at least 2 accounts arrived in the last 4 weeks, one Sonnet call reads one line per post (ref, account, Haiku's own short label, summary; at most 40 lines, about 2,500 tokens) and proposes up to 3 themes, each naming the refs that belong to it. Code checks every proposal: slug shape, no overlap with an existing or retired theme, refs that exist, at least 6 posts from at least 2 accounts. A passing proposal is a candidate; it becomes active when the next weekly run proposes it again. On promotion its centroid is the mean of its posts' embeddings, and other `other` posts join it when they are at least as close to the centroid as its own posts are to each other (leave-one-out) and never below 0.8 cosine, with no model call. From then on the one-pass analysis offers the theme itself (the cached prefix changes at most weekly). The owner can approve a candidate early, retire a theme or restore it; a retired theme is never proposed back in. At most 32 active themes, one fixed point each in the category view. Each change is an audit event.

## 8. Model routing and caching

| Task | Model | Escalation | Output cap |
| --- | --- | --- | --- |
| One-pass post analysis | Haiku 5.5, effort low | one retry told what was wrong; Sonnet 5.5 only in the full set-up | 900 tokens |
| Full read of a winner or ad | Haiku 5.5, thinking off, about 2,000 to 4,000 tokens in | one retry told what was wrong | 1,000 tokens |
| Sorting older posts, 20 to a call | Haiku 5.5, thinking off, about 2,700 tokens in | none | 860 tokens |
| Comment intent (only comments code cannot place, only when replies are automatic) | Haiku 5.5, thinking off, about 500 tokens in | none; below 0.9 confidence → no automatic reply | 60 tokens |
| RAG answers | Haiku 5.5 | Sonnet 5.5 when the user asks for strategy or Haiku's citations fail | 600 tokens (Sonnet 2,500, thinking included) |
| Caption and counter-post drafts (on request only) | Haiku 5.5, write then independent review | review fails → one rewrite | 400 tokens |
| Weekly brief | Sonnet 5.5 | none | 2,000 tokens |
| New categories (weekly, only with 6+ unplaced posts from 2+ accounts) | Sonnet 5.5, about 2,500 tokens in | none; checked in code | 2,500 tokens, thinking included |

Rules: Sonnet 5.5 is the ceiling (repository rule). Code before models: anything computable is computed. Comments are first matched against intent templates in code (word lists in English, Hindi and Hinglish); only what does not match goes to Haiku. Prompt caching: storing instructions costs a quarter more than sending them, reading them back a tenth, and only prompts of 512 tokens or more can be stored. Only the post analysis is that long, so only it is stored, and only when more posts of the same workspace are waiting; the first of them then runs alone, because calls that start together cannot read what the others are still storing. A post that arrives on its own pays the plain price. Hard limits: per-call `max_tokens`, per-workspace daily request caps, one for people (40) and one for Relay's own reading (400), so neither can use up the other's, and per-task token budgets checked in CI against recorded calls (the build fails if a prompt change pushes a task over its budget).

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
| Reply to simple comments (price, where to buy, in stock, delivery, thanks) | L3 once the owner signs it (built in review mode; turning it on is one confirmed click) | Owner-written templates only, one per topic; comments under an hour old; one automatic reply per person per day; complaints, spam, health questions, negations and mixed asks never answered; daily cap; quiet hours |
| Publish posts from the content calendar | L3 once the owner signs it | Only posts made by campaigns, AI or the calendar (a person's own post still needs a manager), in the next 48 hours, whose caption passes the review checks: no health or nutrition wording outside the approved facts, no competitor names or handles, under half matching any competitor caption word for word, links only to sites named in the brand's facts or call to action, platform length, no placeholders. A failing post is held with the reasons until someone edits it; daily cap; quiet hours judged at publish time |
| Private reply to buying-intent commenters | Built, off by default | One message per comment from the owner's template (Instagram's private reply, within 7 days of the comment); records a lead; daily cap |
| Counter-posts, festival posts | L2 | Drafts for approval |
| Everything else | L0–L1 | |

"Nothing publishes without an approved post" stays true: for L3 actions the approver is the signed policy, and each act's audit entry names the policy, the checks it passed and the model and prompt versions. `orgs.paused` stops every L2 and L3 action at once; each action also has its own switch. A circuit breaker drops an action back to L2 when its errors pass 10% of at least 10 attempts in an hour, an automatic post draws 3 complaints, or 3 automatic posts in a row get under half the account's usual engagement after 3 days; it emails owners and admins, and only a new signature turns the action back on. Every automatic decision (done, held with its reason, waiting for quiet hours or the limit, failed) is listed on the Automation settings page.

Comments are read by code first (word lists in English, Hindi and Hinglish, checked in this order: complaint, spam, health, one clear ask, praise). A send that fails is never retried, because it may have gone out. Existing keyword replies to direct messages stay as they were.

## 10. Evaluation and judgement

Each AI step has a labelled golden set in `test/evals/`, run in CI against recorded model outputs (no live calls, no cost), and weekly against the live model.

| Step | Metric | Threshold |
| --- | --- | --- |
| One-pass analysis | field accuracy on closed fields; invented claims | ≥ 0.9; zero invented claims |
| Theme labels | macro F1 | ≥ 0.8 |
| Comment reader (code) | precision of automatic answers on 83 labelled comments, and on 36 more written after the word lists were frozen | tuned ≥ 0.97 (now 1.0, recall 0.95); holdout floor 0.9 (now 13 of 14 = 0.93, recall 0.72) |
| Sorting | right purpose on 22 labelled captions (live run); on the owner's own labels in the app | ≥ 0.9 |
| Winner filter (code) | share of its winners that are truly strong, simulated | regression floor 0.7 (now 0.73) |
| Retrieval | recall@8 and MRR on labelled questions | recall@8 ≥ 0.85 |
| RAG answers | citation validity; groundedness by Sonnet judge on a 10% sample | 100% valid ids; ≥ 0.9 grounded |
| Move alerts (breakout rule) | precision and recall on 24 hand-labelled scenarios, including backfill and noisy-account traps | precision ≥ 0.9, recall ≥ 0.75 (now 1.0 and 0.83) |
| Tokens and latency | per-task budgets from section 8 | build fails above budget |

Sonnet acts as judge only on samples, never on every call. An action may stay at L3 only while its eval passes.

The alert scenarios were labelled by the same person who wrote the rule, so they guard against regressions rather than prove real-world precision. Real precision is measured from use: the share of alerts the owner dismisses.

## 11. The other features

- Competitor move alerts, checked hourly, code only:
  - Breakout: a post at least 2× the median of the account's last 30 posts at the same age since posting, with a robust z-score (median and MAD) of 3 or more and at least 20 interactions. Same-age values come from the stored metric snapshots; a post first seen when already old gives no early values, so a backfill never creates a false baseline. When fewer than 5 posts were watched that young, a post 7 to 14 days old is compared with settled posts instead.
  - Offer: a post under 3 days old whose record has an offer; the offer text is quoted only when it appears word for word in the caption or on-screen text.
  - Posting rate: the 4-week rate at least 1.5× the 12-week rate and at least 3 extra posts, only with 12 weeks of history, at most once per account per 4 weeks.
  - Each post or week alerts once; dismissed alerts stay dismissed. The explanation compares record fields with the account's habits (fields where 40% or more of its posts agree). A counter-post draft runs only when someone presses for one; it returns a caption to edit and schedules nothing.
- Content gap map: per theme, own vs competitor share and engagement lift; gap = lift × (1 − own share). Code only.
- Hook lab, no tokens: a draft's first line (up to 125 characters) gets a hook type from its text (question, offer, number, plain) and is compared with how each type did, relative to each post's own account. Each analysed post's opening also gets its own local embedding, so the lab finds the 20 past openings nearest to the draft. Their median relative engagement is shown as a forecast only after a leave-one-out backtest on the workspace's own posts reaches a Spearman correlation of 0.3 over at least 30 posts; until then the neighbours are shown as examples only.
- Festival calendar: 2027 dates for 25 occasions from the Government of India's holiday list for central government offices (DoP&T O.M. F. No. 12/2/2023-JCA, 16 July 2026), 13 on by default, each switchable per workspace, plus the brand's own dates with a note. Each day Relay drafts one post per occasion a set number of days ahead (7 by default), scheduled for a set hour (9:00 by default), with one Haiku caption (write, then review). Where it goes next: on a platform that needs an image (Instagram) a draft for a person to finish; a caption the review flagged, or a date that depends on the moon being sighted (the two Eids), waits for a person; anything else is submitted as a calendar post, which automatic calendar publishing may approve after its checks. Each year's dates are added from the next government list.
- Self-learning posting, in code (no model training, no tokens until the caption):
  - Lift: each analysed post's engagement ÷ its account's median, counted once a post is 3 days old (the same settled rule as the gap map; alerts use same-age snapshots instead).
  - Playbook: for each theme, format, hook type and time slot (weekday or weekend × morning, afternoon, evening, night), a belief about the lift on the log scale. Competitors' posts set the starting belief, the brand's own posts move it (normal-normal update; one viral post or a small sample stays near the usual because the belief is shrunk toward it), and each post counts less with age: half as much at 14 days, about 5% at 60, nothing after 120. Dimensions are scored separately and averaged, not as full combinations, because 4-way combinations would each have a handful of posts.
  - Choosing: Thompson sampling, so the best-supported pattern is used most and an untried one gets an occasional turn. A theme the brand posted within 3 days of the target day is skipped; a festival on that day fixes the theme.
  - Context for the target day: the festival if any, the brand's posts around it (no repeats), and this week's open competitor moves, all named in the reasons.
  - Draft: the existing caption pipeline (Haiku write, Haiku review, one rewrite), given the plan and up to 5 cited example records, returns the caption and a creative brief: hook line, call to action, visual brief (scene, product shot, on-screen text, mood) and beats (a reel's shot list, a carousel's slides). Relay does not make the photo or video; the person makes it from the brief. Code checks that the caption opens with the planned hook type and does not copy an example; a draft that fails waits for a person.
  - Reasons: each pick gets one line with its numbers (competitors' and the brand's post counts and lifts) and a predicted range; every number opens its posts.
  - Closing the loop: 3 days after a planned post is published, its lift against the brand's previous 30 posts is stored with the prediction. The playbook reads it like any own post, also when the post itself was never analysed. The page shows the typical miss and the rank correlation, overall and per week.
  - "Suggest a post for <date>" on the Intelligence page; festival and brand-date drafts and counter-posts use the same planner.
  - Time settings, checked by backtest: for each of the last 4 weeks, the playbook as it stood before that week ranks that week's posts; the rank correlation with what actually happened scores each setting (last 14 days only; 7-, 14- and 30-day half-lives; no decay). On simulated histories (eval): after a change in taste 5 weeks ago, 14 days only scored 0.19, a 14-day half-life 0.04 and no decay −0.15; with no change, 0.30, 0.34 and 0.37. So short memory follows a shift fastest and long memory is steadiest. The default is a 14-day half-life; on each workspace's own history the backtest switches to another setting once 60 posts are ranked and it wins by 0.05 or more (a setting, on by default).
- Trending now (no model): for competitors and for the brand separately, each theme's, format's and hook's share of posts and lift in the last 14 days (a setting, 7 to 30) against the 14 days before, marked new, rising, steady or falling (a change of 10 points of share, with at least 3 posts), with 8 weekly bars; the posting times that did best over both periods; offers now against before; posts a week per account. Each number opens the posts behind it.
- Look back for a new competitor: on its first sync Relay pages back through its posts to 90 days, up to 100 posts per competitor (a setting, 0 to 300; 0 turns it off), and analyses them once like any new post. Estimated cost: about $0.03 per competitor at the cap. Later syncs read only the newest page.
- 3D category view (Intelligence page): each theme sits at a fixed point of a 32-point Fibonacci lattice on a sphere; the last 30 days of analysed posts (up to 400) swirl out from the centre and settle around their best theme, unsorted posts stay near the centre, dot size follows engagement against the account's usual. Drawn on a canvas with Relay's own code (no three.js, CSP unchanged), drag to turn, stops when the page is left, still when reduced motion is set, with a table of the same numbers under it. The same page lists competitor moves, the gap map, themes with approve, retire and restore, and the grounded question box.

## 12. Data model, APIs, costs

Tables (all with `org_id` under forced row-level security): `media` (extended with file links, product type, capture level), `media_assets` (raw files with expiry), `media_understanding` (the one-pass record), `media_embeddings` (a 384-d vector per post for its record and one for its opening), `categories`, `media_categories`, `jobs` (durable queue), `intel_alerts`, `automation_policies`, `reply_templates`, `automation_runs`, `org_festivals`, `brand_events`, `calendar_drafts`, `post_plans` (each planned draft's plan, prediction and settled result), and the shared `festivals` table, and since 23 December `purpose_labels`, `picked_ads`, `deep_reads` (the shot lists) and `deep_files` (uploads waiting to be read, 72 hours at most). Modules: `src/modules/intel/` (fetch, capture, understand, purpose, winners, deep, ads, retrieve, discover, alerts, gaps, hooks, calendar, playbook, learn, trends, backfill), `src/modules/automation/` (intent, checks, policy, run), `src/jobs.mjs`, and `ml/` for the embedding service.

| Item | Moomba (~150 posts/month) | 100 brands (~18,000 posts/month) |
| --- | --- | --- |
| One-pass analysis, lean (~1,700 in, 260 out, Haiku: about $0.0003 a post on its own, $0.00023 in a long run) | about $0.045 | about $4.40 |
| Full reads (about $0.0006 a clip or carousel, $0.0003 a photo; about 8 a month, at most 5 per competitor) | about $0.005 | about $0.50 |
| Comment intent fallback (about $0.00006 per unclear comment) | about $0.01 | about $1 |
| New categories (Sonnet, about $0.011 a week, only with enough unplaced posts) | about $0.05 | about $5 |
| Weekly brief (Sonnet, off unless a workspace turns it on) | about $0.30 | about $30 |
| Suggested posts with brief (Haiku write and review, about $0.001 each; one a day) | about $0.03 | about $3 |
| Festival, brand-date and counter-post drafts (about $0.001 each) | about $0.01 | about $1 |
| Grounded questions (Haiku, about $0.0005 each, 50 a month) | about $0.03 | about $3 |
| Move alerts, gap map, trends, playbook, backtest, hook lab, comment reader, publishing checks (code) | $0 | $0 |
| Embedding model (CPU, owner's server) | no API cost | no API cost |
| **Reading competitors (analysis, full reads, new categories)** | **about $0.10** | **about $10** |
| **Everything a month** | **about $0.48** | **about $48** |
| One-time look back, 5 competitors × 100 posts | about $0.12 once | about $12 once |

Prices: Haiku 5.5 $0.10 / $0.50 and Sonnet 5.5 $2 / $10 per million input / output tokens (Anthropic API, November 2026). All figures are estimated from the size of the real requests, not from bills.

What the cost review of 23 December changed, estimated the same way:

| | Before | After |
| --- | --- | --- |
| A post on its own | $0.000319 | $0.000299 |
| A post in a run of 5 | $0.000319 | $0.000246 |
| A post in a run of 100 | $0.000232 | $0.000228 |
| A winning carousel, 5 slides | $0.000584 | $0.000573 |
| A winning photo | $0.000322 | $0.000316 |
| A winning clip | $0.000556 | $0.000556 |
| Most calls one unreadable post can cost | 10 | 2 |
| Moomba a month, reading competitors | $0.099 | $0.096 |

Looked at and left alone: 8 frames a clip at 640 px (smaller makes on-screen text hard to read), 20 older posts to a sorting call (larger saves under 5% of a one-time job), and Haiku instead of Sonnet for new categories (would save about $0.04 a month, but nobody has measured whether it names them as well). Without the ML service pictures are sent full size, which adds about 55% to a post, so running it pays for itself.

## 13. Build plan

| Phase | Builds | Status |
| --- | --- | --- |
| 1 | Schema with RLS, capture of file links, guarded fetch, job queue, retention, pgvector upgrade path | Built and tested |
| 2 | One-pass analysis, deletion after analysis, computed fields, embedding service, hybrid retrieval, eval harness with golden sets and token budgets | Built and tested with a stand-in model; live model eval waits for an API key |
| 3 | Move alerts, gap map, weekly categories, 3D view on the Intelligence page | Built and tested; category naming tested with a stand-in model |
| 4 | Automation policies, comment replies, calendar publishing, private-reply switch, circuit breaker | Built and tested with stand-ins for Meta and Claude |
| 5 | Hook lab, festival calendar | Built and tested with stand-ins for Claude; the hook forecast stays hidden until it passes on real posts |
| 6 | Lean analysis by default, self-learning posting with creative briefs, trending now, backtest of time settings, look back for new competitors | Built and tested with stand-ins for Meta and Claude; real-history backtest and prediction error fill in as posts settle |
| 7 | Sorting by purpose, winner filter, full reads of winners, picked ads, labels | Built; frames and speech tested on real clips, everything else with stand-ins for Meta and Claude |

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
