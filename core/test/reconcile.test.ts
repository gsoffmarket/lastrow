import fc from 'fast-check'
import { expect, test } from 'vitest'
import { deltaKey, HBAR, sumDeltas } from '../src/amount.ts'
import type { ChainEvent } from '../src/chain.ts'
import { reconcile } from '../src/reconcile.ts'
import { applyCorrections, linesDelta } from '../src/report.ts'
import type { Row } from '../src/statement.ts'
import { ACCOUNT, event, exportRows, START } from './history.ts'

const DAY = 86_400

function run(events: ChainEvent[], rows: Row[], isHistoryComplete = true) {
  const scope = { fromSeconds: START - DAY, toSeconds: START + 400 * DAY }
  const result = reconcile({ events, rows, scope, assets: new Set([HBAR]), isHistoryComplete })
  return { ...result, repair: applyCorrections(rows, events, result.findings, new Map()) }
}

const summary = (findings: { type: string; reason: string; automatic: boolean }[]) =>
  findings.map((f) => `${f.type} ${f.reason}${f.automatic ? ' auto' : ''}`)

test('restores the exact on-chain total after random omissions and repeats', () => {
  const history = fc.uniqueArray(
    fc.record({
      at: fc.integer({ min: 0, max: 300 * DAY }),
      units: fc.bigInt(-(10n ** 12n), 10n ** 12n),
      copies: fc.integer({ min: 0, max: 3 }),
    }),
    { selector: (item) => item.at, maxLength: 40 },
  )
  fc.assert(
    fc.property(history, (items) => {
      const events = items.map((item) => event(START + item.at, item.units))
      const rows = items
        .flatMap((item, i) =>
          Array.from({ length: item.copies }, () =>
            exportRows([events[i] as ChainEvent], true),
          ).flat(),
        )
        .map((row, i) => ({ ...row, number: i + 2 }))
      const { repair } = run(events, rows)
      expect(deltaKey(linesDelta(repair.lines))).toBe(
        deltaKey(sumDeltas(events.map((e) => e.delta))),
      )
      expect(repair.unresolved).toEqual([])
    }),
  )
})

test('matches rows without references by exact amount and time', () => {
  const events = [event(START, -1000n), event(START + DAY, 70n)]
  const { matchedRows, findings } = run(events, exportRows(events, false))
  expect(matchedRows).toEqual([2, 3, 4])
  expect(findings).toEqual([])
})

test('never confirms either of two equal movements at the same time', () => {
  const events = [event(START, -1000n), event(START + 5, -1000n)]
  const { matchedRows, findings } = run(events, exportRows(events.slice(0, 1), false))
  expect(matchedRows).toEqual([])
  expect(summary(findings)).toEqual(['ambiguous several_possible_matches'])
})

test('tells equal payments apart only when the clock of the file is exact', () => {
  const events = Array.from({ length: 30 }, (_, i) => event(START + i * 18, -1000n))
  const rows = exportRows(events, false).filter((_, i) => i !== 12)
  expect(summary(run(events, rows).findings)).toEqual(['missing on_chain_not_in_file auto'])

  const late = rows.map((row) => ({ ...row, atSeconds: row.atSeconds + 3 }))
  expect(run(events, late).findings.filter((finding) => finding.automatic)).toEqual([])
})

test('does not add an event that a row in the wrong timezone may already describe', () => {
  const events = [event(START, -1000n)]
  const rows = exportRows(events, false).map((r) => ({ ...r, atSeconds: r.atSeconds + 3600 }))
  const { findings, repair } = run(events, rows)
  expect(summary(findings)).toEqual(['ambiguous same_amount_at_another_time'])
  expect(repair.lines).toHaveLength(1)
})

test('still recovers other missing payments of the same recurring amount', () => {
  const events = [0, 7, 14].map((day) => event(START + day * DAY, -1000n))
  const rows = exportRows(events.slice(0, 1), false)
  expect(summary(run(events, rows).findings)).toEqual([
    'missing on_chain_not_in_file auto',
    'missing on_chain_not_in_file auto',
  ])
})

test('asks for review when a row and a nearby event disagree on the amount', () => {
  const events = [event(START, -1000n)]
  const rows = exportRows(events, false).map((r) => ({ ...r, sent: { asset: HBAR, units: 999n } }))
  expect(summary(run(events, rows).findings)).toEqual(['amount_conflict values_differ_from_chain'])
})

test('names a missing fee as a fee conflict', () => {
  const events = [event(START, -1000n)]
  const rows = exportRows(events, true).map((r) => ({ ...r, fee: null }))
  expect(summary(run(events, rows).findings)).toEqual(['fee_conflict values_differ_from_chain'])
})

test('does not match a row whose reference names a different transaction', () => {
  const events = [event(START, -1000n)]
  const rows = exportRows(events, false).map((r) => ({ ...r, txRef: '0.0.7-1790000000-000000000' }))
  expect(summary(run(events, rows).findings)).toEqual(['ambiguous reference_points_elsewhere'])
})

test('keeps off-chain rows and says when history is incomplete', () => {
  const rows = exportRows([event(START, -1000n)], false)
  expect(summary(run([], rows).findings)).toEqual(['not_on_chain no_chain_record'])
  const incomplete = run([], rows, false)
  expect(summary(incomplete.findings)).toEqual(['not_on_chain chain_history_incomplete'])
  expect(incomplete.repair.lines).toHaveLength(1)
})

test('proposes an exchange or an unnamed token but never applies it alone', () => {
  const swap = (asset: string) =>
    event(START, -1000n, {
      transfers: [
        { account: ACCOUNT, asset: HBAR, units: -1200n },
        { account: ACCOUNT, asset, units: 5n },
        { account: '0.0.802', asset: HBAR, units: 200n },
      ],
    })
  const unnamed = run([swap('0.0.55')], [])
  expect(summary(unnamed.findings)).toEqual(['missing asset_not_in_file'])
  expect(unnamed.repair.lines).toEqual([])

  const scope = { fromSeconds: START, toSeconds: START + 1 }
  const assets = new Set([HBAR, '0.0.55'])
  const named = reconcile({
    events: [swap('0.0.55')],
    rows: [],
    scope,
    assets,
    isHistoryComplete: true,
  })
  expect(summary(named.findings)).toEqual(['missing exchange_needs_review'])
})
