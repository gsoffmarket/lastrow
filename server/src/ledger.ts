import { createHash } from 'node:crypto'
import { type Delta, formatUnits, HBAR, sumDeltas } from '@lastrow/core/amount'
import {
  type ChainEvent,
  type ChainRecord,
  decodeAll,
  type Entry,
  entryDelta,
  explain,
  type Meaning,
} from '@lastrow/core/chain'
import { type Finding, type Reconciliation, reconcile, type Scope } from '@lastrow/core/reconcile'
import {
  type Asset,
  type Mapping,
  type Row,
  readStatement,
  readTable,
  type Statement,
} from '@lastrow/core/statement'
import {
  fetchMirror,
  MirrorError,
  type Network,
  parseCreated,
  parseLogTopics,
  parseSnapshot,
  parseToken,
  parseTransactions,
  type Snapshot,
  type Token,
} from './mirror.ts'
import type { Sql } from './postgres.ts'

/** TRANSACTIONS_MAX bounds the memory and Mirror Node load of one account. */
export const TRANSACTIONS_MAX = 50_000
const PAGE_SIZE = 100
const TOKENS_MAX = 100
const EXPLAINED_MAX = 500

export interface Job {
  id: string
  network: Network
  accounts: string[]
  starts_at: Date
  ends_at: Date
  file: Uint8Array
  mapping: Mapping
}

/** JobError is a problem the customer can fix. The interface has words for each code. */
export class JobError extends Error {
  readonly code: 'too_many_transactions'
  constructor(code: JobError['code'], message: string) {
    super(message)
    this.code = code
  }
}

export const sha256 = (content: string | Uint8Array) =>
  createHash('sha256').update(content).digest('hex')

const seconds = (date: Date) => date.getTime() / 1000

/** Read returns a Mirror Node body, from stored evidence when the job already has it. */
type Read = (path: string) => Promise<string>

/** recordingReader stores every response before it is used. onFetch runs after each new one. */
export function recordingReader(sql: Sql, job: Job, onFetch: () => Promise<void>): Read {
  const stored = storedReader(sql, job)
  return async (path) => {
    const known = await stored(path).catch(() => null)
    if (known !== null) return known
    const body = await fetchMirror(job.network, path)
    await sql`insert into evidence ${sql({ job_id: job.id, path, body, sha256: sha256(body) })}`
    await onFetch()
    return body
  }
}

/** NoEvidence means the job never stored this response, because the network had none when it asked. */
class NoEvidence extends Error {}

/** storedReader never reaches the network, so a report uses exactly the evidence that was reviewed. */
export function storedReader(sql: Sql, job: Job): Read {
  return async (path) => {
    const [row] = await sql`select body from evidence where job_id = ${job.id} and path = ${path}`
    if (!row) throw new NoEvidence(`job ${job.id} has no evidence for ${path}`)
    return row.body
  }
}

export interface Balance {
  account: string
  asset: string
  label: string
  inFile: string
  onChain: string
  /** Null when the network has no snapshot that covers this asset. */
  opening: string | null
  closing: string | null
  isProven: boolean | null
}

/** AccountLedger is one account's exact history, with the checks that show how complete it is. */
interface AccountLedger {
  account: string
  events: ChainEvent[]
  opening: Snapshot | null
  closing: Snapshot | null
  isProven: Map<string, boolean>
  isHistoryComplete: boolean
}

export interface Ledger {
  statement: Statement
  events: ChainEvent[]
  reconciliation: Reconciliation
  balances: Balance[]
  isHistoryComplete: boolean
  tokens: Map<string, Token>
  /** meanings covers every unclear finding. Null marks the ones that free evidence cannot explain. */
  meanings: Map<string, Meaning | null>
}

/** buildLedger derives everything a job knows from its file and its evidence. */
export async function buildLedger(job: Job, read: Read): Promise<Ledger> {
  const statement = readStatement(readTable(job.file), job.mapping)
  const scope = { fromSeconds: seconds(job.starts_at), toSeconds: seconds(job.ends_at) }
  const assets = new Set(job.mapping.assets.map((asset) => asset.id))
  const reconciliation: Reconciliation = { matchedRows: [], outOfScopeRows: [], findings: [] }
  const accounts: AccountLedger[] = []
  for (const account of job.accounts) {
    const ledger = await readAccount(account, scope, read)
    const rows = statement.rows.filter((row) => row.account === account)
    const result = reconcile({ ...ledger, rows, scope, assets })
    reconciliation.matchedRows.push(...result.matchedRows)
    reconciliation.outOfScopeRows.push(...result.outOfScopeRows)
    reconciliation.findings.push(...result.findings)
    accounts.push(ledger)
  }

  const events = accounts.flatMap((account) => account.events)
  const meanings = await explainFindings(events, reconciliation.findings, read)
  const tokens = await readTokens(events, reconciliation.findings, job.mapping.assets, read)
  const outOfScope = new Set(reconciliation.outOfScopeRows)
  const counted = statement.rows.filter((row) => !outOfScope.has(row.number))
  const balances = accounts.flatMap((ledger) => {
    const rows = counted.filter((row) => row.account === ledger.account)
    return compareBalances(ledger, rows, scope.fromSeconds, (asset) =>
      describe(asset, job.mapping.assets, tokens),
    )
  })
  const isHistoryComplete = accounts.every((account) => account.isHistoryComplete)
  return { statement, events, reconciliation, balances, isHistoryComplete, tokens, meanings }
}

async function readAccount(account: string, scope: Scope, read: Read): Promise<AccountLedger> {
  const { fromSeconds, toSeconds } = scope
  const balancesAt = (time: number) =>
    read(`/api/v1/balances?account.id=${account}&timestamp=lte:${time}`).then(parseSnapshot)
  const start = `${fromSeconds - 1}.999999999`
  const opening = (await balancesAt(fromSeconds)) ?? (await newAccountBalance(account, start, read))
  const closing = await balancesAt(toSeconds)
  const after = opening?.timestamp ?? start
  const events = await readEvents(account, read, after, toSeconds)
  const isProven = proveBalances(events, opening, closing)
  const isHistoryComplete = isProven.size > 0 && [...isProven.values()].every(Boolean)
  return { account, events, opening, closing, isProven, isHistoryComplete }
}

/** newAccountBalance is zero for an account that did not exist yet, and unknown for any other. */
async function newAccountBalance(
  account: string,
  timestamp: string,
  read: Read,
): Promise<Snapshot | null> {
  const created = parseCreated(await read(`/api/v1/accounts/${account}?transactions=false`))
  if (created <= Number(timestamp)) return null
  return { timestamp, balances: new Map([[HBAR, 0n]]), isEveryToken: true }
}

function compareBalances(
  ledger: AccountLedger,
  rows: Row[],
  fromSeconds: number,
  describeAsset: (asset: string) => { symbol: string; decimals: number },
): Balance[] {
  const inFile = sumDeltas(rows.map(entryDelta))
  const inScope = ledger.events.filter((event) => Number(event.consensusTimestamp) >= fromSeconds)
  const onChain = sumDeltas(inScope.map((event) => event.delta))
  return [...new Set([...inFile.keys(), ...onChain.keys()])].sort().map((asset) => {
    const { symbol, decimals } = describeAsset(asset)
    const format = (units: bigint | undefined) =>
      units === undefined ? null : formatUnits(units, decimals)
    return {
      account: ledger.account,
      asset,
      label: symbol,
      inFile: formatUnits(inFile.get(asset) ?? 0n, decimals),
      onChain: formatUnits(onChain.get(asset) ?? 0n, decimals),
      opening: format(ledger.opening?.balances.get(asset)),
      closing: format(ledger.closing?.balances.get(asset)),
      isProven: ledger.isProven.get(asset) ?? null,
    }
  })
}

async function readEvents(
  account: string,
  read: Read,
  after: string,
  before: number,
): Promise<ChainEvent[]> {
  const records: ChainRecord[] = []
  let previous = after
  let path: string | null =
    `/api/v1/transactions?account.id=${account}&timestamp=gt:${after}` +
    `&timestamp=lt:${before}&order=asc&limit=${PAGE_SIZE}`
  while (path !== null) {
    const page = parseTransactions(await read(path))
    if (records.length + page.records.length > TRANSACTIONS_MAX) {
      throw new JobError('too_many_transactions', `account ${account} has over ${TRANSACTIONS_MAX}`)
    }
    for (const record of page.records) {
      if (record.consensusTimestamp <= previous) {
        throw new Error(`mirror node returned ${record.consensusTimestamp} after ${previous}`)
      }
      previous = record.consensusTimestamp
      records.push(record)
    }
    path = page.next
  }
  return decodeAll(records, account)
}

/**
 * proveBalances checks that the opening balance plus every movement gives the closing balance.
 * Agreement to the last unit shows that no transaction is missing from the fetched history.
 */
function proveBalances(
  events: ChainEvent[],
  opening: Snapshot | null,
  closing: Snapshot | null,
): Map<string, boolean> {
  const proven = new Map<string, boolean>()
  if (!opening || !closing) return proven
  const covered = events.filter((event) => event.consensusTimestamp <= closing.timestamp)
  const moved: Delta = sumDeltas(covered.map((event) => event.delta))
  const assets = new Set([...moved.keys(), ...opening.balances.keys(), ...closing.balances.keys()])
  for (const asset of assets) {
    const balanceIn = (snapshot: Snapshot) =>
      snapshot.balances.get(asset) ?? (snapshot.isEveryToken ? 0n : undefined)
    const before = balanceIn(opening)
    const after = balanceIn(closing)
    if (before === undefined || after === undefined) continue
    proven.set(asset, before + (moved.get(asset) ?? 0n) === after)
  }
  return proven
}

/**
 * explainFindings says what each unclear missing transaction was, where free evidence settles it. A
 * proven trade becomes an exact repair if the file can express it.
 */
async function explainFindings(events: ChainEvent[], findings: Finding[], read: Read) {
  const eventAt = new Map(events.map((event) => [event.id, event]))
  const meanings = new Map<string, Meaning | null>()
  for (const finding of findings) {
    const event = eventAt.get(finding.events[0] ?? '')
    const isUnclear = finding.type === 'missing' && event && (event.exchange || !event.entries)
    if (!isUnclear || meanings.size >= EXPLAINED_MAX) continue
    const path = `/api/v1/contracts/results/${event.transactionId}`
    const body = await read(path).catch((error) => {
      // A plain transfer has no contract result. What moved may still explain it.
      if (error instanceof MirrorError || error instanceof NoEvidence) return null
      throw error
    })
    const meaning = explain(event, body === null ? [] : parseLogTopics(body))
    meanings.set(finding.id, meaning)
    if (meaning === 'trade' && finding.reason === 'exchange_needs_review') {
      finding.reason = 'trade_on_chain'
      finding.automatic = true
    }
  }
  return meanings
}

/** readTokens names the tokens that findings mention but the customer's file does not. */
async function readTokens(
  events: ChainEvent[],
  findings: Finding[],
  assets: Asset[],
  read: Read,
): Promise<Map<string, Token>> {
  const cited = new Set(findings.flatMap((finding) => finding.events))
  const known = new Set([HBAR, ...assets.map((asset) => asset.id)])
  const ids = new Set(
    events
      .filter((event) => cited.has(event.id))
      .flatMap((event) => [...event.delta.keys()])
      .filter((id) => !known.has(id)),
  )
  const tokens = new Map<string, Token>()
  for (const id of [...ids].slice(0, TOKENS_MAX)) {
    try {
      tokens.set(id, parseToken(await read(`/api/v1/tokens/${id}`)))
    } catch (error) {
      // A token the Mirror Node cannot describe is shown by its ID in raw units.
      if (!(error instanceof MirrorError || error instanceof NoEvidence)) throw error
    }
  }
  return tokens
}

function describe(asset: string, assets: Asset[], tokens: Map<string, Token>) {
  const named = assets.find((a) => a.id === asset)
  if (named) return { symbol: named.label, decimals: named.decimals }
  if (asset === HBAR) return { symbol: HBAR, decimals: 8 }
  return tokens.get(asset) ?? { symbol: `${asset} (smallest units)`, decimals: 0 }
}

/** Line is one side of a comparison, already formatted for people. */
export interface Line {
  at: string
  source: string
  sent: string | null
  received: string | null
  fee: string | null
  note: string
}

export type FindingDetail = Finding & {
  fileLines: Line[]
  chainLines: Line[]
  transactionIds: string[]
  /** assets are the tokens that moved, without HBAR. */
  assets: string[]
}

/** detailFindings attaches the exact file rows and chain events that each finding compares. */
export function detailFindings(job: Job, ledger: Ledger): FindingDetail[] {
  const rows = new Map(ledger.statement.rows.map((row) => [row.number, row]))
  const events = new Map(ledger.events.map((event) => [event.id, event]))
  const amount = (value: Entry['sent']) => {
    if (!value) return null
    const { symbol, decimals } = describe(value.asset, job.mapping.assets, ledger.tokens)
    return `${formatUnits(value.units, decimals)} ${symbol}`
  }
  const line = (entry: Entry, at: string, source: string, note: string): Line => ({
    at,
    source,
    sent: amount(entry.sent),
    received: amount(entry.received),
    fee: amount(entry.fee),
    note,
  })
  const chainLines = (event: ChainEvent): Line[] => {
    const at = new Date(Number(event.consensusTimestamp) * 1000).toISOString()
    const note = event.result === 'SUCCESS' ? event.name : `${event.name} ${event.result}`
    if (event.entries) {
      return event.entries.map((e) => line(e, at, event.consensusTimestamp, e.tag || note))
    }
    // Without one accounting meaning, show each exact movement on its own line.
    return [...event.delta].map(([asset, units]) => {
      const value = { asset, units: units < 0n ? -units : units }
      const sent = units < 0n ? value : null
      const movement = { sent, received: sent ? null : value, fee: null, tag: '' }
      return line(movement, at, event.consensusTimestamp, note)
    })
  }
  const cited = (finding: Finding) => finding.events.flatMap((id) => events.get(id) ?? [])
  return ledger.reconciliation.findings.map((finding) => ({
    ...finding,
    transactionIds: cited(finding).map((event) => event.transactionId),
    assets: [...new Set(cited(finding).flatMap((event) => [...event.delta.keys()]))].filter(
      (asset) => asset !== HBAR,
    ),
    fileLines: finding.rows.flatMap((number) => {
      const row = rows.get(number)
      const at = row && new Date(row.atSeconds * 1000).toISOString()
      return row && at ? [line(row, at, `row ${number}`, row.description)] : []
    }),
    chainLines: cited(finding).flatMap(chainLines),
  }))
}
