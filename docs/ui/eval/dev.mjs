// Runs Relay for UI work against the throwaway database relay_ui on the test Postgres (55432).
// Workers, AI, email and image tunnel are off: nothing here can reach a live API.
// Usage: node docs/ui/eval/dev.mjs   (port 4290)
import { spawn } from 'node:child_process'

const port = process.env.UI_PORT || '4290'
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  PORT: port,
  PUBLIC_URL: 'http://127.0.0.1:' + port,
  DATABASE_URL: 'postgres://relay_app:apppw@127.0.0.1:55432/relay_ui',
  APP_SECRET: 'dWktZGV2LW9ubHktc2VjcmV0LW5vdC11c2VkLWFueXdoZXJlLWVsc2UtMDAwMA==',
  WORKERS: 'off',
  ANTHROPIC_API_KEY: '',
  IMAGE_TUNNEL: 'off',
  EMBEDDER: 'off',
  RATE_LIMIT_SCALE: '100',
}
spawn(process.execPath, ['src/server.mjs'], { cwd: new URL('../../../', import.meta.url), env, stdio: 'inherit' })
