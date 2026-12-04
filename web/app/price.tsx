'use client'
import { formatHbar, type JobSummary, useApi } from './client.ts'
import { copy } from './copy.ts'

/** Price names the current price of a repair. A server without payments has none to show. */
export function Price() {
  const { value } = useApi<{ network: JobSummary['network']; priceTinybars: string }>('/v1/agent')
  return value && <p>{copy.price(formatHbar(value.priceTinybars), value.network)}</p>
}
