import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { PrivateKey } from '@x402/hedera'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { connect, migrate } from '../src/postgres.ts'

const AGENT = '0.0.1001'
const SELLER = '0.0.2002'
const sql = connect(process.env.DATABASE_URL ?? '')

beforeAll(() => migrate(sql))
afterAll(() => sql.end())

const offer = (payTo: string, amount: string) => ({
  ...{ scheme: 'exact', network: 'hedera:testnet', asset: '0.0.0', payTo, amount },
  ...{ maxTimeoutSeconds: 180, extra: { feePayer: '0.0.7162784' } },
})

async function request(payee: string, tinybars: string, offered = offer(payee, tinybars)) {
  const [spend] = await sql`
    insert into spends ${sql({ kind: 'inference', network: 'testnet', payee, tinybars, offer: sql.json(offered) })}
    returning id`
  return spend?.id
}

async function requestRefund(payee: string) {
  const payment = {
    ...{ network: 'testnet', pay_to: AGENT, tinybars: '5', memo: randomUUID() },
    ...{ status: 'mismatch', transaction_id: `0.0.9-1-${Date.now()}` },
  }
  const [row] = await sql`insert into payments ${sql(payment)} returning id`
  const [spend] = await sql`
    insert into spends ${sql({ kind: 'refund', payment_id: row?.id, network: 'testnet', payee, tinybars: '5' })}
    returning id`
  return spend?.id
}

test('signs only what its own limits and the public ledger allow', async () => {
  const cases = new Map([
    [await request(SELLER, '50'), 'signed'],
    [await request('0.0.6666', '50'), 'the payee is not allowed'],
    [await request(SELLER, '101'), 'over the limit per purchase'],
    [await request(SELLER, '50', offer('0.0.6666', '50')), 'the offer does not match the request'],
    [await request(SELLER, '50', offer(SELLER, '99')), 'the offer does not match the request'],
    [await requestRefund('0.0.6666'), 'the payment is not on the ledger'],
  ])
  const env = {
    ...process.env,
    AGENT_ACCOUNT_ID: AGENT,
    AGENT_PRIVATE_KEY: PrivateKey.generateECDSA().toStringRaw(),
    PAY_NETWORK: 'testnet',
    ALLOWED_PAYEES: SELLER,
    SPEND_TINYBARS_MAX: '100',
    DAILY_TINYBARS_MAX: '1000000000000',
  }
  const signer = spawn('node', ['server/src/signer.ts'], {
    env,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  try {
    for (const [id, expected] of cases) {
      const state = await vi.waitFor(
        async () => {
          const [spend] = await sql`select status, reason from spends where id = ${id}`
          if (spend?.status === 'approved') throw new Error('not decided yet')
          return spend
        },
        { timeout: 30_000, interval: 250 },
      )
      expect(state?.reason ?? state?.status).toBe(expected)
    }
  } finally {
    signer.kill('SIGTERM')
    await sql`update spends set status = 'expired' where id in ${sql([...cases.keys()])} and status = 'signed'`
  }
})
