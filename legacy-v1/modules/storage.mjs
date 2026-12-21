import { DatabaseSync } from 'node:sqlite'
import { benchmark } from './benchmarks.mjs'
import { insightsFor } from './intelligence.mjs'
export function storage(file, key) {
  const db = new DatabaseSync(file)
  if (db.prepare('PRAGMA user_version').get().user_version > 1)
    throw Error('Unsupported database version')
  db.exec(`
 PRAGMA busy_timeout=5000;
 PRAGMA journal_mode=WAL;
 PRAGMA synchronous=FULL;
 PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS brands(key TEXT PRIMARY KEY,data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS revisions(workspace TEXT PRIMARY KEY,version INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS audience(
 workspace TEXT, handle TEXT, day TEXT, observed INTEGER, followers INTEGER,
 PRIMARY KEY(workspace,handle,day)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS media(
 workspace TEXT, handle TEXT, identity TEXT, published INTEGER, caption TEXT, format TEXT, url TEXT,
 PRIMARY KEY(workspace,handle,identity)) WITHOUT ROWID;
 CREATE INDEX IF NOT EXISTS timeline ON media(workspace,handle,published DESC);
 CREATE TABLE IF NOT EXISTS measurements(
 workspace TEXT, handle TEXT, identity TEXT, observed INTEGER, likes INTEGER, comments INTEGER,
 PRIMARY KEY(workspace,handle,identity,observed),
 FOREIGN KEY(workspace,handle,identity) REFERENCES media(workspace,handle,identity)) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS reports(workspace TEXT, created INTEGER, data TEXT,
 PRIMARY KEY(workspace,created)) WITHOUT ROWID;
 PRAGMA user_version=1;`)
  const read = () =>
    JSON.parse(
      db.prepare('SELECT data FROM brands WHERE key=?').get(key)?.data ||
        'null',
    )
  const store = db.prepare('INSERT OR REPLACE INTO brands VALUES(?,?)')
  const followers = db.prepare(
    'INSERT OR REPLACE INTO audience VALUES(?,?,?,?,?)',
  )
  const update = db.prepare(
    'INSERT INTO media VALUES(?,?,?,?,?,?,?) ON CONFLICT(workspace,handle,identity) DO UPDATE SET caption=excluded.caption,url=excluded.url,format=excluded.format',
  )
  const previous = db.prepare(
    'SELECT likes,comments FROM measurements WHERE workspace=? AND handle=? AND identity=? ORDER BY observed DESC LIMIT 1',
  )
  const measure = db.prepare(
    'INSERT OR IGNORE INTO measurements VALUES(?,?,?,?,?,?)',
  )
  const report = db.prepare('INSERT OR IGNORE INTO reports VALUES(?,?,?)')
  const last = new Map()
  let version =
      db.prepare('SELECT version FROM revisions WHERE workspace=?').get(key)
        ?.version || 0,
    archive
  const bump = db.prepare('INSERT OR REPLACE INTO revisions VALUES(?,?)')
  function save(state) {
    const changed = [state.profile, ...state.rivals].filter(
      (p) => p && last.get(p.name) !== p.updated,
    )
    const data = JSON.stringify(state)
    db.exec('BEGIN IMMEDIATE')
    try {
      if (
        (db.prepare('SELECT version FROM revisions WHERE workspace=?').get(key)
          ?.version || 0) !== version
      )
        throw Error('Concurrent database writer detected')
      bump.run(key, version + 1)
      store.run(key, data)
      for (const p of changed) {
        const day = new Date(p.updated).toISOString().slice(0, 10)
        followers.run(key, p.name, day, p.updated, p.followers ?? null)
        for (const m of p.posts) {
          const identity = m.url || m.id || String(m.time)
          const ids = [key, p.name, identity]
          const prior = previous.get(...ids)
          const likes = m.likes ?? null,
            comments = m.comments ?? null
          update.run(...ids, m.time, m.caption, m.type, m.url || null)
          if (!prior || likes !== prior.likes || comments !== prior.comments)
            measure.run(...ids, p.updated, likes, comments)
        }
      }
      if (state.brief)
        report.run(key, state.brief.time, JSON.stringify(state.brief))
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      const saved = read()
      if (saved) {
        for (const k of Object.keys(state)) delete state[k]
        Object.assign(state, saved)
      }
      throw e
    }
    for (const p of changed) last.set(p.name, p.updated)
    version++
    archive = null
  }
  function summaries(state) {
    if (archive) return archive
    const daily = db.prepare(
      'SELECT day,followers FROM audience WHERE workspace=? AND handle=? ORDER BY day DESC LIMIT 90',
    )
    const counts = db.prepare(
      'SELECT count(*) AS posts FROM media WHERE workspace=? AND handle=?',
    )
    const recent = db.prepare(`
      SELECT p.published,p.caption,p.format,p.url,m.observed,m.likes,m.comments
      FROM media p JOIN measurements m USING(workspace,handle,identity)
      WHERE p.workspace=? AND p.handle=? AND p.published>=?
      AND m.observed=(SELECT observed FROM measurements t
        WHERE t.workspace=p.workspace AND t.handle=p.handle AND t.identity=p.identity
        ORDER BY observed DESC LIMIT 1)
      ORDER BY p.published DESC LIMIT 400`)
    const accounts = [state.profile, ...state.rivals]
      .filter(Boolean)
      .map((p) => {
        const rows = recent.all(key, p.name, p.updated - 104 * 86400000)
        return {
          name: p.name,
          days: daily.all(key, p.name).reverse(),
          count: counts.get(key, p.name).posts,
          benchmarks: benchmark(rows, p.updated),
          analysis: insightsFor(rows, p.updated),
        }
      })
    const briefs = db
      .prepare(
        'SELECT created FROM reports WHERE workspace=? ORDER BY created DESC LIMIT 100',
      )
      .all(key)
      .map((r) => r.created)
    return (archive = { accounts, briefs })
  }
  function history(handle, offset = 0) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error('Invalid page')
    const rows = db
      .prepare(
        'SELECT identity,published,caption,format,url FROM media WHERE workspace=? AND handle=? ORDER BY published DESC, identity LIMIT 25 OFFSET ?',
      )
      .all(key, handle, offset)
    const first = db.prepare(
      'SELECT observed,likes,comments FROM measurements WHERE workspace=? AND handle=? AND identity=? ORDER BY observed LIMIT 1',
    )
    const last = db.prepare(
      'SELECT observed,likes,comments FROM measurements WHERE workspace=? AND handle=? AND identity=? ORDER BY observed DESC LIMIT 1',
    )
    return rows.map((p) => ({
      ...p,
      first: first.get(key, handle, p.identity),
      latest: last.get(key, handle, p.identity),
    }))
  }
  function brief(created) {
    return JSON.parse(
      db
        .prepare('SELECT data FROM reports WHERE workspace=? AND created=?')
        .get(key, created)?.data || 'null',
    )
  }
  return {
    db,
    read,
    save,
    summaries,
    history,
    brief,
    get version() {
      return version
    },
  }
}
