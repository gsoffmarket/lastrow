'use client'
import { useEffect, useState } from 'react'
import {
  type Decision,
  describeEvent,
  type Finding,
  type FindingType,
  type Job,
  type Line,
  send,
  useAction,
} from '../../../client.ts'
import { copy } from '../../../copy.ts'
import { Field } from '../../../field.tsx'
import { ScrollArea } from '../../../scroll-area.tsx'
import { ErrorNote, Status } from '../../../status.tsx'

const text = copy.review

interface Page {
  findings: Finding[]
  counts: { type: FindingType; count: number }[]
  next: number | null
}

export function Review({ job, onReport }: { job: Job; onReport: () => void }) {
  const [type, setType] = useState<FindingType | null>(null)
  const [page, setPage] = useState<Page>()
  const [isLocalTime, setLocalTime] = useState(false)
  const { isBusy, error, run } = useAction()
  const base = `/v1/jobs/${job.id}`
  const read = (after = -1) =>
    send<Page>(`${base}/findings?after=${after}${type ? `&type=${type}` : ''}`)

  // biome-ignore lint/correctness/useExhaustiveDependencies: reload only when the filter changes
  useEffect(() => {
    run(async () => setPage(await read()))
  }, [type])

  if (!job.result) return null
  const { result } = job
  const findings = page?.findings ?? []
  const total = page?.counts.reduce((sum, c) => sum + c.count, 0) ?? 0

  const showMore = () =>
    run(async () => {
      const more = await read(page?.next ?? -1)
      setPage({ ...more, findings: [...findings, ...more.findings] })
    })
  const decide = (targets: Finding[], decision: Decision) =>
    run(async () => {
      const ids = new Set(targets.map((target) => target.finding.id))
      for (let i = 0; i < targets.length; i += 100) {
        const findingIds = [...ids].slice(i, i + 100)
        const body = JSON.stringify({ findingIds, decision })
        await send(`${base}/decisions`, { method: 'POST', body })
      }
      const updated = findings.map((f) => (ids.has(f.finding.id) ? { ...f, decision } : f))
      if (page) setPage({ ...page, findings: updated })
    })
  const createReport = () =>
    run(async () => {
      await send(`${base}/reports`, { method: 'POST' })
      onReport()
    })
  const acceptable = findings.filter(
    (f) => f.finding.correction && !f.finding.automatic && f.decision === null,
  )

  return (
    <div className="space-y-10">
      <div>
        <h1 className="heading">{text.title}</h1>
        <div className="mt-6 flex flex-col gap-2">
          <Status kind={result.isHistoryComplete ? 'confirmed' : 'exception'}>
            {result.isHistoryComplete ? text.complete : text.incomplete}
          </Status>
          <Status kind="confirmed">{text.matched(result.matchedRows)}</Status>
          {result.unreadableRows > 0 && (
            <Status kind="exception">{text.unreadable(result.unreadableRows)}</Status>
          )}
        </div>
      </div>
      <Balances job={job} />
      {page && total === 0 && <p className="text-base">{text.none}</p>}
      {total > 0 && (
        <section>
          <div className="mb-4 flex items-center justify-between gap-4">
            <h2 className="text-xl">{text.findings}</h2>
            <button
              type="button"
              className="py-2 text-stone underline underline-offset-4 hover:text-bone"
              onClick={() => setLocalTime(!isLocalTime)}
            >
              {isLocalTime ? text.showUtc : text.showLocal}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {[null, ...(page?.counts.map((c) => c.type) ?? [])].map((option) => (
              <button
                key={option ?? 'all'}
                type="button"
                aria-pressed={type === option}
                className="button aria-pressed:border-bone aria-pressed:bg-raised"
                onClick={() => setType(option)}
              >
                {option ? text.types[option] : text.all}
                <span className="text-stone tabular-nums">
                  {option ? page?.counts.find((c) => c.type === option)?.count : total}
                </span>
              </button>
            ))}
            {acceptable.length > 1 && (
              <button
                type="button"
                className="button ml-auto"
                disabled={isBusy}
                onClick={() => decide(acceptable, 'accept')}
              >
                {text.acceptAll}
              </button>
            )}
          </div>
          <ul className="panel mt-4 divide-y divide-line">
            {findings.map((item) => (
              <FindingRow
                key={item.finding.id}
                item={item}
                network={job.network}
                isBusy={isBusy}
                isLocalTime={isLocalTime}
                onDecide={(decision) => decide([item], decision)}
              />
            ))}
          </ul>
          {page?.next != null && (
            <button type="button" className="button mt-4" onClick={showMore} disabled={isBusy}>
              {text.more}
            </button>
          )}
        </section>
      )}
      <section>
        <h2 className="text-xl">{text.activity}</h2>
        <ol className="mt-4 space-y-2 text-stone">
          {job.events.toReversed().map((event) => (
            <li key={event.id}>{describeEvent(event)}</li>
          ))}
        </ol>
      </section>
      <Reports job={job} />
      <div className="sticky bottom-0 flex flex-wrap items-center gap-4 border-line border-t bg-canvas py-4">
        <button
          type="button"
          className="button button-primary"
          onClick={createReport}
          disabled={isBusy}
        >
          {text.create}
        </button>
        {job.reports.length > 0 && (
          <a href="#downloads" className="button">
            {text.downloads(job.reports.length)}
          </a>
        )}
        <ErrorNote message={error} />
      </div>
    </div>
  )
}

function Balances({ job }: { job: Job }) {
  const names = text.balances
  const hasSeveral = job.accounts.length > 1
  return (
    <ScrollArea label={text.balances.check}>
      <table className="w-full min-w-[720px]">
        <thead>
          <tr>
            {hasSeveral && <th>{names.account}</th>}
            <th>{names.asset}</th>
            <th className="text-right!">{names.inFile}</th>
            <th className="text-right!">{names.onChain}</th>
            <th className="text-right!">{names.closing}</th>
            <th>{names.check}</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {job.result?.balances.map((balance) => (
            <tr key={`${balance.account} ${balance.asset}`}>
              {hasSeveral && <td>{balance.account}</td>}
              <td>{balance.label}</td>
              <td
                className={`text-right ${balance.inFile === balance.onChain ? '' : 'text-exception'}`}
              >
                {balance.inFile}
              </td>
              <td className="text-right">{balance.onChain}</td>
              <td className="text-right">{balance.closing ?? names.unknown}</td>
              <td>
                {balance.isProven === null ? (
                  <Status kind="neutral">{names.unknown}</Status>
                ) : (
                  <Status kind={balance.isProven ? 'confirmed' : 'exception'}>
                    {balance.isProven ? names.agrees : names.differs}
                  </Status>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollArea>
  )
}

interface FindingRowProps {
  item: Finding
  network: Job['network']
  isBusy: boolean
  isLocalTime: boolean
  onDecide: (decision: Decision) => void
}

function FindingRow({ item, network, isBusy, isLocalTime, onDecide }: FindingRowProps) {
  const { finding, decision } = item
  const state = decision ?? (finding.automatic ? 'automatic' : 'open')
  const isRepaired = state === 'automatic' || state === 'accept'
  return (
    <li className="p-4 md:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h3 className="text-base">{text.types[finding.type]}</h3>
        <Status kind={isRepaired ? 'confirmed' : state === 'open' ? 'exception' : 'neutral'}>
          {text.states[state]}
        </Status>
      </div>
      <p className="mt-1 max-w-[75ch] text-stone">{text.reasons[finding.reason]}</p>
      {item.suggestion && item.suggestion !== 'unknown' && (
        <p className="mt-2 max-w-[75ch]">{text.suggestion(text.suggestions[item.suggestion])}</p>
      )}
      <div className="mt-4 grid gap-6 md:grid-cols-2">
        <Side title={text.inFile} lines={finding.fileLines} isLocalTime={isLocalTime} />
        <Side
          title={text.onChain}
          lines={finding.chainLines}
          isLocalTime={isLocalTime}
          network={network}
        />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {finding.correction && !isRepaired && (
          <button
            type="button"
            className="button"
            disabled={isBusy}
            onClick={() => onDecide('accept')}
          >
            {text.accept}
          </button>
        )}
        {state !== 'keep_original' && (
          <button
            type="button"
            className="button"
            disabled={isBusy}
            onClick={() => onDecide('keep_original')}
          >
            {finding.rows.length > 0 ? text.keep : text.leaveOut}
          </button>
        )}
      </div>
    </li>
  )
}

const localTime = new Intl.DateTimeFormat('sv-SE', {
  dateStyle: 'short',
  timeStyle: 'medium',
})

/** formatTime always names the timezone, so a local time is never mistaken for the recorded one. */
function formatTime(at: string, isLocal: boolean): string {
  if (!isLocal) return copy.utc(at.slice(0, 19).replace('T', ' '))
  return `${localTime.format(new Date(at))} ${localTime.resolvedOptions().timeZone}`
}

function Side({
  title,
  lines,
  isLocalTime,
  network,
}: {
  title: string
  lines: Line[]
  isLocalTime: boolean
  network?: Job['network']
}) {
  return (
    <div>
      <h4 className="label">{title}</h4>
      {lines.length === 0 && <p className="mt-2 text-muted">{text.absent}</p>}
      {lines.map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: one source can hold several identical lines
        <div key={i} className="mt-2 tabular-nums">
          <p className="text-stone">
            {formatTime(line.at, isLocalTime)} · {line.note || line.source}
          </p>
          {(['sent', 'received', 'fee'] as const).map(
            (kind) =>
              line[kind] && (
                <p key={kind} className="break-all">
                  {text[kind]} {line[kind]}
                </p>
              ),
          )}
          {network && (
            <a
              className="underline underline-offset-4"
              href={`https://hashscan.io/${network}/transaction/${line.source}`}
              target="_blank"
              rel="noreferrer"
            >
              {text.source}
            </a>
          )}
        </div>
      ))}
    </div>
  )
}

/** KOINLY_HEDERA is Koinly's wallet search filtered to Hedera, where a first import starts. */
const KOINLY_HEDERA = 'https://app.koinly.io/p/wallets/select?search=hedera'
const KOINLY_UPLOAD = /^\/p\/wallets\/[A-Za-z0-9-]{1,64}\/upload\/?$/

/**
 * koinlyUploadPage parses a pasted address into a Koinly wallet upload page, or null for anything
 * else. Only that page on Koinly's own host is ever opened, so a pasted link cannot send the
 * customer to another site.
 */
function koinlyUploadPage(pasted: string): string | null {
  const trimmed = pasted.trim()
  if (!URL.canParse(trimmed)) return null
  const url = new URL(trimmed)
  if (url.protocol !== 'https:' || url.host !== 'app.koinly.io') return null
  if (!KOINLY_UPLOAD.test(url.pathname)) return null
  return `https://app.koinly.io${url.pathname}`
}

const koinlyPageKey = (account: string) => `lastrow.koinly.${account || 'default'}`
const CORRECTED = /^corrected-history-?(.*)\.csv$/
const isCorrected = (name: string) => CORRECTED.test(name)

/** accountOf is the account a corrected file covers. It is empty when the job has only one. */
const accountOf = (name: string) => CORRECTED.exec(name)?.[1] ?? ''

const fileUrl = (jobId: string, version: number, name: string) =>
  `/v1/jobs/${jobId}/reports/${version}/${name}`

const fileLabel = (name: string) =>
  isCorrected(name)
    ? copy.report.corrected(accountOf(name))
    : copy.report.files[name as keyof typeof copy.report.files]

/** correctedFirst puts the files to import before the ones that explain them. */
const correctedFirst = (a: string, b: string) => Number(isCorrected(b)) - Number(isCorrected(a))

function Reports({ job }: { job: Job }) {
  const latest = job.reports.toSorted((a, b) => b.version - a.version)[0]
  if (!latest) return null
  return (
    <div id="downloads" className="panel p-6">
      <h2 className="text-xl">{copy.report.title}</h2>
      <p className="mt-2 max-w-[75ch] text-stone">{copy.report.note}</p>
      <KoinlyExport jobId={job.id} report={latest} />
      {job.reports.map((report) => (
        <div key={report.version} className="mt-6">
          <h3 className="label">{copy.report.version(report.version)}</h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {report.files.toSorted(correctedFirst).map((name) => (
              <li key={name}>
                <a className="button" href={fileUrl(job.id, report.version, name)} download={name}>
                  {fileLabel(name)}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

/**
 * KoinlyExport saves the file and opens Koinly beside it. Koinly has no way for another app to add
 * transactions, so the customer drops the file in themselves. After the first import they paste
 * the address of the Koinly upload page they used, and later exports open that page directly.
 * The address is kept in this browser, one for each account, because it is only useful to someone
 * signed in to that Koinly account and the server has no need for it.
 */
function KoinlyExport({ jobId, report }: { jobId: string; report: Job['reports'][number] }) {
  const koinly = copy.report.koinly
  const files = report.files.filter(isCorrected)
  const [pages, setPages] = useState<Record<string, string>>({})
  useEffect(() => {
    const saved = report.files.filter(isCorrected).flatMap((name) => {
      const account = accountOf(name)
      const page = koinlyUploadPage(localStorage.getItem(koinlyPageKey(account)) ?? '')
      return page ? [[account, page]] : []
    })
    setPages(Object.fromEntries(saved))
  }, [report.files])

  const save = (account: string, page: string) => {
    localStorage.setItem(koinlyPageKey(account), page)
    setPages((current) => ({ ...current, [account]: page }))
  }
  const forget = (account: string) => {
    localStorage.removeItem(koinlyPageKey(account))
    setPages(({ [account]: _, ...rest }) => rest)
  }
  const isReady = files.every((name) => pages[accountOf(name)])

  return (
    <section className="mt-6 border-line border-y py-6">
      <h3 className="text-base">{koinly.title}</h3>
      <p className="mt-2 max-w-[75ch] text-stone">{koinly.lead}</p>
      {!isReady && <h4 className="label mt-4">{koinly.setupTitle}</h4>}
      <ol className="mt-2 max-w-[75ch] list-decimal space-y-1 pl-5 text-stone">
        {(isReady ? koinly.ready : koinly.setup).map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <div className="mt-4 grid gap-6">
        {files.map((name) => {
          const account = accountOf(name)
          const page = pages[account]
          return (
            <div key={name} className="grid gap-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <a
                  className="button button-primary"
                  href={fileUrl(jobId, report.version, name)}
                  download={name}
                  onClick={() => window.open(page ?? KOINLY_HEDERA, '_blank', 'noopener')}
                >
                  {koinly.action(account)}
                </a>
              </div>
              {page && (
                <div className="grid gap-1">
                  <Status kind="confirmed">{koinly.saved}</Status>
                  <div className="flex flex-wrap items-center gap-x-4">
                    <span className="break-all font-mono text-sm text-stone">{page}</span>
                    <button
                      type="button"
                      className="min-h-11 text-stone underline underline-offset-4 hover:text-chalk"
                      onClick={() => forget(account)}
                    >
                      {koinly.change}
                    </button>
                  </div>
                </div>
              )}
              {!page && (
                <KoinlyPageForm account={account} onSave={(saved) => save(account, saved)} />
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function KoinlyPageForm({ account, onSave }: { account: string; onSave: (page: string) => void }) {
  const koinly = copy.report.koinly
  const [error, setError] = useState<string>()
  return (
    <form
      className="max-w-xl"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        const page = koinlyUploadPage(String(new FormData(event.currentTarget).get('page') ?? ''))
        if (!page) {
          setError(koinly.invalid)
          return
        }
        onSave(page)
      }}
    >
      <Field label={koinly.page(account)} hint={koinly.pageHelp} error={error}>
        {(control) => (
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              {...control}
              className="field"
              name="page"
              type="url"
              inputMode="url"
              placeholder={koinly.pageHint}
              autoComplete="off"
              spellCheck={false}
            />
            <button className="button shrink-0" type="submit">
              {koinly.save}
            </button>
          </div>
        )}
      </Field>
    </form>
  )
}
