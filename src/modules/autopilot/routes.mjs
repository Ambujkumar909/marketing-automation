// HTTP routes for autopilot: what it needs, what it is doing, the one switch and the instant stop.
import { bad, v } from '../../http.mjs'
import { config } from '../../config.mjs'
import { aiAvailable } from '../ai.mjs'
import { DEFAULTS, policyHash, withDefaults } from '../automation/policy.mjs'
import { usable, label } from '../creative/pick.mjs'
import { SHOTS } from '../creative/templates.mjs'
import { LINES, MOMENTS } from './lines.mjs'
import { signedChannel, signedHash, signProblems, snapshot } from './words.mjs'
import { clearQueue, holdRounds, loadState } from './run.mjs'

const LINE_PARTS = { hooks: 'On the picture', openers: 'First line', lines: 'Supporting line', when: 'When to enjoy it', bodies: 'Caption' }

/** Every line in one list the page can show, with what the owner struck out. */
function lineList(lines, off) {
  const no = new Set(off)
  const row = (text) => ({ text, off: no.has(text) })
  return [
    ...Object.entries(lines.moments).map(([id, m]) => ({ title: MOMENTS[id]?.label || id, parts: Object.entries(LINE_PARTS).map(([k, name]) => ({ name, lines: m[k].map(row) })) })),
    { title: 'About the flavour', parts: Object.entries(lines.flavours).map(([k, x]) => ({ name: k === 'other' ? 'Any other flavour' : k, lines: x.map(row) })) },
    { title: 'Asking people to join in', parts: [{ name: 'On the picture', lines: lines.ctas.map(row) }, { name: 'Caption', lines: lines.asks.map(row) }] },
    { title: 'Festivals', parts: Object.values(lines.festivals).map((f) => ({ name: f[0], lines: f.slice(1).flat().map(row) })) },
  ]
}
const everyLine = (lines) => new Set(lineList(lines, []).flatMap((g) => g.parts.flatMap((p) => p.lines.map((l) => l.text))).concat(Object.values(lines.festivals).map((f) => f[0])))

/** The mark each post carries: the settings, the signer and every signed word and photo, so it names exactly what allowed it. */
const seal = (row, { signed, struck, times, share }) =>
  policyHash({ mode: row.mode, daily_cap: row.daily_cap, quiet_start: row.quiet_start, quiet_end: row.quiet_end, signed_by: row.signed_by, signed_at: row.signed_at, action: 'autopilot:' + signedHash({ signed, struck, times: [...times], share }) })

async function draft(tx, productIds = null) {
  const [brand = {}] = await tx`select name, company_line, cta, language, logo_asset_id from brands`
  const channels = await tx`select id, handle, external_id, status, last_error, token_renews, token_expires_at, data_access_until from channels where platform = 'instagram' and status <> 'disconnected' order by (status = 'active') desc, created_at`
  const products = await tx`select id, name, flavour from products where active order by created_at`
  const photos = await tx`select d.asset_id id, d.product_id "productId", d.shot, d.status, d.problem, c.status cutout from asset_details d join assets a on a.id = d.asset_id left join cutouts c on c.asset_id = d.asset_id where a.kind = 'image' and a.origin = 'upload'`
  const ready = products.filter((p) => photos.some((a) => a.productId === p.id && usable(a)))
  return { brand, products, ready, channels, photos, signed: snapshot({ brand, products: ready.filter((p) => !productIds || productIds.includes(p.id)), assets: photos, account: channels[0] }) }
}

export function routes(app) {
  app.route('GET', '/api/v1/autopilot', { perm: 'content.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const s = await loadState(tx)
      const policy = s?.policy ?? withDefaults('autopilot', { mode: 'off' })
      const on = policy.mode === 'auto'
      const d = await draft(tx, s?.signed && on ? s.signed.products.map((p) => p.id) : null)
      const ch = on ? signedChannel(s.signed, d.channels) : d.channels[0]
      const templates = await tx`select intent from reply_templates where kind = 'comment' and enabled`
      const [reply] = await tx`select mode from automation_policies where action = 'comment_reply'`
      const [who] = policy.signed_by ? await tx`select name from users where id = ${policy.signed_by}` : []
      const posts = await tx`select a.day::text as day, a.n, a.status, a.kind, a.reason, a.scheduled_at "scheduledAt", a.post_id "postId", p.caption, p.permalink, p.asset_id "assetId", p.status "postStatus", pp.outcome::float outcome
        from autopilot_posts a left join posts p on p.id = a.post_id left join post_plans pp on pp.post_id = a.post_id order by a.scheduled_at desc limit 30`
      const never = ch?.status === 'active' && !ch.token_expires_at && !ch.data_access_until
      const need = [
        { key: 'instagram', ok: ch?.status === 'active', must: true, text: !ch ? (on && s.signed.account ? `@${s.signed.account.handle} is not connected. Autopilot posts to no other account.` : 'Connect Instagram under Channels.') : ch.status === 'active' ? `@${ch.handle} is connected.` : `@${ch.handle} needs reconnecting. ${ch.last_error || ''}`.trim(), href: '/channels' },
        { key: 'products', ok: d.ready.length > 0, must: true, text: d.ready.length ? `${d.ready.length} of ${d.products.length} products have an approved photo.` : 'Add a product and an approved pack photo.', href: '/create?tab=photos' },
        { key: 'words', ok: signProblems(d.signed).length === 0, must: true, text: signProblems(d.signed)[0] || 'Your names and closing line pass the checks.', href: '/settings?tab=brand' },
        { key: 'server', ok: aiAvailable() && Boolean(config.renderer.url), must: true, text: !config.renderer.url ? 'The picture maker is not running on this server.' : !aiAvailable() ? 'AI features are turned off on this server.' : 'Pictures can be made and checked.' },
        { key: 'token', ok: Boolean(ch) && ((ch.token_renews && !ch.data_access_until) || never), must: false, text: never ? 'Instagram access has no end date.' : ch?.data_access_until ? 'Instagram access ends on a fixed date and only you can extend it. A system user token has no end date.' : ch?.token_renews ? 'Instagram access renews by itself.' : 'Instagram access runs out. Reconnect with a system user token, or add the app ID and secret, so it does not.', until: ch?.data_access_until ?? (ch?.token_renews ? null : ch?.token_expires_at ?? null), href: '/channels' },
        { key: 'replies', ok: templates.length > 0, must: false, text: templates.length ? `${templates.length} of 5 comment topics have your reply.` : 'Write your replies to common comments. A topic without one is never answered.', href: '/settings?tab=automation' },
        { key: 'email', ok: Boolean(config.smtp), must: false, text: config.smtp ? 'You get an email if autopilot stops.' : 'Set up email, so you hear about it if autopilot stops.' },
      ]
      // Names, logo, photos or lines that are different now from what was signed. The account is said on its own above.
      const same = (x) => signedHash({ ...x, account: null })
      const changed = on && s?.signed && same(d.signed) !== same(s.signed)
      const using = on && s?.signed ? s.signed.photos : d.signed.photos
      return {
        on, signedAt: policy.signed_at, signedBy: who?.name ?? null, idle: on ? s.idle : null,
        stop: policy.breaker_tripped_at ? { at: policy.breaker_tripped_at, reason: policy.breaker_reason, kind: s.trip_kind, resumes: s.resume_at } : null,
        settings: { perDay: s?.per_day ?? 1, times: s?.times ?? [], carouselShare: s?.carousel_share ?? 40, replies: on ? reply?.mode === 'auto' : templates.length > 0 },
        need, products: d.ready.map((p) => ({ id: p.id, name: label(p), on: s?.signed ? s.signed.products.some((x) => x.id === p.id) : true })),
        photos: using.filter((x) => d.photos.some((p) => p.id === x.id)).map((x) => ({ id: x.id, shows: SHOTS[x.shot].label, product: label(d.products.find((p) => p.id === x.productId) ?? {}) || null })), logo: (on && s?.signed ? s.signed : d.signed).logo,
        account: ch?.handle ?? null, language: d.signed.language, closing: d.signed.cta, changed: Boolean(changed), lines: lineList(on && s?.signed ? s.signed.lines : LINES[d.signed.language], s?.off_lines ?? []), posts,
      }
    }),
  )

  // The one switch. It signs the posting policy and the comment replies together, with a copy of every line.
  app.route('PUT', '/api/v1/autopilot', { perm: 'automation.manage' }, async (ctx) => {
    const b = ctx.body
    if (b.confirm !== true) throw bad('Confirm that Relay may post on its own under these settings.', { confirm: 'required' })
    const perDay = v.num(b, 'perDay', { min: 1, max: 4, int: true, label: 'Posts a day' })
    const share = v.num(b, 'carouselShare', { min: 0, max: 100, int: true, optional: true, label: 'Share of carousels' }) ?? 40
    const times = b.times ?? []
    if (!Array.isArray(times) || times.some((t) => !Number.isInteger(t) || t < 0 || t > 23)) throw bad('Choose whole hours from 0 to 23.', { times: 'range' })
    if (times.length && times.length !== perDay) throw bad('Choose one time for each post, or leave the times to Relay.', { times: 'count' })
    const sorted = [...times].sort((x, y) => x - y)
    // Three hours apart, also from the last post of one day to the first of the next.
    if (sorted.some((t, i) => i && t - sorted[i - 1] < 3) || (sorted.length > 1 && sorted[0] + 24 - sorted.at(-1) < 3)) throw bad('Leave at least 3 hours between posts.', { times: 'gap' })
    const replies = v.bool(b, 'replies', { optional: true }) ?? false
    const productIds = b.products == null ? null : Array.isArray(b.products) ? b.products.map((x) => v.uuid(x, 'product')) : []
    const off = b.off == null ? null : Array.isArray(b.off) && b.off.every((x) => typeof x === 'string') ? [...new Set(b.off)] : []
    const at = new Date()
    const out = await ctx.tx(async (tx) => {
      await holdRounds(tx, ctx.org.id)
      const { signed } = await draft(tx, productIds)
      if (!signed.account) throw bad('Connect your Instagram account first.', { account: 'missing' })
      const problems = signProblems(signed)
      if (problems.length) throw bad(problems.slice(0, 3).join(' '), { words: 'refused' })
      const known = everyLine(signed.lines)
      const [old] = await tx`select off_lines from autopilot for update`
      const struck = (off ?? old?.off_lines ?? []).filter((x) => known.has(x))
      const row = { mode: 'auto', daily_cap: perDay, quiet_start: null, quiet_end: null, signed_by: ctx.user.id, signed_at: at, breaker_tripped_at: null, breaker_reason: null, updated_at: at }
      const hash = seal(row, { signed, struck, times: sorted, share })
      // A post made under the old signature may not go out under the new one.
      const cleared = await clearQueue(tx, ctx.org.id, 'Autopilot was signed again.')
      const p = { org_id: ctx.org.id, action: 'autopilot', ...row, policy_hash: hash }
      await tx`insert into automation_policies ${tx(p)} on conflict (org_id, action) do update set ${tx({ ...row, policy_hash: hash })}`
      const s = { per_day: perDay, times: sorted, carousel_share: share, signed: tx.json(signed), off_lines: struck, trip_kind: null, resume_at: null, resumed_at: null, idle: null, quiet_at: null, lines_low: null, updated_at: at }
      await tx`insert into autopilot ${tx({ org_id: ctx.org.id, ...s })} on conflict (org_id) do update set ${tx(s)}`
      await setReplies(tx, ctx, replies, at)
      return { on: true, policy: hash, cleared, products: signed.products.length }
    })
    await ctx.audit('autopilot.signed', 'automation', null, { policy: out.policy, perDay, times: sorted, carouselShare: share, replies, products: out.products })
    return out
  })

  // Stops everything automatic at once. A post is held back up to the moment Instagram is asked to publish it.
  app.route('POST', '/api/v1/autopilot/stop', { perm: 'content.approve' }, async (ctx) => {
    const at = new Date()
    const cleared = await ctx.tx(async (tx) => {
      await holdRounds(tx, ctx.org.id)
      await tx`update automation_policies set mode = 'off', signed_by = null, signed_at = null, policy_hash = null, breaker_tripped_at = null, breaker_reason = null, updated_at = ${at} where action = 'autopilot'`
      await setReplies(tx, ctx, false, at)
      await tx`update autopilot set idle = null, resume_at = null, trip_kind = null, updated_at = ${at}`
      return clearQueue(tx, ctx.org.id, 'Autopilot was switched off.')
    })
    await ctx.audit('autopilot.switched_off', 'automation', null, { cleared })
    return { on: false, cleared }
  })

  // Strikes lines out, or brings back ones that were signed. What is queued is planned again without them.
  app.route('PUT', '/api/v1/autopilot/lines', { perm: 'automation.manage' }, async (ctx) => {
    if (!Array.isArray(ctx.body.off) || ctx.body.off.length > 2000 || ctx.body.off.some((x) => typeof x !== 'string')) throw bad('Send the lines to leave out.')
    const n = await ctx.tx(async (tx) => {
      await holdRounds(tx, ctx.org.id)
      const [s] = await tx`select signed, times, carousel_share from autopilot for update`
      const { signed } = await draft(tx)
      const known = everyLine(s?.signed?.lines ?? signed.lines)
      const off = [...new Set(ctx.body.off)].filter((x) => known.has(x))
      await tx`insert into autopilot ${tx({ org_id: ctx.org.id, off_lines: off })} on conflict (org_id) do update set off_lines = excluded.off_lines, updated_at = now()`
      // A new seal, so a post with a struck line that is uploading at this moment is stopped as well.
      const [p] = await tx`select * from automation_policies where action = 'autopilot' and mode = 'auto'`
      if (p) await tx`update automation_policies set policy_hash = ${seal(p, { signed: s.signed, struck: off, times: s.times, share: s.carousel_share })}, updated_at = ${new Date()} where action = 'autopilot'`
      await clearQueue(tx, ctx.org.id, 'The lines changed.')
      return off.length
    })
    await ctx.audit('autopilot.lines_changed', 'automation', null, { off: n })
    return { off: n }
  })
}

/** Comment replies follow the switch: signed with it, back to review when it goes off. Private replies never do. */
async function setReplies(tx, ctx, on, at) {
  const [old] = await tx`select mode, daily_cap, quiet_start, quiet_end from automation_policies where action = 'comment_reply'`
  if (!on && old?.mode !== 'auto') return
  const row = { mode: on ? 'auto' : 'review', daily_cap: old?.daily_cap ?? DEFAULTS.comment_reply.daily_cap, quiet_start: old?.quiet_start ?? null, quiet_end: old?.quiet_end ?? null, signed_by: on ? ctx.user.id : null, signed_at: on ? at : null, breaker_tripped_at: null, breaker_reason: null, updated_at: at }
  row.policy_hash = on ? policyHash({ action: 'comment_reply', ...row }) : null
  await tx`insert into automation_policies ${tx({ org_id: ctx.org.id, action: 'comment_reply', ...row })} on conflict (org_id, action) do update set ${tx(row)}`
}
