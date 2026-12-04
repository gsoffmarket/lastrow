import { expect, test } from 'vitest'
import { HBAR } from '../src/amount.ts'
import { decodeAll, explain, normalizeReference } from '../src/chain.ts'
import { ACCOUNT, event, record, START } from './history.ts'

test('separates the fee from the amount sent without counting it twice', () => {
  const sent = event(START, -1000n)
  expect(sent.delta).toEqual(new Map([[HBAR, -1200n]]))
  expect(sent.entries).toEqual([
    {
      sent: { asset: HBAR, units: 1000n },
      received: null,
      fee: { asset: HBAR, units: 200n },
      tag: '',
    },
  ])
})

test('records the fee of a failed transaction as a cost', () => {
  expect(event(START, 0n, { result: 'CONTRACT_REVERT_EXECUTED' }).entries).toEqual([
    { sent: { asset: HBAR, units: 200n }, received: null, fee: null, tag: 'cost' },
  ])
})

test('splits a staking reward out of the transfer that carried it', () => {
  const transfers = [
    { account: ACCOUNT, asset: HBAR, units: 500n - 200n - 1000n },
    { account: '0.0.800', asset: HBAR, units: -500n },
    { account: '0.0.2002', asset: HBAR, units: 1000n },
    { account: '0.0.802', asset: HBAR, units: 200n },
  ]
  const stakingRewards = [{ account: ACCOUNT, units: 500n }]
  const entries = event(START, 0n, { transfers, stakingRewards }).entries
  expect(entries?.map((e) => [e.sent?.units, e.received?.units, e.fee?.units, e.tag])).toEqual([
    [1000n, undefined, 200n, ''],
    [undefined, 500n, undefined, 'reward'],
  ])
})

test('does not guess the fee when an Ethereum sender and relayer may share it', () => {
  const transfers = [
    { account: ACCOUNT, asset: HBAR, units: -150n },
    { account: '0.0.3003', asset: HBAR, units: -50n },
    { account: '0.0.802', asset: HBAR, units: 200n },
  ]
  const decoded = event(START, 0n, { name: 'ETHEREUMTRANSACTION', transfers })
  expect(decoded.entries).toBeNull()
  expect(decoded.delta.get(HBAR)).toBe(-150n)
})

test('reads a contract call and its child transfer as one exchange', () => {
  const call = record(START, -1000n, { name: 'CONTRACTCALL' })
  const child = record(START, 0n, {
    consensusTimestamp: `${START}.000000002`,
    chargedFee: 0n,
    transfers: [{ account: ACCOUNT, asset: '0.0.55', units: 7n }],
  })
  const events = decodeAll([call, child], ACCOUNT)
  expect(events).toHaveLength(1)
  expect(events[0]).toMatchObject({
    exchange: true,
    entries: [
      { sent: { units: 1000n }, received: { asset: '0.0.55', units: 7n }, fee: { units: 200n } },
    ],
  })
})

test('keeps a scheduled transaction apart from the one that scheduled it', () => {
  const scheduled = record(START + 9999, -5n, {
    isScheduled: true,
    transactionId: record(START, 0n).transactionId,
  })
  expect(decodeAll([record(START, 0n), scheduled], ACCOUNT)).toHaveLength(2)
})

const SWAP = '0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822'
const JOIN = '0x4c209b5fc8ad50758f13e2e1088ba56a560dff690a1c6fef26394f4c03821c4f'
const tokenMove = (units: bigint) => ({ account: ACCOUNT, asset: '0.0.55', units })
const hbarMove = (units: bigint) => ({ account: ACCOUNT, asset: HBAR, units })

test('calls an exchange a trade only when the log shows a swap and no pool change', () => {
  const swap = event(START, 0n, { transfers: [hbarMove(-1200n), tokenMove(7n)] })
  expect(explain(swap, [SWAP])).toBe('trade')
  expect(explain(swap, [SWAP, JOIN])).toBe('liquidity_added')
  expect(explain(swap, [])).toBeNull()
})

test('does not mistake a staking reward for the price of an NFT', () => {
  const nftAccounts = [ACCOUNT]
  const sale = event(START, 0n, { nftAccounts, transfers: [hbarMove(800n), tokenMove(-1n)] })
  expect(explain(sale, [])).toBe('nft_sold')
  const gift = event(START, 0n, {
    nftAccounts,
    transfers: [hbarMove(300n), tokenMove(-1n)],
    stakingRewards: [{ account: ACCOUNT, units: 500n }],
  })
  expect(explain(gift, [])).toBe('nft_moved')
})

test('ignores records that do not touch the account', () => {
  expect(decodeAll([record(START, -5n)], '0.0.9')).toEqual([])
})

test('marks an NFT movement as unsupported instead of dropping it', () => {
  const nft = event(START, 0n, { nftAccounts: [ACCOUNT] })
  expect(nft.entries).toBeNull()
})

test.each([
  ['0.0.5@1796411486.5', '0.0.5-1796411486-000000005'],
  ['0.0.5-1796411486-000000005', '0.0.5-1796411486-000000005'],
  ['1796411488.237695104', '1796411488.237695104'],
  [`0x${'AB'.repeat(48)}`, 'ab'.repeat(48)],
  [Buffer.from('ab'.repeat(48), 'hex').toString('base64'), 'ab'.repeat(48)],
  ['invoice 42', null],
])('normalizeReference(%j)', (text, expected) => {
  expect(normalizeReference(text)).toBe(expected)
})
