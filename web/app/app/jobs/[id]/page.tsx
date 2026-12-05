'use client'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useEffect } from 'react'
import {
  describeEvent,
  formatHbar,
  formatPeriod,
  type Job,
  type Payment,
  send,
  useAction,
  useApi,
  useTitle,
} from '../../../client.ts'
import { copy } from '../../../copy.ts'
import { CopyButton } from '../../../copy-button.tsx'
import { ErrorNote, Status } from '../../../status.tsx'
import { Loading } from '../../../wordmark.tsx'
import { MappingForm } from './mapping.tsx'
import { Review } from './review.tsx'

const POLL_MS = 3000
const isWaiting = (job: Job) => job.status === 'awaiting_payment' || isWorking(job)
const isWorking = (job: Job) => job.status === 'queued' || job.status === 'running'

export default function JobPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const {
    value: job,
    error,
    load,
  } = useApi<Job>(`/v1/jobs/${id}`, (j) => (isWaiting(j) ? POLL_MS : null))
  const removal = useAction()
  const cancellation = useAction()
  useTitle(job ? `${job.file_name}: ${copy.jobs.status[job.status]}` : copy.jobs.title)
  // Each status is a new step in the same page, so its heading must not start above the screen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the status is the trigger, not an input
  useEffect(() => {
    scrollTo(0, 0)
  }, [job?.status])
  const remove = () => {
    if (!confirm(copy.remove.confirm)) return
    removal.run(async () => {
      await send(`/v1/jobs/${id}`, { method: 'DELETE' })
      router.replace('/app')
    })
  }
  const cancel = () => {
    if (!confirm(copy.progress.cancelConfirm)) return
    cancellation.run(async () => {
      await send(`/v1/jobs/${id}/cancel`, { method: 'POST' })
      await load()
    })
  }
  if (!job && !error) return <Loading>{copy.progress.loading}</Loading>
  if (!job) {
    return (
      <>
        <h1 className="heading">{copy.progress.unavailable}</h1>
        <div className="mt-6">
          <ErrorNote message={error} onRetry={load} />
        </div>
        <Link href="/app" className="button mt-3">
          {copy.jobs.back}
        </Link>
      </>
    )
  }
  return (
    <>
      <p className="text-stone tabular-nums">
        {job.file_name} · {job.accounts.join(', ')} · {copy.upload.networks[job.network]} ·{' '}
        {formatPeriod(job)}
      </p>
      <ErrorNote message={error} onRetry={load} />
      <div className="mt-4">
        {job.status === 'draft' && <MappingForm jobId={id} onStart={load} />}
        {job.status === 'awaiting_payment' && job.payment && <PaymentStep payment={job.payment} />}
        {isWorking(job) && <Progress job={job} />}
        {job.status === 'failed' && (
          <>
            <h1 className="heading">{copy.progress.failed}</h1>
            <div className="mt-6">
              <Status kind="blocked">{job.error && copy.progress.errors[job.error]}</Status>
            </div>
            <Restart />
          </>
        )}
        {job.status === 'cancelled' && (
          <>
            <h1 className="heading">{copy.progress.cancelled}</h1>
            <Restart />
          </>
        )}
        {job.status === 'ready' && <Review job={job} onReport={load} />}
      </div>
      {isWaiting(job) && (
        <div className="mt-8 space-y-3">
          <button type="button" className="button" onClick={cancel} disabled={cancellation.isBusy}>
            {copy.progress.cancel}
          </button>
          <ErrorNote message={cancellation.error} />
        </div>
      )}
      {job.payment?.transaction_id && <Receipt payment={job.payment} />}
      <div className="mt-24 border-line border-t pt-6">
        <button
          type="button"
          className="py-2 text-stone underline underline-offset-4 hover:text-blocked"
          onClick={remove}
          disabled={removal.isBusy}
        >
          {copy.remove.action}
        </button>
        <ErrorNote message={removal.error} />
      </div>
    </>
  )
}

function Restart() {
  return (
    <>
      <p className="mt-4 text-stone">{copy.progress.refundNote}</p>
      <Link href="/app/jobs/new" className="button button-primary mt-8">
        {copy.jobs.create}
      </Link>
    </>
  )
}

function Progress({ job }: { job: Job }) {
  return (
    <>
      <h1 className="heading">{copy.progress.title}</h1>
      <div className="mt-4">
        <Loading>{copy.progress.note}</Loading>
      </div>
      <ol className="mt-8 space-y-3" aria-live="polite">
        {job.events.map((event) => (
          <li key={event.id} className="flex gap-4">
            <time className="text-stone tabular-nums" dateTime={event.at}>
              {event.at.slice(11, 19)}
            </time>
            {describeEvent(event)}
          </li>
        ))}
      </ol>
    </>
  )
}

function PaymentStep({ payment }: { payment: Payment }) {
  const text = copy.payment
  return (
    <>
      <h1 className="heading">{text.title}</h1>
      <p className="mt-4 text-base text-stone">{text.lead}</p>
      <div className="panel mt-8 max-w-xl p-4 md:p-6">
        <p>{text.steps}</p>
        <dl className="mt-6 grid grid-cols-[auto_1fr_auto] items-center gap-x-4 md:gap-x-6 gap-y-4 tabular-nums">
          <dt className="text-stone">{text.amount}</dt>
          <dd className="col-span-2 select-all md:text-xl">{formatHbar(payment.tinybars)}</dd>
          <dt className="text-stone">{text.to}</dt>
          <dd className="select-all md:text-xl">{payment.pay_to}</dd>
          <dd>
            <CopyButton value={payment.pay_to} label={text.to} />
          </dd>
          <dt className="text-stone">{text.memo}</dt>
          <dd className="select-all break-all font-mono md:text-xl">{payment.memo}</dd>
          <dd>
            <CopyButton value={payment.memo} label={text.memo} />
          </dd>
        </dl>
      </div>
      <div className="mt-6 space-y-2" aria-live="polite">
        <Status kind={payment.status === 'mismatch' ? 'blocked' : 'live'}>
          {text.states[payment.status]}
        </Status>
        {payment.network === 'testnet' && <p className="text-stone">{text.testnet}</p>}
      </div>
    </>
  )
}

function Receipt({ payment }: { payment: Payment }) {
  const text = copy.receipt
  const isSettled = payment.status === 'settled' || payment.status === 'mismatch'
  const link = (id: string) => (
    <a
      className="underline underline-offset-4"
      href={`https://hashscan.io/${payment.network}/transaction/${id}`}
      target="_blank"
      rel="noreferrer"
    >
      {text.link}
    </a>
  )
  return (
    <section className="mt-16">
      <h2 className="text-xl">{text.title}</h2>
      <dl className="panel mt-4 max-w-xl divide-y divide-line tabular-nums">
        <div className="space-y-1 px-4 py-3">
          <dt className="text-stone">{text.payment}</dt>
          <dd className="flex flex-wrap items-start gap-x-4">
            {formatHbar(payment.tinybars)}
            <Status kind={isSettled ? 'confirmed' : 'live'}>
              {isSettled ? text.confirmed : text.waiting}
            </Status>
            {payment.transaction_id && link(payment.transaction_id)}
          </dd>
        </div>
        {payment.refund && (
          <div className="space-y-1 px-4 py-3">
            <dt className="text-stone">{text.refund}</dt>
            <dd className="flex flex-wrap items-start gap-x-4">
              {payment.refund === 'refused' ? (
                <Status kind="blocked">{text.refused}</Status>
              ) : (
                <Status kind={payment.refund === 'settled' ? 'confirmed' : 'live'}>
                  {payment.refund === 'settled' ? text.confirmed : text.waiting}
                </Status>
              )}
              {payment.refund_id && link(payment.refund_id)}
            </dd>
          </div>
        )}
      </dl>
    </section>
  )
}
