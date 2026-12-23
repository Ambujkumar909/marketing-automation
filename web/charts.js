// Hand-built SVG charts. One y-axis, hairline grid, 2px lines, crosshair + shared tooltip,
// keyboard-accessible readout, and a table view for every chart.
import { h, svg, tip, fmt } from './ui.js'
import { sparkLevels } from './spark.js'

// whole: counts only get whole gridlines, so the axis never reads 0, 1, 1, 1
const ticks = (max, whole) => {
  if (!(max > 0)) return [0, 1]
  const raw = max / 4
  const p = 10 ** Math.floor(Math.log10(raw))
  const nice = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw)
  const step = whole ? Math.max(1, Math.ceil(nice)) : nice
  const out = []
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(+v.toFixed(10))
  if (out.at(-1) < max) out.push(out.at(-1) + step)
  return out
}
const shortDay = (s) => fmt.date(s + 'T12:00:00Z', { day: 'numeric', month: 'short', timeZone: 'UTC' })

function observe(box, draw) {
  let w = 0
  let hgt = 0
  const ro = new ResizeObserver(([e]) => {
    const nw = Math.round(e.contentRect.width)
    const nh = Math.round(e.contentRect.height)
    // height only matters to a chart that fills its card; the others set their own from the width draw
    if (nw && (nw !== w || (box.classList.contains('fill') && nh !== hgt))) {
      w = nw
      hgt = nh
      draw(w, nh)
    }
  })
  ro.observe(box)
}

// Real daily series as columns of dots. Decoration for the number beside it, so hidden from readers.
export function sparkDots(values, hue, how) {
  const levels = sparkLevels(values, matchMedia('(max-width: 599px)').matches ? 12 : 24, how)
  if (!levels) return null
  const width = levels.length * 5
  const root = svg('svg', { class: 'spark sp-' + hue, viewBox: `0 0 ${width} 40`, width, height: 40, 'aria-hidden': 'true', focusable: 'false' })
  levels.forEach((filled, c) => {
    // a level series (audience) keeps full strength for its top dot only
    for (let r = 0; r < (filled == null ? 1 : 8); r++) root.append(svg('circle', { class: r >= (filled ?? 0) ? 'off' : how === 'last' && r < filled - 1 ? 'on under' : 'on', cx: c * 5 + 2.5, cy: 37.5 - r * 5, r: 1.6 }))
  })
  return root
}
let gradients = 0

// series: [{ name, values: number[], cls: 's1'|'s2'|'s3', area? }]
// fill: the plot grows with its card. heads: tooltip title per point. daily: {labels, series} for the table
// when the plotted points are sums of several days.
export function lineChart({ labels, series, format = fmt.compact, height = matchMedia('(max-width: 719px)').matches ? 200 : 240, label = 'Chart', onPick, fill, heads, daily }) {
  // A flat line at zero says nothing; say so in words instead.
  if (!series.some((s) => s.values.some((v) => v))) return h('div', { class: 'chart-none' }, h('span', { class: 'small muted' }, 'Nothing recorded in this period yet.'))
  const box = h('div', { class: fill ? 'chart fill' : 'chart', role: 'img', 'aria-label': label })
  if (fill) box.style.minHeight = height + 'px'
  const gradient = 'area' + ++gradients
  const legend =
    series.length > 1 &&
    h('div', { class: 'legend', 'aria-hidden': 'true' }, series.map((s) => h('span', null, h('i', { class: 'k' + s.cls.slice(1) }), s.name)))
  observe(box, (W, boxHeight) => {
    const H = fill ? Math.max(height, boxHeight) : height
    const pad = { l: 44, r: 12, t: 10, b: 24 }
    const iw = W - pad.l - pad.r
    const ih = H - pad.t - pad.b
    const all = series.flatMap((s) => s.values).filter((v) => v != null)
    const T = ticks(Math.max(0, ...all), all.every((v) => Number.isInteger(Number(v))))
    const max = T.at(-1) || 1
    const n = labels.length
    const x = (i) => pad.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw)
    const y = (v) => pad.t + ih - (v / max) * ih
    const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, height: H, 'aria-hidden': 'true' })
    root.append(svg('defs', null, svg('linearGradient', { id: gradient, x1: 0, x2: 0, y1: 0, y2: 1 }, svg('stop', { offset: 0, 'stop-opacity': 0.22 }), svg('stop', { offset: 1, 'stop-opacity': 0 }))))
    for (const t of T) {
      root.append(svg('line', { class: t === 0 ? 'base' : 'gl', x1: pad.l, x2: W - pad.r, y1: Math.round(y(t)) + 0.5, y2: Math.round(y(t)) + 0.5 }))
      root.append(svg('text', { x: pad.l - 8, y: y(t) + 4, 'text-anchor': 'end' }, format(t)))
    }
    const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 72))))
    labels.forEach((l, i) => {
      if (i % every === 0 || i === n - 1) {
        if (i === n - 1 && i % every !== 0 && x(i) - x(i - (i % every)) < 56) return
        root.append(svg('text', { x: x(i), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle' }, shortDay(l)))
      }
    })
    for (const s of series) {
      let d = ''
      let pen = false
      s.values.forEach((v, i) => {
        if (v == null) return (pen = false)
        d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
        pen = true
      })
      if (s.area && d) {
        const first = s.values.findIndex((v) => v != null)
        const last = s.values.findLastIndex((v) => v != null)
        root.append(svg('path', { class: 'ar', fill: `url(#${gradient})`, d: `${d}L${x(last)},${y(0)}L${x(first)},${y(0)}Z` }))
      }
      root.append(svg('path', { class: 'ln ' + s.cls, d }))
      // Direct label at the line end when few series.
      const li = s.values.findLastIndex((v) => v != null)
      if (series.length > 1 && series.length <= 3 && li >= 0 && W > 420) {
        root.append(svg('circle', { class: 'dot ' + s.cls, cx: x(li), cy: y(s.values[li]), r: 3.5 }))
      }
    }
    const xh = svg('line', { class: 'xh', y1: pad.t, y2: pad.t + ih, visibility: 'hidden' })
    const dots = series.map((s) => svg('circle', { class: 'dot ' + s.cls, r: 4.5, visibility: 'hidden' }))
    root.append(xh, ...dots)
    const hit = svg('rect', { x: pad.l, y: 0, width: iw, height: H, fill: 'transparent' })
    root.append(hit)
    let cur = -1
    const show = (i, cx, cy) => {
      cur = i
      xh.setAttribute('x1', x(i))
      xh.setAttribute('x2', x(i))
      xh.setAttribute('visibility', 'visible')
      series.forEach((s, k) => {
        const v = s.values[i]
        dots[k].setAttribute('visibility', v == null ? 'hidden' : 'visible')
        if (v != null) (dots[k].setAttribute('cx', x(i)), dots[k].setAttribute('cy', y(v)))
      })
      tip(
        h(
          'div',
          null,
          h('div', { class: 'th' }, heads?.[i] ?? fmt.date(labels[i] + 'T12:00:00Z', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })),
          series.map((s) => h('div', { class: 'tr' }, h('span', null, h('i', { class: 'k' + s.cls.slice(1) }), s.name), h('b', null, s.values[i] == null ? '—' : format(s.values[i])))),
        ),
        cx,
        cy,
      )
    }
    const hide = () => {
      cur = -1
      xh.setAttribute('visibility', 'hidden')
      dots.forEach((d) => d.setAttribute('visibility', 'hidden'))
      tip(null)
    }
    const idx = (e) => {
      const r = root.getBoundingClientRect()
      const px = ((e.clientX - r.left) / r.width) * W
      return Math.max(0, Math.min(n - 1, Math.round(((px - pad.l) / iw) * (n - 1))))
    }
    hit.addEventListener('pointermove', (e) => show(idx(e), e.clientX, e.clientY))
    hit.addEventListener('pointerleave', hide)
    if (onPick) hit.addEventListener('click', (e) => onPick(labels[idx(e)]))
    box.onkeydown = (e) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      const i = e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : Math.max(0, Math.min(n - 1, (cur < 0 ? n - 1 : cur) + (e.key === 'ArrowLeft' ? -1 : 1)))
      const r = root.getBoundingClientRect()
      show(i, r.left + (x(i) / W) * r.width, r.top + 20)
    }
    box.onblur = hide
    box.replaceChildren(root)
  })
  box.tabIndex = 0
  const tableView = h(
    'details',
    { class: 'tiny muted' },
    h('summary', null, 'Show as table'),
    h(
      'div',
      { class: 'tbl-wrap' },
      h(
        'table',
        { class: 'tbl' },
        h('thead', null, h('tr', null, h('th', null, 'Day'), series.map((s) => h('th', { class: 'r' }, s.name)))),
        h('tbody', null, (daily?.labels ?? labels).map((l, i) => h('tr', null, h('td', null, shortDay(l)), (daily?.series ?? series).map((s) => h('td', { class: 'r' }, s.values[i] == null ? '—' : format(s.values[i])))))),
      ),
    ),
  )
  return h('div', { class: 'stack tight linechart' }, legend, box, tableView)
}

// Daily columns (one series). Rounded data end, 2px gap between bars.
export function columnChart({ labels, values, format = fmt.n, height = 160, label = 'Chart', name = 'Value' }) {
  const box = h('div', { class: 'chart', role: 'img', 'aria-label': label })
  observe(box, (W) => {
    const pad = { l: 36, r: 8, t: 8, b: 22 }
    const iw = W - pad.l - pad.r
    const ih = height - pad.t - pad.b
    const T = ticks(Math.max(0, ...values.map((v) => v || 0)), values.every((v) => Number.isInteger(Number(v || 0))))
    const max = T.at(-1) || 1
    const n = values.length
    const slot = iw / n
    const bw = Math.max(1, slot - 2)
    const y = (v) => pad.t + ih - (v / max) * ih
    const root = svg('svg', { viewBox: `0 0 ${W} ${height}`, height, 'aria-hidden': 'true' })
    for (const t of T) {
      root.append(svg('line', { class: t === 0 ? 'base' : 'gl', x1: pad.l, x2: W - pad.r, y1: Math.round(y(t)) + 0.5, y2: Math.round(y(t)) + 0.5 }))
      root.append(svg('text', { x: pad.l - 8, y: y(t) + 4, 'text-anchor': 'end' }, format(t)))
    }
    const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 72))))
    values.forEach((v, i) => {
      const x0 = pad.l + i * slot + 1
      if (v > 0) {
        const top = y(v)
        const r = Math.min(4, bw / 2, (pad.t + ih - top) / 1)
        const bottom = pad.t + ih
        const d = `M${x0},${bottom}V${top + r}q0,-${r} ${r},-${r}h${bw - 2 * r}q${r},0 ${r},${r}V${bottom}Z`
        const bar = svg('path', { class: 'barm', d })
        root.append(bar)
      }
      const hit = svg('rect', { x: pad.l + i * slot, y: pad.t, width: slot, height: ih, fill: 'transparent' })
      hit.addEventListener('pointermove', (e) =>
        tip(h('div', null, h('div', { class: 'th' }, shortDay(labels[i])), h('div', { class: 'tr' }, h('span', null, name), h('b', null, format(v || 0)))), e.clientX, e.clientY),
      )
      hit.addEventListener('pointerleave', () => tip(null))
      root.append(hit)
      if (i % every === 0) root.append(svg('text', { x: x0 + bw / 2, y: height - 6, 'text-anchor': 'middle' }, shortDay(labels[i])))
    })
    box.replaceChildren(root)
  })
  return box
}

// Ranked horizontal bars as an HTML table: labels stay text, bars are CSSOM widths.
export function rankBars(rows, { label = 'Name', value = 'Value', format = fmt.compact, onRow } = {}) {
  const max = Math.max(1, ...rows.map((r) => Number(r.value) || 0))
  return h(
    'div',
    { class: 'tbl-wrap' },
    h(
      'table',
      { class: 'tbl' },
      h('thead', null, h('tr', null, h('th', null, label), h('th', { class: 'r' }, value))),
      h(
        'tbody',
        null,
        rows.map((r) => {
          const bar = h('i')
          bar.style.width = Math.max(2, ((Number(r.value) || 0) / max) * 120) + 'px'
          return h(
            'tr',
            { class: onRow ? 'click' : null, onclick: onRow ? () => onRow(r) : null, tabindex: onRow ? 0 : null },
            h('td', { class: 'clip' }, r.label),
            h('td', { class: 'r num' }, h('div', { class: 'bar-cell' }, bar, h('span', { class: 'strong' }, format(r.value)))),
          )
        }),
      ),
    ),
  )
}

// Weekday × 3-hour window grid, sequential single-hue, with picked slots outlined.
export function heatGrid(cells, { picks = [], valueLabel = 'Typical performance' } = {}) {
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const order = [1, 2, 3, 4, 5, 6, 0]
  const by = new Map(cells.map((c) => [c.dow + ':' + c.hour, c]))
  const scores = cells.map((c) => c.score).filter((s) => s != null).sort((a, b) => a - b)
  const q = (p) => scores[Math.min(scores.length - 1, Math.floor(p * scores.length))]
  const cuts = scores.length ? [q(0.2), q(0.4), q(0.6), q(0.8), q(0.95)] : []
  const level = (s) => (s == null ? 0 : 1 + cuts.filter((c) => s > c).length)
  const pickSet = new Set(picks.map((p) => p.dow + ':' + p.hour))
  const grid = h('div', { class: 'heat', role: 'grid', 'aria-label': valueLabel + ' by weekday and time window' })
  grid.append(h('span'), ...[0, 3, 6, 9, 12, 15, 18, 21].map((hr) => h('span', { class: 'hd' }, String(hr).padStart(2, '0'))))
  for (const d of order) {
    grid.append(h('span', { class: 'rl' }, DAYS[d]))
    for (const hr of [0, 3, 6, 9, 12, 15, 18, 21]) {
      const c = by.get(d + ':' + hr)
      const text = `${DAYS[d]} ${String(hr).padStart(2, '0')}:00–${String(hr + 3).padStart(2, '0')}:00 · ${c ? `${c.score}× account median · ${c.n} post${c.n === 1 ? '' : 's'}` : 'no posts measured'}${pickSet.has(d + ':' + hr) ? ' · recommended' : ''}`
      const cell = h('span', { class: 'c' + (pickSet.has(d + ':' + hr) ? ' pick' : ''), role: 'gridcell', tabindex: 0, 'aria-label': text, dataset: { l: String(level(c?.score)) } })
      cell.addEventListener('pointermove', (e) => tip(h('div', null, text), e.clientX, e.clientY))
      cell.addEventListener('pointerleave', () => tip(null))
      cell.addEventListener('focus', () => {
        const r = cell.getBoundingClientRect()
        tip(h('div', null, text), r.left, r.top)
      })
      cell.addEventListener('blur', () => tip(null))
      grid.append(cell)
    }
  }
  return h(
    'div',
    { class: 'stack tight' },
    grid,
    h('div', { class: 'row wrap' }, h('div', { class: 'scale' }, 'Lower', h('i'), h('i'), h('i'), h('i'), h('i'), h('i'), 'Higher'), picks.length ? h('span', { class: 'scale' }, h('i', { class: 'outline-key' }), 'Outlined: recommended slot') : null),
  )
}
