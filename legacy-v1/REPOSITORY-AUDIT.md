# Five-repository review · 21 December 2026

I inventoried all 8,417 tracked paths and scanned 6,958 source and test files for features. I reviewed selected implementations, documentation and tests in each repository. The inventory counts keyword matches, including test fixtures. They are discovery aids, not evidence of feature quality. I did not run the five upstream applications or review every line. The test results in the README concern Relay only.

Run `node audit.mjs` from studio to regenerate [inventory.json](inventory.json) with full revisions, source counts and domain matches. The script reads local tracked source files and writes counts only. It does not execute repository code.

| Repository and revision | Evidence reviewed | Application to Relay | Remaining gaps |
|---|---|---|---|
| marketmenow · 538bdd0 | [Calendar daemon](../marketmenow/src/marketmenow/core/campaign_daemon.py), [carousel](../marketmenow/src/marketmenow/workflows/instagram_carousel.py), [repurposing](../marketmenow/src/marketmenow/workflows/repurpose_capsule.py) | Scheduled campaigns and finite media series with staged caption checks | Carousel publishing, video production, voiceover, cross-channel repurposing and email |
| postiz-app · ed3eeb6d | [Publishing workflow](../postiz-app/apps/orchestrator/src/workflows/post-workflows/post.workflow.v1.1.3.ts), [Instagram provider](../postiz-app/libraries/nestjs-libraries/src/integrations/social/instagram.provider.ts) | Persist publishing checkpoints, poll processing status and hold uncertain sends for review | OAuth renewal, inbound webhooks, broader channel support and distributed job recovery |
| postmill-app · 28dbf3bcc | [Analytics](../postmill-app/libraries/nestjs-libraries/src/analytics/analytics-insights.service.ts), [specialist tool boundaries](../postmill-app/libraries/nestjs-libraries/src/chat/agents/specialist-tool-subset.ts), [campaigns](../postmill-app/libraries/nestjs-libraries/src/database/prisma/campaigns/campaigns.service.ts) | Campaign approvals, outcome tracking, inbox and limited Claude stages with no direct publishing tools | Rich calendar and design editor, team approvals, platform-specific reporting. Multi-brand administration is outside this initial single-brand deployment |
| social-competitor-report · f67ffb2 | [Competitor processor](../social-competitor-report/processors/competitors.py), [report writer](../social-competitor-report/writers/llm_writer.py), [failure tests](../social-competitor-report/tests/test_pipeline_resilience.py) | Keep successful accounts visible through partial failures, archive observations and exclude hidden engagement from comparisons | Cross-network benchmarks, competitor view data and downloadable PDF reports |
| viral-analyzer · a4a076a | [Ranking](../viral-analyzer/scripts/rank_and_select.py), [frame extraction](../viral-analyzer/scripts/extract_frames.py), [transcription](../viral-analyzer/scripts/transcribe_audio.py) | Compare with each account's own format median, report sample size, limit the influence of prolific accounts | Reel transcription, frame-level creative analysis and combined video reports |

The review informed independent implementation. No upstream code was imported into Relay. Recheck licensing before reuse, especially the AGPL projects postiz-app and postmill-app. I found no root license in viral-analyzer.

## First Moomba experiment

The initial Meta sync returned 25 posts each from @tooyumm, @farmleyin, @mrmakhana and @makhanawalas.official. A [Mr Makhana carousel](https://www.instagram.com/p/DhA3bVCE_pr/) had 73 visible interactions against a median of 38 across five earlier carousels. No competitor reach, spending or conversion data is available here.

Test a short sequence of product photos as a carousel against a single photo with a similar message and posting time. Alternate the order across several matched pairs. Compare saves per 1,000 reached accounts at 48 hours, recording missing or zero reach separately. Use Instagram directly for the carousel until Relay supports multi-image publishing. This experiment has not been scheduled.

## Recommended implementation order

1. Add multi-image publishing with ordered child media, validation and recovery tests. Add token expiry notices and renewal before unattended campaigns.
2. Add webhook delivery with authenticated callbacks, deduplication and backfill for missed inbox events. Keep outbound attempts auditable.
3. Track controlled experiments at equal post ages and export results. Add video analysis for owned or licensed media with explicit cost controls.
4. Extend the channel adapter one network at a time. Test each network's format constraints, consent requirements and rate limits separately.
