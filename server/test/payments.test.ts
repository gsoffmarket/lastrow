import { type ChildProcess, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { decodePaymentRequiredHeader } from '@x402/core/http'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { sha256 } from '../src/ledger.ts'
import { fetchMirror, parseCredits } from '../src/mirror.ts'
import { claimEthereumPayment, confirmPayments, findTransaction } from '../src/payments.ts'
import { connect, migrate } from '../src/postgres.ts'
import { createWallet } from './wallet.ts'

const API = 'http://localhost:4200'
const PRICE = '250000000'
const PAY_TO = '0.0.7162784'
const sql = connect(process.env.DATABASE_URL ?? '')
const key = `lr_${randomUUID()}`
let api: ChildProcess

const MAPPING = {
  columns: { date: 'Date', sentAmount: 'Amount', sentCurrency: 'Currency' },
  timezone: 'UTC',
  dateOrder: 'ymd',
  decimalSeparator: '.',
  feeIncluded: false,
  assets: [{ label: 'HBAR', id: 'HBAR', decimals: 8 }],
  accounts: [{ label: '', id: '0.0.2' }],
}

async function createJob(): Promise<string> {
  const [user] = await sql`
    insert into users ${sql({ address: createWallet().address })} returning id`
  await sql`
    insert into api_keys ${sql({ user_id: user?.id, token_hash: Buffer.from(sha256(key), 'hex') })}
    on conflict (token_hash) do update set user_id = excluded.user_id`
  const [job] = await sql`
    insert into jobs ${sql({
      user_id: user?.id,
      network: 'mainnet',
      accounts: ['0.0.2'],
      starts_at: new Date('2026-01-01'),
      ends_at: new Date('2026-01-02'),
      file_name: 'a.csv',
      file: Buffer.from('Date,Amount,Currency\n'),
      file_sha256: '',
      mapping: sql.json(MAPPING),
    })} returning id`
  return job?.id
}

beforeAll(async () => {
  await migrate(sql)
  const env = {
    ...process.env,
    PORT: '4200',
    PAY_TO_ACCOUNT: PAY_TO,
    PAY_NETWORK: 'testnet',
    PRICE_TINYBARS: PRICE,
    X402_FACILITATOR_URL: 'https://api.testnet.blocky402.com',
  }
  api = spawn('node', ['server/src/api.ts'], { env, stdio: ['ignore', 'ignore', 'inherit'] })
  await vi.waitFor(() => fetch(`${API}/health`), { timeout: 15_000, interval: 250 })
})
afterAll(async () => {
  api.kill('SIGTERM')
  await sql.end()
})

const start = (jobId: string, headers: Record<string, string> = {}) =>
  fetch(`${API}/v1/jobs/${jobId}/start`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, ...headers },
  })

test('asks an agent for the exact price and does not start without it', async () => {
  const jobId = await createJob()
  const first = await start(jobId)
  expect(first.status).toBe(402)
  const terms = decodePaymentRequiredHeader(first.headers.get('payment-required') ?? '')
  expect(terms.accepts).toMatchObject([
    { scheme: 'exact', network: 'hedera:testnet', asset: '0.0.0', amount: PRICE, payTo: PAY_TO },
  ])
  expect((await start(jobId, { 'payment-signature': 'forged' })).status).toBe(422)

  expect((await start(jobId)).status).toBe(402)
  const payments = await sql`select status from payments where job_id = ${jobId}`
  expect(payments).toMatchObject([{ status: 'awaiting' }])
  const [job] = await sql`select status from jobs where id = ${jobId}`
  expect(job?.status).toBe('awaiting_payment')
})

/** recentTransfer finds a real mainnet transfer with a memo, so crediting runs on true ledger data. */
async function recentTransfer() {
  const path =
    '/api/v1/transactions?transactiontype=CRYPTOTRANSFER&result=success&limit=100&order=desc'
  const body = await fetchMirror('mainnet', path)
  const page: {
    transactions: { memo_base64: string; transfers: { account: string; amount: number }[] }[]
  } = JSON.parse(body)
  for (const { memo_base64, transfers } of page.transactions) {
    const receiver = transfers.find((t) => t.amount > 0 && /^0\.0\.\d{5,}$/.test(t.account))
    if (!receiver || memo_base64 === '') continue
    const memo = Buffer.from(memo_base64, 'base64').toString('utf8')
    const same = parseCredits(body, receiver.account).credits.filter((c) => c.memo === memo)
    if (same.length === 1 && same[0] && memo === memo.trim())
      return { ...same[0], account: receiver.account }
  }
  throw new Error('no recent transfer with a memo')
}

test('credits a real transfer exactly once and starts the job', async () => {
  const transfer = await recentTransfer()
  const jobId = await createJob()
  await sql`update jobs set status = 'awaiting_payment' where id = ${jobId}`
  await sql`delete from journal where payment_id in (select id from payments where memo = ${transfer.memo})`
  await sql`delete from payments where memo = ${transfer.memo}`
  const [payment] = await sql`
    insert into payments ${sql({
      job_id: jobId,
      network: 'mainnet',
      pay_to: transfer.account,
      tinybars: transfer.tinybars.toString(),
      memo: transfer.memo,
      created_at: new Date(Date.now() - 600_000),
    })} returning id`
  await Promise.all([confirmPayments(sql), confirmPayments(sql)])
  await confirmPayments(sql)

  const [credited] =
    await sql`select status, transaction_id from payments where id = ${payment?.id}`
  expect(credited).toEqual({ status: 'settled', transaction_id: transfer.transactionId })
  const [job] = await sql`select status from jobs where id = ${jobId}`
  expect(job?.status).not.toBe('awaiting_payment')
  const journal = await sql`select kind, tinybars from journal where payment_id = ${payment?.id}`
  expect(journal).toEqual([{ kind: 'payment', tinybars: transfer.tinybars.toString() }])
})

test('books a wrong amount as owed and does not start the job', async () => {
  const transfer = await recentTransfer()
  await sql`delete from journal where payment_id in (select id from payments where memo = ${transfer.memo})`
  await sql`delete from payments where memo = ${transfer.memo}`
  const jobId = await createJob()
  const [payment] = await sql`
    insert into payments ${sql({
      job_id: jobId,
      network: 'mainnet',
      pay_to: transfer.account,
      tinybars: (transfer.tinybars + 1n).toString(),
      memo: transfer.memo,
      created_at: new Date(Date.now() - 600_000),
    })} returning id`
  await confirmPayments(sql)
  const [checked] = await sql`select status from payments where id = ${payment?.id}`
  expect(checked?.status).toBe('mismatch')
  const journal = await sql`select credit, tinybars from journal where payment_id = ${payment?.id}`
  expect(journal).toEqual([{ credit: 'customer_advances', tinybars: transfer.tinybars.toString() }])
})

test('waits for the ledger to record a MetaMask transfer, and refuses one the owner did not send', async () => {
  const jobId = await createJob()
  expect((await start(jobId)).status).toBe(402)
  // The receiver has an ECDSA key, so MetaMask must pay its own address, not the long form of its ID.
  const job = await fetch(`${API}/v1/jobs/${jobId}`, {
    headers: { authorization: `Bearer ${key}` },
  })
  const { payment: open } = (await job.json()) as { payment: { pay_to_address: string } }
  expect(open.pay_to_address).toBe('0xc7a05f74a48f936cc3ed5a908f815471523545ad')
  const claim = (hash: string) =>
    fetch(`${API}/v1/jobs/${jobId}/payment/transaction`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ hash }),
    })
  const codeOf = async (response: Response) =>
    ((await response.json()) as { error: { code: string } }).error.code

  const unknown = await claim(`0x${randomUUID().replaceAll('-', '')}${'0'.repeat(32)}`)
  expect(unknown.status).toBe(409)
  expect(await codeOf(unknown)).toBe('NOT_RECORDED_YET')

  // A real testnet contract call that someone else sent.
  const foreign = await claim('0x16bc0cc3ded26e2964b5f0fd1001b962b5fc467a2a05ee93fd7596723ea0376e')
  expect(foreign.status).toBe(422)
  expect(await codeOf(foreign)).toBe('PAYMENT_NOT_ACCEPTED')

  expect((await claim('0x1234')).status).toBe(400)
  const [payment] = await sql`select status from payments where job_id = ${jobId}`
  expect(payment?.status).toBe('awaiting')
})

test('accepts a real MetaMask payment whose sender the ledger names by account ID', async () => {
  // A real testnet payment of 1 HBAR from MetaMask. The Mirror Node reports its sender as the long
  // form of account 0.0.11755313, whose own address is the owner's below.
  const hash = '0xc2821a669ca093b20b02c9ddaa927aa9274ddb665c071c5798ac115793598c90'
  const owner = '0x976db758f8918e459e8c5168dcb36980a20920d1'
  const transactionId = '0.0.7314364-1796529310-917555522'
  await sql`delete from payments where transaction_id = ${transactionId}`
  const jobId = await createJob()
  await sql`update jobs set status = 'awaiting_payment' where id = ${jobId}`
  await sql`
    insert into payments ${sql({ job_id: jobId, network: 'testnet', pay_to: '0.0.11734757', tinybars: '100000000', memo: `LR-${randomUUID().slice(0, 10)}` })}`

  expect(await claimEthereumPayment(sql, jobId, hash, createWallet().address)).toBe('refused')
  expect(await claimEthereumPayment(sql, jobId, hash, owner)).toBe('claimed')
  const [payment] = await sql`select status, transaction_id from payments where job_id = ${jobId}`
  expect(payment).toEqual({ status: 'submitting', transaction_id: transactionId })

  // The ID also lists the account update that came first and moved nothing.
  const credit = await findTransaction('testnet', transactionId, '0.0.11734757')
  expect(credit?.tinybars).toBe(100000000n)
  await sql`delete from payments where job_id = ${jobId}`
})
