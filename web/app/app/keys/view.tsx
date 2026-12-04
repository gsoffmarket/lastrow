'use client'
import { useState } from 'react'
import { send, useAction, useApi } from '../../client.ts'
import { copy } from '../../copy.ts'
import { ErrorNote } from '../../status.tsx'

const text = copy.keys

interface Key {
  id: string
  created_at: string
  last_used_at: string | null
}

export default function Keys() {
  const { value: keys, error: loadError, load } = useApi<Key[]>('/v1/keys')
  const [secret, setSecret] = useState<string>()
  const { isBusy, error, run } = useAction()
  const create = () =>
    run(async () => {
      const created = await send<{ key: string }>('/v1/keys', { method: 'POST' })
      setSecret(created.key)
      await load()
    })
  const revoke = (id: string) =>
    run(async () => {
      await send(`/v1/keys/${id}`, { method: 'DELETE' })
      await load()
    })
  return (
    <>
      <h1 className="heading">{text.title}</h1>
      <p className="mt-4 text-base text-stone">
        {text.lead}{' '}
        <a className="text-bone underline underline-offset-4" href="/v1/openapi.json">
          {text.reference}
        </a>
      </p>
      <button
        type="button"
        className="button button-primary mt-8"
        onClick={create}
        disabled={isBusy}
      >
        {text.create}
      </button>
      {secret && (
        <div className="panel mt-6 p-6" role="status">
          <p>{text.once}</p>
          <code className="mt-2 block select-all break-all font-mono">{secret}</code>
        </div>
      )}
      <ErrorNote message={error ?? loadError} />
      <ul className="mt-8 divide-y divide-line border-line border-y">
        {keys?.map((key) => (
          <li key={key.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
            <span className="text-stone tabular-nums">
              {text.created(key.created_at.slice(0, 10))} ·{' '}
              {text.used(key.last_used_at?.slice(0, 10) ?? null)}
            </span>
            <button
              type="button"
              className="button"
              onClick={() => revoke(key.id)}
              disabled={isBusy}
            >
              {text.revoke}
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}
