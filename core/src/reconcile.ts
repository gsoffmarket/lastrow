/**
 * Reconciliation compares the rows for one account with what the chain did to it.
 *
 * Matching runs from strongest evidence to weakest: a shared transaction reference, then a unique
 * pair with the same exact movement at nearly the same time. Whatever is left becomes a finding.
 * An event is only proposed as missing when no leftover row could be a distorted copy of it.
 * Otherwise the repair would count one movement twice, which is worse than the original gap.
 */
import { type Delta, deltaKey, HBAR, sumDeltas } from './amount.ts'
import { type ChainEvent, entryDelta, normalizeReference } from './chain.ts'
import type { Row } from './statement.ts'

/** MATCH_WINDOW_SECONDS allows for exports that round times or record submission time. */
export const MATCH_WINDOW_SECONDS = 120
// How much of a file has to match the ledger to the second before its clock is trusted.
const CLOCK_ROWS_MIN = 10
const CLOCK_SHARE_MIN = 0.95
// The largest UTC offset in use. Rows this far from an identical event suggest a wrong timezone.
const TIMEZONE_SHIFT_SECONDS = 14 * 3600

export type FindingType =
  | 'missing'
  | 'duplicate'
  | 'amount_conflict'
  | 'asset_conflict'
  | 'fee_conflict'
  | 'ambiguous'
  | 'not_on_chain'

export type Reason =
  | 'on_chain_not_in_file'
  | 'trade_on_chain'
  | 'exchange_needs_review'
  | 'unsupported_movement'
  | 'asset_not_in_file'
  | 'repeated_row_same_transaction'
  | 'repeated_row_same_movement'
  | 'values_differ_from_chain'
  | 'several_possible_matches'
  | 'same_amount_at_another_time'
  | 'reference_points_elsewhere'
  | 'no_chain_record'
  | 'chain_history_incomplete'

/** Correction replaces rows of the file with events from the chain. Either side may be empty. */
export interface Correction {
  removeRows: number[]
  addEvents: string[]
}

export interface Finding {
  /** id depends only on the evidence, so decisions survive a re-run. */
  id: string
  type: FindingType
  reason: Reason
  rows: number[]
  events: string[]
  correction: Correction | null
  /** automatic corrections are proven by exact chain evidence and apply unless rejected. */
  automatic: boolean
}

export interface Reconciliation {
  matchedRows: number[]
  outOfScopeRows: number[]
  findings: Finding[]
}

export interface Scope {
  /** fromSeconds is inclusive and toSeconds is exclusive. */
  fromSeconds: number
  toSeconds: number
}

interface Input {
  events: ChainEvent[]
  rows: Row[]
  scope: Scope
  /** assets are the asset IDs the file has names for; others cannot be written back to it. */
  assets: Set<string>
  isHistoryComplete: boolean
}

const secondsOf = (event: ChainEvent) => Number(event.consensusTimestamp.split('.')[0])
const rowsDelta = (rows: Row[]) => sumDeltas(rows.map(entryDelta))
const eventsDelta = (events: ChainEvent[]) => sumDeltas(events.map((event) => event.delta))

function rowFingerprint(row: Row): string {
  return `${row.atSeconds}/${deltaKey(entryDelta(row))}/${row.txRef}`
}

function groupBy<T>(items: Iterable<T>, keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

/** nearby indexes items by time so that each lookup reads only its own few minutes. */
function nearby<T>(
  items: T[],
  secondsAt: (item: T) => number,
  window: number,
): (seconds: number) => T[] {
  const bucketOf = (seconds: number) => Math.floor(seconds / MATCH_WINDOW_SECONDS)
  const buckets = groupBy(items, (item) => String(bucketOf(secondsAt(item))))
  return (seconds) =>
    [-1, 0, 1]
      .flatMap((step) => buckets.get(String(bucketOf(seconds) + step)) ?? [])
      .filter((item) => Math.abs(secondsAt(item) - seconds) <= window)
}

/** reconcile is deterministic: the same events, rows and scope always give the same findings. */
export function reconcile(input: Input): Reconciliation {
  const { events, scope, assets, isHistoryComplete } = input
  const inScope = (seconds: number) => seconds >= scope.fromSeconds && seconds < scope.toSeconds
  const matched = new Set<number>()
  const claimed = new Set<ChainEvent>()
  const findings: Finding[] = []

  const report = (
    type: FindingType,
    reason: Reason,
    rows: Row[],
    evidence: ChainEvent[],
    correction: Correction | null = null,
    automatic = false,
  ) => {
    for (const event of evidence) claimed.add(event)
    const rowNumbers = rows.map((row) => row.number).sort((a, b) => a - b)
    const eventIds = evidence.map((event) => event.id).sort()
    const id = `${type}:${rowNumbers.join(',')}:${eventIds.join(',')}`
    const finding = { id, type, reason, rows: rowNumbers, events: eventIds }
    findings.push({ ...finding, correction, automatic })
  }

  const replacement = (rows: Row[], evidence: ChainEvent[]): Correction | null => {
    const canWrite = evidence.every((event) => event.entries && usesOnly(event, assets))
    if (!canWrite) return null
    return {
      removeRows: rows.map((row) => row.number),
      addEvents: evidence.map((event) => event.id),
    }
  }

  // Pass 1: rows that name their transaction. Child records share their parent's transaction ID.
  const byTransaction = groupBy(events, (event) => event.transactionId)
  const transactionOf = new Map<string, string>()
  for (const event of events) {
    for (const ref of [event.transactionId, event.consensusTimestamp, event.hash]) {
      transactionOf.set(ref, event.transactionId)
    }
  }
  const unreferenced: Row[] = []
  const referenced: Row[] = []
  for (const row of input.rows) {
    const ref = normalizeReference(row.txRef)
    if (ref !== null && transactionOf.has(ref)) referenced.push(row)
    else unreferenced.push(row)
  }
  const transactionOfRow = (row: Row) =>
    transactionOf.get(normalizeReference(row.txRef) ?? '') ?? ''
  for (const [transactionId, rows] of groupBy(referenced, transactionOfRow)) {
    const evidence = byTransaction.get(transactionId) ?? []
    const target = deltaKey(eventsDelta(evidence))
    if (deltaKey(rowsDelta(rows)) === target) {
      for (const event of evidence) claimed.add(event)
      for (const row of rows) matched.add(row.number)
      continue
    }
    const copies = [...groupBy(rows, rowFingerprint).values()]
    const originals = copies.map((group) => group[0] as Row)
    if (originals.length < rows.length && deltaKey(rowsDelta(originals)) === target) {
      const extras = copies.flatMap((group) => group.slice(1))
      for (const row of originals) matched.add(row.number)
      const removal = { removeRows: extras.map((row) => row.number), addEvents: [] }
      report('duplicate', 'repeated_row_same_transaction', extras, evidence, removal, true)
      continue
    }
    const type = conflictType(rowsDelta(rows), evidence)
    report(type, 'values_differ_from_chain', rows, evidence, replacement(rows, evidence))
  }

  // Pass 2: exact movement at nearly the same time, accepted only when the pair is unique both ways.
  const outOfScopeRows = unreferenced.filter((row) => !inScope(row.atSeconds))
  const open = unreferenced.filter((row) => inScope(row.atSeconds))
  const movementOfEvent = new Map(events.map((event) => [event, deltaKey(event.delta)]))
  const movementOfRow = new Map(open.map((row) => [row, deltaKey(entryDelta(row))]))
  const eventsInWindow = nearby(events, secondsOf, MATCH_WINDOW_SECONDS)
  const matchesNear = open
    .map((row) => ({
      row,
      matches: eventsInWindow(row.atSeconds).filter(
        (event) => movementOfEvent.get(event) === movementOfRow.get(row),
      ),
    }))
    .filter(({ matches }) => matches.length > 0)
  const exact = matchesNear.filter(({ row, matches }) =>
    matches.some((event) => secondsOf(event) === row.atSeconds),
  )
  // A file that agrees with the ledger to the second can tell equal payments apart by their time.
  const isClockExact =
    exact.length >= CLOCK_ROWS_MIN && exact.length >= matchesNear.length * CLOCK_SHARE_MIN
  const window = isClockExact ? 0 : MATCH_WINDOW_SECONDS
  const eventsNear = nearby(events, secondsOf, window)
  const rowsNear = nearby(open, (row) => row.atSeconds, window)
  const claimedByReference = new Set(claimed)

  // Some exports write one transaction as several lines, such as a payment and its staking reward.
  const splitLines = new Map<ChainEvent, string[]>()
  for (const event of events) {
    const lines = (event.entries ?? []).map((entry) => deltaKey(entryDelta(entry)))
    if (lines.length > 1 && !claimedByReference.has(event)) splitLines.set(event, lines)
  }
  for (const [event, lines] of splitLines) {
    const near = rowsNear(secondsOf(event)).filter((row) => normalizeReference(row.txRef) === null)
    const parts = lines.map((line) => near.filter((row) => movementOfRow.get(row) === line))
    const isOnlySource = (row: Row) => {
      const movement = movementOfRow.get(row) as string
      const sources = eventsNear(row.atSeconds).filter(
        (e) => movementOfEvent.get(e) === movement || splitLines.get(e)?.includes(movement),
      )
      return sources.length === 1
    }
    if (parts.every((rows) => rows.length === 1 && rows.every(isOnlySource))) {
      claimed.add(event)
      for (const row of parts.flat()) matched.add(row.number)
    }
  }

  const undecided: Row[] = []
  const single = open.filter((row) => !matched.has(row.number))
  for (const [movement, rows] of groupBy(single, (row) => movementOfRow.get(row) as string)) {
    const crowded: Row[] = []
    const crowdedEvents = new Set<ChainEvent>()
    for (const row of rows) {
      const near = eventsNear(row.atSeconds).filter(
        (event) => movementOfEvent.get(event) === movement && !claimedByReference.has(event),
      )
      const only = near.length === 1 ? (near[0] as ChainEvent) : null
      const isUnique =
        only !== null &&
        rowsNear(secondsOf(only)).filter((other) => movementOfRow.get(other) === movement)
          .length === 1
      if (isUnique && normalizeReference(row.txRef) === null) {
        matched.add(row.number)
        claimed.add(only)
      } else if (isUnique) {
        report('ambiguous', 'reference_points_elsewhere', [row], [only])
      } else if (near.length > 0) {
        crowded.push(row)
        for (const event of near) crowdedEvents.add(event)
      } else {
        undecided.push(row)
      }
    }
    if (crowded.length > 0) {
      report('ambiguous', 'several_possible_matches', crowded, [...crowdedEvents])
    }
  }

  // Pass 3: rows with no exact partner. Each one may be a distorted copy of an unclaimed event.
  const byMovement = groupBy(events, (event) => movementOfEvent.get(event) as string)
  const unexplained: Row[] = []
  for (const row of undecided) {
    const sameMovement = byMovement.get(movementOfRow.get(row) as string) ?? []
    const distance = (event: ChainEvent) => Math.abs(secondsOf(event) - row.atSeconds)
    const twin = sameMovement.find((e) => claimed.has(e) && distance(e) <= window)
    if (twin) {
      const removal = { removeRows: [row.number], addEvents: [] }
      report('duplicate', 'repeated_row_same_movement', [row], [twin], removal)
      continue
    }
    const shifted = sameMovement.filter(
      (event) => !claimed.has(event) && distance(event) <= TIMEZONE_SHIFT_SECONDS,
    )
    if (shifted.length > 0) report('ambiguous', 'same_amount_at_another_time', [row], shifted)
    else unexplained.push(row)
  }
  for (const row of unexplained) {
    const delta = entryDelta(row)
    const near = eventsNear(row.atSeconds).filter(
      (event) => !claimed.has(event) && overlaps(delta, event.delta),
    )
    if (near.length === 1) {
      const type = conflictType(delta, near)
      report(type, 'values_differ_from_chain', [row], near, replacement([row], near))
    } else if (near.length > 1) {
      report('ambiguous', 'several_possible_matches', [row], near)
    } else {
      const reason = isHistoryComplete ? 'no_chain_record' : 'chain_history_incomplete'
      report('not_on_chain', reason, [row], [])
    }
  }

  for (const event of events) {
    if (claimed.has(event) || !inScope(secondsOf(event))) continue
    const correction = replacement([], [event])
    if (correction) {
      const reason = event.exchange ? 'exchange_needs_review' : 'on_chain_not_in_file'
      report('missing', reason, [], [event], correction, !event.exchange)
    } else {
      const reason = event.entries ? 'asset_not_in_file' : 'unsupported_movement'
      report('missing', reason, [], [event])
    }
  }

  return {
    matchedRows: [...matched].sort((a, b) => a - b),
    outOfScopeRows: outOfScopeRows.map((row) => row.number),
    findings,
  }
}

function usesOnly(event: ChainEvent, assets: Set<string>): boolean {
  return [...event.delta.keys()].every((asset) => assets.has(asset))
}

/** overlaps reports whether two movements share an asset moving in the same direction. */
function overlaps(a: Delta, b: Delta): boolean {
  return [...a].some(([asset, units]) => {
    const other = b.get(asset)
    return other !== undefined && other > 0n === units > 0n
  })
}

function conflictType(file: Delta, evidence: ChainEvent[]): FindingType {
  const chain = eventsDelta(evidence)
  const assets = new Set([...file.keys(), ...chain.keys()])
  const differing = [...assets].filter((asset) => file.get(asset) !== chain.get(asset))
  const fees = evidence
    .flatMap((event) => event.entries ?? [])
    .reduce((sum, e) => sum + ((e.tag === 'cost' ? e.sent : e.fee)?.units ?? 0n), 0n)
  const isMissingFee =
    differing.length === 1 &&
    differing[0] === HBAR &&
    (file.get(HBAR) ?? 0n) - (chain.get(HBAR) ?? 0n) === fees
  if (isMissingFee) return 'fee_conflict'
  const hasSameAssets = file.size === chain.size && [...file.keys()].every((a) => chain.has(a))
  return hasSameAssets ? 'amount_conflict' : 'asset_conflict'
}
