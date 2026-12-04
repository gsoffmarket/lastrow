import { decodePaymentRequiredHeader } from '@x402/core/http'
import { HBAR_ASSET_ID } from '@x402/hedera'
import { config } from './config.ts'
import type { Network } from './mirror.ts'
import { ABANDONED_AFTER, findTransaction } from './payments.ts'
import type { Sql } from './postgres.ts'

const REQUEST_TIMEOUT_MS = 120_000
const SIGNATURE_WAIT_MS = 20_000

/** Declined means the agent chose not to buy, or was not allowed to. No money moved. */
export class Declined extends Error {
  readonly code: 'over_budget' | 'not_bought'
  constructor(message: string, code: Declined['code'] = 'not_bought') {
    super(message)
    this.code = code
  }
}

/** SellerFailed means a signed payment got no result. The ledger later shows whether it was charged. */
export class SellerFailed extends Error {}

/**
 * buyCompletion pays for one AI call from the agent's account and returns the response body. It
 * spends at most half of what the customer paid for the job, so a repair cannot lose money on it.
 */
export async function buyCompletion(sql: Sql, jobId: string, request: object): Promise<unknown> {
  const { inference, payments } = config
  if (!inference || !payments) throw new Declined('no seller is configured')
  const ask = (headers: Record<string, string> = {}) =>
    fetch(`${inference.INFERENCE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ model: inference.INFERENCE_MODEL, ...request }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      redirect: 'error',
    })

  const quote = await ask()
  const terms = quote.headers.get('payment-required')
  if (quote.status !== 402 || !terms) throw new Declined(`the seller answered ${quote.status}`)
  const offer = decodePaymentRequiredHeader(terms).accepts.find(
    (o) => o.network === `hedera:${payments.PAY_NETWORK}` && o.asset === HBAR_ASSET_ID,
  )
  if (!offer) throw new Declined('the seller does not take HBAR on this network')

  const [spend] = await sql`
    insert into spends (kind, job_id, network, payee, tinybars, offer)
    select 'inference', p.job_id, p.network, ${offer.payTo}, ${offer.amount}::bigint, ${sql.json(offer as never)}
    from payments p
    where p.job_id = ${jobId} and p.status = 'settled' and ${offer.amount}::bigint + (
      select coalesce(sum(tinybars), 0) from spends
      where job_id = ${jobId} and status in ('approved', 'signed', 'settled')
    ) <= p.tinybars / 2
    returning id`
  if (!spend) throw new Declined('over the budget of the job', 'over_budget')

  const deadline = performance.now() + SIGNATURE_WAIT_MS
  let signature: string | null = null
  while (signature === null) {
    const [state] = await sql`select status, reason, signature from spends where id = ${spend.id}`
    if (state?.status === 'refused') throw new Declined(state.reason)
    signature = state?.signature ?? null
    if (signature !== null) break
    if (performance.now() > deadline) {
      const withdrawn = await sql`
        update spends set status = 'expired' where id = ${spend.id} and status = 'approved'`
      if (withdrawn.count > 0) throw new Declined('the signer is stopped')
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  // From here the payment may settle even if the answer is lost. confirmSpends books it either way.
  const answer = await ask(JSON.parse(signature))
  if (!answer.ok) {
    const detail = (await answer.text()).slice(0, 300)
    throw new SellerFailed(`the seller answered ${answer.status} to a signed payment: ${detail}`)
  }
  return answer.json()
}

/** confirmSpends books every outgoing payment that the public ledger shows as sent. */
export async function confirmSpends(sql: Sql): Promise<void> {
  const signed = await sql<
    {
      id: string
      kind: string
      network: Network
      payee: string
      transaction_id: string
      is_old: boolean
    }[]
  >`
    select id, kind, network, payee, transaction_id,
      signed_at < now() - ${ABANDONED_AFTER}::interval as is_old
    from spends where status = 'signed' order by signed_at limit 20`
  for (const spend of signed) {
    const credit = await findTransaction(spend.network, spend.transaction_id, spend.payee)
    if (credit?.isSuccess) await book(sql, spend.id)
    else if (credit || spend.is_old) {
      // A refund is still owed, so it is tried again. A purchase that never settled is simply over.
      const status = spend.kind === 'refund' ? 'approved' : 'expired'
      await sql`
        update spends set status = ${status}, transaction_id = null, signature = null
        where id = ${spend.id} and status = 'signed'`
    }
  }
}

async function book(sql: Sql, id: string): Promise<void> {
  await sql.begin(async (tx) => {
    const settled = await tx`
      update spends set status = 'settled', signature = null where id = ${id} and status = 'signed'`
    if (settled.count === 0) return
    // Before delivery a refund returns an advance. After it, the refund reduces revenue.
    await tx`
      insert into journal (spend_id, kind, debit, credit, network, tinybars)
      select s.id, s.kind,
        case
          when s.kind = 'inference' then 'inference_expense'
          when exists (
            select 1 from journal j where j.payment_id = s.payment_id and j.kind = 'delivery'
          ) then 'refunds'
          else 'customer_advances'
        end,
        'agent_cash', s.network, s.tinybars
      from spends s where s.id = ${id}`
  })
}
