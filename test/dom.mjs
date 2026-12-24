// A very small stand-in for a browser page, so the no-build web modules can run in node:test: elements,
// events, simple selectors and forms. It has no layout; how a page looks is checked in a real browser.
export class Node {
  parentNode = null
  childNodes = []
  get isConnected() {
    let n = this
    while (n.parentNode) n = n.parentNode
    return n === globalThis.document?.documentElement
  }
  get textContent() {
    return this.childNodes.map((c) => c.textContent).join('')
  }
  set textContent(t) {
    this.replaceChildren(t)
  }
  append(...kids) {
    for (const k of kids.flat()) {
      const n = k instanceof Node ? k : new Text(String(k))
      for (const c of n.fragment ? [...n.childNodes] : [n]) (c.remove(), (c.parentNode = this), this.childNodes.push(c))
    }
  }
  appendChild(n) {
    this.append(n)
    return n
  }
  prepend(k) {
    const was = this.childNodes
    this.childNodes = []
    this.append(k)
    this.childNodes.push(...was)
  }
  replaceChildren(...kids) {
    for (const c of this.childNodes) c.parentNode = null
    this.childNodes = []
    this.append(...kids)
  }
  remove() {
    if (this.parentNode) this.parentNode.childNodes = this.parentNode.childNodes.filter((c) => c !== this)
    this.parentNode = null
  }
  replaceWith(n) {
    const p = this.parentNode
    n.remove()
    p.childNodes[p.childNodes.indexOf(this)] = n
    n.parentNode = p
    this.parentNode = null
  }
}
class Text extends Node {
  constructor(t) {
    super()
    this.t = t
  }
  get textContent() {
    return this.t
  }
}
const simple = (el, sel) => {
  for (const [, tag, cls, attr, , val] of sel.matchAll(/^([a-z]+)|\.([\w-]+)|\[([\w-]+)(="([^"]*)")?\]/g)) {
    if (tag && el.tagName !== tag.toUpperCase()) return false
    if (cls && !el.className.split(/\s+/).includes(cls)) return false
    if (attr && (el.getAttribute(attr) == null || (val !== undefined && el.getAttribute(attr) !== val))) return false
  }
  return true
}
const matches = (el, sel, scope) =>
  sel.split(',').some((one) => {
    const parts = one.trim().split(/\s+/)
    if (parts[0] === ':scope') return el.parentNode === scope && simple(el, parts.at(-1))
    if (!simple(el, parts.pop())) return false
    for (let p = el.parentNode; parts.length && p instanceof Element; p = p.parentNode) if (simple(p, parts.at(-1))) parts.pop()
    return !parts.length
  })
export class Element extends Node {
  attrs = new Map()
  on = new Map()
  style = { setProperty() {}, removeProperty() {} }
  dataset = new Proxy({}, { set: (_, k, v) => (this.setAttribute('data-' + k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()), v), true), get: (_, k) => this.getAttribute('data-' + k) ?? undefined })
  className = ''
  offsetWidth = 100
  offsetParent = {}
  constructor(tag) {
    super()
    this.tagName = tag.toUpperCase()
    if (/^(input|textarea|select|option|button)$/.test(tag)) this.value = ''
    if (tag === 'input') this.checked = false
  }
  classList = { add: (c) => (this.className += ' ' + c), remove: (c) => (this.className = this.className.split(' ').filter((x) => x !== c).join(' ')), contains: (c) => this.className.split(' ').includes(c), toggle() {} }
  setAttribute(k, v) {
    this.attrs.set(k, String(v))
    if (['id', 'name', 'type', 'href', 'hidden', 'required', 'multiple'].includes(k)) this[k] = v === '' ? true : v
  }
  getAttribute(k) {
    return this.attrs.get(k) ?? null
  }
  removeAttribute(k) {
    this.attrs.delete(k)
  }
  get children() {
    return this.childNodes.filter((c) => c instanceof Element)
  }
  *walk() {
    for (const c of this.children) (yield c, yield* c.walk())
  }
  querySelectorAll(sel) {
    return [...this.walk()].filter((e) => matches(e, sel, this))
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null
  }
  addEventListener(t, f) {
    this.on.set(t, [...(this.on.get(t) || []), f])
  }
  removeEventListener(t, f) {
    this.on.set(t, (this.on.get(t) || []).filter((x) => x !== f))
  }
  async fire(type, more = {}) {
    const e = { type, target: this, currentTarget: this, preventDefault() {}, ...more }
    const runs = (this.on.get(type) || []).map((f) => f(e))
    if (this['on' + type]) runs.push(this['on' + type](e))
    await Promise.all(runs)
  }
  click() {
    if (this.disabled) return
    return this.fire('click')
  }
  focus() {}
  close(v) {
    if (v !== undefined) this.returnValue = v
    this.fire('close')
  }
  showModal() {}
  get elements() {
    return Object.fromEntries(this.querySelectorAll('input, textarea, select').map((e) => [e.name, e]))
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 100, height: 100 }
  }
}
export function page() {
  const doc = new Element('#document')
  doc.documentElement = new Element('html')
  doc.body = new Element('body')
  doc.documentElement.append(doc.body)
  doc.createElement = (t) => new Element(t)
  doc.createElementNS = (_, t) => Object.defineProperty(new Element(t), 'className', { writable: true, value: '' })
  doc.createTextNode = (t) => new Text(t)
  doc.createDocumentFragment = () => Object.assign(new Element('#fragment'), { fragment: true })
  doc.querySelector = (s) => doc.documentElement.querySelector(s)
  doc.querySelectorAll = (s) => doc.documentElement.querySelectorAll(s)
  const g = {
    Node, document: doc, window: { innerWidth: 1440 }, location: { pathname: '/intel' }, localStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }), requestAnimationFrame: (f) => setTimeout(f, 0), CSS: { escape: String },
    FormData: class { constructor(f) { this.f = f } *[Symbol.iterator]() { for (const e of this.f.querySelectorAll('input, textarea, select')) if (e.name && !e.disabled && e.type !== 'file' && (e.type !== 'checkbox' || e.checked)) yield [e.name, String(e.value)] } },
  }
  for (const [k, value] of Object.entries(g)) Object.defineProperty(globalThis, k, { value, writable: true, configurable: true })
  return doc
}
