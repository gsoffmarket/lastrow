import { randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { createTransport } from 'nodemailer'
import { config } from './config.ts'
import { investigateNext } from './investigate.ts'
import {
  buildLedger,
  detailFindings,
  type Job,
  JobError,
  recordingReader,
  sha256,
} from './ledger.ts'
import { confirmPayments } from './payments.ts'
import { connect, migrate, type Sql } from './postgres.ts'
import { confirmSpends } from './spending.ts'
import { beat } from './status.ts'

const LEASE = '2 minutes'
const ATTEMPTS_MAX = 5
const IDLE_MS = 1000
const EMAIL_ATTEMPTS_MAX = 5
const PAYMENT_CHECK_MS = 5000
const INSERT_ROWS_MAX = 1000
const RETENTION = '30 days'
const HEARTBEAT_MS = 15_000
const PURGE_MS = 3_600_000

/** LeaseLost means another worker owns the job now, so this one must stop without writing. */
class LeaseLost extends Error {}

type ClaimedJob = Job & { attempt: number }

async function claimJob(sql: Sql): Promise<ClaimedJob | undefined> {
  const [job] = await sql<ClaimedJob[]>`
    update jobs set status = 'running', attempt = attempt + 1,
      lease_until = now() + ${LEASE}::interval
    where id = (
      select id from jobs
      where status = 'queued' or (status = 'running' and lease_until < now())
      order by id limit 1 for update skip locked
    )
    returning id, network, accounts, starts_at, ends_at, file, mapping, attempt`
  return job
}

async function runJob(sql: Sql, job: ClaimedJob): Promise<void> {
  const owned = sql`id = ${job.id} and attempt = ${job.attempt} and status = 'running'`
  const say = (code: string, counts: number[] = []) =>
    sql`insert into job_events ${sql({ job_id: job.id, code, counts })}`
  const renewLease = async () => {
    const renewed = await sql`
      update jobs set lease_until = now() + ${LEASE}::interval where ${owned}`
    if (renewed.count === 0) throw new LeaseLost()
  }

  await say('checking')
  const ledger = await buildLedger(job, recordingReader(sql, job, renewLease))
  // Whatever needs a person comes first.
  const findings = detailFindings(job, ledger).sort(
    (a, b) => Number(a.automatic) - Number(b.automatic),
  )
  const result = {
    matchedRows: ledger.reconciliation.matchedRows.length,
    outOfScopeRows: ledger.reconciliation.outOfScopeRows.length,
    unreadableRows: ledger.statement.invalid.length,
    chainEvents: ledger.events.length,
    isHistoryComplete: ledger.isHistoryComplete,
    balances: ledger.balances,
  }
  await sql.begin(async (tx) => {
    const finished = await tx`
      update jobs set status = 'ready', result = ${tx.json(result)}, lease_until = null
      where ${owned}`
    if (finished.count === 0) throw new LeaseLost()
    const rows = findings.map((finding, position) => ({
      job_id: job.id,
      position,
      id: finding.id,
      finding: tx.json({ ...finding }),
      suggestion: ledger.meanings.get(finding.id) ?? null,
      is_unexplained: ledger.meanings.get(finding.id) === null,
    }))
    for (let i = 0; i < rows.length; i += INSERT_ROWS_MAX) {
      await tx`insert into findings ${tx(rows.slice(i, i + INSERT_ROWS_MAX))}`
    }
  })
  await say('compared', [ledger.events.length, findings.length])
}

async function failJob(sql: Sql, job: ClaimedJob, error: unknown): Promise<void> {
  if (error instanceof LeaseLost) return
  const isFinal = error instanceof JobError || job.attempt >= ATTEMPTS_MAX
  const code = error instanceof JobError ? error.code : 'history_unavailable'
  console.error(JSON.stringify({ event: 'job_error', job: job.id, isFinal, error: String(error) }))
  await sql`
    update jobs set lease_until = now() + interval '15 seconds',
      status = ${isFinal ? 'failed' : 'running'}, error = ${isFinal ? code : null}
    where id = ${job.id} and attempt = ${job.attempt} and status = 'running'`
}

const mailer = createTransport(config.SMTP_URL)

/**
 * sendSignInLink sends the oldest waiting link. The token is committed before the email leaves, so
 * it already works when the email arrives. A failed send goes to the back of the line, so an address
 * that is always refused cannot hold up the others.
 */
async function sendSignInLink(sql: Sql): Promise<boolean> {
  const token = randomBytes(32).toString('base64url')
  const [link] = await sql`
    update sign_in_links set sent_at = now(), attempts = attempts + 1, token_hash = ${Buffer.from(sha256(token), 'hex')}
    where id = (
      select id from sign_in_links
      where sent_at is null and attempts < ${EMAIL_ATTEMPTS_MAX}
        and requested_at > now() - interval '15 minutes'
      order by attempts, requested_at limit 1 for update skip locked
    )
    returning id, email`
  if (!link) return false
  try {
    await mailer.sendMail({
      from: config.MAIL_FROM,
      to: link.email,
      subject: 'Sign in to LastRow',
      text: `Open this link to sign in. It works once and expires in 15 minutes.\n\n${config.APP_URL}/auth/verify#${token}\n\nIf you did not ask for it, ignore this email.`,
    })
  } catch (error) {
    await sql`update sign_in_links set sent_at = null, token_hash = null where id = ${link.id}`
    throw error
  }
  return true
}

const sql = connect(config.DATABASE_URL)
await migrate(sql)
const stopping = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => stopping.abort())
const pause = (ms: number) => sleep(ms, undefined, { signal: stopping.signal }).catch(() => {})

/** purge deletes customer files and reports with their jobs. Payments stay, as financial records. */
async function purge(): Promise<void> {
  await sql`delete from jobs where created_at < now() - ${RETENTION}::interval`
  await sql`delete from sessions where created_at < now() - ${RETENTION}::interval`
  await sql`delete from sign_in_links where requested_at < now() - interval '1 day'`
}

/** repeat runs a task on its own clock, so a long comparison never delays payments or the reverse. */
async function repeat(event: string, pauseMs: number, task: () => Promise<unknown>): Promise<void> {
  while (!stopping.signal.aborted) {
    await task().catch((error) => console.error(JSON.stringify({ event, error: String(error) })))
    await pause(pauseMs)
  }
}
const background = [
  repeat('heartbeat_error', HEARTBEAT_MS, () => beat(sql, 'worker')),
  repeat('payment_check_error', PAYMENT_CHECK_MS, () => confirmPayments(sql)),
  repeat('spend_check_error', PAYMENT_CHECK_MS, () => confirmSpends(sql)),
  repeat('purge_error', PURGE_MS, purge),
  repeat('investigation_error', IDLE_MS, () => investigateNext(sql)),
]

while (!stopping.signal.aborted) {
  try {
    const hasSent = await sendSignInLink(sql)
    const job = await claimJob(sql)
    if (job) await runJob(sql, job).catch((error) => failJob(sql, job, error))
    else if (!hasSent) await pause(IDLE_MS)
  } catch (error) {
    console.error(JSON.stringify({ event: 'worker_error', error: String(error) }))
    await pause(IDLE_MS)
  }
}
await Promise.all(background)
await sql.end()
