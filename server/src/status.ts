import { HTTPFacilitatorClient } from '@x402/core/http'
import { config } from './config.ts'
import { fetchMirror } from './mirror.ts'
import type { Sql } from './postgres.ts'

const HEARTBEAT_LATE = '1 minute'

/** beat records that a process is alive. */
export async function beat(sql: Sql, process: 'worker' | 'signer'): Promise<void> {
  await sql`
    insert into heartbeats ${sql({ process })} on conflict (process) do update set at = now()`
}

/** readStatus checks each part the service depends on. Parts that are not configured are left out. */
export async function readStatus(sql: Sql): Promise<Record<string, boolean>> {
  const isUp = (check: Promise<unknown>) =>
    check.then(
      () => true,
      () => false,
    )
  const alive = await sql`
    select process from heartbeats where at > now() - ${HEARTBEAT_LATE}::interval`
  const isAlive = (name: string) => alive.some(({ process }) => process === name)
  const { payments } = config
  return {
    repairs: isAlive('worker'),
    ledger: await isUp(fetchMirror('mainnet', '/api/v1/transactions?limit=1')),
    ...(payments && {
      payments: await isUp(
        new HTTPFacilitatorClient({ url: payments.X402_FACILITATOR_URL }).getSupported(),
      ),
      refunds: isAlive('signer'),
    }),
  }
}
