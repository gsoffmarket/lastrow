/**
 * Checks that an account's opening balance plus every decoded movement equals its closing balance.
 *
 *   node examples/prove.ts 0.0.10571514 2026-10-01 2026-12-01
 */
import { HBAR } from '@lastrow/core/amount'
import { buildLedger } from '../src/ledger.ts'
import { fetchMirror } from '../src/mirror.ts'

const [account, from, to] = process.argv.slice(2)
if (!account || !from || !to) throw new Error('usage: prove.ts <account> <from> <to>')

const ledger = await buildLedger(
  {
    id: '',
    network: 'mainnet',
    accounts: [account],
    starts_at: new Date(from),
    ends_at: new Date(to),
    file: Buffer.from('Date,Amount\n'),
    mapping: {
      columns: {},
      timezone: 'UTC',
      dateOrder: 'ymd',
      decimalSeparator: '.',
      feeIncluded: false,
      assets: [{ label: HBAR, id: HBAR, decimals: 8 }],
      accounts: [],
    },
  },
  (path) => fetchMirror('mainnet', path),
)
console.log(`${ledger.events.length} events, history complete: ${ledger.isHistoryComplete}`)
console.table(
  ledger.balances.map(({ label, opening, onChain, closing, isProven }) => ({
    asset: label,
    opening,
    change: onChain,
    closing,
    proven: isProven,
  })),
)
