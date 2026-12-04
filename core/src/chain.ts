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

/** ChainEvent is what one transaction record did to one account. */
export interface ChainEvent {
  consensusTimestamp: string
  transactionId: string
  hash: string
  name: string
  result: string
  /** delta is the full signed movement, fees and rewards included. */
  delta: Delta
  /** entries is null when the movement is exact but has no single supported accounting meaning. */
  entries: Entry[] | null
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

/** decode reduces a transaction record to its effect on one account, or null if it had none. */
export function decode(record: ChainRecord, account: string): ChainEvent | null {
  const delta: Delta = new Map()
  for (const t of record.transfers) if (t.account === account) addToDelta(delta, t.asset, t.units)

  const reward = record.stakingRewards
    .filter((r) => r.account === account)
    .reduce((sum, r) => sum + r.units, 0n)
  const fee = feePaidBy(account, record)
  const movedNft = record.nftAccounts.includes(account)
  if (delta.size === 0 && !movedNft && !fee && reward === 0n) return null

  const { consensusTimestamp, transactionId, hash, name, result } = record
  const event = { consensusTimestamp, transactionId, hash, name, result, delta }
  if (fee === null || movedNft) return { ...event, entries: null, exchange: false }

  const principal: Delta = new Map(delta)
  addToDelta(principal, HBAR, fee - reward)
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
