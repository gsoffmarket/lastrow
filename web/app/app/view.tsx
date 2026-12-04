'use client'
import Link from 'next/link'
import { useState } from 'react'
import { formatPeriod, type JobStatus, type JobSummary, useApi } from '../client.ts'
import { copy } from '../copy.ts'
import { ScrollArea } from '../scroll-area.tsx'
import { ErrorNote, Status } from '../status.tsx'

const KINDS = {
  draft: 'exception',
  awaiting_payment: 'exception',
  queued: 'neutral',
  running: 'neutral',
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
        {!value && !error && <p className="text-stone">{copy.jobs.loading}</p>}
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
            <table className="w-full min-w-[640px]">
              <thead>
                <tr>
                  {Object.values(copy.jobs.columns).map((name) => (
                    <th key={name}>{name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {value.jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-raised">
                    <td>
                      <Link href={`/app/jobs/${job.id}`} className="underline underline-offset-4">
                        {job.file_name}
                      </Link>
                    </td>
                    <td className="tabular-nums">{job.accounts.join(', ')}</td>
                    <td className="tabular-nums">{formatPeriod(job)}</td>
                    <td>
                      <Status kind={KINDS[job.status]}>{copy.jobs.status[job.status]}</Status>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollArea>
        )}
        {value?.next && (
          <button
            type="button"
            className="button mt-6"
            onClick={() => setBefore(value.next ?? undefined)}
          >
            {copy.jobs.older}
          </button>
        )}
      </div>
    </>
  )
}
