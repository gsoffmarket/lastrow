/**
 * Scores repairs against known truth and writes the results that the evidence page shows.
 *
 *   node examples/evaluate.ts
 *
 * Each case is a complete export of a real public account, damaged in known ways with a fixed seed.
 * The baseline adds every on-chain transaction whose reference is not in the file.
 */
import { writeFile } from 'node:fs/promises'
import { deltaKey } from '@lastrow/core/amount'
import type { ChainEvent } from '@lastrow/core/chain'
import { applyCorrections, koinlyCsv, type Line, linesDelta } from '@lastrow/core/report'
import { type Asset, detectColumns } from '@lastrow/core/statement'
import { buildLedger, type Job } from '../src/ledger.ts'
import { fetchMirror, MirrorError, parseToken } from '../src/mirror.ts'

const SEED = 7
const CASES = [
  { account: '0.0.10963430', from: '2026-10-01', to: '2026-12-01' },
  { account: '0.0.10571514', from: '2026-10-01', to: '2026-12-01' },
  { account: '0.0.194305', from: '2026-12-02', to: '2026-12-03' },
  { account: '0.0.9723319', from: '2026-11-28T00:00Z', to: '2026-11-28T00:30Z' },
]

/** randomFrom is a small seeded generator, so every run damages the same rows. */
function randomFrom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 48271) % 2147483647
    return state / 2147483647
  }
}

const responses = new Map<string, Promise<string>>()
const read = (path: string) => {
  const known = responses.get(path) ?? fetchMirror('mainnet', path)
  responses.set(path, known)
  return known
}

function jobFor(scope: (typeof CASES)[number], file: string, assets: Asset[]): Job {
  return {
    id: '',
    network: 'mainnet',
    accounts: [scope.account],
    starts_at: new Date(scope.from),
    ends_at: new Date(scope.to),
    file: Buffer.from(file),
    mapping: {
      columns: detectColumns(file.split('\r\n')[0]?.split(',') ?? []),
      timezone: 'UTC',
      dateOrder: 'ymd',
      decimalSeparator: '.',
      feeIncluded: false,
      assets,
      accounts: [{ label: '', id: scope.account }],
    },
  }
}

async function nameAssets(events: ChainEvent[]): Promise<Asset[]> {
  const assets: Asset[] = [{ label: 'HBAR', id: 'HBAR', decimals: 8 }]
  for (const id of new Set(events.flatMap((event) => [...event.delta.keys()]))) {
    if (id === 'HBAR') continue
    const token = await read(`/api/v1/tokens/${id}`)
      .then(parseToken)
      .catch((error) => {
        if (error instanceof MirrorError) return null
        throw error
      })
    // The token ID keeps names unique, as different tokens can share a symbol.
    if (token) assets.push({ label: id, id, decimals: token.decimals })
  }
  return assets
}

type Damage = 'none' | 'removed' | 'repeated' | 'altered'

async function evaluate(scope: (typeof CASES)[number], hasReferences: boolean) {
  const { events } = await buildLedger(jobFor(scope, 'Date,Description\r\n', []), read)
  const assets = await nameAssets(events)
  const from = Date.parse(scope.from) / 1000
  const known = events.filter((e) => Number(e.consensusTimestamp) >= from && e.entries?.length)

  const random = randomFrom(SEED)
  const damageOf = new Map<ChainEvent, Damage>()
  const lines: { line: Line; event: ChainEvent; isRepeat: boolean }[] = []
  for (const event of known) {
    const roll = random()
    const damage =
      roll < 0.2 ? 'removed' : roll < 0.25 ? 'repeated' : roll < 0.3 ? 'altered' : 'none'
    damageOf.set(event, damage)
    if (damage === 'removed') continue
    for (const entry of event.entries ?? []) {
      const line: Line = {
        ...entry,
        account: scope.account,
        atSeconds: Math.floor(Number(event.consensusTimestamp)),
        txRef: hasReferences ? event.transactionId : '',
        ...{ description: '', netWorthAmount: '', netWorthCurrency: '', source: '' },
      }
      const amount = line.sent ?? line.received
      if (damage === 'altered' && amount) {
        const changed = { ...amount, units: amount.units * 11n + 1n }
        if (line.sent) line.sent = changed
        else line.received = changed
      }
      lines.push({ line, event, isRepeat: false })
      if (damage === 'repeated') lines.push({ line, event, isRepeat: true })
    }
  }

  const csv = koinlyCsv(
    lines.map(({ line }) => line),
    assets,
  )
  const job = jobFor(scope, csv, assets)
  const ledger = await buildLedger(job, read)
  const { findings } = ledger.reconciliation
  const rows = ledger.statement.rows
  const eventsById = new Map(known.map((event) => [event.id, event]))
  // Only a removed transaction may simply be added, and only a repeated one may simply lose a row.
  const isRight = ({ correction }: (typeof findings)[number]) => {
    const { addEvents = [], removeRows = [] } = correction ?? {}
    const added = addEvents.map((id) => damageOf.get(eventsById.get(id) as ChainEvent))
    const removed = removeRows.map((n) => damageOf.get(lines[n - 2]?.event as ChainEvent))
    const expected = removed.length === 0 ? 'removed' : added.length === 0 ? 'repeated' : 'altered'
    return [...added, ...removed].every((damage) => damage === expected)
  }
  const automatic = findings.filter((finding) => finding.automatic)
  const addedIds = new Set(automatic.flatMap((finding) => finding.correction?.addEvents ?? []))
  const flagged = new Set(findings.flatMap((finding) => finding.events))
  const count = (damage: Damage, test: (event: ChainEvent) => boolean = () => true) =>
    known.filter((event) => damageOf.get(event) === damage && test(event)).length

  const accepted = new Map(
    findings.filter((f) => f.correction).map((f) => [f.id, 'accept' as const]),
  )
  const repaired = applyCorrections(rows, ledger.events, findings, accepted)
  const truth = linesDelta(known.flatMap((event) => event.entries ?? []))

  // The baseline trusts references only, so a file without them looks entirely missing.
  const references = new Set(lines.map(({ line }) => line.txRef))
  const baselineAdds = known.filter((event) => !references.has(event.transactionId))
  return {
    ...scope,
    hasReferences,
    transactions: known.length,
    removed: count('removed'),
    recovered: count('removed', (event) => addedIds.has(event.id)),
    damaged: count('repeated') + count('altered'),
    damagedFound:
      count('repeated', (event) => flagged.has(event.id)) +
      count('altered', (event) => flagged.has(event.id)),
    automatic: automatic.length,
    wrong: automatic.filter((finding) => !isRight(finding)).length,
    balancesAgree: deltaKey(linesDelta(repaired.lines)) === deltaKey(truth),
    baselineWrong: baselineAdds.filter((event) => damageOf.get(event) !== 'removed').length,
  }
}

const results = []
for (const scope of CASES) {
  for (const hasReferences of [true, false]) results.push(await evaluate(scope, hasReferences))
}
console.table(results)
const output = new URL('../../web/app/evidence/results.json', import.meta.url)
await writeFile(output, `${JSON.stringify({ seed: SEED, results }, null, 2)}\n`)
