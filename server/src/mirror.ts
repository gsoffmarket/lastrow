import { HBAR } from '@lastrow/core/amount'
import type { ChainRecord } from '@lastrow/core/chain'
import { z } from 'zod'
import { config } from './config.ts'

export type Network = 'mainnet' | 'testnet'

const HOSTS: Record<Network, string> = {
  mainnet: config.MIRROR_MAINNET_URL,
  testnet: config.MIRROR_TESTNET_URL,
}
const TIMEOUT_MS = 15_000
const ATTEMPTS_MAX = 4
const BODY_CHARS_MAX = 8 * 1024 * 1024

/** MirrorError is a response that will not improve by retrying. */
export class MirrorError extends Error {
  readonly status: number
  constructor(status: number, path: string) {
    super(`mirror node answered ${status} for ${path}`)
    this.status = status
  }
}

/** fetchMirror returns the raw body of one Mirror Node read. Paths never carry a host of their own. */
export async function fetchMirror(network: Network, path: string): Promise<string> {
  if (!path.startsWith('/api/v1/')) throw new Error(`unexpected mirror path ${path}`)
  for (let attempt = 1; ; attempt++) {
    let reason: unknown
    try {
      const response = await fetch(HOSTS[network] + path, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      })
      const body = await response.text()
      if (response.ok && body.length <= BODY_CHARS_MAX) return body
      reason = new MirrorError(response.status, path)
      if (response.status < 500 && response.status !== 429) throw reason
    } catch (error) {
      if (error === reason) throw error
      reason = error
    }
    if (attempt === ATTEMPTS_MAX) throw reason
    await new Promise((resolve) => setTimeout(resolve, 2 ** attempt * 500 * (0.5 + Math.random())))
  }
}

/** parseJson keeps integers exact: ledger amounts exceed what a JavaScript number can hold. */
function parseJson(text: string): unknown {
  const keepIntegers = (_key: string, value: unknown, context?: { source?: string }) =>
    typeof value === 'number' && /^-?\d+$/.test(context?.source ?? '')
      ? BigInt(context?.source as string)
      : value
  return JSON.parse(text, keepIntegers as Parameters<typeof JSON.parse>[1])
}

const transfer = z.object({ account: z.string(), amount: z.bigint() })
const next = z.object({ next: z.string().nullable() })

const transactionsPage = z.object({
  transactions: z.array(
    z.object({
      consensus_timestamp: z.string(),
      transaction_id: z.string(),
      transaction_hash: z.string(),
      name: z.string(),
      result: z.string(),
      scheduled: z.boolean(),
      charged_tx_fee: z.bigint(),
      transfers: z.array(transfer),
      token_transfers: z.array(transfer.extend({ token_id: z.string() })),
      staking_reward_transfers: z.array(transfer),
      nft_transfers: z.array(
        z.object({
          token_id: z.string(),
          sender_account_id: z.string().nullable(),
          receiver_account_id: z.string().nullable(),
        }),
      ),
    }),
  ),
  links: next,
})

/** parseTransactions reads one page of records and the path of the page after it. */
export function parseTransactions(body: string): { records: ChainRecord[]; next: string | null } {
  const page = transactionsPage.parse(parseJson(body))
  const records = page.transactions.map((t) => {
    // A balance counts the serials held in a collection, so each NFT moves one unit of its token.
    const nftTransfers = t.nft_transfers.flatMap((x) => [
      { account: x.sender_account_id, asset: x.token_id, units: -1n },
      { account: x.receiver_account_id, asset: x.token_id, units: 1n },
    ])
    return {
      consensusTimestamp: t.consensus_timestamp,
      transactionId: t.transaction_id,
      hash: Buffer.from(t.transaction_hash, 'base64').toString('hex'),
      name: t.name,
      result: t.result,
      isScheduled: t.scheduled,
      chargedFee: t.charged_tx_fee,
      transfers: [
        ...t.transfers.map((x) => ({ account: x.account, asset: HBAR, units: x.amount })),
        ...t.token_transfers.map((x) => ({
          account: x.account,
          asset: x.token_id,
          units: x.amount,
        })),
        ...nftTransfers.filter((x) => x.account !== null),
      ] as ChainRecord['transfers'],
      stakingRewards: t.staking_reward_transfers.map((x) => ({
        account: x.account,
        units: x.amount,
      })),
      nftAccounts: nftTransfers.map((x) => x.account).filter((account) => account !== null),
    }
  })
  return { records, next: page.links.next }
}

/** Snapshot is an account's balances at the time the network last recorded them. */
export interface Snapshot {
  timestamp: string
  balances: Map<string, bigint>
  /** isEveryToken is false when the account may hold more tokens than a snapshot lists. */
  isEveryToken: boolean
}

const SNAPSHOT_TOKENS_MAX = 50
const balancesPage = z.object({
  timestamp: z.string().nullable(),
  balances: z.array(
    z.object({
      balance: z.bigint(),
      tokens: z.array(z.object({ token_id: z.string(), balance: z.bigint() })),
    }),
  ),
})

/** parseSnapshot returns null when the network has no snapshot of the account at that time. */
export function parseSnapshot(body: string): Snapshot | null {
  const { timestamp, balances } = balancesPage.parse(parseJson(body))
  const account = balances[0]
  if (!timestamp || !account) return null
  return {
    timestamp,
    balances: new Map([
      [HBAR, account.balance],
      ...account.tokens.map((t) => [t.token_id, t.balance] as const),
    ]),
    isEveryToken: account.tokens.length < SNAPSHOT_TOKENS_MAX,
  }
}

const token = z.object({ token_id: z.string(), symbol: z.string(), decimals: z.coerce.number() })
export type Token = { id: string; symbol: string; decimals: number }

const toToken = (t: z.infer<typeof token>): Token => ({
  id: t.token_id,
  symbol: t.symbol.slice(0, 100),
  decimals: t.decimals,
})

export function parseToken(body: string): Token {
  return toToken(token.parse(JSON.parse(body)))
}

export function parseTokens(body: string): Token[] {
  return z
    .object({ tokens: z.array(token) })
    .parse(JSON.parse(body))
    .tokens.map(toToken)
}

export function parseAccountId(body: string): string {
  return z.object({ account: z.string() }).parse(JSON.parse(body)).account
}

/** Credit is an HBAR amount that one successful or failed transaction moved into an account. */
export interface Credit {
  transactionId: string
  isSuccess: boolean
  /** payer is the account that lost the most HBAR in the transaction. */
  payer: string | null
  memo: string
  tinybars: bigint
}

const creditsPage = z.object({
  transactions: z.array(
    z.object({
      transaction_id: z.string(),
      result: z.string(),
      memo_base64: z.string().nullable(),
      transfers: z.array(transfer),
    }),
  ),
  links: next.optional(),
})

/** parseCredits reads what each transaction paid into one account. */
export function parseCredits(
  body: string,
  account: string,
): { credits: Credit[]; next: string | null } {
  const page = creditsPage.parse(parseJson(body))
  const credits = page.transactions.map((t) => ({
    transactionId: t.transaction_id,
    isSuccess: t.result === 'SUCCESS',
    payer:
      t.transfers.reduce<(typeof t.transfers)[number] | null>(
        (most, x) => (x.amount < (most?.amount ?? 0n) ? x : most),
        null,
      )?.account ?? null,
    memo: Buffer.from(t.memo_base64 ?? '', 'base64').toString('utf8'),
    tinybars: t.transfers
      .filter((x) => x.account === account)
      .reduce((sum, x) => sum + x.amount, 0n),
  }))
  return { credits, next: page.links?.next ?? null }
}

/** parseLogTopics lists the event signatures a contract call wrote to its log. */
export function parseLogTopics(body: string): string[] {
  const log = z.object({ topics: z.array(z.string()) })
  const { logs } = z.object({ logs: z.array(log) }).parse(JSON.parse(body))
  return logs.flatMap(({ topics }) => topics.slice(0, 1))
}

const accountBalance = z.object({
  balance: z.object({ balance: z.bigint(), timestamp: z.string() }),
})

/** parseBalance reads an account's current HBAR balance and the moment it was true. */
export function parseBalance(body: string): { tinybars: bigint; timestamp: string } {
  const { balance } = accountBalance.parse(parseJson(body))
  return { tinybars: balance.balance, timestamp: balance.timestamp }
}

/** parseCreated returns when an account was created, in seconds. */
export function parseCreated(body: string): number {
  return Number(
    z.object({ created_timestamp: z.string() }).parse(JSON.parse(body)).created_timestamp,
  )
}

/** AccountKey is the single public key that controls an account. */
export interface AccountKey {
  type: 'ED25519' | 'ECDSA_SECP256K1'
  bytes: Uint8Array
}

const accountKey = z.object({
  key: z.object({ _type: z.string(), key: z.string().regex(/^[0-9a-f]+$/) }).nullable(),
})

/**
 * parseAccountKey reads the key of an account, or null when it has none or several. Accounts
 * controlled by a key list or threshold key cannot sign a message alone.
 */
export function parseAccountKey(body: string): AccountKey | null {
  const { key } = accountKey.parse(JSON.parse(body))
  if (key?._type !== 'ED25519' && key?._type !== 'ECDSA_SECP256K1') return null
  return { type: key._type, bytes: Buffer.from(key.key, 'hex') }
}
