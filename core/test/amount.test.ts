import fc from 'fast-check'
import { expect, test } from 'vitest'
import { formatUnits, parseUnits } from '../src/amount.ts'

test('formatting then parsing returns the same units at any precision', () => {
  fc.assert(
    fc.property(
      fc.bigInt(-(10n ** 30n), 10n ** 30n),
      fc.integer({ min: 0, max: 18 }),
      (units, d) => {
        expect(parseUnits(formatUnits(units, d), d)).toBe(units)
      },
    ),
  )
})

test.each([
  ['1.000000001', 8, null],
  ['1.100000000', 8, 110_000_000n],
  ['1e5', 8, null],
  ['', 8, null],
  ['-0.5', 1, -5n],
])('parseUnits(%j, %i) is %s', (text, decimals, expected) => {
  expect(parseUnits(text, decimals)).toBe(expected)
})
