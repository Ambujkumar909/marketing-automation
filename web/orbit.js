// Pure maths for the category view: rotation, perspective projection, where each post settles,
// and the "churn" path it takes from the centre to its theme. No DOM, so it is unit-tested in Node.

export function rotate([x, y, z], ay, ax) {
  const cy = Math.cos(ay)
  const sy = Math.sin(ay)
  const x1 = x * cy + z * sy
  const z1 = -x * sy + z * cy
  const cx = Math.cos(ax)
  const sx = Math.sin(ax)
  return [x1, y * cx - z1 * sx, y * sx + z1 * cx]
}

// Perspective: the camera sits `dist` units in front of the sphere. k shrinks far points.
export function project([x, y, z], { w, h, radius, dist = 3.2 }) {
  const k = dist / (dist - z)
  return { x: w / 2 + x * radius * k, y: h / 2 - y * radius * k, depth: z, k }
}

// A stable small number from an id, so a post always sits at the same spot near its theme.
export function hash01(id, salt = 0) {
  let h = 2166136261 ^ salt
  for (const c of String(id)) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return ((h >>> 0) % 100000) / 100000
}

/**
 * Where each post settles: around its theme's anchor (pulled slightly inward so clusters stay inside
 * the sphere), or in a small cloud at the centre when it has no theme yet. delay staggers the churn.
 */
export function layout(posts, themes, { spread = 0.16, unsorted = 0.22 } = {}) {
  const anchors = new Map(themes.map((t) => [t.id, t.anchor]))
  return posts.map((p, i) => {
    const a = anchors.get(p.category_id)
    const j = [hash01(p.id, 1) - 0.5, hash01(p.id, 2) - 0.5, hash01(p.id, 3) - 0.5].map((x) => x * 2)
    const target = a ? a.map((v, d) => v * 0.82 + j[d] * spread) : j.map((v) => v * unsorted)
    return { id: p.id, target, sorted: Boolean(a), delay: Math.min(0.5, (i / Math.max(1, posts.length)) * 0.5) }
  })
}

export const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.pow(1 - t, 3))

// From the centre to the target along a swirl: the point turns around the vertical axis as it travels.
export function churn(target, t, turns = 1.25) {
  const e = ease(t)
  const [x, y, z] = target.map((v) => v * e)
  const a = (1 - e) * turns * 2 * Math.PI
  return [x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a)]
}

// The post nearest a pointer, within `max` pixels.
export function nearest(points, x, y, max = 10) {
  let best = null
  let d2 = max * max
  for (const p of points) {
    const d = (p.x - x) ** 2 + (p.y - y) ** 2
    if (d <= d2) {
      d2 = d
      best = p
    }
  }
  return best
}
