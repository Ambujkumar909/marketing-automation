// The database side of self-learning posting: loading the playbook from stored records, writing a
// planned draft with its evidence, and closing the loop once a post's engagement settles.
import { reader, tenant } from '../../db.mjs'
import { PLAY, DIMS, TEXT_HOOKS, DAYPARTS, BACKTEST_SETTINGS, withRatios, buildPlaybook, plan, seeded, slotOf, slotHour, localParts, groundingProblems, outcomeRatio, backtest, chooseSetting } from './playbook.mjs'
import { hookType, spearman } from './hooks.mjs'
import { containment } from '../automation/checks.mjs'
import { zonedTime, localDay } from './calendar.mjs'
import { groupOf } from './winners.mjs'
import { brief } from './deep.mjs'
import { longRunning } from './ads.mjs'

const DAY = 86400_000

/**
 * The workspace's time settings over the defaults. With learn_auto on, the backtest on this workspace's
 * own history may pick another setting (see playbook.chooseSetting); the result says which and why.
 */
export async function rulesFor(tx, { now = new Date(), timeZone = 'UTC' } = {}) {
  const [o] = await tx`select learn_half_life_days, learn_window_days, learn_auto from orgs where id = app_org()`
  if (!o) return PLAY
  const configured = { name: `${o.learn_half_life_days}-day half-life, ${o.learn_window_days}-day window`, halfLife: o.learn_half_life_days, days: o.learn_window_days }
  let chosen = { ...configured, chosenBy: 'setting', result: null }
  let results = []
  if (o.learn_auto) {
    results = await backtestHistory(tx, { now, timeZone, configured })
    chosen = chooseSetting(results, configured)
  }
  return { ...PLAY, halfLife: chosen.halfLife, days: chosen.days, chosen, configured, backtest: results }
}

/** Backtests the candidate settings and the configured one on this workspace's last 200 days. */
export async function backtestHistory(tx, { now = new Date(), timeZone = 'UTC', configured }) {
  const hist = await loadPlaybook(tx, { now, timeZone, rules: { ...PLAY, days: 200, settleDays: 0 } })
  const settled = hist.posts.filter((p) => !p.fromPlan && p.ageDays >= PLAY.settleDays)
  const tests = BACKTEST_SETTINGS.some((b) => b.days === configured.days && b.halfLife === configured.halfLife) ? BACKTEST_SETTINGS.map((b) => (b.days === configured.days && b.halfLife === configured.halfLife ? { ...b, name: configured.name } : b)) : [...BACKTEST_SETTINGS, configured]
  return backtest(settled, tests, { spearman })
}

/** Settled, analysed posts in the window (recent ones weigh most), plus settled plans whose post was never analysed. */
export async function loadPlaybook(tx, { now = new Date(), timeZone = 'UTC', rules } = {}) {
  rules ||= await rulesFor(tx, { now, timeZone })
  const rows = await tx`select m.id, m.account_kind, m.account_id, m.published_at, m.engagement interactions, m.permalink, m.format media_format,
      coalesce(l.purpose, u.purpose) purpose, u.verdict, u.ratio judged, d.record deep, d.certainty,
      coalesce(k.handle, c.handle) handle, u.summary, u.fields->>'hook' hook_text, u.fields->>'hook_type' hook, u.fields->>'format_detail' format,
      (select x.slug from media_categories mc join categories x on x.id = mc.category_id and x.status = 'active'
        where mc.media_id = m.id and mc.confidence >= 0.5 order by mc.confidence desc limit 1) theme
    from media m join media_understanding u on u.media_id = m.id
    left join purpose_labels l on l.media_id = m.id
    left join deep_reads d on d.media_id = m.id and d.record <> '{}'
    left join competitors k on m.account_kind = 'competitor' and k.id = m.account_id
    left join channels c on m.account_kind = 'channel' and c.id = m.account_id
    where m.published_at > ${new Date(now - rules.days * DAY)} and m.published_at <= ${new Date(now - rules.settleDays * DAY)}
      and not (m.account_kind = 'competitor' and coalesce(l.purpose, u.purpose) is not distinct from 'casual')`
  const posts = withRatios(
    rows.map((r) => {
      const t = localParts(r.published_at, timeZone)
      return { id: r.id, kind: r.account_kind, accountId: r.account_id, group: groupOf(r), winner: r.verdict === 'winner', judged: r.judged, deep: brief(r.deep, r.certainty), interactions: r.interactions, theme: r.theme, format: r.format, hook: r.hook, slot: slotOf(t.hour, t.weekday), handle: r.handle, summary: r.summary, hookText: r.hook_text, permalink: r.permalink, medium: mediumOf(r.media_format), ageDays: (now - r.published_at) / DAY }
    }),
    rules,
  )
  // A planned post that was published but never analysed (no AI key, say) still teaches its result.
  const plans = await tx`select pp.post_id, pp.plan, pp.outcome, p.published_at from post_plans pp join posts p on p.id = pp.post_id
    where pp.outcome is not null and not exists (select 1 from media m join media_understanding u on u.media_id = m.id where m.post_id = pp.post_id)`
  for (const p of plans) {
    const pick = (d) => p.plan?.picks?.[d]?.value ?? null
    // Credit the result to the time the post actually went out, as for analysed posts above. The
    // planned slot can differ: the calendar falls back to its default hour, or a person reschedules.
    const when = p.published_at && localParts(p.published_at, timeZone)
    const slot = when ? slotOf(when.hour, when.weekday) : pick('slot')
    posts.push({ id: p.post_id, kind: 'channel', accountId: 'plan', theme: pick('theme'), format: pick('format'), hook: pick('hook'), slot, ratio: p.outcome, fromPlan: true, ageDays: p.published_at ? (now - p.published_at) / DAY : null })
  }
  return { posts, playbook: buildPlaybook(posts, rules), rules }
}

// Instagram/Meta media types in plain words, for the creative brief.
export const mediumOf = (f) => (/REEL|VIDEO/i.test(f || '') ? 'reel' : /CAROUSEL/i.test(f || '') ? 'carousel' : 'photo')

// An example shows the ratio it won on, so the page and the plan never give two numbers for one post.
const round2 = (x) => (x == null ? null : +x.toFixed(2))
const evidenceOf = (posts, picks, n = PLAY.examples) => {
  const ids = new Set()
  for (const d of ['hook', 'theme', 'format']) for (const id of picks[d]?.examples || []) if (ids.size < n) ids.add(id)
  const byId = new Map(posts.map((p) => [p.id, p]))
  return [...ids].map((id, i) => byId.get(id)).filter((p) => p && !p.fromPlan).map((p, i) => ({ ref: `e${i + 1}`, id: p.id, handle: p.handle, kind: p.kind, hook: p.hookText, summary: p.summary, ratio: round2(p.judged ?? p.ratio), permalink: p.permalink, ...(p.deep ? { deep: p.deep, medium: p.medium } : {}) }))
}

const picksOf = (p) => ({
  theme: p.picks.theme?.value ?? null,
  format: p.picks.format?.value ?? null,
  hook: p.picks.hook?.value ?? null,
  slot: p.picks.slot?.value ?? null,
  predicted: p.predicted,
})

const SLOT_WORDS = { morning: 'morning', afternoon: 'afternoon', evening: 'evening', night: 'night' }
export const slotWords = (slot) => (slot ? `${slot.startsWith('weekend') ? 'weekend' : 'weekday'} ${SLOT_WORDS[slot.split('-')[1]] || ''} (${String(slotHour(slot)).padStart(2, '0')}:00)`.replace('  ', ' ') : null)
const times = (x) => `${x}×`

/** One line per pick, in plain words with its numbers, so the person sees why. */
export function whyLines(picks, { labels = {}, halfLife = PLAY.halfLife } = {}) {
  const lines = []
  const name = { theme: 'Theme', format: 'Format', hook: 'Hook', slot: 'Time' }
  for (const d of DIMS) {
    const a = picks[d]
    if (!a) continue
    const what = d === 'theme' ? labels[a.value] || a.value : d === 'slot' ? slotWords(a.value) : a.value
    if (a.fixed && !a.own && !a.competitor) {
      lines.push(`${name[d]}: ${what}, set by the occasion.`)
      continue
    }
    if (!a.own && !a.competitor) {
      lines.push(`${name[d]}: ${what}, not tried yet by anyone tracked; picked now and then so the playbook keeps learning.`)
      continue
    }
    const parts = []
    if (a.competitor) parts.push(`competitors' ${a.competitor} post${a.competitor === 1 ? '' : 's'} did ${times(a.competitorLift)} their usual`)
    if (a.own) parts.push(`your ${a.own} did ${times(a.ownLift)} yours`)
    else parts.push('you have not tried it yet')
    lines.push(`${name[d]}: ${what}. ${parts.join('; ')}. Expected ${times(a.lift)} (recent posts weigh most; half-life ${halfLife} days).`)
  }
  return lines
}

/** Themes of the brand's own posts around the target date, so a suggestion does not repeat them. */
async function recentThemes(tx, at, days = 3) {
  const from = new Date(+at - days * DAY)
  const to = new Date(+at + days * DAY)
  const planned = await tx`select pp.plan->>'theme' theme, coalesce(p.published_at, p.scheduled_at, p.created_at) at from post_plans pp join posts p on p.id = pp.post_id
    where coalesce(p.published_at, p.scheduled_at, p.created_at) between ${from} and ${to} and p.status <> 'failed'`
  const posted = await tx`select (select x.slug from media_categories mc join categories x on x.id = mc.category_id
        where mc.media_id = m.id and mc.confidence >= 0.5 order by mc.confidence desc limit 1) theme, m.published_at at
      from media m where m.account_kind = 'channel' and m.published_at between ${from} and ${to}`
  return [...planned, ...posted].filter((r) => r.theme)
}

/** What happened this week that a post might answer: competitor moves (alerts) in the 7 days before the date. */
async function movesBefore(tx, at) {
  return tx`select a.kind, k.handle, a.created_at, a.explanation from intel_alerts a join competitors k on k.id = a.account_id
    where a.status = 'open' and a.created_at between ${new Date(+at - 7 * DAY)} and ${at} order by a.created_at desc limit 3`
}

/**
 * Plans and writes one draft for a day. db is a transaction, or outside() so none is held open while the
 * model writes. write(db, { goal, platform, limit, plan }) → { caption, review,
 * hookLine?, cta?, visual?, beats? } (the caption pipeline). fixed and allowedSlots narrow the choice; day
 * (YYYY-MM-DD, workspace time) sets weekday or weekend and the context. Themes the brand posted within
 * 3 days of the day are skipped unless nothing else is left. Returns the caption, the creative brief,
 * the stored plan with its reasons and evidence, and any grounding problems (which keep the post from
 * automatic approval).
 */
export async function planAndWrite(db, { goal, platform, limit, write, fixed = {}, allowedSlots = null, day = null, now = new Date(), timeZone = 'UTC', seed = Date.now(), rules, canMake = null } = {}) {
  const at = day ? zonedTime(day, 12, timeZone) : now
  const { posts, playbook, rules: r, cats, repeats, moves, ads } = await reader(db)(async (tx) => ({
    ...(await loadPlaybook(tx, { now, timeZone, rules })),
    cats: await tx`select slug, label from categories where facet = 'theme' and status = 'active'`,
    repeats: fixed.theme ? [] : await recentThemes(tx, at),
    moves: await movesBefore(tx, at),
    ads: await longRunning(tx, { now }),
  }))
  const labels = Object.fromEntries(cats.map((c) => [c.slug, c.label]))
  const skip = new Set(repeats.map((x) => x.theme))
  let themes = cats.map((c) => c.slug).filter((t) => !skip.has(t))
  if (!themes.length) themes = cats.map((c) => c.slug)
  const kind = day ? (((d) => (d === 0 || d === 6 ? 'weekend' : 'weekday'))(new Date(day + 'T12:00:00Z').getUTCDay())) : null
  const allSlots = (kind ? [kind] : ['weekday', 'weekend']).flatMap((k) => DAYPARTS.map(([p]) => `${k}-${p}`))
  const p = plan(playbook, { normal: seeded(seed), fixed, allowed: { theme: themes, hook: TEXT_HOOKS, slot: allowedSlots || allSlots }, rules: r })
  const evidence = evidenceOf(posts, p.picks)
  // Photo, carousel or reel: what the format's best examples were, unless the format itself says.
  const fmt = p.picks.format?.value
  const media = posts.filter((x) => (p.picks.format?.evidence || []).includes(x.id)).map((x) => x.medium)
  const asked = fmt === 'reel' ? 'reel' : fmt === 'carousel' ? 'carousel' : media.length ? [...media].sort((a, b) => media.filter((m) => m === b).length - media.filter((m) => m === a).length)[0] : 'photo'
  // When Relay makes the picture itself, the brief is for something it can make.
  const medium = canMake && !canMake.includes(asked) ? canMake[0] : asked
  // How the best examples are built, shot by shot, for at most two of them: the same medium first.
  const built = new Set(evidence.filter((e) => e.deep).sort((a, b) => (b.medium === medium) - (a.medium === medium)).slice(0, 2))
  const forWriter = {
    ...picksOf(p),
    themeLabel: labels[p.picks.theme?.value] || p.picks.theme?.value,
    medium,
    ...(day ? { day } : {}),
    examples: evidence.map((e) => ({ ref: e.ref, hook: e.hook, summary: e.summary, engagement: e.ratio == null ? null : `${e.ratio}× usual`, ...(built.has(e) ? { built: e.deep } : {}) })),
    ...(ads.length ? { ads: ads.map((a) => ({ ranDays: a.days, hook: a.hook, ...a.deep })) } : {}),
  }
  const out = await write(db, { goal, platform, limit, plan: forWriter })
  const caption = String(out.caption || '').slice(0, limit)
  const problems = groundingProblems(caption, p, { hookType, containment, examples: [...posts.filter((x) => evidence.some((e) => e.id === x.id)).map((x) => [x.hookText, x.summary].filter(Boolean).join(' ')), ...ads.map((a) => a.body)] })
  // The likely range: the picks' beliefs one spread either side, as multiples of the usual.
  const used = DIMS.map((d) => p.picks[d]).filter((a) => a && (a.own || a.competitor))
  const range = used.length ? [Math.exp(used.reduce((s, a) => s + a.mean - a.sd, 0) / used.length), Math.exp(used.reduce((s, a) => s + a.mean + a.sd, 0) / used.length)].map((x) => +x.toFixed(2)) : null
  const why = whyLines(p.picks, { labels, halfLife: r.halfLife })
  if (!evidence.length) why.push('No winning post uses these picks yet, so the draft follows the plan without an example.')
  if (skip.size) why.push(`Not repeating ${[...skip].map((t) => labels[t] || t).join(', ')}: posted within 3 days of this date.`)
  for (const m of moves) why.push(`This week: @${m.handle} ${m.kind === 'offer' ? 'ran an offer' : m.kind === 'breakout' ? 'had a post far above its usual' : 'posted much more often than usual'} (${localDay(m.created_at, timeZone)}).`)
  const stored = {
    ...picksOf(p),
    day,
    themeLabel: forWriter.themeLabel,
    medium,
    ...(asked !== medium ? { askedMedium: asked } : {}),
    time: p.picks.slot ? slotWords(p.picks.slot.value) : null,
    range,
    why,
    brief: { hookLine: out.hookLine ?? null, cta: out.cta ?? null, visual: out.visual ?? null, beats: Array.isArray(out.beats) ? out.beats.slice(0, 8) : [] },
    picks: Object.fromEntries(DIMS.map((d) => [d, p.picks[d] ? { value: p.picks[d].value, lift: p.picks[d].lift, own: p.picks[d].own, competitor: p.picks[d].competitor, fixed: !!p.picks[d].fixed } : null])),
    evidence: evidence.map(({ deep, medium: _, ...e }) => e),
    ads: ads.map((a) => ({ id: a.id, advertiser: a.advertiser, days: a.days })),
  }
  return { caption, review: out.review, angle: out.angle, plan: stored, predicted: p.predicted, problems }
}

export const savePlan = (tx, orgId, postId, r) =>
  tx`insert into post_plans ${tx({ post_id: postId, org_id: orgId, plan: tx.json(r.plan), predicted: r.predicted, grounded: !r.problems.length, problems: r.problems })}
    on conflict (post_id) do update set plan = excluded.plan, predicted = excluded.predicted, grounded = excluded.grounded, problems = excluded.problems`

/** The next time a slot occurs at least `minHours` from now, within a week (workspace time zone). */
export function nextSlotTime(slot, now, timeZone, minHours = 2) {
  const hour = slotHour(slot)
  const weekend = slot.startsWith('weekend')
  const today = localDay(now, timeZone)
  for (let i = 0; i < 8; i++) {
    const day = new Date(Date.parse(today + 'T00:00:00Z') + i * DAY).toISOString().slice(0, 10)
    const dow = new Date(day + 'T12:00:00Z').getUTCDay()
    if ((dow === 0 || dow === 6) !== weekend) continue
    const at = zonedTime(day, hour, timeZone)
    if (at - now >= minHours * 3600_000) return at
  }
  return zonedTime(new Date(+now + DAY).toISOString().slice(0, 10), hour, timeZone)
}

/** Closes the loop: each planned post's result once its engagement has settled (3 days after publishing). */
export async function settleOutcomes(sql, orgId, { now = new Date(), rules = PLAY } = {}) {
  return tenant(sql, orgId, async (tx) => {
    const due = await tx`select pp.post_id, p.channel_id, p.published_at, m.engagement from post_plans pp
      join posts p on p.id = pp.post_id join media m on m.post_id = p.id
      where pp.outcome is null and p.status = 'published' and p.published_at <= ${new Date(now - rules.settleDays * DAY)}`
    let settled = 0
    for (const d of due) {
      const prev = await tx`select engagement from media where account_kind = 'channel' and account_id = ${d.channel_id}
        and published_at < ${d.published_at} and engagement is not null order by published_at desc limit 30`
      const r = outcomeRatio(d.engagement, prev.map((x) => x.engagement), rules)
      if (r == null) continue
      await tx`update post_plans set outcome = ${r}, settled_at = ${now} where post_id = ${d.post_id}`
      settled++
    }
    return settled
  })
}

/**
 * How well predictions matched results so far: rank correlation over settled plans, the typical miss
 * (median of actual ÷ predicted, folded so 1.5 means off by half either way) and the same per week.
 */
export async function calibration(tx, { weeks = 12 } = {}) {
  const rows = await tx`select pp.predicted, pp.outcome, pp.settled_at from post_plans pp where pp.outcome is not null and pp.predicted is not null order by pp.settled_at`
  const miss = (r) => Math.exp(Math.abs(Math.log(Math.max(0.05, r.outcome)) - Math.log(Math.max(0.05, r.predicted))))
  const med = (xs) => (xs.length ? +[...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)].toFixed(2) : null)
  const byWeek = new Map()
  for (const r of rows) {
    const w = new Date(+r.settled_at - ((r.settled_at.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10)
    byWeek.set(w, [...(byWeek.get(w) || []), miss(r)])
  }
  const [g] = await tx`select count(*) filter (where grounded)::int g, count(*)::int n from post_plans`
  return {
    n: rows.length,
    spearman: rows.length >= 5 ? spearman(rows.map((r) => r.predicted), rows.map((r) => r.outcome)) : null,
    typicalMiss: med(rows.map(miss)),
    weeks: [...byWeek].slice(-weeks).map(([week, xs]) => ({ week, n: xs.length, typicalMiss: med(xs) })),
    grounded: g,
  }
}
