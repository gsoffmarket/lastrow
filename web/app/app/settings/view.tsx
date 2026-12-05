'use client'
import Link from 'next/link'
import { useState } from 'react'
import { send, useAction, useApi, useSession } from '../../client.ts'
import { copy } from '../../copy.ts'
import { CopyButton } from '../../copy-button.tsx'
import { ErrorNote } from '../../status.tsx'

const text = copy.keys

interface Key {
  id: string
  created_at: string
  last_used_at: string | null
}

export default function Settings() {
  const { value: keys, error: loadError, load } = useApi<Key[]>('/v1/keys')
  const { value: session } = useSession()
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
  const signOut = () =>
    run(async () => {
      await send('/v1/session', { method: 'DELETE' })
      location.assign('/')
    })
  const remove = () => {
    if (!confirm(copy.settings.removeConfirm)) return
    run(async () => {
      await send('/v1/account', { method: 'DELETE' })
      location.assign('/')
    })
  }
  return (
    <>
      <h1 className="heading">{copy.settings.title}</h1>
      <h2 className="mt-10 text-xl">{copy.settings.wallet}</h2>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-line border-y py-4">
        <code className="min-h-5 break-all font-mono">{session?.account}</code>
        <button type="button" className="button" onClick={signOut} disabled={isBusy}>
          {copy.signIn.out}
        </button>
      </div>
      <h2 className="mt-16 text-xl">{text.title}</h2>
      <p className="mt-4 text-base text-stone">
        {text.lead}{' '}
        <Link className="text-bone underline underline-offset-4" href="/developers">
          {text.guide}
        </Link>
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
          <code className="my-4 block select-all break-all font-mono">{secret}</code>
          <CopyButton value={secret} label={text.title} />
        </div>
      )}
      <ErrorNote message={error} />
      <ErrorNote message={loadError} onRetry={load} />
      {keys && keys.length > 0 && (
        <ul className="mt-8 divide-y divide-line border-line border-y">
          {keys.map((key) => (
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
      )}
      <section className="mt-16">
        <h2 className="text-xl">{copy.settings.data}</h2>
        <p className="mt-2 max-w-[65ch] text-stone">{copy.settings.removeNote}</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <a className="button" href="/v1/account" download>
            {copy.settings.export}
          </a>
          <button type="button" className="button text-blocked" onClick={remove} disabled={isBusy}>
            {copy.settings.remove}
          </button>
        </div>
      </section>
    </>
  )
}
