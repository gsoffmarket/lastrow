import { expect, test } from 'vitest'
import { HBAR } from '../src/amount.ts'
import { decode, normalizeReference } from '../src/chain.ts'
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

test('ignores records that do not touch the account', () => {
  expect(decode(record(START, -5n), '0.0.9')).toBeNull()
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
