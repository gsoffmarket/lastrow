import { type ChildProcess, spawn } from 'node:child_process'
import { randomInt, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { sha256 } from '../src/ledger.ts'
import { codeAt } from '../src/operator.ts'
import { connect, migrate } from '../src/postgres.ts'
import { createWallet } from './wallet.ts'

const API = 'http://localhost:4400'
const SECRET = Array.from(
  { length: 32 },
  () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[randomInt(32)],
).join('')
const OPERATOR = createWallet().address
const sql = connect(process.env.DATABASE_URL ?? '')
let api: ChildProcess

async function signIn(address: string) {
  const token = randomUUID()
  const [user] = await sql`insert into users ${sql({ address })} returning id`
  const hash = Buffer.from(sha256(token), 'hex')
  await sql`insert into sessions ${sql({ token_hash: hash, user_id: user?.id })}`
  const headers = { cookie: `__Host-session=${token}`, 'content-type': 'application/json' }
  const call = (path: string, method = 'GET', body?: object) =>
    fetch(`${API}/v1/operator${path}`, { method, headers, body: JSON.stringify(body) })
  const expire = () =>
    sql`update sessions set operator_until = now() - interval '1 second' where token_hash = ${hash}`
  return { call, expire }
}
const currentCode = () => codeAt(SECRET, Math.floor(Date.now() / 30_000))

beforeAll(async () => {
  await migrate(sql)
  await sql`delete from operator_codes`
  await sql`delete from pauses`
  const env = {
    ...process.env,
    PORT: '4400',
    OPERATOR_ADDRESSES: OPERATOR,
    OPERATOR_SECRET: SECRET,
  }
  api = spawn('node', ['server/src/api.ts'], { env, stdio: ['ignore', 'ignore', 'inherit'] })
  await vi.waitFor(() => fetch(`${API}/health`), { timeout: 15_000, interval: 250 })
})
afterAll(async () => {
  api.kill('SIGTERM')
  await sql.end()
})

test('computes the code of the RFC 6238 test vector', () => {
  expect(codeAt('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 1)).toBe('287082')
})

test('admits only a listed person with a fresh code, for a limited time', async () => {
  const stranger = await signIn(createWallet().address)
  expect((await stranger.call('/session', 'POST', { code: currentCode() })).status).toBe(403)

  const operator = await signIn(OPERATOR)
  expect((await operator.call('')).status).toBe(403)
  const code = currentCode()
  expect((await operator.call('/session', 'POST', { code })).status).toBe(204)
  expect((await operator.call('/session', 'POST', { code })).status).toBe(403)

  expect((await operator.call('/pauses/purchases', 'PUT', { isPaused: true })).status).toBe(204)
  const state = (await (await operator.call('')).json()) as { pauses: string[]; history: object[] }
  expect(state.pauses).toEqual(['purchases'])
  expect(state.history[0]).toMatchObject({ address: OPERATOR, action: 'paused purchases' })
  await operator.call('/pauses/purchases', 'PUT', { isPaused: false })

  await operator.expire()
  expect((await operator.call('/pauses/intake', 'PUT', { isPaused: true })).status).toBe(403)
})
