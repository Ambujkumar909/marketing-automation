import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const domains = {
  publishing: /publish|scheduledpost|calendar/i,
  inbox: /conversation|directmessage|inbox|commentreply/i,
  analysis: /analytics|engagement|competitor|insights/i,
  creation: /caption|carousel|transcri(?:be|pt)|repurpos/i,
  automation: /workflow|automation|cronjob|daemon/i,
  campaigns: /campaign|attribution|utm_source/i,
}
const result = {}
for (const name of [
  'marketmenow',
  'postiz-app',
  'postmill-app',
  'social-competitor-report',
  'viral-analyzer',
]) {
  const cwd = join(root, name)
  const git = (...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    })
  const paths = git('ls-files', '-z').split('\0').filter(Boolean)
  const counts = Object.fromEntries(Object.keys(domains).map((key) => [key, 0]))
  let tests = 0,
    scanned = 0
  for (const path of paths) {
    if (
      !/\.(?:[cm]?[jt]sx?|py|prisma|sql|go|rs|vue|svelte)$/i.test(path) ||
      /(^|\/)(node_modules|vendor|dist|generated|build)\//.test(path) ||
      path.endsWith('.min.js')
    )
      continue
    const source = readFileSync(join(cwd, path), 'utf8')
    scanned++
    if (/(^|[./_-])(tests?|spec|__tests__)([./_-]|$)/i.test(path)) tests++
    for (const [key, re] of Object.entries(domains))
      if (re.test(source)) counts[key]++
  }
  result[name] = {
    revision: git('rev-parse', 'HEAD').trim(),
    tracked: paths.length,
    scanned,
    tests,
    matchingFiles: counts,
  }
}
writeFileSync(
  new URL('inventory.json', import.meta.url),
  JSON.stringify(result, null, 2) + '\n',
)
console.table(
  Object.fromEntries(
    Object.entries(result).map(([name, { tracked, scanned, tests }]) => [
      name,
      { tracked, scanned, tests },
    ]),
  ),
)
