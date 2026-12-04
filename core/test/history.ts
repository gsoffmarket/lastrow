import { HBAR } from '../src/amount.ts'
import { type ChainEvent, type ChainRecord, decodeAll } from '../src/chain.ts'
import type { Row } from '../src/statement.ts'

export const ACCOUNT = '0.0.1001'
export const START = 1_790_000_000

/** record builds a chain record in which ACCOUNT pays the fee, shaped like Mirror Node output. */
export function record(
  seconds: number,
  hbar: bigint,
  overrides: Partial<ChainRecord> = {},
): ChainRecord {
  const fee = 200n
  return {
    consensusTimestamp: `${seconds}.000000001`,
    transactionId: `${ACCOUNT}-${seconds - 2}-000000000`,
    hash: seconds.toString(16).padStart(96, '0'),
    name: 'CRYPTOTRANSFER',
    result: 'SUCCESS',
    isScheduled: false,
    chargedFee: fee,
    transfers: [
      { account: ACCOUNT, asset: HBAR, units: hbar - fee },
      { account: '0.0.2002', asset: HBAR, units: -hbar },
      { account: '0.0.802', asset: HBAR, units: fee },
    ],
    stakingRewards: [],
    nftAccounts: [],
    ...overrides,
  }
}

export function event(...args: Parameters<typeof record>): ChainEvent {
  const [decoded] = decodeAll([record(...args)], ACCOUNT)
  if (!decoded) throw new Error('the record does not touch the account')
  return decoded
}

/** exportRows writes events the way a complete accounting export would. */
export function exportRows(events: ChainEvent[], withReferences: boolean): Row[] {
  return events
    .flatMap((e) =>
      (e.entries ?? []).map((entry) => ({
        ...entry,
        account: e.account,
        atSeconds: Number(e.consensusTimestamp.split('.')[0]),
        txRef: withReferences ? e.transactionId : '',
        description: '',
        netWorthAmount: '',
        netWorthCurrency: '',
      })),
    )
    .map((row, i) => ({ ...row, number: i + 2 }))
}
