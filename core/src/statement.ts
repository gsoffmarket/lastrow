import { parse } from 'csv-parse/sync'
import { type Amount, parseUnits } from './amount.ts'
import type { Entry } from './chain.ts'

export const MAX_FILE_BYTES = 20 * 1024 * 1024
export const MAX_ROWS = 100_000
const MAX_CELL_CHARS = 10_000

/** COLUMNS are the meanings a column of the customer's file can have. */
export const COLUMNS = [
  'date',
  'account',
  'sentAmount',
  'sentCurrency',
  'receivedAmount',
  'receivedCurrency',
  'feeAmount',
  'feeCurrency',
  'netWorthAmount',
  'netWorthCurrency',
  'tag',
  'description',
  'txRef',
] as const
export type Column = (typeof COLUMNS)[number]

/** Asset ties a currency name used in the file to one exact on-chain asset. */
export interface Asset {
  label: string
  id: string
  decimals: number
}

/** Mapping says how to read a customer's file. The same bytes and mapping always give the same rows. */
export interface Mapping {
  columns: Partial<Record<Column, string>>
  timezone: string
  dateOrder: 'ymd' | 'dmy' | 'mdy'
  decimalSeparator: '.' | ','
  /** feeIncluded is true when the sent amount already contains the fee. */
  feeIncluded: boolean
  assets: Asset[]
  /** accounts ties wallet names in the account column to account IDs. Without that column, it has one. */
  accounts: { label: string; id: string }[]
}

/** Row is one accounting line from the customer's file. */
export interface Row extends Entry {
  /** number is the 1-based record in the file, counting the header as 1. */
  number: number
  account: string
  atSeconds: number
  txRef: string
  description: string
  netWorthAmount: string
  netWorthCurrency: string
}

export type RowError =
  | 'unmapped_account'
  | 'bad_date'
  | 'ambiguous_date'
  | 'bad_amount'
  | 'unmapped_asset'
  | 'no_amount'

export interface Statement {
  rows: Row[]
  invalid: { number: number; error: RowError; cells: string[] }[]
}

export interface Table {
  header: string[]
  records: string[][]
}

/** StatementError is a problem with the file itself, with a message the customer can act on. */
export class StatementError extends Error {}

/** readTable parses CSV bytes without interpreting any value. */
export function readTable(bytes: Uint8Array): Table {
  if (bytes.byteLength > MAX_FILE_BYTES) throw new StatementError('The file is larger than 20 MiB.')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new StatementError('This is not a readable text file. Export it again as CSV UTF-8.')
  }
  const firstLine = text.slice(0, text.search(/\r?\n|$/))
  const delimiter = [',', ';', '\t'].reduce((best, candidate) =>
    firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best,
  )

  let records: string[][]
  try {
    records = parse(text, {
      delimiter,
      relax_column_count_less: true,
      skip_empty_lines: true,
      max_record_size: COLUMNS.length * MAX_CELL_CHARS,
      to: MAX_ROWS + 2,
    })
  } catch (error) {
    throw new StatementError(`The file is not valid CSV. ${(error as Error).message}`)
  }
  const header = (records.shift() ?? []).map((name) => name.trim())
  if (header.length < 2)
    throw new StatementError(
      'The first row of the file must name its columns, such as Date and Sent Amount.',
    )
  const repeated = header.find((name, i) => name !== '' && header.indexOf(name) !== i)
  if (repeated)
    throw new StatementError(`The column "${repeated}" appears more than once. Rename one of them.`)
  if (records.length > MAX_ROWS) {
    throw new StatementError(`The file has more than ${MAX_ROWS} rows. Split it by date.`)
  }
  return { header, records }
}

const KNOWN_HEADERS: Record<Column, string[]> = {
  date: ['date', 'date (utc)', 'timestamp'],
  account: ['account', 'account id', 'wallet'],
  sentAmount: ['sent amount'],
  sentCurrency: ['sent currency'],
  receivedAmount: ['received amount'],
  receivedCurrency: ['received currency'],
  feeAmount: ['fee amount'],
  feeCurrency: ['fee currency'],
  netWorthAmount: ['net worth amount'],
  netWorthCurrency: ['net worth currency'],
  tag: ['tag', 'label'],
  description: ['description'],
  txRef: ['txhash', 'tx hash', 'transaction id'],
}

/** detectColumns recognises Koinly column names. Anything else is left for the customer to map. */
export function detectColumns(header: string[]): Mapping['columns'] {
  const columns: Mapping['columns'] = {}
  for (const column of COLUMNS) {
    const name = header.find((h) => KNOWN_HEADERS[column].includes(h.toLowerCase()))
    if (name !== undefined) columns[column] = name
  }
  return columns
}

/** valuesIn lists the distinct values of some columns, so each name can be tied to something exact. */
export function valuesIn(table: Table, names: (string | undefined)[]): string[] {
  const indexes = names.map((name) => table.header.indexOf(name ?? '')).filter((i) => i >= 0)
  const values = new Set<string>()
  for (const record of table.records) {
    for (const index of indexes) {
      const value = record[index]?.trim()
      if (value) values.add(value)
    }
  }
  return [...values].sort()
}

/** readStatement turns a parsed table into accounting lines. Unreadable rows are reported, never dropped. */
export function readStatement(table: Table, mapping: Mapping): Statement {
  const indexes = new Map(COLUMNS.map((c) => [c, table.header.indexOf(mapping.columns[c] ?? '')]))
  const assets = new Map(mapping.assets.map((asset) => [asset.label, asset]))
  const accounts = new Map(mapping.accounts.map(({ label, id }) => [label, id]))
  const toUtc = utcConverter(mapping.timezone)
  const statement: Statement = { rows: [], invalid: [] }

  for (const [i, record] of table.records.entries()) {
    const cell = (column: Column) => record[indexes.get(column) ?? -1]?.trim() ?? ''
    const amount = (value: Column, currency: Column) =>
      readAmount(cell(value), cell(currency), assets, mapping.decimalSeparator)
    const account = mapping.columns.account
      ? accounts.get(cell('account'))
      : mapping.accounts[0]?.id
    const atSeconds = readDate(cell('date'), mapping.dateOrder, toUtc)
    const sent = amount('sentAmount', 'sentCurrency')
    const received = amount('receivedAmount', 'receivedCurrency')
    const fee = amount('feeAmount', 'feeCurrency')

    const number = i + 2
    const error = [account ? null : 'unmapped_account', atSeconds, sent, received, fee].find(
      (value) => typeof value === 'string',
    )
    if (!account || error !== undefined || (!sent && !received && !fee)) {
      statement.invalid.push({ number, error: (error ?? 'no_amount') as RowError, cells: record })
      continue
    }
    const row: Row = {
      number,
      account,
      atSeconds: atSeconds as number,
      sent: sent as Amount | null,
      received: received as Amount | null,
      fee: fee as Amount | null,
      tag: cell('tag'),
      txRef: cell('txRef'),
      description: cell('description'),
      netWorthAmount: cell('netWorthAmount'),
      netWorthCurrency: cell('netWorthCurrency'),
    }
    if (mapping.feeIncluded && row.sent && row.fee?.asset === row.sent.asset) {
      const principal = row.sent.units - row.fee.units
      row.sent = principal > 0n ? { asset: row.sent.asset, units: principal } : null
    }
    statement.rows.push(row)
  }
  return statement
}

function readAmount(
  text: string,
  label: string,
  assets: Map<string, Asset>,
  separator: Mapping['decimalSeparator'],
): Amount | RowError | null {
  if (text === '') return null
  const plain = removeGrouping(text.replace(/^-/, ''), separator)
  if (plain === null) return 'bad_amount'
  if (/^0*(\.0*)?$/.test(plain)) return /\d/.test(plain) ? null : 'bad_amount'
  const asset = assets.get(label)
  if (!asset) return 'unmapped_asset'
  const units = parseUnits(plain, asset.decimals)
  return units === null ? 'bad_amount' : { asset: asset.id, units }
}

/** removeGrouping accepts thousands separators only in their proper places, so "1,5" never reads as 15. */
function removeGrouping(text: string, separator: Mapping['decimalSeparator']): string | null {
  const [whole = '', fraction, ...rest] = text.split(separator)
  const group = separator === '.' ? ',' : '.'
  const groups = whole.split(group)
  const isValid =
    groups.length === 1 || groups.every((g, i) => (i === 0 ? /^\d{1,3}$/ : /^\d{3}$/).test(g))
  if (!isValid || rest.length > 0) return null
  return fraction === undefined ? groups.join('') : `${groups.join('')}.${fraction}`
}

type ToUtc = (localMs: number) => number | RowError

function readDate(text: string, order: Mapping['dateOrder'], toUtc: ToUtc): number | RowError {
  const match =
    /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|UTC)?$/i.exec(
      text,
    )
  if (!match) return 'bad_date'
  const [a, b, c] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const [year, month, day] = order === 'ymd' ? [a, b, c] : order === 'dmy' ? [c, b, a] : [c, a, b]
  const [hour, minute, second] = [match[4], match[5], match[6]].map((part) => Number(part ?? 0))
  const localMs = Date.UTC(year, month - 1, day, hour, minute, second)
  const date = new Date(localMs)
  const isReal = date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  if (!isReal || year < 2000 || (hour ?? 0) > 23 || (minute ?? 0) > 59) return 'bad_date'
  const utcMs = match[7] ? localMs : toUtc(localMs)
  return typeof utcMs === 'number' ? utcMs / 1000 : utcMs
}

/**
 * utcConverter returns a function from local wall time to UTC. A wall time that daylight saving
 * skips or repeats has no single UTC value, so it is reported instead of guessed.
 */
function utcConverter(timezone: string): ToUtc {
  if (timezone === 'UTC') return (localMs) => localMs
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    timeZoneName: 'longOffset',
  })
  const offsetAt = (utcMs: number) => {
    const name = format.formatToParts(utcMs).find((part) => part.type === 'timeZoneName')?.value
    const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name ?? '')
    if (!match) return 0
    return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) * 60_000
  }
  const dayMs = 86_400_000
  return (localMs) => {
    const offsets = new Set([offsetAt(localMs - dayMs), offsetAt(localMs + dayMs)])
    const matches = [...offsets].map((o) => localMs - o).filter((t) => t + offsetAt(t) === localMs)
    return matches.length === 1 ? (matches[0] as number) : 'ambiguous_date'
  }
}
