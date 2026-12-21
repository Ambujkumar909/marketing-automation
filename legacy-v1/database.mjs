// Run from studio. Binary transfers stay in Node, including on Windows PowerShell.
import { DatabaseSync, backup } from 'node:sqlite'
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
const [op, path] = process.argv.slice(2)
function docker(args, input) {
  const r = spawnSync('docker', ['compose', ...args], {
    input,
    maxBuffer: 512 * 1024 * 1024,
    windowsHide: true,
  })
  if (r.status !== 0)
    throw Error(
      r.stderr?.toString() || r.error?.message || 'Docker command failed',
    )
  return r.stdout
}
function check(file) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    if (
      db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()
    )
      throw Error('Integrity check failed')
    for (const { data } of db.prepare('SELECT data FROM brands').all())
      JSON.parse(data)
  } finally {
    db.close()
  }
}
mkdirSync('backups', { recursive: true, mode: 0o700 })
const dest = resolve('backups/relay-' + Date.now() + '.sqlite')
if (op === 'backup') {
  const data = docker([
    'exec',
    '-T',
    'relay',
    'node',
    '--input-type=module',
    '-e',
    `
 import {DatabaseSync,backup} from 'node:sqlite'
 import {readFileSync,unlinkSync} from 'node:fs'
 const db=new DatabaseSync(process.env.DB_FILE,{readOnly:true})
 const tmp='/data/backup-'+process.pid+'-'+Date.now()+'.sqlite'
 try{await backup(db,tmp);process.stdout.write(readFileSync(tmp))}
 finally{db.close();unlinkSync(tmp)}
 `,
  ])
  writeFileSync(dest, data, { flag: 'wx', mode: 0o600 })
  check(dest)
  console.log('Verified', dest)
} else if (op === 'import') {
  if (!path || !existsSync(path))
    throw Error('Specify the path to an existing Relay database')
  if (docker(['ps', '--status', 'running', '-q', 'relay']).length)
    throw Error('Stop Relay before importing')
  check(path)
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    await backup(db, dest)
  } finally {
    db.close()
  }
  check(dest)
  docker(
    [
      'run',
      '--rm',
      '--no-deps',
      '-T',
      'relay',
      'node',
      '-e',
      `
 const fs=require('node:fs')
 const path=process.env.DB_FILE
 if(fs.readdirSync('/data').length)throw Error('Import requires an empty volume')
 const bytes=fs.readFileSync(0)
 if(!bytes.length)throw Error('Empty input')
 fs.writeFileSync(path,bytes,{flag:'wx',mode:0o600})
 `,
    ],
    readFileSync(dest),
  )
  console.log('Imported verified snapshot, retained', dest)
} else
  throw Error('Use node database.mjs backup or node database.mjs import FILE')
