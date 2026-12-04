'use client'
import { useApi } from '../client.ts'
import { copy } from '../copy.ts'
import { Status } from '../status.tsx'
import { Wordmark } from '../wordmark.tsx'

const text = copy.status
type Part = keyof typeof text.parts

export default function StatusPage() {
  const { value, error } = useApi<Partial<Record<Part, boolean>>>('/v1/status')
  // When the API cannot answer, nothing can be repaired, whatever state the other parts are in.
  const parts = error ? { repairs: false } : value
  return (
    <div className="mx-auto max-w-[1200px] px-6">
      <header className="flex h-16 items-center">
        <Wordmark href="/" />
      </header>
      <main id="main" className="max-w-xl py-16">
        <h1 className="heading">{text.title}</h1>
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
      </main>
    </div>
  )
}
