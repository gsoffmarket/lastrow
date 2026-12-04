/**
 * The signer is the only process that holds the agent's private key. It has no network interface. It
 * reads requested spends from the database and checks each one against its own limits and the public
 * ledger, so neither the API, the worker nor the model can choose where money goes. Stopping this
 * process stops all spending.
 */

import { normalizeReference } from '@lastrow/core/chain'
import { x402Client, x402HTTPClient } from '@x402/core/client'
import type { PaymentRequirements } from '@x402/core/types'
import {
  Client,
  createClientHederaSigner,
  HBAR_ASSET_ID,
  Hbar,
  inspectHederaTransaction,
  PrivateKey,
  TransactionId,
  TransferTransaction,
} from '@x402/hedera'
import { ExactHederaScheme } from '@x402/hedera/exact/client'
import { z } from 'zod'
import { publishNext } from './books.ts'
import { publishIdentity } from './identity.ts'
import type { Network } from './mirror.ts'
import { findTransaction } from './payments.ts'
import { connect } from './postgres.ts'
import { beat } from './status.ts'

const IDLE_MS = 500

const limits = z
  .object({
    DATABASE_URL: z.url(),
    AGENT_ACCOUNT_ID: z.string().regex(/^0\.0\.\d+$/),
    AGENT_PRIVATE_KEY: z.string().min(64),
    PAY_NETWORK: z.enum(['mainnet', 'testnet']),
    ALLOWED_PAYEES: z.string().transform((list) => list.split(',').map((id) => id.trim())),
    SPEND_TINYBARS_MAX: z.coerce.bigint().positive(),
    DAILY_TINYBARS_MAX: z.coerce.bigint().positive(),
    INFERENCE_MODEL: z.string().default('none'),
  })
  .parse(process.env)

const sql = connect(limits.DATABASE_URL)
const key = PrivateKey.fromStringECDSA(limits.AGENT_PRIVATE_KEY)
const ledger = limits.PAY_NETWORK === 'mainnet' ? Client.forMainnet() : Client.forTestnet()
ledger.setOperator(limits.AGENT_ACCOUNT_ID, key)

interface Spend {
  id: string
  kind: 'inference' | 'refund'
  payment_id: string | null
  network: Network
  payee: string
  tinybars: string
  offer: PaymentRequirements | null
}

/** Refused is a spend that breaks a rule. It is recorded and never retried. */
class Refused extends Error {}

async function signPurchase(spend: Spend): Promise<void> {
  const { offer, tinybars } = spend
  const isConsistent =
    offer?.payTo === spend.payee &&
    offer.amount === tinybars &&
    offer.asset === HBAR_ASSET_ID &&
    offer.network === `hedera:${limits.PAY_NETWORK}`
  if (!isConsistent) throw new Refused('the offer does not match the request')
  if (!limits.ALLOWED_PAYEES.includes(spend.payee)) throw new Refused('the payee is not allowed')
  if (BigInt(tinybars) > limits.SPEND_TINYBARS_MAX) throw new Refused('over the limit per purchase')
  const paused = await sql`select 1 from pauses where scope = 'purchases'`
  if (paused.length > 0) throw new Refused('purchases are paused')
  const [today] = await sql`
    select coalesce(sum(tinybars), 0)::text as tinybars from spends
    where kind = 'inference' and status in ('signed', 'settled')
      and created_at > now() - interval '1 day'`
  if (BigInt(today?.tinybars) + BigInt(tinybars) > limits.DAILY_TINYBARS_MAX) {
    throw new Refused('over the daily limit')
  }

  const signer = createClientHederaSigner(limits.AGENT_ACCOUNT_ID, key, { network: offer.network })
  const cap = { network: offer.network, asset: HBAR_ASSET_ID, maxAmountPerPayment: tinybars }
  const wallet = new x402Client()
    .register(offer.network, new ExactHederaScheme(signer))
    .setSpendControls({ allowedAssets: [cap] })
  const client = new x402HTTPClient(wallet)
  const resource = { url: '' }
  const payload = await client.createPaymentPayload({ x402Version: 2, resource, accepts: [offer] })
  const signed = inspectHederaTransaction(String(payload.payload.transaction))
  const signature = JSON.stringify(client.encodePaymentSignatureHeader(payload))
  await sql`
    update spends set status = 'signed', signed_at = now(), signature = ${signature},
      transaction_id = ${normalizeReference(signed.transactionId)}
    where id = ${spend.id} and status = 'approved'`
}

/** sendRefund returns exactly what the ledger says arrived, to the account that sent it. */
async function sendRefund(spend: Spend): Promise<void> {
  const [payment] = await sql`
    select transaction_id, pay_to, network from payments
    where id = ${spend.payment_id} and status in ('settled', 'mismatch')`
  if (!payment || payment.network !== limits.PAY_NETWORK) throw new Refused('no such payment')
  const credit = await findTransaction(payment.network, payment.transaction_id, payment.pay_to)
  if (!credit?.isSuccess || payment.pay_to !== limits.AGENT_ACCOUNT_ID) {
    throw new Refused('the payment is not on the ledger')
  }
  if (credit.payer !== spend.payee) throw new Refused('the payee is not the account that paid')
  if (credit.tinybars !== BigInt(spend.tinybars))
    throw new Refused('the amount is not what arrived')

  // Stored before sending, so a crash is resolved by lookup and never by a second refund.
  const id = TransactionId.generate(limits.AGENT_ACCOUNT_ID)
  const claimed = await sql`
    update spends set status = 'signed', signed_at = now(),
      transaction_id = ${normalizeReference(id.toString())}
    where id = ${spend.id} and status = 'approved'`
  if (claimed.count === 0) return
  const amount = Hbar.fromTinybars(spend.tinybars)
  await new TransferTransaction()
    .setTransactionId(id)
    .setTransactionMemo('LastRow refund')
    .addHbarTransfer(limits.AGENT_ACCOUNT_ID, amount.negated())
    .addHbarTransfer(spend.payee, amount)
    .execute(ledger)
}

async function signNext(): Promise<boolean> {
  const [spend] = await sql<Spend[]>`
    select id, kind, payment_id, network, payee, tinybars, offer from spends
    where status = 'approved' order by created_at limit 1`
  if (!spend) return false
  try {
    await (spend.kind === 'refund' ? sendRefund(spend) : signPurchase(spend))
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    await sql`
      update spends set status = 'refused', reason = ${error.message}
      where id = ${spend.id} and status = 'approved'`
  }
  return true
}

let isStopping = false
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    isStopping = true
  })
}
publishIdentity(
  ledger,
  key,
  limits.PAY_NETWORK,
  limits.AGENT_ACCOUNT_ID,
  limits.INFERENCE_MODEL,
).catch((error) => console.error(JSON.stringify({ event: 'identity_error', error: String(error) })))

while (!isStopping) {
  await beat(sql, 'signer').catch(() => {})
  const work = async () =>
    (await signNext()) || (await publishNext(sql, ledger, key, limits.PAY_NETWORK))
  const isBusy = await work().catch((error) => {
    console.error(JSON.stringify({ event: 'signer_error', error: String(error) }))
    return false
  })
  if (!isBusy) await new Promise((resolve) => setTimeout(resolve, IDLE_MS))
}
ledger.close()
await sql.end()
