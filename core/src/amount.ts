/** Amount is a quantity of one asset in its smallest unit. */
export interface Amount {
  asset: string
  units: bigint
}

/** HBAR is the asset ID of the native currency; every other asset is an HTS token ID. */
export const HBAR = 'HBAR'

/** parseUnits converts a decimal string to atomic units, or returns null if it cannot do so exactly. */
export function parseUnits(text: string, decimals: number): bigint | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)
  if (!match) return null
  const fraction = (match[3] ?? '').replace(/0+$/, '')
  if (fraction.length > decimals) return null
  const units = BigInt(match[2] + fraction.padEnd(decimals, '0'))
  return match[1] ? -units : units
}

/** formatUnits writes atomic units as a plain decimal string without trailing zeros. */
export function formatUnits(units: bigint, decimals: number): string {
  const digits = (units < 0n ? -units : units).toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, digits.length - decimals)
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, '')
  return `${units < 0n ? '-' : ''}${whole}${fraction && `.${fraction}`}`
}

/** Delta is the net change per asset. Assets that net to zero are absent, so equal deltas have equal keys. */
export type Delta = Map<string, bigint>

/** addToDelta adds a signed quantity to a delta in place. */
export function addToDelta(delta: Delta, asset: string, units: bigint): void {
  const total = (delta.get(asset) ?? 0n) + units
  if (total === 0n) delta.delete(asset)
  else delta.set(asset, total)
}

/** sumDeltas nets any number of deltas into one. */
export function sumDeltas(deltas: Iterable<Delta>): Delta {
  const total: Delta = new Map()
  for (const delta of deltas) for (const [asset, units] of delta) addToDelta(total, asset, units)
  return total
}

/** deltaKey is a canonical text form, so equal deltas can be compared and indexed. */
export function deltaKey(delta: Delta): string {
  return [...delta]
    .map(([asset, units]) => `${asset}:${units}`)
    .sort()
    .join('|')
}
