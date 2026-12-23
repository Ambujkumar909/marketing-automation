// HTTP routes for winners, their deeper reads, purpose labels and the classifier comparison.
import { AppError, bad, conflict, notFound, v } from '../../http.mjs'
import { config } from '../../config.mjs'
import { embedderFrom, VideoRefused } from './embed.mjs'
import { sniff, sniffVideo, LIMITS } from './fetch.mjs'
import { imageSize } from './images.mjs'
import { DEEP } from './deep.mjs'
import { scanWinners } from './winners.mjs'
import { PURPOSES, PURPOSE_KEYS, loadComparison } from './purpose.mjs'
import { enqueue } from '../../jobs.mjs'
import { tenant } from '../../db.mjs'

const settingsOf = (o) => ({
  settleDays: o.winner_settle_days,
  ratio: +o.winner_ratio.toFixed(2),
  minInteractions: o.winner_min_interactions,
  perMonth: o.winner_per_month,
  minConfidence: +o.purpose_min_confidence.toFixed(2),
  longDays: o.ad_long_running_days,
  classifier: o.purpose_classifier,
})

export function routes(app, { sql }) {
  const reader = () => embedderFrom(config.ml).video

  // Winners newest first, what they were made of, and how the rest of the posts were judged.
  app.route('GET', '/api/v1/intel/winners', { perm: 'analytics.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const [o] = await tx`select * from orgs where id = ${ctx.org.id}`
      const winners = await tx`select m.id, k.handle, m.permalink, m.published_at, m.format, m.product_type, m.engagement, m.comments, u.ratio, u.summary, u.fields->>'hook' hook,
          coalesce(l.purpose, u.purpose) purpose, d.id read_id, d.status, d.certainty, d.source, d.record, d.transcript, d.speech, d.duration, d.note
        from media m join media_understanding u on u.media_id = m.id join competitors k on k.id = m.account_id
        left join purpose_labels l on l.media_id = m.id left join deep_reads d on d.media_id = m.id
        where m.account_kind = 'competitor' and u.verdict = 'winner' order by m.published_at desc limit 100`
      const counts = await tx`select coalesce(u.verdict, 'waiting') verdict, count(*)::int n from media m join media_understanding u on u.media_id = m.id
        where m.account_kind = 'competitor' and m.published_at > now() - interval '90 days' group by 1`
      const [{ unsorted }] = await tx`select count(*)::int unsorted from media_understanding where purpose is null`
      return { settings: settingsOf(o), clipReader: Boolean(reader()), winners, counts: Object.fromEntries(counts.map((c) => [c.verdict, c.n])), unsorted }
    }),
  )

  app.route('PUT', '/api/v1/intel/winners/settings', { perm: 'automation.manage' }, async (ctx) => {
    const b = ctx.body
    const f = {
      winner_settle_days: v.num(b, 'settleDays', { min: 1, max: 14, int: true, label: 'Days to settle' }),
      winner_ratio: v.num(b, 'ratio', { min: 1.1, max: 10, label: 'Times its usual' }),
      winner_min_interactions: v.num(b, 'minInteractions', { min: 1, max: 100_000, int: true, label: 'Likes and comments' }),
      winner_per_month: v.num(b, 'perMonth', { min: 1, max: 20, int: true, label: 'Winners a month' }),
      purpose_min_confidence: v.num(b, 'minConfidence', { min: 0.3, max: 0.99, label: 'Certainty' }),
      ad_long_running_days: v.num(b, 'longDays', { min: 7, max: 180, int: true, label: 'Long-running ad' }),
    }
    await ctx.tx((tx) => tx`update orgs set ${tx(f)} where id = ${ctx.org.id}`)
    // Judge again at once, so the page shows what the new numbers do. New reads are queued on the next hourly pass.
    await scanWinners(sql, ctx.org.id)
    await ctx.audit('intel.winner_rules_updated', 'org', ctx.org.id, Object.fromEntries(Object.entries(f).map(([k, x]) => [k.replace(/_(\w)/g, (_, c) => c.toUpperCase()), x])))
    return { ok: true }
  })

  // One file at a time for a winner the network keeps back, or a picked ad. last=1 starts the read. A clip is
  // turned into frames and text here and never stored.
  let clips = 0
  app.route('POST', '/api/v1/intel/reads/:id/files', { perm: 'competitors.manage', upload: LIMITS.video, limit: ['read-file', 30, 60_000] }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'read')
    const position = Number(ctx.query.get('position') || 0)
    if (!Number.isInteger(position) || position < 0 || position >= DEEP.slides) throw bad(`Add up to ${DEEP.slides} pictures.`, { position: 'range' })
    const image = sniff(ctx.raw)
    const clip = image ? null : sniffVideo(ctx.raw)
    if (!clip && (!image || image === 'image/gif')) throw new AppError(415, 'unsupported_media_type', 'Add a JPEG, PNG or WebP picture, or an MP4, MOV or WebM clip.')
    if (image && ctx.raw.length > LIMITS.image) throw new AppError(413, 'too_large', 'Pictures can be up to 8 MB.')
    // A tiny file can unpack into a huge picture; refuse sizes no real post has.
    const size = image && imageSize(ctx.raw)
    if (image && (!size || size.width < 1 || size.height < 1 || size.width * size.height > 50_000_000)) throw bad('This picture could not be read.')
    const open = (tx) => tx`select id, status, certainty from deep_reads where id = ${id} for update`
    const check = (r) => {
      if (!r) throw notFound('Post or ad')
      if (r.status === 'queued') throw conflict('This is being read already.')
      if (r.status === 'done' && r.certainty === 'full') throw conflict('This has been read in full already.')
    }
    check((await ctx.tx(open))[0])
    const [{ words }] = await ctx.tx((tx) => tx`select coalesce(m.caption, a.body, '') words from deep_reads d left join media m on m.id = d.media_id left join picked_ads a on a.id = d.ad_id where d.id = ${id}`)

    const store = async (tx, files, extra) => {
      if (position === 0 || clip) await tx`delete from deep_files where read_id = ${id}`
      const [{ now }] = await tx`select now() now`
      const until = new Date(+now + DEEP.fileHours * 3600_000)
      for (const f of files)
        await tx`insert into deep_files ${tx({ org_id: ctx.org.id, read_id: id, ...f, size: f.bytes.length, expires_at: until })}
          on conflict (read_id, position) do update set mime = excluded.mime, at = excluded.at, bytes = excluded.bytes, size = excluded.size, expires_at = excluded.expires_at`
      await tx`update deep_reads set transcript = ${tx.json(extra.transcript)}, speech = ${extra.speech}, duration = ${extra.duration}, updated_at = now() where id = ${id}`
    }
    const start = Boolean(clip) || ctx.query.get('last') === '1'
    const read = clip && reader()
    if (clip && !read) throw new AppError(409, 'reader_off', 'Clips cannot be read right now. Contact your administrator, or add screenshots instead.')
    if (clip && clips) throw new AppError(429, 'busy', 'Another clip is being read. Try again in a minute.')
    if (clip) clips++
    try {
      await ctx.tx(async (tx) => {
        check((await open(tx))[0])
        if (!clip) await store(tx, [{ position, at: null, mime: image, bytes: ctx.raw }], { transcript: [], speech: null, duration: null })
        if (!start) return
        await tx`update deep_reads set status = 'queued', note = null, updated_at = now() where id = ${id}`
        // A clip's frames arrive below. Should this process stop before they do, the delayed job finds no
        // files and asks for the clip again, so nothing stays "being read" for ever.
        await enqueue(tx, ctx.org.id, 'deep', id, { requeue: true, delaySeconds: clip ? 900 : 0 })
      })
    } catch (e) {
      if (clip) clips--
      throw e
    }
    // Writing down speech can take minutes, longer than a tunnel or proxy keeps a request open, so the
    // answer goes out now and the page follows the status.
    if (clip) {
      read({ mime: clip, bytes: ctx.raw, hint: words })
        .then((r) =>
          tenant(sql, ctx.org.id, async (tx) => {
            if (!(await open(tx)).length) return
            await store(tx, r.frames.map((f, i) => ({ position: i, ...f })), r)
            await tx`update jobs set run_after = now() where kind = 'deep' and ref_id = ${id} and status = 'pending'`
          }),
        )
        .catch((e) => {
          const note = e instanceof VideoRefused ? 'This clip could not be read. Check that it plays and is under 5 minutes.' : 'The clip could not be read right now. Try again shortly.'
          return tenant(sql, ctx.org.id, async (tx) => {
            await tx`update deep_reads set status = 'needs_file', note = ${note}, updated_at = now() where id = ${id} and status = 'queued'`
            await tx`delete from jobs where kind = 'deep' and ref_id = ${id} and status = 'pending'`
          })
        })
        .catch(() => {})
        .finally(() => clips--)
    }
    if (start) await ctx.audit('intel.file_added', 'read', id, { kind: clip ? 'clip' : 'pictures' })
    ctx.res.statusCode = 202
    return { id, status: start ? 'queued' : 'waiting' }
  })

  // Posts to label, a spread over accounts and time. The models' own answers are left out on purpose: seeing a
  // guess pulls a person toward it, and then the comparison would flatter the model.
  app.route('GET', '/api/v1/intel/labels', { perm: 'analytics.view' }, (ctx) =>
    ctx.tx(async (tx) => {
      const next = await tx`select id, handle, permalink, caption, format, published_at, summary, on_screen from (
          select m.id, k.handle, m.permalink, left(m.caption, 600) caption, m.format, m.published_at, u.summary, u.fields->>'on_screen_text' on_screen,
            row_number() over (partition by m.account_id order by md5(m.id::text)) turn
          from media m join media_understanding u on u.media_id = m.id join competitors k on k.id = m.account_id
          where not exists (select 1 from purpose_labels l where l.media_id = m.id)) x
        order by turn, md5(id::text) limit 20`
      return { purposes: PURPOSES, next, comparison: await loadComparison(tx), classifier: ctx.org.purpose_classifier, jevReady: Boolean(config.jev.key) }
    }),
  )

  app.route('PUT', '/api/v1/intel/labels/:id', { perm: 'competitors.manage' }, async (ctx) => {
    const id = v.uuid(ctx.params.id, 'post')
    const purpose = v.oneOf(ctx.body, 'purpose', PURPOSE_KEYS, { label: 'purpose' })
    await ctx.tx(async (tx) => {
      if (!(await tx`select 1 from media_understanding where media_id = ${id}`).length) throw notFound('Post')
      await tx`insert into purpose_labels ${tx({ media_id: id, org_id: ctx.org.id, purpose, labelled_by: ctx.user.id })}
        on conflict (media_id) do update set purpose = excluded.purpose, labelled_by = excluded.labelled_by, updated_at = now()`
    })
    return { id, purpose }
  })

  app.route('PUT', '/api/v1/intel/classifier', { perm: 'automation.manage' }, async (ctx) => {
    const to = v.oneOf(ctx.body, 'classifier', ['haiku', 'jev'], { label: 'classifier' })
    if (to === 'jev') {
      if (!config.jev.key) throw conflict('The second sorter is not set up. Contact your administrator.')
      const c = await ctx.tx(loadComparison)
      if (!c.jevAllowed) throw conflict(`The second sorter can be used once it has matched the built-in one on at least ${c.needed} posts you labelled.`)
    }
    await ctx.tx((tx) => tx`update orgs set purpose_classifier = ${to} where id = ${ctx.org.id}`)
    await ctx.audit('intel.classifier_changed', 'org', ctx.org.id, { to })
    return { classifier: to }
  })
}
