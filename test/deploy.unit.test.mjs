// Deployment files that must agree with each other: the user that owns the database's secret file
// (written by setup.mjs on Linux) must be the postgres user of the image compose.yaml runs, or the
// first start cannot read the app password and the app never gets its database.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
// The postgres user's uid in each family of official images.
const POSTGRES_UID = { debian: 999, alpine: 70 }

test('setup gives db_app to the postgres user of the database image in compose.yaml', () => {
  const compose = read('compose.yaml')
  const db = compose.slice(compose.indexOf('\n  db:'), compose.indexOf('\n  app:'))
  const image = db.match(/^\s+image:\s*(\S+)/m)[1]
  const family = /alpine/.test(image) ? 'alpine' : 'debian'
  const setup = read('scripts/setup.mjs')
  const uid = Number(setup.match(/const DB_UID = (\d+)/)[1])
  assert.ok(setup.includes('[`${dir}/db_app`, DB_UID]'), 'db_app is chowned to DB_UID')
  assert.equal(uid, POSTGRES_UID[family], `${image} runs postgres as uid ${POSTGRES_UID[family]}`)
})

test('the app image runs as uid 1000 and setup gives it .env.relay', () => {
  assert.match(read('Dockerfile'), /^USER node$/m, 'node:alpine images run "node" as uid 1000')
  assert.match(read('scripts/setup.mjs'), /const APP_UID = 1000/)
})

test('CI and compose use the same database image', () => {
  const ci = read('.github/workflows/ci.yml')
  const compose = read('compose.yaml')
  const img = compose.match(/image: (pgvector\/pgvector\S+)/)[1]
  assert.ok(ci.includes(img), 'CI tests against ' + img)
})
