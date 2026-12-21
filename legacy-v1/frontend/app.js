import { root, requestFor } from './contract.mjs'
const $ = (q) => document.querySelector(q)
const esc = (x) =>
  String(x ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';')
const icon = (n) =>
  '<svg class="ico" aria-hidden="true"><use href="#i-' + n + '"/></svg>'
const btn = (label, op, id = '', cls = '') =>
  `<button type="button" class="${cls}" data-op="${op}" data-id="${esc(id)}">${label}</button>`
const tag = (t, c = '') => `<span class="tag ${c}">${esc(t)}</span>`
const num = (x) => x?.toLocaleString() ?? '—'
const date = (t) =>
  t
    ? new Date(t).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : 'No date'
const local = (t) =>
  new Date(t - new Date(t).getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16)
const pages = [
  'Overview',
  'Planner',
  'Campaigns',
  'Media library',
  'Inbox',
  'Leads',
  'Competitors',
  'Reports',
  'Automations',
  'Brand settings',
  'Intelligence',
]
const symbols = [
  'layout-dashboard',
  'calendar-days',
  'megaphone',
  'images',
  'inbox',
  'users',
  'scan-search',
  'chart-no-axes-combined',
  'zap',
  'settings-2',
  'sparkles',
]
const item = (name, sub = '', actions = '', ic = '') =>
  `<div class="item">${ic ? '<span class="tile">' + icon(ic) + '</span>' : ''}<div class="grow"><b>${esc(name)}</b><small>${esc(sub)}</small></div>${actions}</div>`
const title = (t, more = '') => `<div class="row"><h2>${t}</h2>${more}</div>`
const empty = (t) => '<p class="empty">' + t + '</p>'
const score = (p) => (p.likes || 0) + (p.comments || 0)
const total = (a) => a.reduce((v, p) => v + score(p), 0)
const open = (m) =>
  !m.attempt && !m.answered && !m.reply && Date.now() - m.time < 86400000
const field = (label, name, value = '', type = 'text', extra = 'required') =>
  `<label>${label}<input type="${type}" name="${name}" value="${esc(value)}" ${extra}></label>`
const options = (arr, v) =>
  arr
    .map((x) => {
      const [id, name] = Array.isArray(x) ? x : [x, x]
      return `<option value="${esc(id)}" ${v === id ? 'selected' : ''}>${esc(name)}</option>`
    })
    .join('')
const select = (label, name, arr, v) =>
  `<label>${label}<select name="${name}">${options(arr, v)}</select></label>`
const area = (label, name, v = '', max = 1000) =>
  `<label>${label}<textarea name="${name}" maxlength="${max}" required>${esc(v)}</textarea></label>`
const form = (op, body, submit, id = '', extra = '') =>
  `<form data-form="${op}"><input type="hidden" name="id" value="${esc(id)}">${body}<div class="end">${extra}<button class="primary">${submit}</button></div></form>`
const card = (h) => '<article>' + h + '</article>'
const next = (t, i) => btn(t + icon('arrow-right'), 'go', i, 'link')
let s,
  page = 0,
  filter = 'All',
  busy = false,
  metric = 'Interactions',
  timer
const d = $('dialog')
function modal(t, h) {
  d.innerHTML =
    title(t, btn('Close', 'close', '', 'link')) +
    '<p role="alert" id="problem"></p>' +
    h
  if (!d.open) d.showModal()
  d.scrollTop = 0
  d.querySelector('input:not([type=hidden]),textarea,select')?.focus()
}
function notify(text) {
  clearTimeout(timer)
  $('#toast').textContent = text
  timer = setTimeout(() => ($('#toast').textContent = ''), 4000)
}
function chart(posts) {
  if (!posts.length) return empty('Sync your account to see performance.')
  const a = [...posts].reverse(),
    v = (p) =>
      metric === 'Likes'
        ? p.likes || 0
        : metric === 'Comments'
          ? p.comments || 0
          : score(p)
  const max = Math.ceil(Math.max(1, ...a.map(v)) / 4) * 4
  const x = (i) => 52 + (525 * i) / Math.max(1, a.length - 1),
    y = (p) => 211 - (191 * v(p)) / max
  let path = 'M52 ' + y(a[0])
  a.slice(1).forEach((p, i) => {
    const mid = (x(i) + x(i + 1)) / 2
    path +=
      ' C' +
      mid +
      ' ' +
      y(a[i]) +
      ' ' +
      mid +
      ' ' +
      y(p) +
      ' ' +
      x(i + 1) +
      ' ' +
      y(p)
  })
  return `<svg class="plot" viewBox="0 0 610 250" role="img" aria-label="${metric} per post"><defs><linearGradient id="shade" x2="0" y2="1"><stop stop-color="#7761ef" stop-opacity=".25"/><stop offset="1" stop-color="#7761ef" stop-opacity=".01"/></linearGradient></defs>
 ${[0, 1, 2, 3, 4].map((i) => `<path stroke="#e7e7ef" stroke-dasharray="4 4" d="M52 ${211 - i * 47.75}H580"/><text x="2" y="${215 - i * 47.75}">${(max * i) / 4}</text>`).join('')}
 <path fill="url(#shade)" d="${path} L${x(a.length - 1)} 211H52Z"/><path fill="none" stroke="#7054e6" stroke-width="3" d="${path}"/>
 ${a.map((p, i) => `<circle cx="${x(i)}" cy="${y(p)}" r="4" fill="white" stroke="#7054e6" stroke-width="2"><title>${date(p.time)} · ${v(p)}</title></circle>${i % Math.ceil(a.length / 5) === 0 ? `<text x="${x(i)}" text-anchor="middle" y="240">${new Date(p.time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</text>` : ''}`).join('')}</svg>`
}
function queueRow(p, compact = false) {
  const editable = ['Draft', 'Scheduled'].includes(p.status) && !p.container
  return item(
    p.caption.slice(0, compact ? 43 : 130),
    date(p.time) +
      ' · ' +
      (p.channel || 'Instagram') +
      ' · ' +
      p.type +
      (p.error ? ' · ' + p.error : ''),
    compact
      ? ''
      : tag(p.status, p.status === 'Scheduled' ? 'green' : '') +
          (p.possiblePost
            ? '<a target="_blank" rel="noopener" href="' +
              esc(p.possiblePost) +
              '">Check possible match</a>'
            : '') +
          (editable
            ? btn('Edit', 'compose', p.id)
            : btn('View', 'view', p.id)) +
          (p.status !== 'Published'
            ? btn('Remove', 'cancel', p.id, 'link')
            : ''),
    p.type === 'Reel'
      ? 'clapperboard'
      : p.type === 'Text'
        ? 'align-left'
        : 'image',
  )
}
function topPosts(p) {
  return (
    [...p.posts]
      .sort((a, b) => score(b) - score(a))
      .map((x) =>
        item(
          x.caption.slice(0, 84) || x.type,
          x.type + ' · ' + date(x.time),
          tag(num(x.likes) + ' likes') +
            tag(num(x.comments) + ' comments') +
            (/^https:\/\//.test(x.url)
              ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">Open</a>`
              : ''),
        ),
      )
      .join('') || empty('No posts yet.')
  )
}
function stats(arr) {
  return (
    '<div class="stats">' +
    arr
      .map(
        ([t, n, i, a]) =>
          `<button type="button" data-op="go" data-id="${a}"><span class="tile">${icon(i)}</span>${t}<strong>${num(n)}</strong></button>`,
      )
      .join('') +
    '</div>'
  )
}
function overview() {
  const p = s.profile,
    a = p?.posts || [],
    up = s.queue
      .filter((x) => x.status === 'Scheduled')
      .sort((a, b) => a.time - b.time)
  const pending = s.messages.filter(open)
  return (
    stats([
      ['Followers', p?.followers, 'users', 7],
      ['Interactions', total(a), 'heart', 7],
      ['Scheduled', up.length, 'calendar-days', 1],
      ['Awaiting reply', pending.length, 'inbox', 4],
    ]) +
    '<section>' +
    card(
      title(
        'Post performance',
        '<select aria-label="Metric" id="metric">' +
          options(['Interactions', 'Likes', 'Comments'], metric) +
          '</select>',
      ) +
        '<small>Instagram · Last ' +
        a.length +
        ' posts</small>' +
        chart(a),
    ) +
    card(
      title('Up next', next('Planner', 1)) +
        (up
          .slice(0, 3)
          .map((x) => queueRow(x, true))
          .join('') || empty('Your queue is clear.')) +
        btn('＋ Schedule a post', 'compose', '', 'wide'),
    ) +
    '</section>' +
    '<section>' +
    card(
      title('Top posts', next('Full report', 7)) +
        (p
          ? topPosts({
              ...p,
              posts: [...a].sort((x, y) => score(y) - score(x)).slice(0, 3),
            })
          : empty('Connect Instagram first.')),
    ) +
    card(
      title('Needs a reply', next('Inbox', 4)) +
        (pending
          .slice(0, 3)
          .map((m) =>
            item(
              '@' + m.name,
              m.body.slice(0, 55),
              btn('Reply', 'respond', m.id),
            ),
          )
          .join('') || empty('You’re caught up.')),
    ) +
    '</section>'
  )
}
function brand() {
  return form(
    'brand',
    field('Brand name', 'name', s.brand.name) +
      field('Who do you serve?', 'audience', s.brand.audience) +
      field('Brand voice', 'voice', s.brand.voice) +
      field('Default call to action', 'cta', s.brand.cta),
    'Save brand',
  )
}
function plan() {
  if (!s.brand.cta)
    return modal(
      'Set up your brand',
      brand() + '<small>Save once to continue to your campaign.</small>',
    )
  modal(
    'New campaign',
    form(
      'plan',
      field(
        'Product or offer',
        'offer',
        '',
        'text',
        'required maxlength="150" placeholder="e.g. Summer cold brew"',
      ) +
        '<div class="pair">' +
        select('Goal', 'goal', ['Awareness', 'Conversation', 'Sales']) +
        select('Publish on', 'channel', ['Instagram', 'Mastodon', 'Both']) +
        '</div>' +
        '<div class="pair">' +
        field(
          'Posts per channel',
          'count',
          5,
          'number',
          'required min="1" max="14"',
        ) +
        select('Frequency', 'gap', [
          [1, 'Daily'],
          [2, 'Every other day'],
          [3, 'Every 3 days'],
          [7, 'Weekly'],
        ]) +
        '</div>' +
        field(
          'First post · local time',
          'time',
          local(Date.now() + 86400000),
          'datetime-local',
        ) +
        field(
          'Destination · optional, adds UTM tracking',
          'link',
          '',
          'url',
          'placeholder="https://"',
        ) +
        (s.ai
          ? select('Writer', 'writer', [
              ['ai', 'Claude'],
              ['template', 'Templates'],
            ])
          : '') +
        (s.assets.length
          ? '<details><summary>Choose media to rotate</summary>' +
            s.assets
              .map(
                (x) =>
                  `<label><input type="checkbox" name="assets" value="${x.id}"> ${esc(x.title)} · ${x.type}</label>`,
              )
              .join('') +
            '</details>'
          : '') +
        '<p>Review and edit every draft before scheduling.</p>',
      'Generate drafts',
    ),
  )
}
function campaigns() {
  return (
    s.campaigns
      .map((c) => {
        const a = s.queue.filter((x) => x.campaign === c.id),
          drafts = a.filter((x) => x.status === 'Draft')
        return card(
          title(esc(c.offer), tag(c.goal)) +
            '<p>' +
            drafts.length +
            ' drafts · ' +
            a.filter((x) => x.status === 'Published').length +
            ' published · ' +
            s.leads.filter((l) => l.campaign === c.id).length +
            ' leads</p>' +
            a.map((p) => queueRow(p)).join('') +
            '<div class="end">' +
            (a.some((x) => x.status === 'Scheduled')
              ? btn('Return scheduled to drafts', 'hold', c.id)
              : '') +
            (drafts.length
              ? btn(
                  'Schedule ' + drafts.length + ' drafts',
                  'approve',
                  c.id,
                  'primary',
                )
              : '') +
            '</div>',
        )
      })
      .join('') ||
    card(
      '<h2>Plan a series of posts</h2><p>Choose an offer, audience and cadence. Relay prepares editable captions and dates for each channel.</p>' +
        btn('Create your first campaign', 'plan', '', 'primary'),
    )
  )
}
const measured = (p) => Number.isFinite(p.likes) && Number.isFinite(p.comments)
function trends(p) {
  const groups = Object.groupBy(p.posts.filter(measured), (x) => x.type)
  return Object.entries(groups)
    .map(([type, a]) => ({
      type,
      n: a.length,
      avg: Math.round(total(a) / a.length),
    }))
    .sort((a, b) => b.avg - a.avg)
}
function growth(p) {
  const a = s.archive?.accounts.find((x) => x.name === p.name)
  if (!a) return ''
  const first = a.days[0],
    last = a.days.at(-1)
  const delta =
    first?.followers != null && last?.followers != null && a.days.length > 1
      ? last.followers - first.followers
      : null
  return item(
    delta === null
      ? 'Collecting a follower baseline'
      : (delta > 0 ? '+' : '') + num(delta) + ' followers since ' + first.day,
    a.count +
      ' archived posts · ' +
      a.days.length +
      ' observed days in latest 90 samples',
    btn('Post history', 'archive', p.name),
  )
}
function rivals() {
  const rate = (p) => {
    const complete = p.posts.filter(measured)
    return p.followers && complete.length
      ? (100 * total(complete)) / complete.length / p.followers
      : null
  }
  return (
    '<p>Average interactions per post divided by followers. Engagement and format averages exclude posts with hidden counts.</p>' +
    [s.profile, ...s.rivals]
      .filter(Boolean)
      .sort((a, b) => (rate(b) ?? -1) - (rate(a) ?? -1))
      .map((p) =>
        card(
          title(
            '@' + esc(p.name) + (p === s.profile ? ' · You' : ''),
            rate(p) === null
              ? tag('Insufficient data')
              : tag(rate(p).toFixed(2) + '% engagement', 'green'),
          ) +
            '<small>' +
            num(p.followers) +
            ' followers · ' +
            p.posts.length +
            ' posts · ' +
            esc(p.error || date(p.updated)) +
            '</small>' +
            growth(p) +
            trends(p)
              .map((g) =>
                item(
                  g.type,
                  g.n + ' posts · ' + g.avg + ' average interactions',
                  btn('Test format', 'idea', g.type),
                ),
              )
              .join('') +
            '<details><summary>Ranked posts</summary>' +
            topPosts(p) +
            '</details>' +
            (p === s.profile
              ? ''
              : btn('Stop tracking', 'remove', p.name, 'link')),
        ),
      )
      .join('')
  )
}
function reports() {
  const won = s.leads.filter((l) => l.stage === 'Won')
  return (
    stats([
      [
        'Published',
        s.queue.filter((p) => p.status === 'Published').length,
        'megaphone',
        1,
      ],
      ['Leads', s.leads.length, 'users', 5],
      ['Won', won.length, 'heart', 5],
      [
        'Won value',
        won.reduce((v, l) => v + l.value, 0),
        'chart-no-axes-combined',
        5,
      ],
    ]) +
    card(
      title('Instagram snapshots') +
        '<p>Daily UTC snapshots of the latest posts. Interactions include visible likes and comments.</p>' +
        [...s.history]
          .reverse()
          .map((r) =>
            item(
              r.date,
              r.followers + ' followers · ' + r.posts + ' posts',
              tag(num(r.interactions) + ' interactions'),
            ),
          )
          .join(''),
    ) +
    (s.archive?.briefs.length
      ? card(
          title('Claude report history') +
            s.archive.briefs
              .map((t) =>
                item(date(t), 'Saved analysis', btn('Read', 'brief', t)),
              )
              .join(''),
        )
      : '') +
    (s.profile
      ? card(title('Posts ranked by interactions') + topPosts(s.profile))
      : '')
  )
}

function comparisons() {
  const rows = s.rivals
    .flatMap((p) =>
      (s.archive.accounts.find((a) => a.name === p.name)?.benchmarks || []).map(
        (x) => ({ ...x, name: p.name, asOf: p.updated }),
      ),
    )
    .sort((a, b) => b.multiple - a.multiple)
    .slice(0, 5)
  return card(
    title('Competitor performance vs. usual', tag('Last 14 days')) +
      '<p>Visible likes and comments compared with the median of 3–12 earlier posts in the same format from that account. Hidden counts are excluded. Older posts have had more time to earn engagement.</p>' +
      (rows
        .map((x) =>
          item(
            '@' + x.name + ' · ' + x.format + ' · ' + date(x.published),
            x.caption +
              '\n' +
              num(x.count) +
              ' interactions vs ' +
              num(x.median) +
              ' typical across ' +
              x.sample +
              ' posts · synced ' +
              date(x.asOf),
            tag(x.multiple.toFixed(2) + '×', x.multiple >= 1.5 ? 'green' : '') +
              (/^https:\/\//.test(x.url)
                ? '<a href="' +
                  esc(x.url) +
                  '" target="_blank" rel="noopener">View</a>'
                : '') +
              btn(
                x.format === 'CAROUSEL_ALBUM'
                  ? 'Adapt to photo'
                  : 'Test format',
                'idea',
                x.format,
              ),
          ),
        )
        .join('') || empty('Waiting for enough comparable posts.')),
  )
}
function market() {
  const tags = new Map()
  const rows = s.archive.accounts
    .filter((a) => a.analysis && s.rivals.some((p) => p.name === a.name))
    .map(({ name, analysis: a }) => {
      for (const { tag } of a.tags) tags.set(tag, (tags.get(tag) || 0) + 1)
      const w = a.windows[0]
      return item(
        '@' + name,
        a.current +
          ' posts in 14 days · ' +
          a.previous +
          ' in the prior 14' +
          (a.complete
            ? '\nMedian ' +
              num(a.median) +
              ' interactions across ' +
              a.complete +
              ' posts with visible counts'
            : '') +
          (w
            ? '\nHighest median in IST · ' +
              w.hour +
              ':00–' +
              (w.hour + 4) +
              ':00 · ' +
              num(w.median) +
              ' interactions (' +
              w.count +
              ' posts)'
            : ''),
        tag(date(a.asOf)),
      )
    })
  const shared = [...tags]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => t + ' (' + n + ' accounts)')
    .join(' · ')
  return card(
    title('Posting patterns', tag('IST')) +
      '<p>Each account starts with up to 25 posts. Earlier periods may be incomplete. Time comparisons need 12 posts aged 2–90 days and two time slots with at least three posts each. Test these times with your own audience.</p>' +
      (rows.join('') || empty('Sync competitors to compare activity.')) +
      (shared ? item('Repeated hashtags across competitors', shared, '') : ''),
  )
}
function intelligence() {
  const b = s.brief,
    now = Date.now(),
    week = 604800000
  const posts = s.rivals.flatMap((p) => p.posts)
  const recent = posts.filter((x) => now - x.time < week)
  const prior = posts.filter(
    (x) => now - x.time >= week && now - x.time < 2 * week,
  )
  const words = (a) => {
    const obj = new Map()
    for (const p of a)
      for (const w of new Set(
        p.caption.toLowerCase().match(/#?[\p{L}\d]{4,}/gu) || [],
      )) {
        if (
          ![
            'this',
            'that',
            'with',
            'from',
            'your',
            'what',
            'would',
            'have',
            'https',
            'about',
            'which',
            'they',
            'will',
            'their',
            'into',
            'these',
          ].includes(w)
        )
          obj.set(w, (obj.get(w) || 0) + 1)
      }
    return obj
  }
  const prev = words(prior)
  const topics = [...words(recent)]
    .sort(
      (a, b) => b[1] - (prev.get(b[0]) || 0) - (a[1] - (prev.get(a[0]) || 0)),
    )
    .slice(0, 6)
  const times = Object.entries(
    Object.groupBy(
      posts,
      (p) => Math.floor(new Date(p.time).getHours() / 4) * 4,
    ),
  ).sort((a, b) => b[1].length - a[1].length)
  const formats = trends({ posts })
  const best = formats.filter((g) => g.n >= 2)[0]
  const top = [...posts].sort((x, y) => score(y) - score(x))[0]
  const competitor = top && s.rivals.find((r) => r.posts.includes(top))
  return (
    market() +
    comparisons() +
    (best
      ? card(
          title(
            'What to test next',
            tag('Measured · ' + s.rivals.length + ' accounts', 'green'),
          ) +
            item(
              best.type +
                ' averaged ' +
                num(best.avg) +
                ' interactions across ' +
                best.n +
                ' posts',
              'Highest average among formats with at least two sampled posts. Test the same offer in two formats and compare after 48 hours.',
              btn('Draft test', 'idea', best.type),
              'chart-no-axes-combined',
            ) +
            item(
              'Top post · @' + competitor.name,
              top.caption.slice(0, 125) + ' · ' + date(top.time),
              tag(num(score(top)) + ' interactions'),
            ),
        )
      : '') +
    card(
      title(
        'Claude marketing brief',
        tag(s.ai ? 'Key configured' : 'Setup needed'),
      ) +
        '<p>Analyze brand details and up to 25 recent post captions and metrics per tracked account with Claude. Excludes private messages. API usage is billed separately.</p>' +
        (s.ai
          ? '<div class="row">' +
            btn(
              b ? 'Refresh analysis' : 'Analyze with Claude',
              'analyze',
              '',
              'primary',
            ) +
            btn(
              s.weekly ? 'Disable weekly report' : 'Enable weekly report',
              'weekly',
            ) +
            '</div>' +
            (s.weekly ? '<p>Next report · ' + date(s.nextReport) + '</p>' : '')
          : next('Set up Claude', 9)) +
        (b
          ? '<p>' +
            date(b.time) +
            '</p><h2>' +
            esc(b.summary) +
            '</h2>' +
            b.findings.map((t) => '<p>' + esc(t) + '</p>').join('') +
            b.ideas
              .map((x, i) =>
                item(x.title, x.brief, btn('Use idea', 'inspire', i)),
              )
              .join('')
          : ''),
    ) +
    '<section>' +
    card(
      title('Competitor topics') +
        '<small>' +
        recent.length +
        ' posts this week vs ' +
        prior.length +
        ' the previous week · sampled posts only</small>' +
        (topics
          .map(([w, n]) =>
            item(
              w,
              n + ' posts this week · ' + (prev.get(w) || 0) + ' previous',
            ),
          )
          .join('') || empty('No recent captions.')),
    ) +
    card(
      title('Posting windows') +
        '<small>Local hours · all ' +
        posts.length +
        ' sampled competitor posts</small>' +
        (times
          .map(([t, a]) =>
            item(
              t + ':00 – ' + (+t + 4) + ':00',
              a.length +
                ' posts · ' +
                Math.round(total(a) / a.length) +
                ' avg interactions',
            ),
          )
          .join('') || empty('Track competitors to compare times.')),
    ) +
    '</section>' +
    next('Compare formats and accounts', 6)
  )
}
const pendingJob = (j) =>
  ['Strategy', 'Writing', 'Review', 'Revision'].includes(j.stage)
const thumb = (a) =>
  a.local
    ? '<img loading="lazy" width="72" height="72" style="border-radius:9px;object-fit:cover" src="/api/v1/photos/' +
      esc(a.id) +
      '" alt="">'
    : ''
function editorial() {
  const jobs = s.runs || []
  const active =
    s.editorial ||
    jobs.some(pendingJob) ||
    s.queue.some((p) => p.automatic && p.status === 'Scheduled')
  return card(
    title('Claude caption studio', tag(s.ai ? 'Connected key' : 'Key needed')) +
      '<p>Plan an angle from Instagram performance, write a caption, then check it against your approved facts. Claude can revise once. Each photo or video uses up to five billable requests.</p>' +
      (s.editorial
        ? item(
            'Next post · ' + date(s.editorial.next),
            s.editorial.assets.length + ' remaining · ' + s.editorial.mode,
          )
        : '') +
      '<div class="row">' +
      (s.ai
        ? btn('Plan a series', 'series', '', 'primary')
        : next('Set up Claude', 9)) +
      (active ? btn('Stop series and pending runs', 'stopEditorial') : '') +
      '</div>' +
      jobs
        .slice(0, 8)
        .map((j) =>
          item(
            j.title,
            j.stage +
              ' · ' +
              j.calls +
              ' requests · ' +
              (j.error || j.feedback || j.strategy?.angle || j.goal),
            btn('Inspect', 'inspect', j.id),
          ),
        )
        .join(''),
  )
}
function newRun(id) {
  if (!s.brand.cta) return modal('Brand profile', brand())
  const assets = s.assets.filter((a) => !id || a.id === id)
  if (!assets.length) return modal('Choose media', next('Open library', 3))
  const body =
    select('Objective', 'goal', ['Conversation', 'Awareness', 'Sales']) +
    area(
      'Approved product facts and restrictions',
      'facts',
      s.runs?.[0]?.facts || '',
      1200,
    ) +
    (id
      ? ''
      : field(
          'First post · local time',
          'time',
          local(Date.now() + 86400000),
          'datetime-local',
        ) +
        select('Frequency', 'gap', [
          [1, 'Daily'],
          [2, 'Every other day'],
          [3, 'Every three days'],
          [7, 'Weekly'],
        ]) +
        select('When checks pass', 'mode', [
          ['draft', 'Save for my approval'],
          ['publish', 'Automatically schedule and publish'],
        ])) +
    assets
      .map(
        (a) =>
          '<label class="item"><input type="checkbox" name="assets" value="' +
          esc(a.id) +
          '" ' +
          (id ? 'checked required' : '') +
          '>' +
          thumb(a) +
          '<span class="grow">' +
          esc(a.title) +
          '</span></label>',
      )
      .join('') +
    '<p>Each selection runs once in library order. Claude receives selected local photos, media titles, public post samples, brand details and recent draft excerpts. Hosted media uses its title only. Up to five paid requests per item.</p>'
  modal(
    id ? 'Write a caption' : 'Plan a Claude series',
    form(
      id ? 'generate' : 'editorial',
      body,
      id ? 'Generate draft' : 'Start series',
    ),
  )
}
function postMetrics() {
  const rows = (s.profile?.posts || []).filter((p) => s.metrics?.[p.id]?.length)
  return rows.length
    ? card(
        title('Instagram insights', tag('Latest sync')) +
          rows
            .map((p) => {
              const v = s.metrics[p.id].at(-1)
              return item(
                p.caption.slice(0, 60) || p.type,
                date(p.time) +
                  ' · ' +
                  num(v.views) +
                  ' views · ' +
                  num(v.reach) +
                  ' reached · ' +
                  num(v.saved) +
                  ' saves · ' +
                  num(v.shares) +
                  ' shares',
                tag(num(v.total_interactions) + ' interactions'),
              )
            })
            .join(''),
      )
    : ''
}
function render() {
  const pending = s.messages.filter(open).length
  $('nav').innerHTML = [0, 10, 1, 2, 3, 4, 5, 6, 7, 8, 9]
    .map((i) =>
      btn(
        icon(symbols[i]) + pages[i] + (i === 4 && pending ? tag(pending) : ''),
        'go',
        i,
        i === page ? 'active' : '',
      ),
    )
    .join('')
  $('header').innerHTML =
    '<div class="row"><button class="mobile" aria-label="Menu" data-op="menu">☰</button><span class="avatar">' +
    esc((s.brand.name || 'R').slice(0, 1).toUpperCase()) +
    '</span><b>' +
    esc(s.brand.name || 'My brand') +
    '</b>' +
    tag(s.live ? 'Live' : 'Demo data', 'demo') +
    '</div><div class="row">' +
    btn(icon('sparkles') + 'Intelligence', 'go', 10, 'link desktop') +
    btn(icon('plus') + 'Create post', 'compose', '', 'primary') +
    '</div>'
  $('h1').textContent = pages[page]
  const actions = [
    next('View reports', 7),
    btn('New campaign', 'plan'),
    btn('New campaign', 'plan', '', 'primary'),
    btn('Add media', 'asset', '', 'primary'),
    s.live ? btn('Sync', 'sync') : btn('Test DM', 'simulate'),
    '',
    btn('Track account', 'track', '', 'primary'),
    btn('Export data', 'export'),
    btn(s.paused ? 'Resume automation' : 'Pause automation', 'pause'),
    s.live ? btn('Sync now', 'sync') : '',
    next('Competitors', 6),
  ]
  $('#actions').innerHTML = actions[page]
  let h = ''
  if (page === 0) h = overview()
  if (page === 1) {
    const rows = s.queue
      .filter(
        (x) =>
          filter === 'All' ||
          x.status === filter ||
          (filter === 'Review' && x.status === 'Verify on platform'),
      )
      .sort((a, b) => a.time - b.time)
    h = card(
      '<div class="tabs">' +
        ['All', 'Draft', 'Scheduled', 'Published', 'Review']
          .map((t) => btn(t, 'filter', t, filter === t ? 'active' : 'link'))
          .join('') +
        '</div>' +
        (rows.map((p) => queueRow(p)).join('') ||
          empty('No posts in this view.')),
    )
  }
  if (page === 2) h = campaigns()
  if (page === 3)
    h = card(
      s.assets
        .map(
          (a) =>
            '<div class="item">' +
            thumb(a) +
            '<div class="grow">' +
            item(
              a.title,
              a.local ? 'Private JPEG' : a.type + ' · ' + a.url,
              btn('Use', 'use', a.id) +
                (s.ai ? btn('Claude caption', 'generate', a.id) : '') +
                btn('Remove', 'forget', a.id, 'link'),
            ) +
            '</div></div>',
        )
        .join('') ||
        empty(
          'Add a hosted image or video to reuse it in posts and campaigns.',
        ),
    )
  if (page === 4)
    h =
      (s.live
        ? card(
            title('Public comments') +
              ((s.comments || [])
                .map((c) =>
                  item(
                    '@' + c.name + ' · ' + date(c.time),
                    c.body + (c.reply ? '\nReply · ' + c.reply : ''),
                    c.reply
                      ? tag('Replied')
                      : c.attempt
                        ? tag('Check delivery')
                        : btn('Public reply', 'commentReply', c.id),
                  ),
                )
                .join('') || empty('No comments on the latest synced posts.')),
          )
        : '') +
      card(
        title('Direct messages') +
          (s.inbox ? '' : '<p>Live inbox polling is disabled.</p>') +
          (s.messages
            .map((m) =>
              item(
                '@' + m.name + ' · ' + date(m.time),
                m.body + (m.reply ? '\nReply · ' + m.reply : ''),
                open(m)
                  ? btn('Reply', 'respond', m.id)
                  : tag(
                      m.reply || m.answered
                        ? 'Replied'
                        : m.attempt
                          ? 'Check delivery'
                          : 'Window closed',
                    ),
              ),
            )
            .join('') || empty('No messages yet.')),
      )
  if (page === 5)
    h = card(
      '<p>DMs mentioning purchases, pricing or booking are captured automatically.</p>' +
        (s.leads
          .map((l) =>
            item(
              '@' + l.name,
              l.body,
              tag(l.stage) + btn('Update', 'lead', l.id),
            ),
          )
          .join('') || empty('No enquiries yet.')),
    )
  if (page === 6) h = rivals()
  if (page === 7) h = postMetrics() + reports()
  if (page === 8)
    h =
      editorial() +
      '<section>' +
      card(
        title('Automatic DM replies') +
          '<p>First matching phrase wins. Live replies apply to new messages under an hour old, once per sender per day.</p>' +
          form(
            'rule',
            field('When a message contains', 'keyword') + area('Reply', 'body'),
            'Enable rule',
          ) +
          s.rules
            .map((r) =>
              item(r.keyword, r.body, btn('Disable', 'disable', r.id)),
            )
            .join(''),
      ) +
      card(
        title('Recent activity') +
          (s.activity
            .slice(0, 20)
            .map((x) => item(x.event, date(x.time)))
            .join('') || empty('Actions will appear here.')),
      ) +
      '</section>'
  if (page === 9)
    h =
      '<section>' +
      card(title('Brand profile') + brand()) +
      card(
        title('Connections', btn('Sign out', 'logout')) +
          item(
            'Instagram',
            s.live
              ? 'Last update ' + date(s.profile?.updated)
              : 'Simulated activity',
            btn('Test connection', 'testInstagram'),
          ) +
          item(
            'Mastodon',
            s.mastodon ? 'Configured' : 'Text publishing · optional',
          ) +
          item(
            'Anthropic Claude',
            s.ai
              ? 'Key configured'
              : 'Run Connect-Claude.ps1 from the studio folder to enable Claude.',
          ) +
          '<p>See studio/README.md for live setup. Keep credentials out of brand fields.</p>',
      ) +
      '</section>'
  if (page === 10) h = intelligence()
  $('#view').innerHTML =
    (s.paused
      ? card(
          'Scheduled publishing and automatic replies paused. ' +
            next('Manage', 8),
        )
      : '') +
    [s.profileError, s.inboxError, s.reportError]
      .filter(Boolean)
      .map(esc)
      .join(' ') +
    h
}
function compose(p = {}) {
  modal(
    'Create post',
    form(
      'post',
      '<div class="pair">' +
        select('Channel', 'channel', ['Instagram', 'Mastodon'], p.channel) +
        select('Format', 'type', ['Photo', 'Reel'], p.type) +
        '</div>' +
        area('Caption', 'caption', p.caption, 2200) +
        (s.assets.length
          ? select(
              'Media library',
              'library',
              [['', 'Use URL'], ...s.assets.map((x) => [x.id, x.title])],
              s.assets.find((a) => a.url === p.url)?.id,
            )
          : '') +
        field(
          'Media URL or local library reference',
          'url',
          p.url,
          'url',
          'placeholder="https://"',
        ) +
        field(
          'Publish at · local time',
          'time',
          local(p.time || Date.now() + 3600000),
          'datetime-local',
          '',
        ) +
        '<small>Local photos use temporary public Cloudflare links during publication. Mastodon publishes text only.</small>',
      'Schedule',
      p.id,
      '<button value="draft">Save draft</button>' +
        (s.paused ? '' : '<button value="now">Publish now</button>'),
    ),
  )
}
function lock(setup, requireCode = false) {
  s = null
  page = 0
  for (const q of ['header', 'nav', '#view', '#actions', 'h1'])
    $(q).textContent = ''
  const label = setup ? 'Create owner password' : 'Sign in'
  d.innerHTML =
    '<h2>Relay</h2><p>' +
    (setup
      ? 'Secure this workspace with a unique password. Use at least 12 characters and save it in your password manager.'
      : 'Enter your owner password.') +
    '</p><p id="problem" role="alert"></p>' +
    form(
      setup ? 'setup' : 'login',
      (requireCode
        ? field(
            'Setup code from studio/Owner-Setup.txt',
            'code',
            '',
            'password',
            'required autocomplete="off"',
          )
        : '') +
        field(
          'Password',
          'password',
          '',
          'password',
          'required minlength="12" maxlength="256" autocomplete="' +
            (setup ? 'new-password' : 'current-password') +
            '"',
        ) +
        (setup
          ? field(
              'Confirm password',
              'confirm',
              '',
              'password',
              'required autocomplete="new-password"',
            )
          : ''),
      label,
    )
  d.oncancel = (e) => e.preventDefault()
  if (!d.open) d.showModal()
  d.querySelector('[name=password]').focus()
}
async function testInstagram(form) {
  const submit = form.querySelector('button.primary')
  const token = form.elements.token.value.trim()
  const version = form.elements.version.value.trim()
  form.elements.token.value = ''
  submit.disabled = true
  submit.textContent = 'Checking Meta…'
  $('#problem').textContent = ''
  try {
    const r = await fetch(root + 'instagram/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, version }),
    })
    const data = await r.json()
    if (!d.open || !form.isConnected) return
    if (r.status === 401) return lock(data.setup)
    if (!r.ok) throw Error(data.error)
    modal(
      'Instagram connection',
      item(
        data.pages + ' Facebook Pages returned',
        data.version + ' · Read-only test',
      ) +
        (data.accounts.length
          ? data.accounts
              .map((a) =>
                item(
                  a.name ? '@' + a.name : 'Profile unavailable',
                  a.page +
                    ' · Instagram ID ' +
                    a.id +
                    '\n' +
                    (a.error ||
                      num(a.followers) +
                        ' followers · ' +
                        a.posts +
                        ' recent posts read'),
                ),
              )
              .join('')
          : '<p>No linked professional account found. Check the Instagram link on your Facebook Page and grant access to that Page.</p>') +
        (data.limited
          ? '<small>Showing up to five linked accounts from the first page of results.</small>'
          : '') +
        item(
          'Permissions',
          data.missing.length
            ? 'Missing or declined · ' + data.missing.join(', ')
            : 'All six requested permissions granted.',
        ) +
        '<p>Publishing, messaging and competitor access were not tested. Your workspace mode is unchanged.</p>' +
        btn('Test again', 'testInstagram'),
    )
  } catch (e) {
    if (d.open && form.isConnected) $('#problem').textContent = e.message
  } finally {
    submit.disabled = false
    submit.textContent = 'Run check'
  }
}
async function session(a) {
  const setup = a.op === 'setup'
  if (setup && a.password !== a.confirm) {
    $('#problem').textContent = 'Passwords do not match.'
    return
  }
  const out = a.op === 'logout'
  try {
    const r = await fetch(root + 'session', {
      method: out ? 'DELETE' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: a.password,
        setup,
        code: a.code?.trim(),
      }),
    })
    if (!r.ok) throw Error((await r.json()).error)
    if (out) return location.reload()
    d.oncancel = null
    d.close()
    d.innerHTML = ''
    await load()
  } catch (e) {
    if (d.open) $('#problem').textContent = e.message
    else notify(e.message)
  }
}
async function archive(op, id) {
  const [handle, index] = id.split(':')
  const offset = Number(index || 0)
  const q = new URLSearchParams(
    op === 'brief' ? { brief: id } : { handle, offset },
  )
  try {
    const r = await fetch(root + 'archive?' + q)
    const rows = await r.json()
    if (r.status === 401) return lock(rows.setup)
    if (!r.ok || !rows) throw Error('Could not load history')
    if (op === 'brief')
      return modal(
        'Claude · ' + date(rows.time),
        item(rows.summary) +
          rows.findings.map((t) => item(t)).join('') +
          rows.ideas
            .map((x) => item(x.title, x.brief + '\n' + x.caption))
            .join(''),
      )
    const count = s.archive.accounts.find((a) => a.name === handle).count
    const values = (m) =>
      num(m.likes) + ' likes · ' + num(m.comments) + ' comments'
    modal(
      '@' + esc(handle) + ' · Post history',
      '<p>First observation and last recorded change. A dash means the metric was unavailable.</p>' +
        rows
          .map((p) =>
            item(
              p.caption.slice(0, 120) || p.format,
              date(p.first.observed) +
                ' · ' +
                values(p.first) +
                (p.latest.observed !== p.first.observed
                  ? '\n' + date(p.latest.observed) + ' · ' + values(p.latest)
                  : ''),
            ),
          )
          .join('') +
        (offset
          ? btn('Previous', 'archive', handle + ':' + (offset - 25))
          : '') +
        (offset + 25 < count
          ? btn('Next', 'archive', handle + ':' + (offset + 25))
          : ''),
    )
  } catch (e) {
    notify(e.message)
  }
}
async function load(data) {
  if (busy) return
  busy = true
  document.body.classList.add('busy')
  const submit = d.open ? d.querySelector('.primary') : null
  if (submit) submit.disabled = true
  try {
    const req = data ? requestFor(data) : null
    const version = '"' + s?.revision + '"'
    const r = await fetch(
      req?.url || root + 'workspace',
      req
        ? {
            method: req.method,
            headers: {
              'Content-Type': 'application/json',
              'If-Match': version,
            },
            body: req.body,
          }
        : { headers: s ? { 'If-None-Match': version } : {} },
    )
    if (r.status === 304) return
    const result = await r.json()
    if (r.status === 412) {
      const fresh = await fetch(root + 'workspace')
      const snapshot = await fresh.json()
      if (fresh.status === 401) return lock(snapshot.setup)
      if (fresh.ok) {
        s = snapshot
        if (!d.open) render()
      }
      throw Error(
        'Another update was saved. Review your changes and submit again.',
      )
    }
    if (r.status === 401) return lock(result.setup)
    if (!r.ok) throw Error(result.error)
    s = result
    if (data) {
      const setup = d.open && data.op === 'brand'
      d.close()
      if (data.op === 'plan') page = 2
      if (data.op === 'post' && page !== 2) {
        page = 1
        filter = data.draft ? 'Draft' : 'All'
      }
      if (data.op === 'simulate') page = 4
      if (setup && page !== 8 && page !== 3) plan()
      if (data.op === 'generate' || data.op === 'editorial') page = 8
      notify(
        {
          plan: 'Drafts ready for review',
          post: data.draft
            ? 'Draft saved'
            : data.immediate
              ? 'Check the planner for delivery status'
              : 'Post scheduled',
          reply: 'Reply sent',
          analyze: 'Brief ready',
          approve: 'Campaign scheduled',
        }[data.op] || 'Updated',
      )
    }
    if (!data && d.open) return
    render()
  } catch (e) {
    if (d.open) $('#problem').textContent = e.message
    else notify(e.message)
  } finally {
    busy = false
    document.body.classList.remove('busy')
    if (submit) submit.disabled = false
  }
}
document.onchange = (e) => {
  if (e.target.id === 'metric') {
    metric = e.target.value
    render()
  }
  if (e.target.name === 'library') {
    const x = s.assets.find((x) => x.id === e.target.value)
    if (x) {
      e.target.form.elements.url.value = x.url
      e.target.form.elements.type.value = x.type
    }
  }
}
document.onclick = (e) => {
  const b = e.target.closest('[data-op]')
  if (!b) return
  const { op, id } = b.dataset
  if (op === 'generate' || op === 'series') return newRun(id)
  if (op === 'commentReply')
    return modal(
      'Public Instagram reply',
      item(s.comments.find((c) => c.id === id).body) +
        form(op, area('Public reply', 'body'), 'Publish reply', id),
    )
  if (op === 'inspect') {
    const j = s.runs.find((x) => x.id === id)
    const p = s.queue.find((x) => x.id === id)
    return modal(
      esc(j.title),
      item(j.stage, j.error || j.feedback || j.goal) +
        (j.outcome
          ? item(
              'After ' + j.outcome.ageHours + ' hours',
              num(j.outcome.reach) +
                ' reached · ' +
                num(j.outcome.saved) +
                ' saves · ' +
                num(j.outcome.shares) +
                ' shares',
            )
          : '') +
        (j.strategy
          ? item(j.strategy.angle, j.strategy.reason + ' · ' + j.strategy.kpi)
          : '') +
        (j.caption ? item('Generated caption', j.caption) : '') +
        j.trace.map((t) => item(t.step, date(t.at))).join('') +
        (p?.status === 'Draft' ? btn('Review draft', 'compose', id) : ''),
    )
  }
  if (
    op === 'stopEditorial' &&
    !confirm(
      'Cancel pending caption runs and move automatically scheduled posts back to drafts?',
    )
  )
    return
  if (op === 'testInstagram')
    return modal(
      'Test Instagram connection',
      '<p>Use a Facebook user token for Relay Marketing. Relay sends it to Meta for this check only. No posts or messages will be sent.</p>' +
        form(
          'checkInstagram',
          field('Graph API version', 'version', 'v24.0', 'text', 'required') +
            field(
              'Facebook user access token',
              'token',
              '',
              'password',
              'required autocomplete="off" spellcheck="false" maxlength="8192"',
            ),
          'Run check',
        ),
    )
  if (op === 'archive' || op === 'brief') return archive(op, id)
  if (op === 'logout') return session({ op })
  if (op === 'go') {
    page = +id
    filter = 'All'
    render()
    scrollTo(0, 0)
    $('aside').classList.remove('show')
    return
  }
  if (op === 'menu') return $('aside').classList.toggle('show')
  if (op === 'close') return d.close()
  if (op === 'filter') {
    filter = id
    render()
    return
  }
  if (op === 'plan') return plan()
  if (op === 'compose') return compose(s.queue.find((x) => x.id === id))
  if (op === 'use') {
    const x = s.assets.find((a) => a.id === id)
    return compose({ type: x.type, url: x.url })
  }
  if (op === 'idea')
    return compose({
      type: id === 'VIDEO' ? 'Reel' : 'Photo',
      caption:
        'Behind the scenes at ' +
        s.brand.name +
        '. What would you like us to show next?',
    })
  if (op === 'inspire') return compose({ caption: s.brief.ideas[+id].caption })
  if (op === 'view')
    return modal('Post details', item(s.queue.find((x) => x.id === id).caption))
  if (op === 'track')
    return modal(
      'Track competitor',
      form(op, field('Professional Instagram handle', 'name'), 'Track account'),
    )
  if (op === 'asset')
    return modal(
      'Add media',
      form(
        op,
        field('Title', 'title') +
          select('Format', 'type', ['Photo', 'Reel']) +
          field('Hosted media URL', 'url', '', 'url'),
        'Add to library',
      ),
    )
  if (op === 'simulate')
    return modal(
      'Test an incoming DM',
      form(op, field('Message', 'body'), 'Simulate'),
    )
  if (op === 'respond') {
    const m = s.messages.find((x) => x.id === id)
    return modal(
      'Reply to @' + esc(m.name),
      item(m.body) + form('reply', area('Reply', 'body'), 'Send reply', id),
    )
  }
  if (op === 'lead') {
    const l = s.leads.find((x) => x.id === id)
    return modal(
      '@' + esc(l.name),
      form(
        'stage',
        select('Stage', 'stage', ['New', 'Qualified', 'Won', 'Lost'], l.stage) +
          field(
            'Deal value',
            'value',
            l.value || 0,
            'number',
            'min="0" step="0.01"',
          ) +
          select(
            'Campaign',
            'campaign',
            [['', 'Unassigned'], ...s.campaigns.map((c) => [c.id, c.offer])],
            l.campaign,
          ) +
          field('Notes', 'notes', l.notes, 'text', ''),
        'Save',
        id,
      ),
    )
  }
  if (op === 'export') {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            {
              history: s.history,
              accounts: [s.profile, ...s.rivals],
              brief: s.brief,
              archive: s.archive,
            },
            null,
            2,
          ),
        ],
        { type: 'application/json' },
      ),
    )
    a.download = 'relay-report.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    return
  }
  if (
    op === 'weekly' &&
    !s.weekly &&
    !confirm(
      'Send brand and tracked post data to Claude every seven days? Each report uses billable API tokens.',
    )
  )
    return
  if (
    ['cancel', 'remove', 'forget'].includes(op) &&
    !confirm('Remove this item?')
  )
    return
  if (
    s.live &&
    (op === 'approve' || (op === 'pause' && s.paused)) &&
    !confirm(
      'Enable live publishing? Overdue scheduled posts can publish immediately.',
    )
  )
    return
  load({ op, id, name: id, enabled: !s.weekly, value: s.paused ? 'no' : 'yes' })
}
document.onsubmit = (e) => {
  e.preventDefault()
  if (e.target.dataset.form === 'checkInstagram') return testInstagram(e.target)
  const data = new FormData(e.target)
  const a = {
    ...Object.fromEntries(data),
    op: e.target.dataset.form,
    draft: e.submitter?.value === 'draft',
    immediate: e.submitter?.value === 'now',
    assets: data.getAll('assets'),
  }
  if (['setup', 'login'].includes(a.op)) return session(a)
  if (a.time) a.time = new Date(a.time).toISOString()
  if (
    a.op === 'editorial' &&
    a.mode === 'publish' &&
    !confirm(
      'Automatically publish the selected assets and approved Claude captions when automation is running?',
    )
  )
    return
  if (
    s.live &&
    ((a.op === 'post' && !a.draft) ||
      ['reply', 'rule', 'commentReply'].includes(a.op)) &&
    !confirm(
      a.immediate
        ? 'Publish this post on ' + a.channel + ' now?'
        : 'Confirm live ' + (a.channel || 'Instagram') + ' action?',
    )
  )
    return
  load(a)
}
async function boot() {
  const status = await (await fetch(root + 'session')).json()
  if (!status.authenticated) return lock(status.setup, status.requireCode)
  await load()
}
boot().catch(() => notify('Unable to connect. Reload to try again.'))
setInterval(() => {
  if (
    !d.open &&
    !document.hidden &&
    [0, 1, 4, 8].includes(page) &&
    !document.activeElement.closest('form')
  )
    load()
}, 20000)
