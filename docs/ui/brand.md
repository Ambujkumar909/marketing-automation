# Relay brand: adopting the new design language

Binding with `brief.md`. References give the *design language*; identity, words and data stay Relay's.

## 1. Positioning

**Words:** evidence-first, composed, precise, accountable, quick to read.

**"Premium operating tool" visually:** a light grey canvas with white working surfaces; one confident blue for action; big tabular numbers with small, honest labels; soft depth that shows hierarchy (canvas, shell, card, inner panel, floating layer), never decoration; generous space around KPIs, dense and aligned tables; colour that carries meaning or identifies a series.

**Take from the references:** split login card over a soft blue sky with a translucent bezel; dotted-grid left panel with a node flow; rounded white app shell; user card at the top of the sidebar; soft grey active pill and count badges; breadcrumb top bar; greeting header with secondary and primary buttons; bezel KPI cards (grey outer, white inner); dashed gridlines, soft area fill, floating tooltip; 10-16px radii; soft shadows.

**Never take:** the name "MailPilot", its paper-plane and ring logos, its headline or any copy, people, avatars or emails, 3D stock illustrations, the "Beta" badge. Do not add UI for features Relay lacks (Google/Apple sign-in, storage meter, upgrade-plan card). The login flow shows Relay's real loop (Draft, Approve, Publish, Measure), not the reference's trigger tree.

## 2. Logo mark: "the handoff"

Keep the equity of the current three staggered bars (work passed along); move the tile from black to Relay blue.

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <defs><linearGradient id="r" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#5563F0"/><stop offset="1" stop-color="#3342C4"/>
  </linearGradient></defs>
  <rect width="32" height="32" rx="9" fill="url(#r)"/>
  <rect x="6"  y="8"  width="14" height="4" rx="2" fill="#fff"/>
  <rect x="11" y="14" width="15" height="4" rx="2" fill="#fff"/>
  <rect x="6"  y="20" width="11" height="4" rx="2" fill="#fff" opacity=".62"/>
</svg>
```

- **In app:** CSS gradient on `.mark` (`linear-gradient(#5563F0,#3342C4)`, radius 28% of size) with the three bars as inline SVG. This avoids duplicate gradient ids when the sidebar and mobile copies coexist. No external image.
- **Both themes:** same tile and white bars. Dark adds `box-shadow: inset 0 0 0 1px rgba(255,255,255,.14)`. It also works on the sky background and white card. Remove the `.auth-art .mark` inversion.
- **Sizes:** sidebar 28px, auth 32px, boot 34px, minimum 16px. Clear space: one quarter of the tile on every side.
- **Wordmark:** "Relay", Manrope 800, `letter-spacing:-0.02em`, `--ink`, 8px gap. Never gradient text. Mark is `aria-hidden` next to the wordmark.
- **Favicon:** replace `web/icon.svg` with the SVG above (developer task).
- **Don't:** rotate, outline, recolour, reorder the bars, or add an arrow or plane.

## 3. Colour roles

Blue means action and "you". Violet and amber identify data series and categories, never buttons. Status colours mean status only and always travel with an icon or word.

Text tokens; ratios are WCAG contrast computed on the listed backgrounds.

| Role | Light | on #FFF / #F4F5F7 / #ECEEF2 | Dark | on #0E0F13 / #16181E / #1D2027 |
|---|---|---|---|---|
| ink | #14161C | 18.08 / 16.58 / 15.57 | #EDEEF2 | 16.52 / 15.30 / 14.06 |
| ink-2 | #4A4F5C | 8.19 / 7.51 / 7.05 | #B6BAC6 | 9.88 / 9.15 / 8.41 |
| ink-3 | #5F6472 | 5.91 / 5.42 / 5.09 | #979CAA | 6.98 / 6.47 / 5.94 |
| blue (links, accent text) | #3D4FE0 | 6.19 / 5.67 / 5.33 | #8C9BFF | 7.52 / 6.97 / 6.40 |
| violet | #7A3FD1 | 6.07 / 5.57 / 5.23 | #C09BF5 | 8.44 / 7.81 / 7.18 |
| amber / warn | #8A5300 | 6.33 / 5.80 / 5.45 | #F0B44C | 10.34 / 9.58 / 8.80 |
| good | #0B7A34 | 5.46 / 5.00 / 4.70 | #4CCB76 | 9.22 / 8.54 / 7.85 |
| bad | #C02B2F | 5.79 / 5.31 / 4.98 | #F58080 | 7.55 / 7.00 / 6.43 |

| Wash (text on its own tint) | Light tint: ratio | Dark tint: ratio |
|---|---|---|
| blue | #EDEFFD: 5.41 | #1C2142: 6.13 |
| violet | #F3EDFC: 5.30 | #2A1D42: 6.84 |
| amber | #FDF2DC: 5.70 | #2D2312: 8.33 |
| good | #E6F5EB: 4.84 | #11291B: 7.45 |
| bad | #FCEBEB: 5.02 | #321719: 6.51 |

- **Primary button** (white text): light #3D4FE0 (6.19), hover #3342C4 (7.73). Dark #4A5BE8 (5.31), hover #3F50D9 (6.25). Do not put white on #8C9BFF. The reference's brighter #4F5FF5 passes only narrowly (4.90), so keep it out of small text.
- **Neutrals, light:** canvas #F4F5F7, surface #FFFFFF, bezel #ECEEF2, rule #E4E6EB, strong rule #CDD1DA. **Dark:** canvas #0E0F13, surface #16181E, raised/bezel #1D2027, rule #2A2E38, strong rule #3D4250. Depth in dark comes from lighter surfaces and hairlines, not bigger shadows.
- **Input borders and other essential UI edges** need 3:1; the decorative rules above do not meet it and must not be the only boundary of a control.
- **Chart/sparkline marks** (3:1 graphics): blue #4C5EF0 (5.04 on white), violet #9B5DE5 (4.13), amber #C77700 (3.46; on white only, 2.98 on bezel). Never use mark colours for text.
- **Sky (auth backdrop only):** light `#3F6FD0` to `#B9D6F7`; dark `#0B1330` to `#1B2A55`, with CSS radial-gradient clouds. No text sits directly on it.
- **Promo/AI tint:** blue-wash to violet-wash gradient, used sparingly, never behind small grey text without re-checking contrast.

## 4. Typography: Manrope only

Recommendation: **do not use Bricolage Grotesque.**

- The references use a clean, even geometric grotesk; Manrope matches it. Bricolage's irregular, editorial shapes would pull away from the target.
- Manrope is Relay's one brand commitment (`PRODUCT.md`), already loaded as a variable font (200-800, 24 KB). Bricolage adds 78 KB for headings only.
- Hierarchy comes from size and weight, not a second family.

| Use | Size / weight |
|---|---|
| Auth headline | 34px (26px at 375) / 700, -0.025em, line-height 1.15 |
| Greeting / page title | 26px (22px mobile) / 700, -0.02em |
| KPI number | 32px / 600, `tabular-nums` |
| Card title | 15px / 600 |
| Body | 14px / 450 |
| Label, meta | 12-13px / 500; nothing below 12px |

Leave `bricolage.woff2` unused; the developer may delete it if nothing else needs it.

## 5. Voice

Plain, calm, specific. Say what happened and what to do next. Sentence case. No exclamation marks, emoji, hype ("supercharge", "unlock") or invented certainty. Every claim must be true of the data on screen.

### Auth
- **Headline:** "Every post approved. Every number explained." Accent words in blue: **approved**, **explained**.
- **Subline:** "Plan, publish and measure across seven networks, and see how you compare with competitors."
- **Form heading / subline:** "Sign in" / "Use your work email to open your workspace."
- **Footnote (keep):** "Sessions are HttpOnly, two-factor ready, and every change is written to a tamper-evident audit log."
- Illustration node labels: "Draft", "Awaiting approval" (hatched), "Scheduled", "Measured". Decorative, `aria-hidden`.

### Greeting (Overview only; other screens keep plain titles)
- "Good morning, Asha" (05:00-11:59), "Good afternoon, Asha" (12:00-16:59), "Good evening, Asha" (17:00-04:59).
- Hour comes from `Intl.DateTimeFormat` with `timeZone: state.session.org.timezone`, not the browser's zone.
- First name is the first word of `user.name`; if empty, drop the comma and name.
- **Default subline:** "Moomba Snacks: last 30 days against the 30 days before." (workspace name and selected range, live).
- **Alternatives**, used only when true:
  1. "3 posts are waiting for your approval."
  2. "4 messages have waited more than 12 hours for a reply."
  3. "Nothing needs your attention. Here are the last 30 days."
- Pick by condition, never at random. Singular and plural must be correct ("1 post is waiting"). Range stays visible in the period control.

### Headers, buttons, empty states
- Page subline: one sentence on what the screen answers. Buttons: verb plus noun ("New post", "Invite teammate").
- Empty state: what is missing, why it matters, one action.
  - "No posts yet. Draft your first one and send it for approval." [New post]
  - "Not enough posts to compare yet. Times appear as results come in." (no invented threshold)
  - "Inbox is clear. New messages and comments show up here."
  - "No competitors tracked. Add an account to benchmark against." [Add competitor]
- Errors: "Could not load analytics. Check your connection and try again." [Retry]
- Unknown values read "No prior data" or "Not available", never 0.

## 6. Guardrails

- Check each screen: one primary button, blue only for action/"you", status with icon or word, no reference asset or wording, both themes.
- Name and mark: a trademark search for "Relay" is advisable before public launch; it is a common word and was not checked here.
