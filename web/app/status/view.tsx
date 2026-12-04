'use client'
import { useApi } from '../client.ts'
import { copy } from '../copy.ts'
import { Status } from '../status.tsx'

const text = copy.status
type Part = keyof typeof text.parts
const REFRESH_MS = 60_000

export default function StatusPage() {
  const { value, error } = useApi<Partial<Record<Part, boolean>>>('/v1/status', () => REFRESH_MS)
  // When the API cannot answer, nothing can be repaired, whatever state the other parts are in.
  const parts = error ? { repairs: false } : value
  const isUp = parts && Object.values(parts).every(Boolean)
  return (
    <div className="max-w-xl">
      <h1 className="heading">{text.title}</h1>
      <p className="mt-4 text-base text-stone" aria-live="polite">
        {parts ? (isUp ? text.allUp : text.someDown) : text.checking}
      </p>
      {parts && (
        <dl className="panel mt-8 divide-y divide-line">
          {(Object.keys(parts) as Part[]).map((part) => (
            <div key={part} className="flex justify-between gap-4 px-4 py-3">
              <dt>{text.parts[part]}</dt>
              <dd>
                <Status kind={parts[part] ? 'confirmed' : 'blocked'}>
                  {parts[part] ? text.up : text.down}
                </Status>
              </dd>
            </div>
          ))}
        </dl>
      )}
      <a className="button mt-8" href="https://github.com/gsoffmarket/lastrow/issues/new/choose">
        {text.support}
      </a>
    </div>
  )
}
