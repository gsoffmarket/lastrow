'use client'
import Link from 'next/link'
import { useState } from 'react'
import { formatPeriod, type JobStatus, type JobSummary, useApi } from '../client.ts'
import { copy } from '../copy.ts'
import { ScrollArea } from '../scroll-area.tsx'
import { ErrorNote, Status } from '../status.tsx'
import { Loading } from '../wordmark.tsx'

const KINDS = {
  draft: 'exception',
  awaiting_payment: 'exception',
  queued: 'live',
  running: 'live',
  ready: 'confirmed',
  failed: 'blocked',
  cancelled: 'neutral',
} as const satisfies Record<JobStatus, string>

export default function Jobs() {
  const [before, setBefore] = useState<string>()
  const [filters, setFilters] = useState({ search: '', status: '', since: '' })
  const isFiltered = Object.values(filters).some(Boolean)
  const query = new URLSearchParams({ ...filters, ...(before && { before }) })
  const { value, error, load } = useApi<{ jobs: JobSummary[]; next: string | null }>(
    `/v1/jobs?${query}`,
  )
  const filter = (change: Partial<typeof filters>) => {
    setBefore(undefined)
    setFilters({ ...filters, ...change })
  }
  return (
    <>
      <h1 className="heading">{copy.jobs.title}</h1>
      <div className="mt-8">
        <ErrorNote message={error} onRetry={load} />
        {!value && !error && <Loading>{copy.jobs.loading}</Loading>}
        {(isFiltered || before || (value && value.jobs.length > 0)) && (
          <search className="mb-6 grid gap-4 sm:grid-cols-3">
            <label className="grid gap-2">
              <span>{copy.jobs.search}</span>
              <input
                className="field"
                type="search"
                value={filters.search}
                onChange={(event) => filter({ search: event.target.value })}
              />
            </label>
            <label className="grid gap-2">
              <span>{copy.jobs.columns.status}</span>
              <select
                className="field"
                value={filters.status}
                onChange={(event) => filter({ status: event.target.value })}
              >
                <option value="">{copy.jobs.anyStatus}</option>
                {Object.entries(copy.jobs.status).map(([status, name]) => (
                  <option key={status} value={status}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-2">
              <span>{copy.jobs.since}</span>
              <input
                className="field"
                type="date"
                value={filters.since}
                onChange={(event) => filter({ since: event.target.value })}
              />
            </label>
          </search>
        )}
        {value?.jobs.length === 0 && isFiltered && (
          <p className="text-stone">{copy.jobs.noMatch}</p>
        )}
        {value?.jobs.length === 0 && !isFiltered && (
          <div className="panel p-10">
            <p className="max-w-[50ch] text-base text-stone">{copy.jobs.empty}</p>
            <Link href="/app/jobs/new" className="button button-primary mt-6">
              {copy.jobs.create}
            </Link>
          </div>
        )}
        {value && value.jobs.length > 0 && (
          <ScrollArea label={copy.jobs.title}>
            <table className="w-full tabular-nums">
              <thead>
                <tr>
                  <th>{copy.jobs.columns.file}</th>
                  <th className="max-md:hidden">{copy.jobs.columns.account}</th>
                  <th className="max-md:hidden">{copy.jobs.columns.period}</th>
                  <th>{copy.jobs.columns.status}</th>
                </tr>
              </thead>
              <tbody>
                {value.jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-raised">
                    <td>
                      <Link
                        href={`/app/jobs/${job.id}`}
                        className="wrap-anywhere underline underline-offset-4"
                      >
                        {job.file_name}
                      </Link>
                    </td>
                    <td className="max-md:hidden">{job.accounts.join(', ')}</td>
                    <td className="max-md:hidden">{formatPeriod(job)}</td>
                    <td>
                      <Status kind={KINDS[job.status]}>{copy.jobs.status[job.status]}</Status>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollArea>
        )}
        <div className="mt-6 flex gap-3">
          {before && (
            <button type="button" className="button" onClick={() => setBefore(undefined)}>
              {copy.jobs.newest}
            </button>
          )}
          {value?.next && (
            <button
              type="button"
              className="button"
              onClick={() => setBefore(value.next ?? undefined)}
            >
              {copy.jobs.older}
            </button>
          )}
        </div>
      </div>
    </>
  )
}
