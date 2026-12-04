import { type ChildProcess, spawn } from 'node:child_process'
import { koinlyCsv, type Line } from '@lastrow/core/report'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { buildLedger, type Job } from '../src/ledger.ts'
import { fetchMirror } from '../src/mirror.ts'

// A public mainnet account over a closed period. Settled history never changes, so counts are fixed.
const ACCOUNT = '0.0.1875836'
const FROM = '2026-09-01T00:00:00Z'
const TO = '2026-11-28T00:00:00Z'

const API = 'http://localhost:4100'
const MAIL = process.env.MAIL_API_URL ?? 'http://localhost:54380'
const env = {
  DATABASE_URL: 'postgres://lastrow:lastrow@localhost:54377/lastrow',
  APP_URL: 'http://localhost:3000',
  SMTP_URL: 'smtp://localhost:54325',
  MAIL_FROM: 'signin@lastrow.test',
  ...process.env,
  PORT: '4100',
}
const HBAR_ASSET = { label: 'HBAR', id: 'HBAR', decimals: 8 }
const MAPPING = {
  columns: {
    date: 'Date',
    sentAmount: 'Sent Amount',
    sentCurrency: 'Sent Currency',
    receivedAmount: 'Received Amount',
    receivedCurrency: 'Received Currency',
    feeAmount: 'Fee Amount',
    feeCurrency: 'Fee Currency',
    txRef: 'TxHash',
  },
  timezone: 'UTC',
  dateOrder: 'ymd' as const,
  decimalSeparator: '.' as const,
  feeIncluded: false,
}

let processes: ChildProcess[] = []

async function read<T>(response: Response | Promise<Response>): Promise<T> {
  return (await (await response).json()) as T
}

async function poll<T>(attempt: () => Promise<T | undefined>): Promise<T> {
  for (let i = 0; i < 240; i++) {
    const value = await attempt().catch(() => undefined)
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`timed out waiting for ${attempt}`)
}

beforeAll(async () => {
  processes = ['api', 'worker'].map((name) =>
    spawn('node', [`server/src/${name}.ts`], { env, stdio: ['ignore', 'ignore', 'inherit'] }),
  )
  await poll(async () => ((await fetch(`${API}/health`)).ok ? true : undefined))
})
afterAll(() => {
  for (const child of processes) child.kill('SIGTERM')
})

async function signIn(): Promise<(path: string, init?: RequestInit) => Promise<Response>> {
  const email = `${crypto.randomUUID()}@lastrow.test`
  const json = { 'content-type': 'application/json' }
  const post = (path: string, body: object) =>
    fetch(API + path, { method: 'POST', headers: json, body: JSON.stringify(body) })
  await post('/v1/sign-in-links', { email })
  const token = await poll(async () => {
    const search = fetch(`${MAIL}/api/v1/search?query=to:${email}`)
    const { messages } = await read<{ messages: { ID: string }[] }>(search)
    const message = fetch(`${MAIL}/api/v1/message/${messages[0]?.ID}`)
    const { Text } = await read<{ Text: string }>(message)
    return /#(\S+)/.exec(Text)?.[1]
  })
  const session = await post('/v1/session', { token })
  expect(session.status).toBe(204)
  expect((await post('/v1/session', { token })).status).toBe(401)
  const cookie = session.headers.get('set-cookie')?.split(';')[0] ?? ''
  return (path, init = {}) => {
    const headers = { cookie, ...(typeof init.body === 'string' && json), ...init.headers }
    return fetch(API + path, { ...init, headers })
  }
}

async function completeExport(): Promise<Line[]> {
  const job: Job = {
    id: '',
    network: 'mainnet',
    account_id: ACCOUNT,
    starts_at: new Date(FROM),
    ends_at: new Date(TO),
    file: Buffer.from('Date,TxHash\n'),
    mapping: { ...MAPPING, assets: [HBAR_ASSET] },
  }
  const { events } = await buildLedger(job, (path) => fetchMirror('mainnet', path))
  return events
    .filter((event) => Number(event.consensusTimestamp) >= Date.parse(FROM) / 1000)
    .flatMap((event) =>
      (event.entries ?? []).map((entry) => ({
        ...entry,
        tag: '',
        atSeconds: Math.floor(Number(event.consensusTimestamp)),
        txRef: event.transactionId,
        description: '',
        netWorthAmount: '',
        netWorthCurrency: '',
        source: '',
      })),
    )
}

test('repairs a real account history with rows removed and repeated', async () => {
  const complete = await completeExport()
  expect(complete.length).toBeGreaterThan(10)
  const [first, second, third, ...rest] = complete as [Line, Line, Line, ...Line[]]
  const damaged = koinlyCsv([third, third, ...rest], [HBAR_ASSET])

  const call = await signIn()
  const scope = `network=mainnet&account=${ACCOUNT}&from=${FROM}&to=${TO}&fileName=export.csv`
  const created = await call(`/v1/jobs?${scope}`, {
    method: 'POST',
    headers: { 'content-type': 'text/csv' },
    body: Buffer.from(damaged),
  })
  const { id } = await read<{ id: string }>(created)
  const assets = [{ label: 'HBAR', id: 'HBAR' }]
  const mapped = await call(`/v1/jobs/${id}/mapping`, {
    method: 'PUT',
    body: JSON.stringify({ ...MAPPING, assets }),
  })
  expect(await mapped.json()).toMatchObject({ invalidRows: 0, readableRows: complete.length - 1 })
  expect((await call(`/v1/jobs/${id}/start`, { method: 'POST' })).status).toBe(202)

  const job = await poll(async () => {
    const current = await read<{ status: string }>(call(`/v1/jobs/${id}`))
    return current.status === 'ready' || current.status === 'failed' ? current : undefined
  })
  expect(job).toMatchObject({ status: 'ready', result: { isHistoryComplete: true } })
  const { counts } = await read<{ counts: object[] }>(call(`/v1/jobs/${id}/findings`))
  const missing = new Set([first.txRef, second.txRef]).size
  expect(counts).toEqual([
    { type: 'duplicate', count: 1 },
    { type: 'missing', count: missing },
  ])

  const report = await call(`/v1/jobs/${id}/reports`, { method: 'POST' })
  expect(await report.json()).toMatchObject({ version: 1, unresolved: 0, lines: complete.length })
  const csv = await (await call(`/v1/jobs/${id}/reports/1/corrected-history.csv`)).text()
  const amounts = (text: string) =>
    text
      .trim()
      .split('\r\n')
      .map((line) => line.split(',').slice(0, 7).join())
      .sort()
  expect(amounts(csv)).toEqual(amounts(koinlyCsv(complete, [HBAR_ASSET])))

  const stranger = await signIn()
  for (const path of ['', '/findings', '/preview', '/reports/1/changes.csv']) {
    expect((await stranger(`/v1/jobs/${id}${path}`)).status).toBe(404)
  }
  expect((await fetch(`${API}/v1/jobs/${id}`)).status).toBe(401)
})
