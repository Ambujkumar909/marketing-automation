import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const { chromium } = createRequire(join(tmpdir(), 'relay-browser', 'test.js'))(
  'playwright-core',
)
process.env.MODE = 'demo'
process.env.DB_FILE = ':memory:'
process.env.PORT = '4178'
delete process.env.ANTHROPIC_API_KEY
const { handler } = await import('./server.mjs')
const server = createServer(handler).listen(4178, '127.0.0.1')
let browser
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true })
  const p = await browser.newPage({ viewport: { width: 1366, height: 900 } })
  p.setDefaultTimeout(4000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text())
  })
  await p.goto('http://127.0.0.1:4178/')
  await p.locator('[name=password]').fill('test-only-not-a-secret')
  await p.locator('[name=confirm]').fill('test-only-not-a-secret')
  await p.getByText('Create owner password', { exact: true }).click()
  await p.locator('.stats').waitFor()
  const shot = async (name) =>
    p.screenshot({ path: join(tmpdir(), name + '.png') })
  await shot('relay-desktop')
  const click = (t) =>
    p.getByRole('button', { name: t, exact: true }).first().click()
  const field = (n, v) => p.locator('dialog [name="' + n + '"]').fill(v)
  await click('Competitors')
  await click('Post history')
  await p.getByText(/First observation and last recorded change/).waitFor()
  await click('Close')
  await click('Brand settings')
  const originalFetch = globalThis.fetch
  const requests = []
  const fake = 'mock-only-credential-for-browser-test'
  globalThis.fetch = async (url, options) => {
    requests.push({
      url,
      method: options.method,
      authorized: options.headers.Authorization === 'Bearer ' + fake,
    })
    if (options.headers.Authorization !== 'Bearer ' + fake)
      return Response.json({ error: { code: 190 } }, { status: 400 })
    if (url.includes('me/accounts'))
      return Response.json({
        data: [
          { name: 'Test page', instagram_business_account: { id: '345' } },
        ],
      })
    if (url.includes('me/permissions'))
      return Response.json({
        data: [{ permission: 'instagram_basic', status: 'granted' }],
      })
    return Response.json({
      username: 'checkonly',
      followers_count: 140,
      media: { data: [] },
    })
  }
  await click('Test connection')
  await field('token', 'invalid-test-credential-1234')
  await click('Run check')
  await p.getByText(/Meta rejected this token/).waitFor()
  assert.equal(await p.locator('dialog [name=token]').inputValue(), '')
  await field('token', fake)
  await click('Run check')
  await p.getByText('@checkonly', { exact: true }).waitFor()
  await p.getByText(/Missing or declined/).waitFor()
  assert.equal(requests.filter((x) => x.authorized).length, 3)
  assert.ok(requests.every((x) => x.method === 'GET' && !x.url.includes(fake)))
  assert.ok(!(await p.locator('dialog').innerText()).includes(fake))
  globalThis.fetch = originalFetch
  await click('Close')
  await click('Sign out')
  await p.locator('[name=password]').fill('test-only-not-a-secret')
  await click('Sign in')
  await click('Campaigns')
  await click('New campaign')
  await field('audience', 'coffee lovers')
  await field('voice', 'casual')
  await field('cta', 'Join us')
  await click('Save brand')
  await field('offer', 'Tea')
  await click('Generate drafts')
  await click('Schedule 5 drafts')
  await p.getByText('Return scheduled to drafts').waitFor()
  await click('Planner')
  await click('Edit')
  await field('caption', 'Updated')
  await click('Save draft')
  await p.getByText('Updated', { exact: true }).waitFor()
  await click('Media library')
  await click('Add media')
  await field('title', 'Sample image')
  await field('url', 'https://example.org/sample.jpg')
  await click('Add to library')
  await click('Use')
  assert.equal(
    await p.locator('dialog [name=url]').inputValue(),
    'https://example.org/sample.jpg',
  )
  await field('caption', 'Scheduled test')
  await click('Schedule')
  await p.getByText('Scheduled test', { exact: true }).waitFor()
  await click('Create post')
  await field('caption', 'Immediate check')
  await field('time', '2020-01-01T10:00')
  await click('Schedule')
  await p
    .locator('#problem')
    .getByText(/Choose a future time/)
    .waitFor()
  await click('Publish now')
  await p.getByText('Immediate check', { exact: true }).waitFor()
  await click('Published')
  await p.getByText('Immediate check', { exact: true }).waitFor()
  await click('Automations')
  await p.locator('[name=keyword]').fill('quote')
  await p.locator('[name=body]').fill('We will respond shortly.')
  await click('Enable rule')
  await p.getByRole('button', { name: 'Disable', exact: true }).waitFor()
  await p.locator('nav [data-id="4"]').click()
  await click('Test DM')
  await field('body', 'Can I get a quote?')
  await click('Simulate')
  await p.getByText(/Reply · We will respond shortly/).waitFor()
  await click('Leads')
  await click('Update')
  await p.locator('dialog [name=stage]').selectOption('Won')
  await field('value', '400')
  await click('Save')
  await p.locator('#view').getByText('Won', { exact: true }).waitFor()
  await click('Reports')
  await p.getByText('400', { exact: true }).waitFor()
  const download = p.waitForEvent('download')
  await click('Export data')
  const report = JSON.parse(
    await (await download).createReadStream().then(async (stream) => {
      let text = ''
      for await (const chunk of stream) text += chunk
      return text
    }),
  )
  assert.equal(report.accounts.length, 3)
  assert.ok(!report.messages)
  await click('Competitors')
  await click('Track account')
  await field('name', '@anotherbrand')
  await p.locator('dialog .primary').click()
  await p.getByText('@anotherbrand', { exact: true }).waitFor()
  await p.locator('nav [data-id="10"]').click()
  await p.getByText('Competitor performance vs. usual').waitFor()
  await click('Test format')
  assert.ok(await p.locator('dialog textarea').inputValue())
  await click('Close')
  await click('Automations')
  await click('Pause automation')
  await click('Resume automation')
  await p
    .getByRole('button', { name: 'Pause automation', exact: true })
    .waitFor()
  await click('Overview')
  await p.setViewportSize({ width: 390, height: 844 })
  await shot('relay-mobile')
  for (const width of [390, 1280]) {
    await p.setViewportSize({ width, height: 844 })
    for (let i = 0; i < 11; i++) {
      if (width === 390) await click('Menu')
      await p.locator('nav button').nth(i).click()
      const delta = await p.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      )
      if (delta > 0) throw Error('Overflow ' + i + ' ' + width + ' ' + delta)
    }
  }
  assert.deepEqual(errors, [])
  console.log('Browser checks passed')
} finally {
  await browser?.close()
  server.close()
}
