'use client'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import {
  describeEvent,
  Failure,
  formatHbar,
  formatPeriod,
  type Job,
  type Payment,
  send,
  useAction,
  useApi,
  useSession,
  useTitle,
} from '../../../client.ts'
import { copy } from '../../../copy.ts'
import { CopyButton } from '../../../copy-button.tsx'
import { connect, sendHbar, switchToHedera, useMetaMask } from '../../../sign-in/wallets.ts'
import { ErrorNote, Status } from '../../../status.tsx'
import { Loading } from '../../../wordmark.tsx'
import { MappingForm } from './mapping.tsx'
import { Review } from './review.tsx'

const POLL_MS = 3000
// Wallets throw plain objects, and this code means that the person said no.
const REJECTED = 4001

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
        {job.status === 'awaiting_payment' && job.payment && (
          <PaymentStep jobId={job.id} payment={job.payment} />
        )}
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

// The Mirror Node records a transfer a few seconds after the wallet sends it.
const CLAIM_INTERVAL_MS = 3000
const CLAIM_ATTEMPTS_MAX = 40

/** claimPayment names the transfer to LastRow, waiting until the ledger has recorded it. */
async function claimPayment(jobId: string, hash: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await send(`/v1/jobs/${jobId}/payment/transaction`, {
        method: 'POST',
        body: JSON.stringify({ hash }),
      })
      return
    } catch (failure) {
      const isPending = (failure as Failure).code === 'NOT_RECORDED_YET'
      if (!isPending || attempt === CLAIM_ATTEMPTS_MAX) throw new Failure(copy.payment.notAccepted)
      await new Promise((resolve) => setTimeout(resolve, CLAIM_INTERVAL_MS))
    }
  }
}

/**
 * PaymentStep pays from the browser wallet that signed in. MetaMask cannot add a memo, so the
 * page names the transaction to LastRow instead. Anyone can still pay with the memo from any
 * Hedera wallet or exchange.
 */
function PaymentStep({ jobId, payment }: { jobId: string; payment: Payment }) {
  const text = copy.payment
  const { value: session } = useSession()
  const wallet = useMetaMask()
  const { isBusy, error, run } = useAction()
  const [stage, setStage] = useState<'idle' | 'sending' | 'sent'>('idle')

  const payNow = () =>
    run(async () => {
      if (!wallet) throw new Failure(text.noWallet)
      const payTo = payment.pay_to_address
      if (!payTo) throw new Failure(text.noAddress)
      // MetaMask's own words are kept, because they say what to fix, such as a missing balance.
      const ask = <T,>(answer: Promise<T>) =>
        answer.catch((reason: { code?: number; message?: string }) => {
          if (reason.code === REJECTED) throw new Failure(text.declined)
          throw new Failure(text.walletError(String(reason.message ?? reason)))
        })
      await ask(switchToHedera(wallet, payment.network))
      const address = await ask(connect(wallet))
      const signedIn = session?.address ?? ''
      if (address.toLowerCase() !== signedIn) throw new Failure(text.otherAccount(signedIn))
      setStage('sending')
      try {
        const transfer = { from: address, to: payTo, tinybars: payment.tinybars }
        const hash = await ask(sendHbar(wallet, transfer))
        setStage('sent')
        await claimPayment(jobId, hash)
      } catch (failure) {
        setStage((current) => (current === 'sent' ? 'sent' : 'idle'))
        throw failure
      }
    })

  return (
    <>
      <h1 className="heading">{text.title}</h1>
      <p className="mt-4 text-base text-stone">{text.lead}</p>
      <div className="panel mt-8 max-w-xl p-4 md:p-6">
        <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 tabular-nums">
          <dt className="text-stone">{text.amount}</dt>
          <dd className="select-all text-xl">{formatHbar(payment.tinybars)}</dd>
        </dl>
        <div className="mt-6 grid gap-2">
          <button
            type="button"
            className="button button-primary w-full sm:w-fit"
            disabled={isBusy || stage === 'sent' || payment.status !== 'awaiting' || !session}
            onClick={payNow}
          >
            {text.pay}
          </button>
          <p className="text-stone">{stage === 'sending' ? text.sending : text.payHint}</p>
          <ErrorNote message={error} />
        </div>
        <details className="mt-6 border-line border-t pt-4">
          <summary className="cursor-pointer text-base">{text.manual}</summary>
          <p className="mt-3">{text.steps}</p>
          <dl className="mt-4 grid grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-4 tabular-nums md:gap-x-6">
            <dt className="text-stone">{text.to}</dt>
            <dd className="select-all">{payment.pay_to}</dd>
            <dd>
              <CopyButton value={payment.pay_to} label={text.to} />
            </dd>
            <dt className="text-stone">{text.memo}</dt>
            <dd className="select-all break-all font-mono">{payment.memo}</dd>
            <dd>
              <CopyButton value={payment.memo} label={text.memo} />
            </dd>
          </dl>
        </details>
      </div>
      <div className="mt-6 space-y-2" aria-live="polite">
        <Status kind={payment.status === 'mismatch' ? 'blocked' : 'live'}>
          {stage === 'sent' && payment.status === 'awaiting'
            ? text.sent
            : text.states[payment.status]}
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
