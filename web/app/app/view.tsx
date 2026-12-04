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
} as const satisfies Record<JobStatus, string>

export default function Jobs() {
  const [before, setBefore] = useState<string>()
  const path = `/v1/jobs${before ? `?before=${before}` : ''}`
  const { value, error } = useApi<{ jobs: JobSummary[]; next: string | null }>(path)
  return (
    <>
      <h1 className="heading">{copy.jobs.title}</h1>
      <div className="mt-8">
        <ErrorNote message={error} />
        {!value && !error && <p className="text-stone">{copy.jobs.loading}</p>}
        {value?.jobs.length === 0 && (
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
