# Relay UI/UX upgrade: shared brief for every worker

You cannot see the owner's chat. Everything you need is here. Read it fully before you start.

## Goal (owner's words, summarised)
Make Relay's UI "next level": super high quality, subtle 3D/depth effects, a strong colour palette and font pairing, fully device compatible (375 / 768 / 1440 px), zero bugs, WCAG 2.2 AA. **Primary visual target: the owner's two reference images. He wants Relay's login page and main UI to look just like them.**

- `docs/ui/eval/shots/reference/ref-login.jpg`: login. A floating split card (rounded ~16px, soft translucent white bezel frame) over a sky-blue gradient background with soft clouds. Left half: pale grey panel with a dotted grid, a big two-line headline with accent words in blue, a short subline, and a flowchart illustration of small white node cards joined by thin connector lines. Right half: white, "Get started" heading, subline, inputs with light borders, a full-width bright blue (#4F5FF5-ish) button, small links in blue.
- `docs/ui/eval/shots/reference/ref-main-ui.jpg`: dashboard. Light grey canvas (#F4F5F7-ish), the app as a rounded white surface; sidebar with logo, a user card (avatar, name, email, chevron) at the top, plain nav items with a soft grey active pill and small count badges, a "More" group, and a small storage/usage card at the bottom. Top bar: breadcrumb left, date picker and bell right. Page header: "Good morning, Emma" greeting + subline, secondary and primary (bright blue) buttons right. KPI cards in a **bezel style**: outer light-grey card with the title row and ⋮ menu, holding an inner white panel with a big number, a green/red delta, and a dotted-bar sparkline (blue / amber / violet). Chart card with soft gradient area, dashed gridlines, floating tooltip card. Right column list cards with progress bars. Illustration tiles with soft 3D isometric art. A soft gradient promo card with a black button. Font: a clean geometric grotesk (Inter/Manrope family). Overall: airy, soft shadows, 10–16px radii, plenty of white space.

Match the **design language** (palette, type, depth, card anatomy, spacing, layout patterns). Never copy the reference's brand: no "MailPilot" name, logo, copy or people. Use Relay's own name, data and features. Adapt the patterns to every Relay screen, including ones the references do not show.

## The product
Relay: marketing automation for brands selling through social channels (plan, approve, publish, measure, competitor benchmarking, inbox and leads). A serious operating tool, evidence-first. Read `PRODUCT.md` (users, principles, accessibility) and the "Things to know before changing code" section of `HANDOFF.md`.

## Where things are
- Worktree (branch `ui-ux-upgrade`): `C:/Users/ambuj/Downloads/marketing_automation/relay-ui`. Work only here.
- Frontend: `web/`. No build step. `styles.css` (~2660 lines, tokens at the top, light and dark themes), `index.html`, `app.js` (router, app shell, auth screens), `ui.js` (shared components: h(), icon(), btn, field, mod, table, drawer, menu, toast, skeleton, empty...), `dash.js` (overview), `posts.js` (posts, campaigns), `insight.js` (planner, analytics, competitors, AI briefs), `intel.js`, `engage.js` (inbox, leads), `admin.js` (media, channels, team, audit, settings), `charts.js`, `orbit.js`. Font: `manrope.woff2` only (decided: Manrope everywhere, no second font).
- Before screenshots of every screen: `docs/ui/eval/shots/before/<route>-<width>.png` (light) and `shots/before-dark/` (dark). Routes: overview, posts, campaigns, planner, analytics, competitors, intel, reports, inbox, leads, media, channels, team, audit, settings, nope (404), signin, signup, forgot.
- Running dev app with demo data: http://127.0.0.1:4290 (sign in demo@relay.test / Saffron-Lotus-Kettle-41). It serves files loaded at startup, so after a CSS/JS change the lead restarts it. Do not start or stop servers yourself unless your task says so.
- Screenshot tool: `node docs/ui/eval/shoot.mjs <label> [--dark] [--only=/overview,/signin]` writes `docs/ui/eval/shots/<label>/` plus `report.json` (horizontal overflow and console errors).
- Judge rubric: `docs/ui/eval/rubric.md`.

## Hard constraints (breaking any of these fails the task)
1. **Frontend only.** Do not change `src/`, `test/`, migrations, APIs, jobs, auth, schema, Docker or CI. Only the frontend-developer edits code, and only files in `web/`. Designers write only in `docs/ui/`. Reviewers and testers write nothing; they return their report as their reply.
2. **Strict CSP stays:** `default-src 'self'; style-src 'self'; script-src 'self'; font-src 'self'; img-src 'self' data: blob:`. No inline `<style>`, no `style="..."` attributes, no inline scripts, no CDN, no web fonts from Google, no external images. Setting `el.style.x` / `style.setProperty` from JS is allowed (CSSOM). Images must be inline SVG built in JS or CSS gradients, or files in `web/` (only `.svg .png .woff2` are served; the file must sit directly in `web/`).
3. **No build step, no new dependencies, no frameworks.** Vanilla ES modules and plain CSS. No `npm install` and no `npx`.
4. **Keep behaviour.** Same routes, same data, same features, same keyboard paths. `h()` skips `null`/`false` children; native `append` does not (it renders "null"), so pass `''`. Keep the existing accessibility: charts' table equivalents, the hatched "awaiting approval" pattern as a non-colour cue, focus rings, `prefers-reduced-motion`, ARIA.
5. **Both themes.** Light is primary (the references are light). Dark must be equally finished: same language, adapted.
6. **Never touch live systems:** not ports 4180 or 4173, not Docker project `relay` or `relay-studio`, not `C:/Users/ambuj/Downloads/marketing_automation/studio`. No live API calls (Instagram, Meta, SMTP, Anthropic). Do not open or reference outside websites.
7. Do not move, edit or commit the owner's reference images.
8. Restraint with delight: no easter eggs, no confetti, no novelty copy. Motion is short (120–240ms), purposeful, and fully disabled under `prefers-reduced-motion`.

## Quality bar
Zero overflow at 375/768/1440, no console errors, text contrast ≥ 4.5:1 (3:1 for large text and UI parts), touch targets ≥ 24px (44px for the mobile tab bar and primary actions), visible focus everywhere, every state designed (loading, empty, error, hover, focus, active, disabled). `npm test` must stay at 480/480 passing.
