import { HBAR } from '@lastrow/core/amount'
import { type ChainRecord, decodeAll } from '@lastrow/core/chain'
import { config } from './config.ts'
import { readProfileTopic, uaidOf } from './identity.ts'
import { fetchMirror, parseBalance, parseTransactions } from './mirror.ts'
import type { Sql } from './postgres.ts'

const PAGES_MAX = 100

/**
 * readEconomy reads the agent's account from the public ledger with the same engine that reads a
 * customer's, and sorts every movement by what the books say it was. The parts must add up to the
 * account's balance, or the result says they do not.
 */
export async function readEconomy(sql: Sql) {
  if (!config.payments) return null
  const { PAY_NETWORK: network, PAY_TO_ACCOUNT: account } = config.payments
  const now = parseBalance(
    await fetchMirror(network, `/api/v1/accounts/${account}?transactions=false`),
  )

  const records: ChainRecord[] = []
  let path: string | null =
    `/api/v1/transactions?account.id=${account}&timestamp=lte:${now.timestamp}&order=asc&limit=100`
  for (let page = 0; path !== null && page < PAGES_MAX; page++) {
    const { records: more, next } = parseTransactions(await fetchMirror(network, path))
    records.push(...more)
    path = next
  }

  const known = await sql<{ id: string; kind: string }[]>`
    select transaction_id as id, 'customers' as kind from payments where status in ('settled', 'mismatch')
    union all select transaction_id, kind from spends where status = 'settled'`
  const kinds = new Map(known.map((row) => [row.id, row.kind]))
  const totals = { customers: 0n, refund: 0n, inference: 0n, fees: 0n, funding: 0n, other: 0n }
  for (const event of decodeAll(records, account)) {
    const moved = event.delta.get(HBAR) ?? 0n
    const principal = event.principal?.get(HBAR) ?? 0n
    totals.fees += moved - principal
    const kind = kinds.get(event.transactionId) as keyof typeof totals | undefined
    totals[kind ?? (principal > 0n ? 'funding' : 'other')] += principal
  }
  const sum = Object.values(totals).reduce((total, part) => total + part, 0n)
  const [topic] = await sql`select topic_id from topics where network = ${network}`
  const [jobs] = await sql`
    select count(*)::int as delivered from journal where kind = 'delivery' and network = ${network}`
  return {
    name: 'LastRow',
    capability: 'hedera.transaction.repair',
    ...{ network, account, uaid: uaidOf(network, account) },
    profileTopic: await readProfileTopic(network, account),
    journalTopic: topic?.topic_id ?? null,
    api: `${config.APP_URL}/v1/openapi.json`,
    priceTinybars: config.payments.PRICE_TINYBARS.toString(),
    delivered: jobs?.delivered,
    balanceTinybars: now.tinybars.toString(),
    isBalanced: sum === now.tinybars,
    tinybars: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v.toString()])),
  }
}
