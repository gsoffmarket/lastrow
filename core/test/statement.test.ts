import { expect, test } from 'vitest'
import { HBAR } from '../src/amount.ts'
import { detectColumns, type Mapping, readStatement, readTable } from '../src/statement.ts'

const HEADER =
  'Date,Sent Amount,Sent Currency,Received Amount,Received Currency,Fee Amount,Fee Currency'

function read(lines: string[], overrides: Partial<Mapping> = {}) {
  const table = readTable(Buffer.from([HEADER, ...lines].join('\n')))
  return readStatement(table, {
    columns: detectColumns(table.header),
    timezone: 'UTC',
    dateOrder: 'ymd',
    decimalSeparator: '.',
    feeIncluded: false,
    assets: [{ label: 'HBAR', id: HBAR, decimals: 8 }],
    accounts: [{ label: '', id: '0.0.1001' }],
    ...overrides,
  })
}

test('reads a Koinly line exactly', () => {
  const { rows } = read(['2026-11-01 10:00:05,"1,234.5",HBAR,,,0.001,HBAR'])
  expect(rows[0]).toMatchObject({
    number: 2,
    atSeconds: Date.UTC(2026, 10, 1, 10, 0, 5) / 1000,
    sent: { asset: HBAR, units: 123_450_000_000n },
    received: null,
    fee: { asset: HBAR, units: 100_000n },
  })
})

test.each([
  ['2026-02-30 10:00:00,1,HBAR,,,,', 'bad_date'],
  ['2026-02-01 10:00:00,"1,5",HBAR,,,,', 'bad_amount'],
  ['2026-02-01 10:00:00,1.123456789,HBAR,,,,', 'bad_amount'],
  ['2026-02-01 10:00:00,1,USDC,,,,', 'unmapped_asset'],
  ['2026-02-01 10:00:00,,,,,,', 'no_amount'],
])('reports %j as %s and keeps it', (line, error) => {
  const { rows, invalid } = read([line])
  expect(rows).toEqual([])
  expect(invalid).toMatchObject([{ number: 2, error }])
})

test('converts local time and rejects an hour that daylight saving repeats', () => {
  const { rows, invalid } = read(
    [
      '2026-07-01 12:00:00,1,HBAR,,,,',
      '2026-11-01 01:30:00,1,HBAR,,,,',
      '2026-03-08 02:30:00,1,HBAR,,,,',
    ],
    { timezone: 'America/New_York' },
  )
  expect(rows.map((row) => row.atSeconds)).toEqual([Date.UTC(2026, 6, 1, 16) / 1000])
  expect(invalid.map((row) => row.error)).toEqual(['ambiguous_date', 'ambiguous_date'])
})

test('reads the account of each row and keeps rows that name an unknown one', () => {
  const table = readTable(
    Buffer.from(`Wallet,${HEADER}\nMain,2026-02-01,1,HBAR,,,,\nOld,2026-02-01,1,HBAR,,,,`),
  )
  const { rows, invalid } = readStatement(table, {
    ...{ columns: detectColumns(table.header), timezone: 'UTC', dateOrder: 'ymd' },
    ...{ decimalSeparator: '.', feeIncluded: false },
    assets: [{ label: 'HBAR', id: HBAR, decimals: 8 }],
    accounts: [{ label: 'Main', id: '0.0.7' }],
  })
  expect(rows.map((row) => row.account)).toEqual(['0.0.7'])
  expect(invalid).toMatchObject([{ number: 3, error: 'unmapped_account' }])
})

test('takes an included fee out of the sent amount', () => {
  const { rows } = read(['2026-02-01 10:00:00,10,HBAR,,,1,HBAR'], { feeIncluded: true })
  expect(rows[0]?.sent?.units).toBe(900_000_000n)
})

test.each([
  [Buffer.from([0xff, 0xfe, 0x41]), /UTF-8/],
  [Buffer.from('Date,Date\n1,2'), /more than once/],
  [Buffer.from('just text'), /must name its columns/],
  [Buffer.from('a,b\n"unclosed,2'), /not valid CSV/],
])('rejects a file it cannot read safely', (bytes, message) => {
  expect(() => readTable(bytes)).toThrow(message)
})
