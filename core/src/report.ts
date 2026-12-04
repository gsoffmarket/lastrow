import { type Delta, formatUnits, sumDeltas } from './amount.ts'
import { type ChainEvent, type Entry, entryDelta } from './chain.ts'
import type { Finding } from './reconcile.ts'
import type { Asset, Row } from './statement.ts'

/**
 * KOINLY_HEADER is the Koinly universal template. The column names come from the published article
 * and have not been confirmed by a real import yet; see docs/architecture.md.
 */
export const KOINLY_HEADER = [
  'Date',
  'Sent Amount',
  'Sent Currency',
  'Received Amount',
  'Received Currency',
  'Fee Amount',
  'Fee Currency',
  'Net Worth Amount',
  'Net Worth Currency',
  'Tag',
  'Description',
  'TxHash',
]

/** Decision is the customer's choice on one finding. Without one, only automatic corrections apply. */
export type Decision = 'accept' | 'keep_original'

/** Line is one row of the repaired file, with the evidence that put it there. */
export type Line = Omit<Row, 'number'> & { source: string }

export interface Repair {
  lines: Line[]
  applied: Finding[]
  unresolved: Finding[]
}

/** applyCorrections builds the repaired history. Rows without an applied correction stay as they were. */
export function applyCorrections(
  rows: Row[],
  events: ChainEvent[],
  findings: Finding[],
  decisions: Map<string, Decision>,
): Repair {
  const isApplied = (finding: Finding) => {
    if (!finding.correction) return false
    const decision = decisions.get(finding.id)
    return decision === undefined ? finding.automatic : decision === 'accept'
  }
  const applied = findings.filter(isApplied)
  const unresolved = findings.filter((f) => !isApplied(f) && decisions.get(f.id) === undefined)

  const rowsByNumber = new Map(rows.map((row) => [row.number, row]))
  const eventsByTime = new Map(events.map((event) => [event.consensusTimestamp, event]))
  const removed = new Set(applied.flatMap((finding) => finding.correction?.removeRows ?? []))
  const lines: Line[] = rows
    .filter((row) => !removed.has(row.number))
    .map(({ number, ...row }) => ({ ...row, source: `row ${number}` }))

  for (const { correction } of applied) {
    if (!correction) continue
    const replaced = correction.removeRows.length === 1 ? correction.removeRows[0] : undefined
    const original = replaced === undefined ? undefined : rowsByNumber.get(replaced)
    for (const timestamp of correction.addEvents) {
      const event = eventsByTime.get(timestamp)
      if (!event?.entries) throw new Error(`correction cites unusable event ${timestamp}`)
      for (const [i, entry] of event.entries.entries()) {
        lines.push(toLine(event, entry, i === 0 ? original : undefined))
      }
    }
  }
  lines.sort((a, b) => a.atSeconds - b.atSeconds || (a.source < b.source ? -1 : 1))
  return { lines, applied, unresolved }
}

/** toLine keeps the labels the customer wrote on the row being replaced; the chain only knows amounts. */
function toLine(event: ChainEvent, entry: Entry, original: Row | undefined): Line {
  return {
    ...entry,
    tag: entry.tag || (original?.tag ?? ''),
    description: original?.description ?? '',
    netWorthAmount: '',
    netWorthCurrency: '',
    atSeconds: Number(event.consensusTimestamp.split('.')[0]),
    txRef: event.transactionId,
    source: `chain ${event.consensusTimestamp}`,
  }
}

/** linesDelta is the net movement of a set of accounting lines. */
export function linesDelta(lines: Entry[]): Delta {
  return sumDeltas(lines.map(entryDelta))
}

/** koinlyCsv writes lines in the Koinly universal format. */
export function koinlyCsv(lines: Line[], assets: Asset[]): string {
  const assetById = new Map(assets.map((asset) => [asset.id, asset]))
  const amountCells = (amount: Entry['sent']) => {
    if (!amount) return ['', '']
    const asset = assetById.get(amount.asset)
    if (!asset) throw new Error(`no currency name for asset ${amount.asset}`)
    return [formatUnits(amount.units, asset.decimals), textCell(asset.label)]
  }
  const records = lines.map((line) => [
    utc(line.atSeconds),
    ...amountCells(line.sent),
    ...amountCells(line.received),
    ...amountCells(line.fee),
    textCell(line.netWorthAmount),
    textCell(line.netWorthCurrency),
    textCell(line.tag),
    textCell(line.description),
    textCell(line.txRef),
  ])
  return csv([KOINLY_HEADER, ...records])
}

/** changesCsv lists every applied correction with its evidence. */
export function changesCsv(applied: Finding[]): string {
  const records = applied.map((f) => [
    f.type,
    f.reason,
    (f.correction?.removeRows ?? []).join(' '),
    (f.correction?.addEvents ?? []).join(' '),
    f.events.join(' '),
    f.automatic ? 'rule' : 'reviewer',
  ])
  const header = ['Type', 'Reason', 'Rows removed', 'Chain events added', 'Evidence', 'Approved by']
  return csv([header, ...records])
}

/** unresolvedCsv lists what still needs a person, including rows that could not be read at all. */
export function unresolvedCsv(
  unresolved: Finding[],
  invalid: { number: number; error: string }[],
): string {
  return csv([
    ['Type', 'Reason', 'Rows', 'Chain events'],
    ...unresolved.map((f) => [f.type, f.reason, f.rows.join(' '), f.events.join(' ')]),
    ...invalid.map((row) => ['unreadable_row', row.error, String(row.number), '']),
  ])
}

function utc(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 19).replace('T', ' ')
}

/** textCell stops a spreadsheet from running customer text as a formula. */
function textCell(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
}

function csv(records: string[][]): string {
  const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)
  return records.map((record) => `${record.map(quote).join(',')}\r\n`).join('')
}
