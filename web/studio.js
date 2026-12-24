// The picture of a post: watch it being made, read what the checks found, change the words, try another
// idea, approve. Opened from "Suggest a post", the Creator page and a post.
import { h, icon, get, post, put, fmt, btn, drawer, can, toast, fail, busy, empty, field, input, onSubmit, select, statusMark } from './ui.js'

const EVERY = 1500 // how often to look while a picture is being made
const STEPS = [['words', 'Writing the words'], ['drawing', 'Drawing and checking'], ['checking', 'One last look']]
const SLOT = { photo: { hook: 'Main words', line: 'Supporting line', cta: 'Call to action' }, carousel: { hook: 'Slide 1', line: 'Slide 2', line2: 'Slide 3', cta: 'Slide 4, call to action' } }

export const creativeMark = (k) => {
  const [tone, ic, text] = { queued: ['info', 'refresh', 'Being made'], ready: ['good', 'check', 'Ready'], held: ['warn', 'alert', 'Needs a look'], failed: ['bad', 'stop', 'Could not be made'] }[k.status] || ['', 'info', k.status]
  return h('span', { class: 'st ' + tone }, icon(ic), text)
}

/** Every file of a post, in order, side by side. */
export function slides(ids, { kind = 'image', alt = 'Picture' } = {}) {
  if (!ids?.length) return null
  if (kind === 'video') return h('video', { src: `/api/v1/assets/${ids[0]}/file`, controls: true, preload: 'metadata', class: 'preview' })
  return h('div', { class: 'slides' + (ids.length > 1 ? ' many' : ''), role: ids.length > 1 ? 'group' : null, tabindex: ids.length > 1 ? 0 : null, 'aria-label': ids.length > 1 ? `${ids.length} slides` : null },
    ids.map((id, i) => h('img', { src: `/api/v1/assets/${id}/file`, alt: ids.length > 1 ? `Slide ${i + 1} of ${ids.length}` : alt, loading: 'lazy', decoding: 'async' })))
}

const progress = (step) => {
  const at = STEPS.findIndex(([s]) => s === step)
  return h('ol', { class: 'making', role: 'status', 'aria-live': 'polite' }, STEPS.map(([, label], i) => h('li', { class: i < at ? 'done' : i === at ? 'now' : null }, icon(i < at ? 'check' : i === at ? 'refresh' : 'clock', 'sm'), label)))
}

/** Opens the picture maker for a post that has a picture, or is getting one. extra: shown under the caption. */
export async function openStudio(id, { onDone, over, extra } = {}) {
  let timer
  let open = true
  let changed = false
  const dr = drawer('Picture', { wide: true, over, onClose: () => ((open = false), clearTimeout(timer), changed && onDone?.()) })
  const load = () => get('/creatives/' + id)
  const act = (fn) => async (e) => {
    try {
      await busy(e.currentTarget, fn)
      changed = true
      await refresh()
    } catch (err) {
      fail(err)
    }
  }
  const finish = (path, said) => async (e) => {
    try {
      await busy(e.currentTarget, () => post(path))
      toast(said)
      changed = true
      dr.close()
    } catch (err) {
      fail(err)
    }
  }
  const words = (k) =>
    k.canChange && k.words.length > 0 && can('content.create') &&
    h('details', null, h('summary', { class: 'small strong' }, 'Change the words'),
      onSubmit(
        h('form', { class: 'stack' },
          k.words.map((w) => field(SLOT[k.words.some((x) => x.slot === 'line2') ? 'carousel' : 'photo'][w.slot] || w.slot, input({ name: w.slot, value: w.text, maxlength: w.max, required: w.required }), { hint: `Up to ${w.max} characters` })),
          h('div', { class: 'row' }, btn('Draw it with these words', { ic: 'pencil', type: 'submit' }))),
        async (v) => {
          await put(`/creatives/${id}/words`, { words: v })
          changed = true
          await refresh()
        },
      ))
  const draw = (k) => {
    const working = k.status === 'queued'
    dr.heading.textContent = k.product ? `Picture for ${k.product}` : 'Picture'
    dr.body.replaceChildren(h('div', { class: 'stack loose' },
      h('div', { class: 'row wrap' }, creativeMark(k), statusMark(k.postStatus), k.design && h('span', { class: 'tag' }, k.design), h('span', { class: 'tiny faint' }, `@${k.handle}${k.scheduledAt ? ' \u00b7 ' + fmt.dateTime(k.scheduledAt) : ''}`)),
      working && progress(k.step),
      working && k.error && h('p', { class: 'small muted' }, k.error),
      k.status === 'failed' && h('div', { class: 'banner bad' }, icon('stop', 'sm'), h('span', null, k.error || 'The picture could not be made.')),
      !working && k.problems.length > 0 && h('div', { class: 'banner warn' }, icon('alert', 'sm'), h('div', { class: 'stack tight' }, h('span', { class: 'strong' }, 'Check this before you approve'), h('ul', { class: 'small plainlist' }, k.problems.map((p) => h('li', null, p))))),
      slides(k.assetIds, { alt: k.words[0]?.text || 'Picture' }) || (!working && h('p', { class: 'small muted' }, 'There is no picture on this post yet.')),
      h('div', { class: 'stack tight' }, h('span', { class: 'label' }, 'Caption'), h('div', { class: 'quote pre' }, k.caption || 'No caption')),
      extra,
      !working && words(k),
      !working && k.notes.length > 0 && h('ul', { class: 'small muted plainlist' }, k.notes.map((n) => h('li', null, n))),
      !k.canChange && h('p', { class: 'small muted' }, 'This post is approved. Move it back to drafts to change its picture.'),
    ))
    const approver = can('content.approve')
    const acts = []
    if (!working && k.canChange && can('content.create')) acts.push(btn(k.status === 'failed' ? 'Try again' : 'Try another', { ic: 'refresh', title: k.left ? 'Show the next idea' : 'Write new ideas', onclick: act(() => post(`/creatives/${id}/another`)) }))
    if (!working && k.canChange) acts.push(h('a', { class: 'btn', href: '/posts?keep=1&post=' + k.postId }, icon('pencil'), 'Open the post'))
    if (!working && k.assetIds.length && ['draft', 'pending_approval'].includes(k.postStatus)) {
      if (approver) acts.push(btn('Approve and schedule', { kind: 'primary', ic: 'check', onclick: finish(`/posts/${k.postId}/approve`, 'Approved and scheduled.') }))
      else if (k.postStatus === 'draft' && can('content.create')) acts.push(btn('Submit for approval', { kind: 'primary', ic: 'send', onclick: finish(`/posts/${k.postId}/submit`, 'Submitted for approval.') }))
    }
    dr.foot.hidden = !acts.length
    dr.foot.replaceChildren(...acts)
  }
  // Only what changed is drawn again, so a slide someone swiped to stays where it is.
  let last = ''
  async function refresh() {
    clearTimeout(timer)
    const k = await load()
    if (!open) return
    const now = JSON.stringify([k.status, k.step, k.assetIds, k.problems, k.error, k.postStatus, k.words])
    if (now !== last) draw(k)
    if (last && k.status !== 'queued' && now !== last) changed = true
    last = now
    if (k.status === 'queued') timer = setTimeout(() => refresh().catch(lost), EVERY)
  }
  const lost = (e) => {
    if (!open) return
    if (!last) return dr.body.replaceChildren(empty('This picture could not load', e.message))
    timer = setTimeout(() => refresh().catch(lost), EVERY * 4) // a lost connection: keep the page, look again
  }
  await refresh().catch(lost)
  if (last.startsWith('["queued"')) changed = true // it will differ from what the page behind shows
  return dr
}

/** Asks what to make, then makes it for a post that already exists. */
export async function makePicture(postId, { onDone } = {}) {
  const products = (await get('/products')).filter((p) => p.active)
  const dr = drawer('Make the picture', { over: true })
  if (!products.length) return dr.body.append(empty('Add a product first', 'Relay makes pictures from your own product photos.', h('a', { class: 'btn primary', href: '/create?tab=products' }, 'Add a product'), 'media'))
  dr.foot.hidden = false
  dr.foot.append(btn('Make it', { kind: 'primary', ic: 'wand', type: 'submit', attrs: { form: 'make-form' } }))
  dr.body.append(onSubmit(
    h('form', { class: 'stack', id: 'make-form' },
      h('p', { class: 'small muted' }, 'Any picture already on the post is replaced. The caption stays as it is.'),
      field('Product', productSelect(products)),
      field('Kind of post', select({ name: 'medium', value: 'photo' }, [['photo', 'One picture'], ['carousel', 'Carousel of four slides']]))),
    async (v) => {
      const r = await post(`/posts/${postId}/creative`, { productId: v.productId || null, medium: v.medium })
      dr.close(true)
      await openStudio(r.id, { onDone, over: true })
    },
  ))
}

export const productName = (p) => [p.name, p.flavour].filter(Boolean).join(' ')
export const productSelect = (products, attrs = {}) => select({ name: 'productId', value: '', ...attrs }, [['', 'Let Relay choose'], ...products.map((p) => [p.id, productName(p)])])
