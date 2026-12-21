# Product

Relay — marketing automation for brands that sell through social channels. (Facts marked *inferred* come from the owner's brief and the v1 codebase, not an interview.)

## Platform
web

## Stack
Node 24 modular monolith, PostgreSQL 17 with row-level security, vanilla ES-module frontend served by the same process, no build step, strict CSP (no inline scripts or styles). Docker Compose deployment.

## Users
- Founder/CEO or managing director who wants the business picture in one glance: audience, engagement, share of voice, leads, revenue, and what to do next. Checks on a phone between meetings as often as on a laptop. *(inferred from the brief: "CEO level MD level dashboard")*
- Marketing manager who plans campaigns, approves content, and watches competitors daily on desktop.
- Content creators who draft posts and submit them for approval.
- Analysts who read performance data and generate reports.
- First live brand: Moomba, an Indian makhana snack brand on Instagram tracking four competitors. Time zone Asia/Kolkata, currency INR. *(from v1 data)*

## Product Purpose
Plan, create, approve, publish and measure social content across platforms, benchmarked against competitors, with AI that explains performance and recommends posting frequency and timing.

## Positioning
A serious operating tool, not a toy scheduler: evidence-first analytics, honest about sample sizes, secure enough for teams (RBAC, audit log, 2FA).

## Operating Context
Daily use in office light on desktop; frequent quick checks on mobile. Sessions are task-driven: review KPIs, approve posts, answer messages.

## Capabilities and Constraints
Channels: Instagram, Facebook Page, Threads, Mastodon, Bluesky, LinkedIn Page, X. Competitor tracking on Instagram, Bluesky and Mastodon. AI: Claude Haiku 5.5 for small tasks, Sonnet 5.5 for analysis, never higher. Network-light: one dashboard request, compressed, ETag-cached; no third-party browser requests.

## Brand Commitments
Typeface: Manrope (self-hosted, already licensed in the project). Everything else open. *(inferred)*

## Evidence on Hand
v1 live data: 143 observed posts across own account and four competitors; nine product photos.

## Product Principles
1. Every number is clickable and explains itself.
2. Recommend, then let a human approve: nothing publishes without a scheduled, approved post.
3. Say what the data cannot show.
4. Works the same on a phone.

## Accessibility & Inclusion
WCAG 2.1 AA. Keyboard-complete, visible focus, reduced-motion respected, color never the only carrier of meaning, charts have table equivalents.
