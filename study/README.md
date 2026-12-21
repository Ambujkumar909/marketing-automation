# Post-analysis cost study

What is the cheapest way to analyse a competitor post without losing accuracy? This folder holds the
measurement: a labelled evaluation set, the strategies compared, a harness that records exact
tokens, cost, latency and per-field accuracy, and the decision rule that picks the winner.

## The answer, as far as it can be measured without an API key

**One Haiku 5.5 call per post with a lean record, the image shrunk to 504 px, and no Sonnet escalation
(one Haiku retry on a failed check, then the job retries later).**

| | Today (full record, 768 px) | Recommended (lean record, 504 px) |
|---|---:|---:|
| Prompt prefix (cached when reused) | ~1,009 tokens | ~854 tokens |
| Image, Instagram 4:5 post | 616 tokens (exact) | 270 tokens (exact) |
| Output | ~186 tokens | ~143 tokens |
| Cost per post at Moomba's cache reuse | $0.000253 | $0.000180 (−29%) |
| Moomba, ~113 posts a month | ₹2.43 | ₹1.73 |
| 100 brands, ~18,000 posts a month | $4.27 | $3.00 |

Image tokens are exact. Text and output tokens are estimates until the live run, which records the
API's own usage figures and decides the winner by the rule below.

The bigger lever is escalation, not the prompt: one post sent on to Sonnet 5.5 costs about 26 times a
normal post, so every 1% of posts escalated adds about 26% to the bill. Today's code escalates on any
failed check after a retry and on Haiku confidence below 0.5. The live run measures how often that
happens and whether Sonnet's answers are actually better ("haiku-only" rows). The lean record also
drops claims, the field most likely to fail a check (a claim must match the caption word for word).

What "lean" changes, all in `lib/lean.mjs`, mapped back to the exact record shape `understand.mjs`
stores, so alerts, gaps, retrieval and the UI need no change:

- Keeps products: search reads it (product and flavour names reach the search text only through it).
- Drops colours and language, which nothing reads.
- Drops claims. Claims feed only the record checks and the invented-claims test; no screen, alert or
  answer shows them. Keeping them costs a few output tokens plus the check most likely to fail (a claim
  must match the caption word for word), and each failed check is a retry and possibly a Sonnet call.
  The trade-off: Relay keeps no list of competitors' health claims. Add the field back together with
  any feature that needs one.
- Themes come back as a ranked list (stored as 0.9, 0.75, 0.6) instead of a decimal per theme.
- Shorter caps on summary (20 words), hook (10) and on-screen text (15).
- Passes the post type (image, carousel, reel cover), which the code already knows, instead of
  making the model guess it.

## What was tested and cut

| Idea | Measured | Verdict |
|---|---|---|
| Lean record | ~14% cheaper at the same image size | Keep |
| Smaller image (504 px) | 616 → 270 image tokens on a 4:5 post | Keep if the live run holds on-screen text and offers |
| 392 px | Another ~100 tokens saved | Only if the live run shows no loss; small print suffers first |
| Text first, image only when unsure (cascade) | 23% of posts carry the offer or festival only in the image; text alone can't read on-screen text; the text call is paid on every post | Cut, unless the live curve says otherwise |
| Batch API (half price) | Saves under ₹1 a month at Moomba; adds a submit-and-poll path and up to hours of delay on offer alerts | Not now; revisit above ~$50 a month |
| One analysis per public post shared across brands | Saves 60–84% of competitor calls at 100 brands (about $2 a month); needs a table outside row-level security and theme-independent records | Not now; first thing to build at real multi-brand scale |
| Local OCR, nearest-neighbour label reuse, distillation | Could save at most the ₹1.73 a month left, at the cost of a model, a label store and drift checks | Cut |
| Duplicate fingerprints | No data on how often competitors repost the same creative | Can't measure without real posts; cut |
| Skip low-engagement posts | Analysis runs at capture, before engagement settles, so early breakouts would be missed | Cut |
| 1-hour cache | Competitor syncs are 6 hours apart, so the 2x write never pays back | Cut |

## The evaluation set

`dataset/cases.json` and `dataset/img/`: 160 posts from 16 kinds of Indian makhana-snack D2C content
(discount banners, festival greetings in English and Hindi, gift hampers, protein claims, recipe
carousels, giveaways, launches, farm stories, myth vs fact, creator collabs, close-ups, memes, free
shipping, reel covers, corporate gifting, store availability), 10 of each. Captions in English,
Hinglish and Hindi. 37 posts put the offer or festival only in the image, as real accounts often do.

Every brand, handle and caption is invented and every image is drawn by `dataset/generate.py`, so
there is no client data, nothing scraped and no licence question. Because the images are drawn from
the same spec that writes the labels, the labels for offers, festivals, on-screen text, people and
post type are exact. Fields that would be a judgement call are left unlabelled and not scored.

Limits: flat illustrations are easier to read than real photos, so absolute accuracy will be higher
than on live Instagram posts. The study compares arms on the same posts, so the differences between
arms are what count. Summaries and hooks are free text and are not scored. Run it again on a sample
of real posts once the Instagram token is back, to confirm the 504 px choice on photographs.

## The decision rule (fixed before any live run)

Baseline: today's production code (`current-768`, imported unchanged from `understand.mjs`).
A candidate passes when, on a paired bootstrap over posts, the 95% interval of its difference from
the baseline stays above −3 points on all three of: pooled field accuracy, theme F1, and on-screen
text recall; and it fails no more than one post more than the baseline. The winner is the cheapest
passing candidate at Moomba's cache reuse; within 5% of the cheapest, the simpler one wins.

## Running it

```
npm run study                          # offline numbers, no API calls (results/OFFLINE.md)
ant auth login                         # or set ANTHROPIC_API_KEY
npm run study -- --live                # all arms on 160 posts, about $1.30, about 10 minutes
npm run study -- --live --batch        # also checks the winner through the Batch API (can take an hour)
```

The live run writes `results/live-<time>/REPORT.md` (winner, per-arm and per-field tables, the
cascade curve, latency) and `raw.json` (every call's usage and every record). Options: `--arms`,
`--limit`, `--concurrency`, `--margin`. `--mock` runs the whole pipeline against a fake model to test
the plumbing; its numbers mean nothing.

Cost numbers re-price each call's cacheable prefix at the cache reuse Relay's sync timing gives
(`lib/scale.mjs`: competitors every 6 hours, own channels every 30 minutes): 31% of calls at Moomba,
45% at 100 brands. Prices are in `lib/tokens.mjs`, from Anthropic's pricing page as read on
21 December 2026.

## A bug this turned up

`src/modules/intel/images.mjs` estimated image tokens with the old width × height / 750 formula and a
1,568 px cap. Haiku 5.5 bills one token per 28 × 28 patch, up to 2,576 px and 4,784 tokens, so a
1440 × 1800 image costs 3,380 tokens, not the ~2,600 the CI budget assumed. Fixed on PR 1 (commit
7dfd2fb); `lib/tokens.mjs` has the same reference implementation from Anthropic's docs.
