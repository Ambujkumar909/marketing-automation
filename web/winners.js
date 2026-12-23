// Intelligence, winners part: the competitor posts worth learning from with their shot lists, ads a person
// picked by hand, and the labelling drawer that checks how well Relay sorts posts.
import { h, icon, api, get, post, put, del, fmt, btn, mod, table, empty, drawer, state, can, toast, fail, busy, field, input, textarea, onSubmit, confirmBox, downscale } from './ui.js'

const PURPOSE = {
  brand_push: ['Brand push', 'Sells a product, price, offer or launch'],
  brand_content: ['Brand content', 'A planned recipe, tip, festival post, meme or story'],
  creator: ['Creator or customer', 'Made with or by someone outside the brand'],
  casual: ['Casual', 'Team photos, greetings, hiring, everyday moments'],
}
const HOOK = { question: 'Question', offer: 'Offer', number: 'Number', none: 'Plain statement', 'bold-claim': 'Bold claim', 'visual-surprise': 'Visual surprise', trend: 'Trend' }
const ROLE = { hook: 'Hook', product: 'Product', proof: 'Proof', 'how-to': 'How to', story: 'Story', offer: 'Offer', cta: 'Call to action', other: 'Scene' }
const JUDGED = [['winner', 'winners'], ['strong', 'strong, but past the monthly limit'], ['usual', 'about usual or weaker'], ['settling', 'too new to judge'], ['creator', 'creator or customer posts'], ['giveaway', 'giveaways'], ['casual', 'casual'], ['unsure', 'strong, but unclear what they are for'], ['few-posts', 'from accounts with too few posts'], ['unmeasured', 'without any numbers'], ['waiting', 'waiting for a first check']]
const FIRST = 6
const BOOST = 5 // times the usual: at this point paid reach is as likely as a good idea
const CLIP_MB = 50

const readMark = (r) => {
  const [tone, ic, text] =
    r.status === 'queued' ? (state.session.ai ? ['info', 'refresh', 'Being read'] : ['', 'clock', 'Waiting']) : r.status === 'failed' ? ['bad', 'alert', 'Could not be read'] : r.status === 'needs_file' ? ['warn', 'upload', 'Needs a file'] : r.certainty === 'full' ? ['good', 'check', 'Read in full'] : r.certainty === 'partial' ? ['info', 'check', 'Partly read'] : ['', 'clock', 'Waiting']
  return h('span', { class: 'st ' + tone }, icon(ic), text)
}
const outside = (href, text) => href && h('a', { class: 'btn sm ghost', href, target: '_blank', rel: 'noopener noreferrer' }, icon('external'), text)
const stamp = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

// ---------- What a deeper read found ----------
function breakdown(r) {
  const d = r.record
  if (!d?.beats?.length && !d?.takeaway) return null
  const line = (label, value) => value && h('p', { class: 'small' }, h('span', { class: 'strong' }, label + ': '), value)
  const video = d.kind === 'video'
  const cover = r.certainty === 'cover'
  const at = (b) => (cover ? 'Cover' : !video ? (d.kind === 'photo' ? 'Photo' : `Slide ${b.from}`) : `${stamp(b.from)} to ${stamp(b.to)}`)
  return h('div', { class: 'stack' },
    d.takeaway && h('p', null, d.takeaway),
    line('Hook', d.hook?.line ? `\u201c${d.hook.line}\u201d (${(HOOK[d.hook.type] || 'Other').toLowerCase()})` : HOOK[d.hook?.type]),
    line('Seen first', d.hook?.visual),
    d.beats?.length > 0 && h('div', null, h('h3', null, cover ? 'What the cover shows' : video ? 'Shot list' : 'Slide by slide'),
      h('ol', { class: 'shots' }, d.beats.map((b) => h('li', { class: 'shot' },
        h('span', { class: 'tiny faint num' }, at(b)),
        h('div', null, !cover && h('span', { class: 'tag' }, ROLE[b.role] || 'Scene'), ' ', h('span', { class: 'small' }, b.shows),
          b.text && h('div', { class: 'tiny muted' }, `On screen: \u201c${b.text}\u201d`),
          b.said && h('div', { class: 'tiny muted' }, `Said: \u201c${b.said}\u201d`)))))),
    line('Product', d.product?.placement && (d.product.at == null ? d.product.placement : `${d.product.placement}, first ${video ? 'at ' + stamp(d.product.at) : 'on slide ' + d.product.at}`)),
    line('Layout', d.layout),
    line('Text style', d.textStyle),
    line('Ending', d.ending),
    r.speech === 'none' && video && h('p', { class: 'small muted' }, 'Nobody speaks in this clip.'),
    r.transcript?.length > 0 && h('details', null, h('summary', { class: 'small' }, 'Everything that is said'), h('ul', { class: 'cites small' }, r.transcript.map((t) => h('li', null, h('span', { class: 'tiny faint num' }, stamp(t.at) + ' '), t.text)))),
  )
}

/** Sends pictures one by one, or one clip, and starts the read. */
async function sendFiles(readId, files, say) {
  const list = [...files]
  if (!list.length) return false
  const clips = list.filter((f) => f.type.startsWith('video/'))
  if (clips.length && list.length > 1) throw new Error('Add either one clip or up to 10 pictures.')
  if (list.length > 10) throw new Error('Add up to 10 pictures.')
  if (clips[0]?.size > CLIP_MB * 1024 * 1024) throw new Error(`The clip is larger than ${CLIP_MB} MB. Record it at a lower quality and try again.`)
  for (const [i, f] of list.entries()) {
    say?.(list.length > 1 ? `Uploading ${i + 1} of ${list.length}` : 'Uploading')
    const { full } = await downscale(f, 1568)
    await api('POST', `/api/v1/intel/reads/${readId}/files?position=${i}${i === list.length - 1 ? '&last=1' : ''}`, full, { raw: true, headers: { 'content-type': full.type || f.type || 'application/octet-stream' } })
  }
  say?.('')
  return true
}
const picker = (clipReader) => h('input', { class: 'input', type: 'file', name: 'files', multiple: true, accept: 'image/jpeg,image/png,image/webp' + (clipReader ? ',video/mp4,video/quicktime,video/webm' : '') })
const pickerHint = (clipReader) => (clipReader ? `One clip up to ${CLIP_MB} MB, or up to 10 pictures in order` : 'Up to 10 pictures in order. Clips cannot be read right now')

function uploadBox(r, clipReader, onDone) {
  if (!can('competitors.manage') || r.status === 'queued' || (r.status === 'done' && r.certainty === 'full')) return null
  const say = h('span', { class: 'small muted', role: 'status', 'aria-live': 'polite' })
  return onSubmit(
    h('form', { class: 'stack' }, field('Screen recording or screenshots', picker(clipReader), { hint: pickerHint(clipReader) }), h('div', { class: 'row wrap' }, btn('Upload and read', { kind: 'primary', ic: 'upload', type: 'submit' }), say)),
    async (_, form) => {
      if (!(await sendFiles(r.read_id, form.elements.files.files, (t) => (say.textContent = t)))) throw new Error('Choose a file first.')
      toast('Uploaded. The shot list shows here once it has been read.')
      onDone()
    },
  )
}

const missing = (r) =>
  r.status === 'queued'
    ? h('p', { class: 'small muted' }, state.session.ai ? 'Relay is reading this now. The shot list shows here when it is done.' : 'This waits to be read, because AI features are turned off. Contact your administrator to turn them on.')
    : r.note && h('div', { class: 'banner ' + (r.status === 'failed' ? 'bad' : 'warn') }, icon('alert', 'sm'), h('span', { class: 'small' }, r.certainty === 'cover' ? r.note + ' Until then, only the cover and caption are used, which is less certain.' : r.note))

// ---------- Winners ----------
function openWinner(w, data, reload) {
  const dr = drawer(`Winning post by @${w.handle}`, { wide: true })
  const done = () => (dr.close(), reload())
  dr.body.append(h('div', { class: 'stack' },
    h('div', { class: 'row wrap' },
      h('span', { class: 'st good' }, icon('trend'), `${w.ratio.toFixed(1)}\u00d7 its usual`),
      h('span', { class: 'st info' }, PURPOSE[w.purpose]?.[0]),
      w.read_id && readMark(w),
      h('span', { class: 'tiny faint' }, `${fmt.date(w.published_at)} \u00b7 ${w.engagement == null ? `likes hidden, ${fmt.n(w.comments)} comments` : fmt.n(w.engagement) + ' interactions'}`)),
    h('p', { class: 'small muted' }, w.summary),
    w.ratio >= BOOST && h('div', { class: 'banner info' }, icon('info', 'sm'), h('span', { class: 'small' }, 'This is far above the account\u2019s usual, so it may have been boosted with ad money. Networks do not say. Look the account up in Meta\u2019s Ad Library before you copy the idea.')),
    missing(w),
    breakdown(w),
    w.read_id && uploadBox(w, data.clipReader, done),
    h('div', { class: 'row wrap' }, outside(w.permalink, 'Open post')),
  ))
}

let allWinners = false // stays open across the reloads that saving causes
export function winnersModule(data, labels, reload) {
  const { settings: s, winners, counts } = data
  const edit = can('automation.manage')
  const cols = [
    { label: 'Post', cell: (w) => h('div', { class: 'anywhere' }, h('div', { class: 'strong' }, w.hook ? `\u201c${w.hook}\u201d` : w.summary), h('div', { class: 'tiny faint' }, `@${w.handle} \u00b7 ${fmt.date(w.published_at)}`)) },
    { label: 'Against its usual', r: true, cell: (w) => w.ratio.toFixed(1) + '\u00d7' },
    { label: 'Kind', cell: (w) => PURPOSE[w.purpose]?.[0] || '\u2014' },
    { label: 'Breakdown', cell: (w) => (w.read_id ? readMark(w) : h('span', { class: 'tiny faint' }, 'Older than 90 days')) },
    { label: '', r: true, cell: (w) => btn('View', { sm: true, attrs: { 'aria-label': `View the breakdown of the post by @${w.handle}` }, onclick: () => openWinner(w, data, reload) }) },
  ]
  const none = empty('No winners yet', `A post counts once it is ${s.settleDays} days old, did at least ${s.ratio}\u00d7 its account\u2019s usual and got ${fmt.n(s.minInteractions)} or more likes and comments.`)
  const box = h('div', { class: 'stack' })
  const draw = () =>
    box.replaceChildren(
      table(cols, allWinners ? winners : winners.slice(0, FIRST), { empty: none }),
      !allWinners && winners.length > FIRST ? h('div', { class: 'row center' }, btn(`Show all ${winners.length} winners`, { sm: true, onclick: () => ((allWinners = true), draw(), box.querySelectorAll('tbody tr')[FIRST]?.querySelector('button')?.focus()) })) : '',
    )
  draw()
  const judged = JUDGED.filter(([k]) => counts[k])
  const num = (label, name, value, attrs, hint) => field(label, input({ name, type: 'number', value, required: true, disabled: !edit, ...attrs }), { hint })
  const rules = onSubmit(
    h('form', { class: 'stack' },
      h('div', { class: 'rules' },
        num('Days to settle', 'settleDays', s.settleDays, { min: 1, max: 14 }, 'Numbers are still moving before this'),
        num('Times its usual', 'ratio', s.ratio, { min: 1.1, max: 10, step: 0.1 }, 'Against the same account\u2019s other posts'),
        num('Fewest likes and comments', 'minInteractions', s.minInteractions, { min: 1, max: 100000 }, 'Keeps luck on small accounts out'),
        num('Winners a month', 'perMonth', s.perMonth, { min: 1, max: 20 }, 'The best few of each competitor'),
        num('Certainty about the kind', 'minConfidence', s.minConfidence, { min: 0.3, max: 0.99, step: 0.01 }, 'Below this a post is never an example'),
        num('Long-running ad (days)', 'longDays', s.longDays, { min: 7, max: 180 }, 'Ads that ran this long inform suggestions')),
      edit && h('div', { class: 'row' }, btn('Save', { sm: true, type: 'submit' }))),
    async (v) => {
      await put('/intel/winners/settings', Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Number(x)])))
      toast('Saved. Every post was judged again.')
      reload()
    },
  )
  return mod('Winning posts', {
    meta: winners.length ? `${winners.length} from competitors` : null,
    tools: btn('Check the sorting', { sm: true, ic: 'list', onclick: () => openLabels(reload).catch(fail) }),
    body: h('div', { class: 'stack' },
      h('p', { class: 'small muted' }, 'Only these posts become examples. Relay reads their photos, frames and speech in full; weak posts still count when it works out what lifts engagement.'),
      box,
      judged.length > 0 && h('p', { class: 'small' }, h('span', { class: 'strong' }, 'Last 90 days: '), judged.map(([k, l]) => `${fmt.n(counts[k])} ${l}`).join(', ') + '.'),
      data.unsorted > 0 && h('p', { class: 'small muted' }, state.session.ai ? `${fmt.n(data.unsorted)} older posts are still being sorted by kind.` : `${fmt.n(data.unsorted)} posts are not sorted by kind yet, because AI features are turned off.`),
      labels.comparison.haikuTrusted === false && h('div', { class: 'banner warn' }, icon('alert', 'sm'), h('span', { class: 'small' }, `The sorting agrees with your labels on ${fmt.pct(labels.comparison.haiku.accuracy * 100, 0)} of posts. Below ${labels.comparison.trustAt * 100}%, check a winner\u2019s kind before you copy it.`)),
      h('details', null, h('summary', { class: 'small' }, 'Rules for a winner'), rules)),
  })
}

// ---------- Ads picked by hand ----------
export function adsModule({ ads, longDays }, clipReader, competitors, reload) {
  const edit = can('competitors.manage')
  const add = () => {
    const dr = drawer('Add an ad', { wide: true })
    const say = h('span', { class: 'small muted', role: 'status', 'aria-live': 'polite' })
    dr.foot.hidden = false
    dr.foot.append(say, btn('Add ad', { kind: 'primary', type: 'submit', attrs: { form: 'ad-form' } }))
    let made = null // a failed upload keeps the ad, so trying again does not add it twice
    dr.body.append(
      onSubmit(
        h('form', { class: 'stack', id: 'ad-form' },
          h('p', { class: 'small muted' }, 'Find the ad in Meta\u2019s Ad Library, then copy it here. Relay never visits the library, and nobody outside the company can see an ad\u2019s results, so ads stay out of every score.'),
          field('Advertiser', input({ name: 'advertiser', required: true, maxlength: 120, list: 'ad-names', autocomplete: 'off' })),
          h('datalist', { id: 'ad-names' }, competitors.map((c) => h('option', { value: '@' + c.handle }))),
          field('Running since', input({ name: 'startedOn', type: 'date', required: true, max: new Date().toISOString().slice(0, 10) }), { hint: 'The library shows this as the start date' }),
          field('Ad text', textarea({ name: 'body', rows: 4, maxlength: 5000 })),
          field('Link to the ad', input({ name: 'link', type: 'url', maxlength: 2000, placeholder: 'https://' }), { hint: 'Optional' }),
          field('Picture or clip', picker(clipReader), { hint: pickerHint(clipReader) + '. You can add it later' })),
        async (v, form) => {
          const c = competitors.find((k) => '@' + k.handle === v.advertiser.trim())
          made ||= await post('/intel/ads', { advertiser: v.advertiser.trim(), startedOn: v.startedOn, body: v.body.trim(), link: v.link.trim() || undefined, competitorId: c?.id })
          const sent = await sendFiles(made.readId, form.elements.files.files, (t) => (say.textContent = t)).catch((e) => {
            say.textContent = ''
            throw new Error('The ad is saved, but the file was not. ' + e.message)
          })
          toast(sent ? 'Added. The breakdown shows once it has been read.' : 'Added.')
          dr.close()
          reload()
        },
      ),
    )
  }
  const open = (a) => {
    const dr = drawer(`Ad by ${a.advertiser}`, { wide: true })
    const done = () => (dr.close(), reload())
    const seen = async (b) => {
      const r = await busy(b, () => post(`/intel/ads/${a.id}/seen`))
      toast(`Running for ${r.days} days.`)
      done()
    }
    const remove = async () => {
      if (!(await confirmBox({ title: 'Remove this ad?', text: 'Its breakdown is deleted too.', ok: 'Remove', danger: true }))) return
      await del('/intel/ads/' + a.id)
      toast('Removed.')
      done()
    }
    dr.body.append(h('div', { class: 'stack' },
      h('div', { class: 'row wrap' }, h('span', { class: 'st ' + (a.days >= longDays ? 'good' : 'info') }, icon('clock'), `Ran ${a.days} days`), readMark(a), h('span', { class: 'tiny faint' }, `Since ${fmt.date(a.started_on + 'T12:00:00Z', { day: 'numeric', month: 'short', year: 'numeric' })}, last seen ${fmt.date(a.last_seen_on + 'T12:00:00Z')}`)),
      h('p', { class: 'small muted' }, a.days >= longDays ? 'It ran long enough to inform suggestions. That hints it pays, but nobody outside the company can confirm it.' : `Ads inform suggestions once they have run ${longDays} days.`),
      a.body && h('p', { class: 'small pre anywhere' }, a.body),
      missing(a),
      breakdown(a),
      uploadBox(a, clipReader, done),
      h('div', { class: 'row wrap' }, outside(a.link, 'Open ad'), edit && btn('Still running today', { sm: true, ic: 'check', onclick: (e) => seen(e.currentTarget).catch(fail) }), edit && btn('Remove', { sm: true, kind: 'ghost', ic: 'trash', onclick: () => remove().catch(fail) })),
    ))
  }
  return mod('Ads worth a look', {
    meta: ads.length ? `${ads.length} added by hand` : null,
    tools: edit && btn('Add an ad', { sm: true, ic: 'plus', onclick: add }),
    body: table(
      [
        { label: 'Advertiser', cell: (a) => h('div', { class: 'anywhere' }, h('div', { class: 'strong' }, a.advertiser), a.body && h('div', { class: 'tiny faint' }, a.body.length > 90 ? a.body.slice(0, 90).trim() + '\u2026' : a.body)) },
        { label: 'Ran', r: true, cell: (a) => `${a.days} days` },
        { label: 'Breakdown', cell: readMark },
        { label: '', r: true, cell: (a) => btn('View', { sm: true, attrs: { 'aria-label': `View the ad by ${a.advertiser}` }, onclick: () => open(a) }) },
      ],
      ads,
      { empty: empty('No ads yet', `Pick a competitor\u2019s ad in Meta\u2019s Ad Library and add it here. One that ran ${longDays} days or more probably pays, so suggestions borrow its structure.`) },
    ),
  })
}

// ---------- Labelling ----------
async function openLabels(reload) {
  const dr = drawer('Check the sorting', { wide: true, onClose: () => (document.removeEventListener('keydown', keys), changed && reload()) })
  let changed = false
  let queue = []
  let at = 0
  let data
  const mine = new Map()
  const stage = h('div', { class: 'stack' })
  const result = h('div', { class: 'stack' })
  const edit = can('competitors.manage')
  const load = async () => {
    data = await get('/intel/labels')
    const known = new Set(queue.map((p) => p.id))
    queue.push(...data.next.filter((p) => !known.has(p.id)))
  }
  const choose = async (purpose, b) => {
    const p = queue[at]
    if (!p || !edit) return
    await busy(b, () => put('/intel/labels/' + p.id, { purpose }))
    if (!mine.has(p.id)) data.comparison.labelled++
    mine.set(p.id, purpose)
    changed = true
    at++
    if (at >= queue.length) await load()
    draw()
  }
  const keys = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return
    const b = stage.querySelector(`[data-key="${CSS.escape(e.key)}"]`)
    if (b) (e.preventDefault(), b.click())
  }
  const draw = () => {
    const p = queue[at]
    const c = data.comparison
    stage.replaceChildren(
      h('p', { class: 'small muted' }, `Say what each post is for. Your answer always wins, and ${c.needed} answers show how far Relay\u2019s own sorting can be trusted.`),
      h('p', { class: 'small strong', role: 'status' }, `${fmt.n(c.labelled)} of ${c.needed} labelled`),
      p
        ? h('div', { class: 'stack' },
            h('div', { class: 'labelpost stack tight' },
              h('div', { class: 'row wrap' }, h('span', { class: 'small strong' }, '@' + p.handle), h('span', { class: 'tiny faint' }, `${fmt.format(p.format)} \u00b7 ${fmt.date(p.published_at)}`)),
              p.caption ? h('p', { class: 'small pre anywhere' }, p.caption) : h('p', { class: 'small muted' }, 'No caption.'),
              h('p', { class: 'small' }, h('span', { class: 'strong' }, 'It shows: '), p.summary),
              p.on_screen && h('p', { class: 'small' }, h('span', { class: 'strong' }, 'On screen: '), p.on_screen),
              h('div', null, outside(p.permalink, 'Open post'))),
            h('div', { class: 'choices', role: 'group', 'aria-label': 'What is this post for?' }, Object.entries(PURPOSE).map(([k, [name, hint]], i) =>
              h('button', { type: 'button', class: 'choice', disabled: !edit, dataset: { key: i + 1 }, 'aria-pressed': String(mine.get(p.id) === k), 'aria-keyshortcuts': i + 1, onclick: (e) => choose(k, e.currentTarget).catch(fail) },
                h('span', { class: 'strong' }, name), h('span', { class: 'tiny muted' }, hint)))),
            h('div', { class: 'row wrap' }, at > 0 && btn('Back', { sm: true, ic: 'left', onclick: () => (at--, draw()) }), btn('Skip', { sm: true, kind: 'ghost', onclick: async () => (++at >= queue.length && (await load().catch(fail)), draw()) }), edit ? h('span', { class: 'tiny faint hide-sm' }, 'Keys 1 to 4 work too') : h('span', { class: 'tiny faint' }, 'Your role can look but not label.')))
        : empty('Nothing left to label', 'New posts appear here once competitors are synced and analysed.', null, 'reports'),
    )
    drawResult()
    if (p && changed) stage.querySelector('.choice')?.focus({ preventScroll: true })
  }
  const drawResult = () => {
    const c = data.comparison
    const pct = (x) => (x == null ? '\u2014' : fmt.pct(x * 100, 0))
    const rows = [['Built-in sorting', c.haiku], ...(c.pair ? [['Built-in, on the posts both sorted', c.pair.haiku], ['Second sorter', c.pair.jev]] : [])].filter(([, r]) => r.n)
    const jev = data.classifier === 'jev'
    const swap = async (b) => {
      await busy(b, () => put('/intel/classifier', { classifier: jev ? 'haiku' : 'jev' }))
      toast(jev ? 'New posts use the built-in sorting.' : 'New posts use the second sorter.')
      changed = true
      await load()
      drawResult()
    }
    result.replaceChildren(...[
      rows.length > 0 && h('h3', null, 'How well the sorting agrees with you'),
      rows.length > 0 && table([{ label: 'Sorted by', cell: ([n]) => n }, { label: 'Posts', r: true, cell: ([, r]) => fmt.n(r.n) }, { label: 'Agrees', r: true, cell: ([, r]) => pct(r.accuracy) }, { label: 'When it was sure', r: true, cell: ([, r]) => pct(r.sureAccuracy) }], rows),
      rows.length > 0 && c.haiku.n < 30 && h('p', { class: 'tiny faint' }, 'Too few answers to mean much yet.'),
      can('automation.manage') && (jev || c.jevAllowed) && data.jevReady && h('div', { class: 'row wrap' }, h('span', { class: 'small' }, jev ? 'New posts use the second sorter.' : 'The second sorter did at least as well on your labels.'), btn(jev ? 'Go back to built-in sorting' : 'Use it for new posts', { sm: true, onclick: (e) => swap(e.currentTarget).catch(fail) })),
    ].filter(Boolean))
  }
  dr.body.append(h('div', { class: 'stack loose' }, stage, result))
  await load()
  draw()
  document.addEventListener('keydown', keys)
}
