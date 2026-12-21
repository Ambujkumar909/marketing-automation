// Everything about a post that plain code can work out, so no model is asked for it (zero tokens).

const HASHTAG = /(^|[^\p{L}\p{M}\p{N}_])#([\p{L}\p{M}\p{N}_]{1,100})/gu
const MENTION = /(^|[^\p{L}\p{N}_.])@([a-z0-9._]{1,30})/giu
const LINK = /\bhttps?:\/\/[^\s<>"']+/gi
const EMOJI = /\p{Extended_Pictographic}/gu
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function captionFeatures(caption) {
  const text = String(caption ?? '')
  const uniq = (xs) => [...new Set(xs)]
  const hashtags = uniq([...text.matchAll(HASHTAG)].map((m) => m[2].toLowerCase()))
  const mentions = uniq([...text.matchAll(MENTION)].map((m) => m[2].toLowerCase()))
  const links = uniq(text.match(LINK) || [])
  const firstLine = (text.split(/\r?\n/).find((l) => l.trim()) || '').trim().slice(0, 125)
  return {
    hashtags: hashtags.slice(0, 30),
    mentions: mentions.slice(0, 20),
    links: links.slice(0, 5),
    length: [...text].length,
    emojis: (text.match(EMOJI) || []).length,
    firstLine,
    question: /\?/.test(firstLine),
  }
}

// Wall-clock hour and weekday of the post in the workspace's time zone.
export function timing(publishedAt, timeZone) {
  const d = new Date(publishedAt)
  if (isNaN(d)) return { hour: null, weekday: null }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: 'numeric', weekday: 'long' }).formatToParts(d).map((p) => [p.type, p.value]),
  )
  return { hour: Number(parts.hour), weekday: WEEKDAYS.includes(parts.weekday) ? parts.weekday : null }
}

export function median(xs) {
  const a = xs.filter(Number.isFinite).sort((x, y) => x - y)
  if (!a.length) return null
  const i = a.length >> 1
  return a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2
}

/**
 * How a value compares with its account's usual posts: ratio to the median and a robust z-score
 * (median absolute deviation, scaled to match a standard deviation). Needs 5 or more baseline values.
 */
export function relative(value, baseline) {
  const base = baseline.filter(Number.isFinite)
  if (!Number.isFinite(value) || base.length < 5) return { ratio: null, z: null, n: base.length }
  const med = median(base)
  const mad = median(base.map((x) => Math.abs(x - med)))
  const ratio = med > 0 ? value / med : null
  const z = mad > 0 ? (value - med) / (1.4826 * mad) : value === med ? 0 : null
  return { ratio: ratio == null ? null : +ratio.toFixed(3), z: z == null ? null : +z.toFixed(2), n: base.length }
}

// Posts per week over the last 4 and 12 weeks, from publish times; a shift above 1.5x either way is flagged.
export function cadence(times, now = Date.now()) {
  const week = 7 * 86400_000
  const ts = times.map((t) => new Date(t).getTime()).filter((t) => Number.isFinite(t) && t <= now)
  const recent = ts.filter((t) => t > now - 4 * week).length / 4
  const longer = ts.filter((t) => t > now - 12 * week).length / 12
  const shift = longer > 0 ? +(recent / longer).toFixed(2) : null
  return { perWeek4: +recent.toFixed(2), perWeek12: +longer.toFixed(2), shift, changed: shift != null && (shift >= 1.5 || shift <= 1 / 1.5) }
}
