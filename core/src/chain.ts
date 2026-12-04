import { type Amount, addToDelta, type Delta, HBAR } from './amount.ts'

/** Transfer is one signed balance change inside a transaction record. */
export interface Transfer {
  account: string
  asset: string
  units: bigint
}

/** ChainRecord is a Hedera transaction record as the Mirror Node reports it. */
export interface ChainRecord {
  consensusTimestamp: string
  transactionId: string
  hash: string
  name: string
  result: string
  /** isScheduled records share an ID with the transaction that scheduled them, but run later. */
  isScheduled: boolean
  chargedFee: bigint
  transfers: Transfer[]
  stakingRewards: { account: string; units: bigint }[]
  nftAccounts: string[]
}

/** Entry is one accounting line. Its fee is always on top of the sent amount, never inside it. */
export interface Entry {
  sent: Amount | null
  received: Amount | null
  fee: Amount | null
  tag: string
}

/** ChainEvent is what one whole transaction did to one account. */
export interface ChainEvent {
  /** id names the account too, because one transaction can touch several of a customer's accounts. */
  id: string
  account: string
  consensusTimestamp: string
  transactionId: string
  hash: string
  name: string
  result: string
  /** delta is the full signed movement, fees and rewards included. */
  delta: Delta
  /** entries is null when the movement is exact but has no single supported accounting meaning. */
  entries: Entry[] | null
  /** principal is delta without fees and rewards, or null when the fee is not known. */
  principal: Delta | null
  movedNft: boolean
  /** exchange marks one asset out and one in, which may be a trade, a wrap or a pool deposit. */
  exchange: boolean
}

// Staking rewards are paid out of this account, so it can appear as a debtor in any transaction.
const REWARD_ACCOUNT = '0.0.800'

/**
 * feePaidBy returns the part of the charged fee that this account paid, or null if the record alone
 * cannot say. The transfer list already contains the fee, so this only labels part of an existing
 * movement. In an Ethereum transaction the sender and the relayer may split the fee.
 */
function feePaidBy(account: string, record: ChainRecord): bigint | null {
  if (record.name !== 'ETHEREUMTRANSACTION') {
    return record.transactionId.startsWith(`${account}-`) ? record.chargedFee : 0n
  }
  const debtors = new Set(
    record.transfers
      .filter((t) => t.asset === HBAR && t.units < 0n && t.account !== REWARD_ACCOUNT)
      .map((t) => t.account),
  )
  if (!debtors.has(account)) return 0n
  return debtors.size === 1 ? record.chargedFee : null
}

/**
 * decodeAll reads records in consensus order and returns one event per transaction. A contract call
 * writes each asset it moves as a child record, so a swap only makes sense when they are read together.
 */
export function decodeAll(records: ChainRecord[], account: string): ChainEvent[] {
  const keyOf = (r: ChainRecord) => `${r.transactionId}${r.isScheduled ? '?scheduled' : ''}`
  const events: ChainEvent[] = []
  for (const group of Map.groupBy(records, keyOf).values()) {
    const event = decode(group as [ChainRecord, ...ChainRecord[]], account)
    if (event) events.push(event)
  }
  return events
}

function decode(records: [ChainRecord, ...ChainRecord[]], account: string): ChainEvent | null {
  const transfers = records.flatMap((r) => r.transfers).filter((t) => t.account === account)
  const delta: Delta = new Map()
  for (const t of transfers) addToDelta(delta, t.asset, t.units)

  const reward = records
    .flatMap((r) => r.stakingRewards)
    .filter((r) => r.account === account)
    .reduce((sum, r) => sum + r.units, 0n)
  const fees = records.map((r) => feePaidBy(account, r))
  const fee = fees.every((f) => f !== null) ? fees.reduce((sum, f) => sum + f, 0n) : null
  const movedNft = records.some((r) => r.nftAccounts.includes(account))
  if (delta.size === 0 && !movedNft && !fee && reward === 0n) return null

  const { consensusTimestamp, transactionId, hash, name, result } = records[0]
  const principal: Delta | null = fee === null ? null : new Map(delta)
  if (principal && fee !== null) addToDelta(principal, HBAR, fee - reward)
  const event = {
    ...{ id: `${account}@${consensusTimestamp}`, account },
    ...{ consensusTimestamp, transactionId, hash, name, result },
    ...{ delta, principal, movedNft },
  }
  if (fee === null || principal === null || movedNft) {
    return { ...event, entries: null, exchange: false }
  }

  const sent = [...principal].filter(([, units]) => units < 0n)
  const received = [...principal].filter(([, units]) => units > 0n)
  if (sent.length > 1 || received.length > 1) return { ...event, entries: null, exchange: false }

  const out = sent[0] ? { asset: sent[0][0], units: -sent[0][1] } : null
  const into = received[0] ? { asset: received[0][0], units: received[0][1] } : null
  const feeAmount = fee > 0n ? { asset: HBAR, units: fee } : null

  const entries: Entry[] = []
  if (out || into) entries.push({ sent: out, received: into, fee: out && feeAmount, tag: '' })
  // A fee with nothing sent has no line to attach to, so it becomes a cost of its own.
  if (feeAmount && !out) entries.push({ sent: feeAmount, received: null, fee: null, tag: 'cost' })
  if (reward > 0n) {
    entries.push({ sent: null, received: { asset: HBAR, units: reward }, fee: null, tag: 'reward' })
  }
  return { ...event, entries, exchange: out !== null && into !== null }
}

/** entryDelta is the net balance change an accounting line describes. */
export function entryDelta(entry: Entry): Delta {
  const delta: Delta = new Map()
  if (entry.sent) addToDelta(delta, entry.sent.asset, -entry.sent.units)
  if (entry.fee) addToDelta(delta, entry.fee.asset, -entry.fee.units)
  if (entry.received) addToDelta(delta, entry.received.asset, entry.received.units)
  return delta
}

/**
 * normalizeReference returns the canonical form of a Hedera transaction ID, hash or consensus
 * timestamp, or null for any other text. Accounting exports mix all of these in one column.
 */
export function normalizeReference(text: string): string | null {
  const ref = text.trim()
  const id = /^(0\.0\.\d+)[@-](\d+)[.-](\d{1,9})$/.exec(ref)
  if (id) return `${id[1]}-${id[2]}-${id[3]?.padStart(9, '0')}`
  if (/^\d{10}\.\d{9}$/.test(ref)) return ref
  // A record hash is 48 bytes; explorers show it as hex and the Mirror Node as base64.
  if (/^(0x)?[0-9a-f]{96}$/i.test(ref)) return ref.replace(/^0x/i, '').toLowerCase()
  if (/^[A-Za-z0-9+/]{64}$/.test(ref)) return Buffer.from(ref, 'base64').toString('hex')
  return null
}

// Event signatures that exchanges built on Uniswap V2 and V3 write to their contract log.
const SWAP_EVENTS = [
  '0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822',
  '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67',
]
const POOL_JOIN_EVENTS = [
  '0x4c209b5fc8ad50758f13e2e1088ba56a560dff690a1c6fef26394f4c03821c4f',
  '0x7a53080ba414158be7ec69b987b5fb7d07dee101fe85488f0853ae16239d0bde',
]
const POOL_LEAVE_EVENTS = [
  '0xdccd412f0b1252819cb1fd330b93224ca42612892bb3f4f789976e6d81936496',
  '0x0c396cd989a39f4459b5fa1aed6a9a8dcdbc45908acfd67e028cd568da98982c',
]

/** MEANINGS are what a transaction can amount to for an accountant. */
export const MEANINGS = [
  'trade',
  'liquidity_added',
  'liquidity_removed',
  'nft_bought',
  'nft_sold',
  'nft_moved',
  'wrapped',
  'staked',
  'unstaked',
  'lent',
  'withdrawn',
  'claimed',
  'unknown',
] as const
export type Meaning = (typeof MEANINGS)[number]

/**
 * explain returns what a transaction was when exact evidence settles it, and null otherwise. Adding to
 * or leaving a pool can swap along the way, so pool events are read before swap events.
 */
export function explain(event: ChainEvent, logTopics: string[]): Meaning | null {
  const has = (signatures: string[]) => logTopics.some((topic) => signatures.includes(topic))
  const joined = has(POOL_JOIN_EVENTS)
  const left = has(POOL_LEAVE_EVENTS)
  if (joined !== left) return joined ? 'liquidity_added' : 'liquidity_removed'
  if (joined) return null
  if (event.exchange) return has(SWAP_EVENTS) ? 'trade' : null
  if (!event.movedNft || !event.principal) return null

  const paid = event.principal.get(HBAR) ?? 0n
  const others = [...event.principal].filter(([asset]) => asset !== HBAR)
  const isOneWay =
    others.length > 0 && others.every(([, u]) => u > 0n === (others[0]?.[1] ?? 0n) > 0n)
  if (!isOneWay) return null
  if (paid === 0n) return 'nft_moved'
  const arrived = (others[0]?.[1] ?? 0n) > 0n
  if (arrived === paid > 0n) return null
  return arrived ? 'nft_bought' : 'nft_sold'
}
