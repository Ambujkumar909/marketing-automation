// Use earlier posts from the same account and format. Hidden metrics are not zeros.
const day = 86400000
export function benchmark(rows, asOf) {
  const byFormat = Map.groupBy(rows, (p) => p.format)
  const valid = (p) => Number.isFinite(p.likes) && Number.isFinite(p.comments)
  const interactions = (p) => p.likes + p.comments
  const results = []
  for (const group of byFormat.values()) {
    const complete = group
      .filter(valid)
      .sort((a, b) => b.published - a.published)
    for (const post of complete) {
      if (post.published > asOf || post.published < asOf - 14 * day) continue
      const prior = complete
        .filter(
          (p) =>
            p.published < post.published &&
            p.published >= post.published - 90 * day,
        )
        .slice(0, 12)
      if (prior.length < 3) continue
      const values = prior.map(interactions).sort((a, b) => a - b)
      const i = Math.floor(values.length / 2)
      const median =
        values.length % 2 ? values[i] : (values[i - 1] + values[i]) / 2
      if (median <= 0) continue
      const count = interactions(post)
      results.push({
        format: post.format,
        caption: post.caption.slice(0, 180),
        url: post.url,
        published: post.published,
        observed: post.observed,
        count,
        median,
        sample: values.length,
        multiple: count / median,
      })
    }
  }
  return results.sort((a, b) => b.multiple - a.multiple).slice(0, 3)
}
