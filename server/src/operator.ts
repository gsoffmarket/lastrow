import { createHmac, timingSafeEqual } from 'node:crypto'
import { formatUnits } from '@lastrow/core/amount'
import { findTransaction } from './payments.ts'
import type { Sql } from './postgres.ts'

const STEP_SECONDS = 30
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function decodeBase32(text: string): Buffer {
  const bits = [...text.replace(/=+$/, '').toUpperCase()]
    .map((letter) => BASE32.indexOf(letter).toString(2).padStart(5, '0'))
    .join('')
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)))
}

/** codeAt is the RFC 6238 authenticator code for one 30-second step. */
export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest = createHmac('sha1', decodeBase32(secret)).update(counter).digest()
  const offset = (digest.at(-1) ?? 0) & 15
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** useCode accepts a current code once. One step either side allows for clocks that differ. */
export async function useCode(sql: Sql, secret: string, code: string): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000 / STEP_SECONDS)
  const isMatch = (step: number) =>
    code.length === 6 && timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))
  const step = [now, now - 1, now + 1].find(isMatch)
  if (step === undefined) return false
  const used = await sql`
    insert into operator_codes ${sql({ step })} on conflict (step) do nothing`
  return used.count === 1
}

/** refundablePayments lists money received for work that was not delivered. */
export async function refundablePayments(sql: Sql) {
  const payments = await sql`
    select p.id, p.status, p.network, p.pay_to, p.transaction_id, j.status as job, s.status as refund
    from payments p left join jobs j on j.id = p.job_id left join spends s on s.payment_id = p.id
    where p.status = 'mismatch' or (p.status = 'settled' and j.status is distinct from 'ready')
    order by p.created_at desc limit 20`
  return Promise.all(
    payments.map(async ({ pay_to, transaction_id, ...payment }) => {
      const credit = await findTransaction(payment.network, transaction_id, pay_to)
      return { ...payment, payer: credit?.payer, hbar: credit && formatUnits(credit.tinybars, 8) }
    }),
  )
}

/** requestRefund asks the signer to return a payment. The signer checks the ledger again itself. */
export async function requestRefund(sql: Sql, paymentId: string): Promise<boolean> {
  const [payment] = await sql`
    select job_id, network, pay_to, transaction_id from payments
    where id = ${paymentId} and status in ('settled', 'mismatch')`
  if (!payment) return false
  const credit = await findTransaction(payment.network, payment.transaction_id, payment.pay_to)
  if (!credit?.payer) return false
  const requested = await sql`
    insert into spends ${sql({
      kind: 'refund',
      job_id: payment.job_id,
      payment_id: paymentId,
      network: payment.network,
      payee: credit.payer,
      tinybars: credit.tinybars.toString(),
    })} on conflict (payment_id) do nothing`
  return requested.count === 1
}
