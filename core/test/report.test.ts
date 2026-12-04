import { expect, test } from 'vitest'
import { HBAR } from '../src/amount.ts'
import { applyCorrections, koinlyCsv } from '../src/report.ts'
import { event, exportRows, START } from './history.ts'

const ASSETS = [{ label: 'HBAR', id: HBAR, decimals: 8 }]

test('neutralises spreadsheet formulas in customer text and quotes separators', () => {
  const rows = exportRows([event(START, -100_000_000n)], true)
  const lines = rows.map((row) => ({ ...row, source: '', description: '=HYPERLINK("x"),1' }))
  const csv = koinlyCsv(lines, ASSETS)
  expect(csv.split('\r\n')[1]).toBe(
    `2026-09-21 14:13:20,1,HBAR,,,0.000002,HBAR,,,,"'=HYPERLINK(""x""),1",0.0.1001-1789999998-000000000`,
  )
})

test('a replaced row keeps the description the customer wrote', () => {
  const chain = event(START, -1000n)
  const rows = exportRows([chain], true).map((row) => ({ ...row, description: 'Rent', fee: null }))
  const finding = {
    id: 'f',
    type: 'fee_conflict' as const,
    reason: 'values_differ_from_chain' as const,
    rows: [2],
    events: [chain.consensusTimestamp],
    correction: { removeRows: [2], addEvents: [chain.consensusTimestamp] },
    automatic: false,
  }
  expect(applyCorrections(rows, [chain], [finding], new Map()).unresolved).toEqual([finding])
  const accepted = applyCorrections(rows, [chain], [finding], new Map([['f', 'accept']]))
  expect(accepted.lines).toMatchObject([{ description: 'Rent', fee: { units: 200n } }])
  const kept = applyCorrections(rows, [chain], [finding], new Map([['f', 'keep_original']]))
  expect(kept.lines).toMatchObject([{ fee: null }])
  expect(kept.unresolved).toEqual([])
})
