import { type ChildProcess, spawn } from 'node:child_process'
import { koinlyCsv, type Line } from '@lastrow/core/report'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { buildLedger, type Job } from '../src/ledger.ts'
import { fetchMirror } from '../src/mirror.ts'
import { createWallet } from './wallet.ts'

// A service account on mainnet over a closed period. Settled history never changes, so counts are fixed.
const ACCOUNT = '0.0.10571514'
const FROM = '2026-10-01T00:00:00Z'
const TO = '2026-12-01T00:00:00Z'

const API = 'http://localhost:4100'
const env = { ...process.env, PORT: '4100' }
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
  for (let i = 0; i < 60; i++) {
    const value = await attempt().catch(() => undefined)
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 1000))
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
  const wallet = createWallet()
  const json = { 'content-type': 'application/json' }
  const post = (path: string, body: object) =>
    fetch(API + path, { method: 'POST', headers: json, body: JSON.stringify(body) })
  await wallet.register()
  const challenge = await read<{ id: string; message: string }>(
    post('/v1/sign-in-challenges', { account: wallet.account }),
  )
  const answer = { challengeId: challenge.id, signatureMap: wallet.sign(challenge.message) }
  const session = await post('/v1/session', answer)
  expect(session.status).toBe(204)
  expect((await post('/v1/session', answer)).status).toBe(401)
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
    accounts: [ACCOUNT],
    starts_at: new Date(FROM),
    ends_at: new Date(TO),
    file: Buffer.from('Date,TxHash\n'),
    mapping: { ...MAPPING, assets: [HBAR_ASSET], accounts: [] },
  }
  const { events } = await buildLedger(job, (path) => fetchMirror('mainnet', path))
  return events
    .filter((event) => Number(event.consensusTimestamp) >= Date.parse(FROM) / 1000)
    .flatMap((event) =>
      (event.entries ?? []).map((entry) => ({
        ...entry,
        account: ACCOUNT,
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

test('says which account is signed in, and that a visitor is not', async () => {
  const session = (call: (path: string) => Promise<Response>) =>
    read<{ account: string | null; network: string }>(call('/v1/session'))
  const customer = await signIn()
  expect(await session(customer)).toEqual({
    account: expect.stringMatching(/^0\.0\.\d+$/),
    network: 'testnet',
  })
  expect(await session((path) => fetch(API + path))).toEqual({ account: null, network: 'testnet' })
  await customer('/v1/session', { method: 'DELETE' })
  expect((await session(customer)).account).toBe(null)
})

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

test('keeps two accounts apart when they share transactions', async () => {
  // The second account is paid in transactions whose fees the first one pays.
  const accounts = [ACCOUNT, '0.0.10963430']
  const call = await signIn()
  const scope = `network=mainnet&account=${accounts}&from=${FROM}&to=${TO}&fileName=wallets.csv`
  const created = await call(`/v1/jobs?${scope}`, {
    method: 'POST',
    headers: { 'content-type': 'text/csv' },
    body: 'Date,Wallet,Sent Amount,Sent Currency\n2026-11-18 10:00:00,Fees,25,HBAR\n',
  })
  const { id } = await read<{ id: string }>(created)
  const columns = { date: 'Date', sentAmount: 'Sent Amount', sentCurrency: 'Sent Currency' }
  const map = (mapping: object) =>
    call(`/v1/jobs/${id}/mapping`, {
      method: 'PUT',
      body: JSON.stringify({ ...MAPPING, assets: [{ label: 'HBAR', id: 'HBAR' }], ...mapping }),
    })
  expect((await map({ columns })).status).toBe(422)
  const names = [{ label: 'Fees', id: ACCOUNT }]
  expect((await map({ columns: { ...columns, account: 'Wallet' }, accounts: names })).status).toBe(
    200,
  )
  await call(`/v1/jobs/${id}/start`, { method: 'POST' })
  const job = await poll(async () => {
    const current = await read<{
      status: string
      result: { balances: { account: string; asset: string; isProven: boolean }[] }
    }>(call(`/v1/jobs/${id}`))
    return current.status === 'ready' ? current : undefined
  })
  const proven = job.result.balances.filter((balance) => balance.isProven)
  expect(new Set(proven.map((balance) => balance.account))).toEqual(new Set(accounts))

  await call(`/v1/jobs/${id}/reports`, { method: 'POST' })
  const own = await call(`/v1/jobs/${id}/reports/1/corrected-history-${ACCOUNT}.csv`)
  expect(await own.text()).toContain('2026-11-18 10:00:00,25,HBAR')
  const other = await call(`/v1/jobs/${id}/reports/1/corrected-history-${accounts[1]}.csv`)
  expect(await other.text()).not.toContain('2026-11-18 10:00:00')
})

test('lets a customer find, cancel and erase their work', async () => {
  const call = await signIn()
  const scope = `network=mainnet&account=${ACCOUNT}&from=${FROM}&to=${TO}&fileName=Spring%20books.csv`
  const upload = (body: string) =>
    call(`/v1/jobs?${scope}`, { method: 'POST', headers: { 'content-type': 'text/csv' }, body })
  const header = 'Date,Sent Amount,Sent Currency\n'
  expect((await upload(header)).status).toBe(422)
  const created = await upload(`${header}2026-11-18 10:00:00,25,HBAR\n`)
  const { id } = await read<{ id: string }>(created)
  const found = async (query: string) =>
    (await read<{ jobs: object[] }>(call(`/v1/jobs?${query}`))).jobs.length
  expect(await found('search=spring')).toBe(1)
  expect(await found('search=%25')).toBe(0)
  expect(await found('search=spring&status=ready')).toBe(0)
  expect(await found('since=2099-01-01')).toBe(0)

  expect((await call(`/v1/jobs/${id}/cancel`, { method: 'POST' })).status).toBe(409)
  await call(`/v1/jobs/${id}/mapping`, {
    method: 'PUT',
    body: JSON.stringify({ ...MAPPING, assets: [{ label: 'HBAR', id: 'HBAR' }] }),
  })
  await call(`/v1/jobs/${id}/start`, { method: 'POST' })
  expect((await call(`/v1/jobs/${id}/cancel`, { method: 'POST' })).status).toBe(204)
  // Long enough for a worker that was already running to finish and try to save.
  await new Promise((resolve) => setTimeout(resolve, 6000))
  expect(await read(call(`/v1/jobs/${id}`))).toMatchObject({ status: 'cancelled' })

  expect((await call('/v1/account', { method: 'DELETE' })).status).toBe(204)
  expect((await call(`/v1/jobs/${id}`)).status).toBe(401)
})
