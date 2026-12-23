// Creator page: pictures made from the brand's own photos, and everything they are made from: products,
// photos and cutouts, proof for claims, the brand's look, and how each design does.
import { h, icon, get, post, put, del, fmt, btn, mod, table, empty, drawer, state, can, toast, fail, busy, field, input, textarea, select, onSubmit, confirmBox } from './ui.js'
import { creativeMark, openStudio, productName, productSelect } from './studio.js'
import { suggestForm } from './learn.js'

const TABS = [['pictures', 'Pictures'], ['products', 'Products'], ['photos', 'Photos'], ['claims', 'Claims'], ['look', 'Look'], ['results', 'Results']]
const LANGUAGE = [['english', 'English'], ['hinglish', 'Hinglish'], ['hindi', 'Hindi']]

export async function create(view, { q, signal, nav, refreshCounts }) {
  const tabs = TABS.filter(([t]) => t !== 'results' || can('analytics.view'))
  const tab = tabs.some(([t]) => t === q.get('tab')) ? q.get('tab') : 'pictures'
  const reload = () => (refreshCounts?.(), nav(`/create?tab=${tab}&keep=1`))
  const setup = await get('/creative/setup', { signal })
  const problem = !setup.renderer ? 'The picture maker is not running on this server, so no new pictures can be made.' : !setup.ai ? 'AI features are turned off. Contact your administrator to turn them on.' : null
  view.append(
    h('div', { class: 'pagehead' },
      h('div', null, h('h1', null, 'Creator'), h('p', { class: 'sub' }, 'Posts made from your own product photos. You approve each one, unless autopilot made it.')),
      h('div', { class: 'actions' }, can('content.create') && can('ai.use') && btn('Suggest a post', { kind: 'primary', ic: 'wand', disabled: !!problem, onclick: () => suggest(reload) }))),
    h('div', { class: 'rangebar' }, h('div', { class: 'seg', role: 'group', 'aria-label': 'Creator sections' }, tabs.map(([t, l]) => h('button', { type: 'button', 'aria-pressed': String(t === tab), onclick: () => nav('/create?tab=' + t) }, l, t === 'photos' && setup.waiting > 0 && h('span', { class: 'count' }, String(setup.waiting)))))),
  )
  if (problem) view.append(h('div', { class: 'banner warn' }, icon('alert', 'sm'), h('span', null, problem)))
  await { pictures, products, photos, claims, look, results }[tab](view, { setup, signal, reload, nav })
}

function suggest(reload) {
  const dr = drawer('Suggest a post')
  dr.body.append(suggestForm({ onDone: reload }))
}

// ---------- Pictures ----------
function checklist(s) {
  const items = [
    [s.products > 0, 'Add your products', 'Name, flavour and pack colour', 'products'],
    [s.packs > 0, 'Approve a pack picture', 'Upload a pack with a see-through background, or a photo Relay can cut out', 'photos'],
    [s.scenes > 0, 'Add close-ups and real moments', 'More photos mean more kinds of posts', 'photos'],
    [s.logo, 'Choose your logo', 'It goes on every picture', 'look'],
  ]
  if (items.every(([ok]) => ok)) return null
  const left = items.filter(([ok]) => !ok).length
  return mod('Get ready', {
    flush: true,
    meta: `${left} step${left === 1 ? '' : 's'} left`,
    body: h('div', { class: 'list' }, items.map(([ok, title, text, tab]) =>
      h('a', { class: 'li click', href: '/create?tab=' + tab }, icon(ok ? 'check' : 'right'), h('div', { class: 'grow' }, h('div', { class: ok ? 'muted' : 'strong' }, title), h('div', { class: 'tiny faint' }, text)), ok && h('span', { class: 'st good' }, 'Done')))),
  })
}

async function pictures(view, { setup, signal, reload }) {
  const list = await get('/creatives', { signal })
  const card = (k) => h('div', { class: 'mcard tall' },
    h('div', { class: 'ph' }, k.assetId ? h('img', { src: `/api/v1/assets/${k.assetId}/file`, alt: '', loading: 'lazy', decoding: 'async' }) : icon(k.status === 'queued' ? 'refresh' : 'image', 'lg')),
    h('div', { class: 'mt col' }, h('span', { class: 'clip small strong' }, k.words[0]?.text || k.product || 'Picture'), h('div', { class: 'row wrap' }, creativeMark(k), k.scheduledAt && h('span', { class: 'tiny faint' }, fmt.date(k.scheduledAt, { day: 'numeric', month: 'short' })))),
    h('button', { class: 'pick', type: 'button', 'aria-label': `Open the picture for ${k.product || 'a post'}${k.words[0]?.text ? ': ' + k.words[0].text : ''}`, onclick: () => openStudio(k.id, { onDone: reload }) }))
  const steps = checklist(setup)
  if (steps) view.append(h('div', { class: 'sheet' }, steps))
  view.append(h('div', { class: 'sheet' }, mod('Latest pictures', {
    meta: `${fmt.n(setup.settings.usedToday)} of ${fmt.n(setup.settings.dailyLimit)} AI steps used today`,
    body: list.length ? h('div', { class: 'mgrid' }, list.map(card)) : empty('No pictures yet', steps ? 'Finish the steps above, then ask for a post.' : 'Ask for a post and Relay writes it, makes the picture and sends it to Approvals.', null, 'media'),
  })))
}

// ---------- Products ----------
async function products(view, { signal, reload }) {
  const list = await get('/products', { signal })
  const edit = can('brand.manage')
  view.append(h('div', { class: 'sheet' }, mod('Products', {
    flush: true,
    tools: edit && btn('Add a product', { sm: true, ic: 'plus', onclick: () => productForm(null, reload) }),
    body: table(
      [
        { label: 'Product', cls: 'cap', cell: (p) => h('div', { class: 'row' }, swatch(p.colour), h('div', { class: 'anywhere' }, h('div', { class: 'strong' }, p.name), p.flavour && h('div', { class: 'tiny faint' }, p.flavour))) },
        { label: 'Pack pictures', r: true, cell: (p) => (p.packs ? String(p.packs) : h('span', { class: 'st warn' }, icon('alert'), 'None')) },
        { label: 'Other photos', r: true, cell: (p) => String(p.photos) },
        { label: 'In use', cell: (p) => (p.active ? h('span', { class: 'st good' }, icon('check'), 'Yes') : h('span', { class: 'st' }, 'No')) },
      ],
      list,
      { onRow: edit ? (p) => productForm(p, reload) : undefined, empty: h('div', { class: 'mb' }, empty('No products yet', 'Add each flavour you sell. Its colour sets the look of its posts.', null, 'media')) },
    ),
  })))
}
// CSP allows no inline styles, so the colour is drawn.
const swatch = (colour) => {
  const NS = 'http://www.w3.org/2000/svg'
  const s = document.createElementNS(NS, 'svg')
  for (const [k, v] of [['class', 'swatch'], ['viewBox', '0 0 20 20'], ['width', 20], ['height', 20], ['aria-hidden', 'true']]) s.setAttribute(k, v)
  const c = document.createElementNS(NS, 'circle')
  for (const [k, v] of [['cx', 10], ['cy', 10], ['r', 9], ['fill', colour]]) c.setAttribute(k, v)
  s.append(c)
  return s
}

function productForm(p, reload) {
  const dr = drawer(p ? productName(p) : 'Add a product')
  const done = (said) => (toast(said), dr.close(), reload())
  dr.foot.hidden = false
  if (p) dr.foot.append(btn('Delete', { kind: 'danger', ic: 'trash', onclick: async ({ currentTarget }) => (await confirmBox({ title: `Delete ${productName(p)}?`, text: 'Its photos stay in your library without a product. Posts already made keep their pictures.', ok: 'Delete', danger: true })) && busy(currentTarget, () => del('/products/' + p.id)).then(() => done('Product deleted.')).catch(fail) }))
  dr.foot.append(btn(p ? 'Save' : 'Add product', { kind: 'primary', type: 'submit', attrs: { form: 'product-form' } }))
  dr.body.append(onSubmit(
    h('form', { class: 'stack', id: 'product-form' },
      field('Name', input({ name: 'name', required: true, maxlength: 80, value: p?.name || '', placeholder: 'Roasted Makhana' })),
      field('Flavour', input({ name: 'flavour', maxlength: 60, value: p?.flavour || '', placeholder: 'Peri-Peri' }), { hint: 'Spell it as it should be on the pack. Relay compares the two' }),
      field('Main colour of the pack', input({ name: 'colour', type: 'color', class: 'input colour', value: p?.colour || '#1f7a3a' })),
      field('Background', select({ name: 'mood', value: p?.mood || 'dark' }, [['dark', 'Dark'], ['light', 'Light']])),
      p && h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'active', checked: p.active }), h('span', null, 'Use this product in new posts'))),
    async (v, form) => {
      const body = { name: v.name, flavour: v.flavour || '', colour: v.colour, mood: v.mood, active: p ? form.elements.active.checked : true }
      p ? await put('/products/' + p.id, body) : await post('/products', body)
      done(p ? 'Saved.' : 'Product added. Now add a picture of its pack.')
    },
  ))
}

// ---------- Photos ----------
const photoMark = (p) => {
  const [tone, ic, text] = p.problem ? ['bad', 'alert', 'Cannot be used'] : p.status === 'failed' ? ['warn', 'alert', 'Sort by hand'] : p.status !== 'ready' ? ['info', 'refresh', 'Being read'] : p.cutout === 'waiting' ? ['warn', 'hourglass', 'Check cutout'] : p.cutout === 'queued' ? ['info', 'refresh', 'Being cut out'] : p.usable ? ['good', 'check', 'In use'] : p.cutout === 'rejected' ? ['', 'x', 'Turned down'] : ['warn', 'alert', p.shot ? 'Needs a cutout' : 'Not sorted']
  return h('span', { class: 'st ' + tone }, icon(ic), text)
}
async function photos(view, { signal, reload }) {
  const [{ shots, photos: list }, prods] = await Promise.all([get('/creative/photos', { signal }), get('/products', { signal })])
  const name = (id) => { const p = prods.find((x) => x.id === id); return p ? productName(p) : null }
  const card = (p) => h('div', { class: 'mcard' },
    h('div', { class: 'ph' + (p.cutout === 'waiting' || p.cutout === 'approved' ? ' clear' : '') }, h('img', { src: p.cutout === 'waiting' || p.cutout === 'approved' ? `/api/v1/creative/photos/${p.id}/cutout` : `/api/v1/assets/${p.id}/file`, alt: '', loading: 'lazy', decoding: 'async' })),
    h('div', { class: 'mt col' }, h('span', { class: 'clip small strong' }, name(p.productId) || p.title), h('span', { class: 'tiny faint clip' }, shots.find((s) => s.id === p.shot)?.label || 'Not sorted yet'), photoMark(p)),
    h('button', { class: 'pick', type: 'button', 'aria-label': 'Open ' + p.title, onclick: () => photoDrawer(p, { shots, prods, reload }) }))
  view.append(h('div', { class: 'sheet' }, mod('Photos', {
    meta: list.length ? `${list.filter((p) => p.usable).length} of ${list.length} in use` : null,
    tools: can('content.create') && h('a', { class: 'btn sm', href: '/media' }, icon('upload'), 'Upload in Media'),
    body: h('div', { class: 'stack' },
      h('p', { class: 'small muted' }, 'Relay sorts each picture you upload. A pack is only used once a person has approved how it was cut out, so every pack in a post is your real one.'),
      list.length ? h('div', { class: 'mgrid' }, list.map(card)) : empty('No photos yet', 'Upload pack pictures, close-ups and people enjoying the product in Media. They show up here.', null, 'media')),
  })))
}

function photoDrawer(p, { shots, prods, reload }) {
  const dr = drawer(p.title, { wide: true })
  const cut = p.cutout && ['waiting', 'approved', 'rejected'].includes(p.cutout)
  const done = (said) => (toast(said), dr.close(), reload())
  const pic = (src, label, cls = '') => h('figure', { class: 'fig' }, h('img', { src, alt: label, class: 'preview ' + cls }), h('figcaption', { class: 'tiny faint' }, label))
  const wrong = p.spelling?.[0]
  dr.body.append(h('div', { class: 'stack loose' },
    h('div', { class: 'row wrap' }, photoMark(p), p.width && h('span', { class: 'tiny faint' }, `${p.width} \u00d7 ${p.height}`)),
    p.problem && h('div', { class: 'banner bad' }, icon('alert', 'sm'), h('span', null, p.problem)),
    p.note && h('div', { class: 'banner warn' }, icon('alert', 'sm'), h('span', null, p.note)),
    wrong && h('div', { class: 'banner bad' }, icon('alert', 'sm'), h('span', null, `The pack reads \u201c${wrong.read.toUpperCase()}\u201d where the product says \u201c${wrong.expected}\u201d. Look at the real pack before you approve this.`)),
    h('div', { class: cut ? 'grid2' : '' }, pic(`/api/v1/assets/${p.id}/file`, 'Your picture'), cut && pic(`/api/v1/creative/photos/${p.id}/cutout`, 'Cut out', 'clear')),
    p.cutout === 'waiting' && h('p', { class: 'small muted' }, 'Look at the edges and the small print. Approve only if nothing is missing, blurred or left over.'),
    can('content.create') && onSubmit(
      h('form', { class: 'stack', id: 'photo-form' },
        h('div', { class: 'grid2' },
          field('What it shows', select({ name: 'shot', value: p.shot || '', required: true }, [...(p.shot ? [] : [['', 'Choose']]), ...shots.map((s) => [s.id, s.label])])),
          field('Product', productSelect(prods, { value: p.productId || '' }))),
        h('div', { class: 'row' }, btn('Save', { type: 'submit' }))),
      async (v) => {
        await put('/creative/photos/' + p.id, { shot: v.shot, productId: v.productId || null })
        done('Saved.')
      },
    ),
  ))
  dr.body.querySelector('select[name="productId"] option')?.replaceChildren('No single product')
  if (!cut || p.cutout === 'rejected' || !can('content.approve')) return
  const decide = async (approve, el) => {
    if (approve && wrong && !(await confirmBox({ title: 'Is the pack printed this way?', ok: 'Approve', check: `I checked the real pack. It really reads \u201c${wrong.read.toUpperCase()}\u201d.` }))) return
    await busy(el, () => post(`/creative/photos/${p.id}/cutout`, { approve, ...(wrong && approve ? { spellingIsRight: true } : {}) }))
    done(approve ? 'Approved. It can be used in posts now.' : 'Turned down. It will not be used.')
  }
  dr.foot.hidden = false
  dr.foot.append(btn(p.cutout === 'approved' ? 'Stop using it' : 'Turn down', { onclick: (e) => decide(false, e.currentTarget).catch(fail) }))
  if (p.cutout === 'waiting') dr.foot.append(btn('Approve cutout', { kind: 'primary', ic: 'check', onclick: (e) => decide(true, e.currentTarget).catch(fail) }))
}

// ---------- Claims ----------
async function claims(view, { signal, reload }) {
  const [list, prods] = await Promise.all([get('/claims', { signal }), get('/products', { signal })])
  const edit = can('brand.manage')
  const name = (id) => { const p = prods.find((x) => x.id === id); return p ? productName(p) : 'Every product' }
  view.append(h('div', { class: 'sheet' }, mod('Claims you can prove', {
    tools: edit && btn('Add a claim', { sm: true, ic: 'plus', onclick: () => claimForm(prods, reload) }),
    body: h('div', { class: 'stack' },
      h('p', { class: 'small muted' }, 'Words like healthy, high protein, natural or no preservatives need proof under Indian food rules. Relay uses them only when they are listed here, on captions and on pictures. Without proof, the post waits for a person.'),
      table(
        [
          { label: 'Claim', cls: 'cap', cell: (c) => h('div', { class: 'anywhere' }, h('div', { class: 'strong' }, c.claim), h('div', { class: 'tiny faint' }, name(c.productId))) },
          { label: 'Proof', cell: (c) => h('span', { class: 'small anywhere' }, c.proof) },
          { label: 'Valid until', cell: (c) => (c.expired ? h('span', { class: 'st bad' }, icon('alert'), 'Ended') : c.expiresOn ? fmt.date(c.expiresOn + 'T12:00:00Z', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No end date') },
          { label: 'Approved by', hide: true, cell: (c) => h('div', null, h('div', { class: 'small' }, c.approvedBy || 'A former member'), h('div', { class: 'tiny faint' }, fmt.date(c.approvedAt))) },
          ...(edit ? [{ label: '', r: true, cell: (c) => btn('Remove', { sm: true, attrs: { 'aria-label': `Remove the claim ${c.claim}` }, onclick: async ({ currentTarget }) => (await confirmBox({ title: `Remove \u201c${c.claim}\u201d?`, text: 'New posts can no longer say this.', ok: 'Remove', danger: true })) && busy(currentTarget, () => del('/claims/' + c.id)).then(() => (toast('Removed.'), reload())).catch(fail) }) }] : []),
        ],
        list,
        { empty: empty('No claims yet', 'Posts work without any. Add one when you have a lab report, certificate or label to back it up.', null, 'reports') },
      )),
  })))
}
function claimForm(prods, reload) {
  const dr = drawer('Add a claim')
  dr.foot.hidden = false
  dr.foot.append(btn('Approve this claim', { kind: 'primary', ic: 'check', type: 'submit', attrs: { form: 'claim-form' } }))
  const products = productSelect(prods)
  products.querySelector('option').replaceChildren('Every product')
  dr.body.append(onSubmit(
    h('form', { class: 'stack', id: 'claim-form' },
      field('Claim', input({ name: 'claim', required: true, maxlength: 160, placeholder: 'Source of protein' }), { hint: 'Exactly the words posts may use' }),
      field('Proof', textarea({ name: 'proof', rows: 3, required: true, maxlength: 600, placeholder: 'Lab report 4471, 12 Nov 2026: 9.7 g protein per 100 g' }), { hint: 'Which document shows it, and where to find it' }),
      field('Product', products),
      field('Valid until', input({ name: 'expiresOn', type: 'date' }), { hint: 'Optional. Leave empty if the proof has no end date' }),
      h('p', { class: 'small muted' }, 'Your name is kept with this claim as the person who approved it.')),
    async (v) => {
      await post('/claims', { claim: v.claim, proof: v.proof, productId: v.productId || null, expiresOn: v.expiresOn || null })
      toast('Claim added.')
      dr.close()
      reload()
    },
  ))
}

// ---------- Look ----------
async function look(view, { setup, signal, reload }) {
  const [b, assets] = await Promise.all([get('/brand/look', { signal }), get('/assets', { signal })])
  const edit = can('brand.manage')
  const images = assets.filter((a) => a.kind === 'image' && !a.url)
  const s = setup.settings
  const own = h('input', { type: 'checkbox', name: 'own', checked: !!b.colour, disabled: !edit })
  view.append(h('div', { class: 'sheet grid2' },
    mod('Brand look', {
      meta: 'On every picture',
      body: onSubmit(
        h('form', { class: 'stack' },
          field('Logo', select({ name: 'logoAssetId', value: b.logoAssetId || '', disabled: !edit }, [['', 'No logo'], ...images.map((a) => [a.id, a.title])]), { hint: 'Upload it in Media first. A see-through background looks best' }),
          field('Company line', input({ name: 'companyLine', maxlength: 60, value: b.companyLine || '', disabled: !edit, placeholder: 'By Your Company Pvt Ltd' }), { hint: 'Small text at the bottom. Leave empty for none' }),
          field('Language on pictures', select({ name: 'language', value: b.language, disabled: !edit }, LANGUAGE)),
          h('label', { class: 'check' }, own, h('span', null, 'Use one brand colour next to each product colour')),
          field('Brand colour', input({ name: 'colour', type: 'color', class: 'input colour', value: b.colour || '#1f3f8f', disabled: !edit })),
          edit && h('div', { class: 'row' }, btn('Save look', { kind: 'primary', type: 'submit' }))),
        async (v) => {
          await put('/brand/look', { logoAssetId: v.logoAssetId || null, companyLine: v.companyLine || '', language: v.language, colour: own.checked ? v.colour : '' })
          toast('Look saved. New pictures use it.')
          reload()
        },
      ),
    }),
    mod('How pictures are made', {
      body: onSubmit(
        h('form', { class: 'stack' },
          field('Quality of the words', select({ name: 'model', value: s.model, disabled: !can('automation.manage') }, [['haiku', 'Standard, lowest cost'], ['sonnet', 'Higher, about 20 times the cost']]), { hint: 'Only the words are written by AI. Packs and photos are always your own' }),
          field('Daily limit', input({ name: 'dailyLimit', type: 'number', min: 0, max: 1000, required: true, value: s.dailyLimit, disabled: !can('automation.manage') }), { hint: 'AI steps in 24 hours. A picture takes two or three' }),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'auto', checked: s.auto, disabled: !can('automation.manage') }), h('span', null, 'Schedule finished pictures from the calendar without a person')),
          h('p', { class: 'small muted' }, 'Leave this off until you have approved about 20 pictures: the checks catch plain claims, but not every hint. It works only while Publishing from the calendar is on Automatic in Settings, and a picture with an open question always waits.'),
          can('automation.manage') && h('div', { class: 'row' }, btn('Save', { kind: 'primary', type: 'submit' }))),
        async (v, form) => {
          await put('/creative/settings', { model: v.model, auto: form.elements.auto.checked, dailyLimit: Number(v.dailyLimit) })
          toast('Saved.')
          reload()
        },
      ),
    }),
  ))
}

// ---------- Results ----------
async function results(view, { signal }) {
  const r = await get('/creative/results', { signal })
  view.append(h('div', { class: 'sheet' },
    mod('What works', {
      flush: true,
      meta: 'Last 180 days',
      body: table(
        [
          { label: 'Design', cell: (d) => h('span', { class: 'strong' }, d.name) },
          { label: 'Kind', cell: (d) => (d.medium === 'carousel' ? 'Carousel' : 'Picture') },
          { label: 'Published', r: true, cell: (d) => fmt.n(d.posts) },
          { label: 'Against your usual', r: true, cell: (d) => (d.usual == null ? h('span', { class: 'tiny faint' }, 'No results yet') : d.settled < r.enough ? h('span', { class: 'tiny faint' }, `${d.usual.toFixed(1)}\u00d7, from ${d.settled} post${d.settled === 1 ? '' : 's'}`) : `${d.usual.toFixed(1)}\u00d7`) },
        ],
        r.designs,
      ),
    }),
    h('p', { class: 'small muted pad' }, `Relay starts to prefer a design once ${r.enough} of its posts have results. Until then it tries them all.`),
    mod('Your reels', {
      flush: r.reels.count > 0,
      meta: 'Last 90 days',
      body: r.reels.count
        ? table(
          [
            { label: 'Reel', cls: 'cap', cell: (x) => (x.permalink ? h('a', { class: 'clip', href: x.permalink, target: '_blank', rel: 'noopener noreferrer' }, x.caption || 'Reel') : h('span', { class: 'clip' }, x.caption || 'Reel')) },
            { label: 'Views', r: true, cell: (x) => (x.views == null ? '\u2014' : fmt.n(x.views)) },
            { label: 'Left in 3 seconds', r: true, cell: (x) => (x.skipRate == null ? '\u2014' : fmt.pct(x.skipRate, 0)) },
            { label: 'Watched', r: true, cell: (x) => (x.watchSeconds == null ? '\u2014' : `${x.watchSeconds} s${x.watched ? `, ${x.watched}%` : ''}`) },
          ],
          r.reels.list,
        )
        : empty('No reel numbers yet', 'Instagram shares watch time a day or so after a reel goes up.', null, 'reports'),
    }),
  ))
}
