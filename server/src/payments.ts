/**
 * Payments arrive in one of three ways: an agent signs an x402 payment, a person sends HBAR from
 * any wallet with the job's memo, or a person pays from MetaMask on Hedera, which cannot add a memo,
 * and the website names the transaction instead. All are credited only by confirmPayments, which
 * reads the public ledger. A facilitator's or website's word is never proof, so a lost answer
 * cannot lose or repeat a payment.
 */
import { randomInt } from 'node:crypto'
import { normalizeReference } from '@lastrow/core/chain'
import { decodePaymentSignatureHeader, HTTPFacilitatorClient } from '@x402/core/http'
import type { PaymentRequired, PaymentRequirements, SettleResponse } from '@x402/core/types'
import { getNetForAccount, HBAR_ASSET_ID, inspectHederaTransaction } from '@x402/hedera'
import { config } from './config.ts'
import {
  type Credit,
  fetchMirror,
  MirrorError,
  type Network,
  parseCredits,
  parseEthereumResult,
  parseEvmAddress,
} from './mirror.ts'
import type { Sql } from './postgres.ts'

/** PAYMENT_WINDOW_DAYS is how long a quoted price stays open and is watched for. */
const PAYMENT_WINDOW_DAYS = 7
// A Hedera transaction is valid for at most three minutes. The rest is room for indexing delays.
export const ABANDONED_AFTER = '10 minutes'
const SCAN_PAGES_MAX = 20
const MEMO_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export interface Payment {
  id: string
  network: Network
  pay_to: string
  tinybars: string
  memo: string
  status: 'awaiting' | 'submitting' | 'settled' | 'mismatch'
  created_at: Date
}

/** PaymentRejected means no money moved and the customer may try again. */
export class PaymentRejected extends Error {}

/** FacilitatorUnavailable means the x402 service could not be reached. Nothing was submitted. */
export class FacilitatorUnavailable extends Error {}

/** openPayment fixes the price of a job. Asking again returns the same payment. */
export async function openPayment(sql: Sql, jobId: string): Promise<Payment | null> {
  const terms = config.payments
  if (!terms) return null
  const memo = `LR-${Array.from({ length: 10 }, () => MEMO_LETTERS[randomInt(MEMO_LETTERS.length)]).join('')}`
  return sql.begin(async (tx) => {
    const frozen = await tx`
      update jobs set status = 'awaiting_payment'
      where id = ${jobId} and status in ('draft', 'awaiting_payment') and mapping is not null`
    if (frozen.count === 0) return null
    await tx`
      insert into payments ${tx({
        job_id: jobId,
        network: terms.PAY_NETWORK,
        pay_to: terms.PAY_TO_ACCOUNT,
        tinybars: terms.PRICE_TINYBARS.toString(),
        memo,
      })} on conflict (job_id) do nothing`
    const [payment] = await tx<Payment[]>`select * from payments where job_id = ${jobId}`
    return payment ?? null
  })
}

const facilitator = () => new HTTPFacilitatorClient({ url: config.payments?.X402_FACILITATOR_URL })

const READ_ATTEMPTS_MAX = 3

/** readFacilitator retries calls that only read. Settlement never goes through here. */
async function readFacilitator<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read()
    } catch (error) {
      if (attempt === READ_ATTEMPTS_MAX) throw new FacilitatorUnavailable(String(error))
      await new Promise((resolve) =>
        setTimeout(resolve, 2 ** attempt * 250 * (0.5 + Math.random())),
      )
    }
  }
}

async function requirementsFor(payment: Payment): Promise<PaymentRequirements> {
  const network = `hedera:${payment.network}` as const
  const { kinds } = await readFacilitator(() => facilitator().getSupported())
  const kind = kinds.find((k) => k.network === network && k.scheme === 'exact')
  if (!kind) throw new Error(`the x402 facilitator does not support ${network}`)
  return {
    scheme: 'exact',
    network,
    asset: HBAR_ASSET_ID,
    amount: payment.tinybars,
    payTo: payment.pay_to,
    maxTimeoutSeconds: 180,
    extra: { feePayer: kind.extra?.feePayer },
  }
}

/** challengeFor describes the payment to an x402 client. */
export async function challengeFor(payment: Payment, url: string): Promise<PaymentRequired> {
  const resource = { url, description: 'LastRow transaction repair', mimeType: 'application/json' }
  return { x402Version: 2, resource, accepts: [await requirementsFor(payment)] }
}

function readPayment(header: string) {
  try {
    const payload = decodePaymentSignatureHeader(header)
    const transaction = inspectHederaTransaction(String(payload.payload.transaction))
    const transactionId = normalizeReference(transaction.transactionId)
    if (transactionId) return { payload, transaction, transactionId }
  } catch {
    // Any unreadable header gets the same answer below: nothing in it was submitted.
  }
  throw new PaymentRejected('The payment could not be read')
}

/**
 * submitPayment checks a signed x402 payment and asks the facilitator to settle it once. It returns
 * null when the answer is lost. Errors it throws always mean that nothing was submitted.
 */
export async function submitPayment(
  sql: Sql,
  payment: Payment,
  header: string,
): Promise<SettleResponse | null> {
  if (payment.status !== 'awaiting') return null
  const { payload, transaction, transactionId } = readPayment(header)
  const paid = getNetForAccount(transaction.hbarTransfers, payment.pay_to)
  if (paid !== BigInt(payment.tinybars)) {
    throw new PaymentRejected('The signed transfer does not pay the quoted amount')
  }
  const requirements = await requirementsFor(payment)
  const check = await readFacilitator(() => facilitator().verify(payload, requirements))
  if (!check.isValid) {
    throw new PaymentRejected(
      `The payment is not valid (${check.invalidReason ?? 'no reason given'})`,
    )
  }
  const claimed = await sql`
    update payments set status = 'submitting', transaction_id = ${transactionId}, submitted_at = now()
    where id = ${payment.id} and status = 'awaiting'
    and not exists (
      select 1 from payments
      where network = ${payment.network} and transaction_id = ${transactionId}
    )`
  if (claimed.count === 0) {
    throw new PaymentRejected('This payment was already used or another one is in progress')
  }
  return facilitator()
    .settle(payload, requirements)
    .catch(() => null)
}

const receiverAddresses = new Map<string, Promise<string>>()

/**
 * receiverAddressOf is where MetaMask must send HBAR for an account. An account whose key is an
 * ECDSA key has an address of its own, and the relay refuses the long form of its ID
 * (INVALID_ALIAS_KEY), so the address comes from the Mirror Node. It never changes, so it is kept.
 */
export function receiverAddressOf(network: Network, account: string): Promise<string> {
  const key = `${network} ${account}`
  let address = receiverAddresses.get(key)
  if (!address) {
    address = fetchMirror(network, `/api/v1/accounts/${account}`).then(parseEvmAddress)
    address.catch(() => receiverAddresses.delete(key))
    receiverAddresses.set(key, address)
  }
  return address
}

/**
 * isSentBy says whether a sender the Mirror Node reports is the owner's wallet. It may report the
 * wallet's own address or the long form of its account ID, so the second is looked up.
 */
async function isSentBy(network: Network, sender: string, owner: string): Promise<boolean> {
  if (sender === owner) return true
  if (!sender.startsWith('0x000000000000000000000000')) return false
  return parseEvmAddress(await fetchMirror(network, `/api/v1/accounts/${sender}`)) === owner
}

/**
 * claimEthereumPayment records a transfer sent from an Ethereum wallet such as MetaMask. Only the
 * address that owns the job can claim it, so nobody can take a payment someone else made. It is
 * then credited from the ledger like any submitted payment.
 *
 * Answers 'pending' until the Mirror Node has recorded the transfer, which takes a few seconds.
 */
export async function claimEthereumPayment(
  sql: Sql,
  jobId: string,
  hash: string,
  owner: string,
): Promise<'claimed' | 'pending' | 'refused'> {
  const [payment] = await sql<Payment[]>`
    select * from payments where job_id = ${jobId} and status = 'awaiting'`
  if (!payment) return 'refused'
  let sent: ReturnType<typeof parseEthereumResult>
  try {
    sent = parseEthereumResult(
      await fetchMirror(payment.network, `/api/v1/contracts/results/${hash}`),
    )
  } catch (error) {
    if (error instanceof MirrorError && error.status === 404) return 'pending'
    throw error
  }
  if (!sent.isSuccess || !(await isSentBy(payment.network, sent.from, owner))) return 'refused'
  const body = await fetchMirror(
    payment.network,
    `/api/v1/transactions?timestamp=${sent.timestamp}`,
  )
  const credit = parseCredits(body, payment.pay_to).credits[0]
  if (!credit || credit.tinybars <= 0n) return 'refused'
  // A transaction pays for one job only, which a unique constraint enforces.
  const claimed = await sql`
    update payments set status = 'submitting', transaction_id = ${credit.transactionId},
      submitted_at = now()
    where id = ${payment.id} and status = 'awaiting'`.catch((error: { code?: string }) => {
    if (error.code === '23505') return { count: 0 }
    throw error
  })
  return claimed.count === 1 ? 'claimed' : 'refused'
}

/** confirmPayments credits every payment that the public ledger shows as received. */
export async function confirmPayments(sql: Sql): Promise<void> {
  const submitted = await sql<(Payment & { transaction_id: string; is_abandoned: boolean })[]>`
    select *, submitted_at < now() - ${ABANDONED_AFTER}::interval as is_abandoned
    from payments where status = 'submitting' order by submitted_at limit 20`
  for (const payment of submitted) {
    const credit = await findTransaction(payment.network, payment.transaction_id, payment.pay_to)
    if (credit?.isSuccess) await creditPayment(sql, payment, credit)
    else if (credit || payment.is_abandoned) {
      await sql`
        update payments set status = 'awaiting', transaction_id = null, submitted_at = null
        where id = ${payment.id} and status = 'submitting'`
    }
  }

  const awaiting = await sql<Payment[]>`
    select * from payments
    where status = 'awaiting' and created_at > now() - ${`${PAYMENT_WINDOW_DAYS} days`}::interval
    order by created_at limit 1000`
  const byReceiver = Map.groupBy(awaiting, (payment) => `${payment.network} ${payment.pay_to}`)
  for (const payments of byReceiver.values()) await creditByMemo(sql, payments)
}

/** creditByMemo matches recent transfers into one account with the memos its open payments asked for. */
async function creditByMemo(sql: Sql, payments: Payment[]): Promise<void> {
  const [oldest] = payments
  if (!oldest) return
  const byMemo = new Map(payments.map((payment) => [payment.memo, payment]))
  const since = Math.floor(oldest.created_at.getTime() / 1000)
  let path: string | null =
    `/api/v1/transactions?account.id=${oldest.pay_to}&type=credit&result=success` +
    `&timestamp=gte:${since}&order=desc&limit=100`
  for (let page = 0; path !== null && page < SCAN_PAGES_MAX; page++) {
    const { credits, next } = parseCredits(await fetchMirror(oldest.network, path), oldest.pay_to)
    for (const credit of credits) {
      const payment = byMemo.get(credit.memo.trim())
      if (payment) await creditPayment(sql, payment, credit)
    }
    path = next
  }
}

/** findTransaction looks a transaction up on the public ledger, or returns null if it is not there. */
export async function findTransaction(
  network: Network,
  id: string,
  receiver: string,
): Promise<Credit | null> {
  try {
    const body = await fetchMirror(network, `/api/v1/transactions/${id}`)
    // One ID can list several records. A payment from MetaMask also lists the update that gave the
    // sender's account its key, which moves nothing, so the record that paid the receiver wins.
    const { credits } = parseCredits(body, receiver)
    return credits.find((credit) => credit.tinybars > 0n) ?? credits[0] ?? null
  } catch (error) {
    if (error instanceof MirrorError && [400, 404].includes(error.status)) return null
    throw error
  }
}

async function creditPayment(sql: Sql, payment: Payment, credit: Credit): Promise<void> {
  const isExact = credit.tinybars === BigInt(payment.tinybars)
  await sql.begin(async (tx) => {
    const [credited] = await tx`
      update payments set status = ${isExact ? 'settled' : 'mismatch'},
        settled_at = ${isExact ? tx`now()` : null}, transaction_id = ${credit.transactionId}
      where id = ${payment.id} and status in ('awaiting', 'submitting')
      returning job_id`
    if (!credited) return
    // A wrong amount is still the customer's money, so it is on the books until it is refunded.
    await tx`
      insert into journal ${tx({
        payment_id: payment.id,
        kind: 'payment',
        debit: 'agent_cash',
        credit: 'customer_advances',
        network: payment.network,
        tinybars: credit.tinybars.toString(),
      })}`
    if (!isExact) return
    await tx`
      update jobs set status = 'queued'
      where id = ${credited.job_id} and status = 'awaiting_payment'`
  })
}

/** recognizeRevenue moves a payment from advances to revenue when its first report is delivered. */
export async function recognizeRevenue(sql: Sql, jobId: string): Promise<void> {
  await sql`
    insert into journal (payment_id, kind, debit, credit, network, tinybars)
    select id, 'delivery', 'customer_advances', 'service_revenue', network, tinybars
    from payments where job_id = ${jobId} and status = 'settled'
    on conflict (payment_id, kind) do nothing`
}
