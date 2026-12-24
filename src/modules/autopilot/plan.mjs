// What autopilot posts next and when. Code only, no model: the playbook (competitors' results, moved by the
// brand's own) picks the theme, the kind of opening and the time; the theme's moments and lines then take
// turns: a first line comes back only when every other one that fits has been used, and never with the same text.
import { choose, localParts, slotOf, DAYPARTS, PLAY, TEXT_HOOKS } from '../intel/playbook.mjs'
import { hookType } from '../intel/hooks.mjs'
import { localDay, zonedTime } from '../intel/calendar.mjs'
import { MOMENTS } from './lines.mjs'
import { flavourKey, suits } from './words.mjs'

const HOUR = 3600_000
const DAY = 24 * HOUR
export const RULES = {
  leadMs: 30 * 60_000, // time to draw, check and look before a post is due
  gapMs: 3 * HOUR, // between two automatic posts
  graceMs: 2 * HOUR, // a post later than this is dropped, never sent in a burst
  tries: 3, // different pictures for one place before it is left empty
  apart: 150, // posts before a first line may come back, while there is any other
  nudge: 0.15, // how much a rising theme or a gap moves the choice (log scale, about 16%)
}

export const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
const partOf = (hour) => slotOf(hour, 'Monday').split('-')[1]

/** Arms the brand can be posted about: a theme needs a line for it. */
export function themeArms(playbook, themes, { rising = [], gaps = [] } = {}) {
  return themes.map((value) => {
    const a = (playbook.theme || []).find((x) => x.value === value) || { value, mean: 0, sd: PLAY.sigma, lift: 1, own: 0, competitor: 0, evidence: [], examples: [] }
    const up = (rising.includes(value) ? RULES.nudge : 0) + (gaps.includes(value) ? RULES.nudge : 0)
    return up ? { ...a, mean: a.mean + up, rising: rising.includes(value), gap: gaps.includes(value) } : a
  })
}

/** Free places from now to the end of tomorrow: [{ day, n, at }]. taken: rows already planned, with their times. */
export function freePlaces({ now, timeZone, perDay, times = [], taken = [], arms = [], early = [], normal }) {
  const out = []
  const today = localDay(now, timeZone)
  const busy = taken.map((t) => +t.at)
  const have = new Set(taken.map((t) => `${t.day}:${t.n}`))
  for (const day of [today, addDays(today, 1)]) {
    const dow = new Date(day + 'T12:00:00Z').getUTCDay()
    const kind = dow === 0 || dow === 6 ? 'weekend' : 'weekday'
    const ok = (at) => at - now >= RULES.leadMs && busy.every((b) => Math.abs(b - at) >= RULES.gapMs)
    let left = perDay - taken.filter((t) => t.day === day).length // also when the number was lowered since
    for (let n = 1; n <= perDay && left > 0; n++) {
      if (have.has(`${day}:${n}`)) continue
      let at
      if (times.length) {
        at = times[n - 1] == null ? null : zonedTime(day, times[n - 1], timeZone)
        if (!at || !ok(at)) continue
      } else {
        const free = DAYPARTS.map(([p, , , hour]) => ({ p, at: zonedTime(day, hour, timeZone) })).filter((x) => ok(x.at))
        if (!free.length) continue
        // A greeting goes out in the morning; anything else when it does best.
        if (early.includes(day) && !out.some((x) => x.day === day) && !taken.some((x) => x.day === day)) {
          at = free[0].at
          busy.push(+at)
          out.push({ day, n, at })
          left--
          continue
        }
        const pool = free.map((x) => arms.find((a) => a.value === `${kind}-${x.p}`) || { value: `${kind}-${x.p}`, mean: 0, sd: PLAY.sigma })
        const best = choose(pool, normal)
        at = free.find((x) => `${kind}-${x.p}` === best.value).at
      }
      busy.push(+at)
      out.push({ day, n, at })
      left--
    }
  }
  return out
}

/** Of these, the one used longest ago; among the never used, a drawn one. used: values, newest first. */
export function turn(list, used, normal) {
  const last = (x) => { const i = used.indexOf(x); return i < 0 ? Infinity : i }
  const oldest = Math.max(...list.map(last))
  const pool = list.filter((x) => last(x) === oldest)
  return pool[Math.min(pool.length - 1, Math.floor((Math.abs(normal()) * 1000) % pool.length))]
}

/** Moments that make sense at this time, for this product. */
export function momentsAt({ lines, at, timeZone, product, themes = null }) {
  const t = localParts(at, timeZone)
  const month = Number(localDay(at, timeZone).slice(5, 7))
  const weekend = t.weekday === 'Saturday' || t.weekday === 'Sunday'
  return Object.keys(lines.moments).filter((id) => {
    const m = MOMENTS[id]
    return suits(id, product) && (!themes || themes.includes(m.theme)) && (!m.parts || m.parts.includes(partOf(t.hour))) && (!m.days || m.days === (weekend ? 'weekend' : 'weekday')) && (!m.months || m.months.includes(month))
  })
}

/** How often each first line was used (once more for one of the last posts), and which still have a text they never went out with. */
export function openings({ lines, history = [], taken = () => false }) {
  const times = new Map()
  for (const h of history) if (h.opener) times.set(h.opener, (times.get(h.opener) || 0) + 1)
  for (const x of new Set(history.slice(0, RULES.apart).map((h) => h.opener).filter(Boolean))) times.set(x, times.get(x) + 1)
  const left = (m) => lines.moments[m].openers.filter((opener) => lines.moments[m].bodies.some((body) => !taken({ opener, body })))
  return { times: (x) => times.get(x) || 0, left }
}

/**
 * One post's words, as lines from the list. lines: allowed(signed, off). history: every recipe so far, newest
 * first. taken({ opener, body }): whether the two went out together before, which never happens again.
 * results: [{ moment, outcome }] of the brand's own settled posts. Returns { recipe, picks } or null.
 */
export function writeRecipe({ lines, product, at, timeZone, playbook, arms, history = [], taken = () => false, results = [], normal, plain = false }) {
  const used = (k) => history.map((h) => h[k]).filter(Boolean)
  const o = openings({ lines, history, taken })
  const fits = momentsAt({ lines, at, timeZone, product }).map((m) => ({ m, left: o.left(m) })).filter((x) => x.left.length)
  if (!fits.length || !lines.ctas.length || !lines.asks.length) return null
  // First the moments whose first lines were used least, so a new first line goes before any comes back. Among
  // them none of the last three again, or at least not the last one.
  const least = (x) => Math.min(...x.left.map(o.times))
  const floor = Math.min(...fits.map(least))
  const last = used('moment')
  const fewest = fits.filter((x) => least(x) === floor)
  const rested = (list, n) => list.filter((x) => !last.slice(0, n).includes(x.m))
  const open = ([rested(fewest, 3), rested(fewest, 1), rested(fits, 1), fits].find((x) => x.length)).map((x) => x.m)
  const taste = lines.flavours[flavourKey(product.flavour, lines.flavours)] || []
  if (!taste.length) return null
  const theme = choose(arms.filter((a) => open.some((m) => MOMENTS[m].theme === a.value)), normal)
  if (!theme) return null
  // Within the theme, the moments that did well for this brand come up more.
  const moment = choose(open.filter((m) => MOMENTS[m].theme === theme.value).map((value) => {
    const ys = results.filter((r) => r.moment === value && r.outcome > 0).map((r) => Math.log(Math.max(0.05, r.outcome)))
    const precision = 1 / PLAY.sigma ** 2
    return { value, mean: ys.reduce((a, b) => a + b, 0) / (ys.length + 1), sd: Math.sqrt(1 / (precision * (ys.length + 1))) }
  }), normal).value
  const m = lines.moments[moment]
  // The opening: one of those used least, and among them the kind of opening that does best.
  const free = o.left(moment)
  const pool = free.filter((x) => o.times(x) === Math.min(...free.map(o.times)))
  const kinds = [...new Set(pool.map(hookType))].filter((k) => TEXT_HOOKS.includes(k))
  const hook = choose(kinds.map((value) => (playbook.hook || []).find((a) => a.value === value) || { value, mean: 0, sd: PLAY.sigma, lift: 1, own: 0, competitor: 0, evidence: [], examples: [] }), normal)
  const opener = turn(hook ? pool.filter((x) => hookType(x) === hook.value) : pool, used('opener'), normal)
  const short = (list) => (plain ? [...list].sort((a, b) => a.length - b.length).slice(0, 4) : list)
  const recipe = {
    product: product.id, moment, opener,
    body: turn(m.bodies.filter((body) => !taken({ opener, body })), used('body'), normal), ask: turn(lines.asks, used('ask'), normal),
    hook: turn(short(m.hooks), used('hook'), normal), line: turn(m.lines, used('line'), normal),
    taste: turn(taste, used('taste'), normal), when: turn(m.when, used('when'), normal), cta: turn(lines.ctas, used('cta'), normal),
  }
  const t = localParts(at, timeZone)
  const slot = slotOf(t.hour, t.weekday)
  return { recipe, picks: { theme, hook, slot: (playbook.slot || []).find((a) => a.value === slot) || { value: slot, mean: 0, sd: PLAY.sigma, lift: 1, own: 0, competitor: 0, evidence: [], examples: [] } } }
}

/**
 * How long the lines last, about: { first, all } in days. first: until a first line comes back. all: until
 * nothing is left that was never posted. Only moments that fit the hours and the month count.
 */
export function supply({ lines, history, taken, perDay, times = [], products, now, timeZone }) {
  const o = openings({ lines, history, taken })
  const parts = times.length ? times.map((h) => partOf(h)) : null
  const month = Number(localDay(now, timeZone).slice(5, 7))
  const fits = Object.keys(lines.moments).filter((id) => { const m = MOMENTS[id]; return products.some((p) => suits(id, p)) && (!parts || !m.parts || m.parts.some((p) => parts.includes(p))) && (!m.months || m.months.includes(month)) })
  const count = (f) => Math.floor(fits.reduce((n, id) => n + o.left(id).reduce((k, x) => k + f(id, x), 0), 0) / perDay)
  return { first: count((id, x) => (o.times(x) ? 0 : 1)), all: count((id, opener) => lines.moments[id].bodies.filter((body) => !taken({ opener, body })).length) }
}
export const LOW_DAYS = 30

export const TRIP = {
  errors: { hours: 6, manualAfter: 2, within: 7 }, // the third in a week waits for a person
  weak: { hours: 72, manualAfter: Infinity, within: 30 },
  blocked: { hours: 48, manualAfter: 2, within: 30 },
  complaints: { hours: null },
}
export const TRIP_TEXT = {
  errors: 'The last 3 posts could not be made or published.',
  weak: 'The last 3 posts each got under half your usual engagement.',
  blocked: 'Instagram blocked posting from this account for a while.',
  complaints: 'A post drew 3 or more complaints.',
}
/** When a stopped autopilot may start again by itself; null when a person has to look first. trips: [{ kind, at }]. */
export function resumeAt(kind, trips, now) {
  const r = TRIP[kind]
  if (r.hours == null) return null
  const lately = trips.filter((t) => t.kind === kind && now - new Date(t.at) < r.within * DAY).length
  return lately >= r.manualAfter ? null : new Date(+now + r.hours * HOUR)
}
/** Whether to stop. finished: kinds of the last places, newest first (null for a published one). */
export function verdict({ finished = [], outcomes = [], complaints = 0, blocked = false }) {
  if (complaints >= 3) return 'complaints'
  if (blocked) return 'blocked'
  const last = finished.slice(0, 3)
  if (last.length === 3 && last.every((k) => ['picture', 'publish', 'unconfirmed'].includes(k))) return 'errors'
  const o = outcomes.slice(0, 3)
  if (o.length === 3 && o.every((x) => x < 0.5)) return 'weak'
  return null
}
