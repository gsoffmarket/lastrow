'use client'
import type { FormEvent } from 'react'
import { formatHbar, send, useAction, useApi } from '../../client.ts'
import { copy } from '../../copy.ts'
import { Field } from '../../field.tsx'
import { ErrorNote, Status } from '../../status.tsx'

const text = copy.operator
type Scope = keyof typeof text.pauses

interface Operations {
  payments: { id: string; hbar: string | null; payer: string | null; refund: string | null }[]
  pauses: Scope[]
  spends: {
    id: string
    kind: string
    status: string
    reason: string | null
    payee: string
    tinybars: string
  }[]
  history: { id: string; at: string; address: string; action: string }[]
}

export default function OperatorPage() {
  const { value, error: loadError, load } = useApi<Operations>('/v1/operator')
  const { isBusy, error, run } = useAction()
  const act = (path: string, method: string, body: object) =>
    run(async () => {
      await send(`/v1/operator/${path}`, { method, body: JSON.stringify(body) })
      await load()
    })
  const enter = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    act('session', 'POST', { code: new FormData(event.currentTarget).get('code') })
  }

  if (!value || loadError) {
    return (
      <form onSubmit={enter} className="max-w-sm space-y-6">
        <h1 className="heading">{text.title}</h1>
        <Field label={text.code} error={error}>
          {(control) => (
            <input
              {...control}
              className="field tabular-nums"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              required
            />
          )}
        </Field>
        <button type="submit" className="button button-primary" disabled={isBusy}>
          {text.enter}
        </button>
      </form>
    )
  }
  return (
    <div className="space-y-12">
      <h1 className="heading">{text.title}</h1>
      <ErrorNote message={error} />
      <ul className="panel max-w-xl divide-y divide-line">
        {(Object.keys(text.pauses) as Scope[]).map((scope) => {
          const isPaused = value.pauses.includes(scope)
          return (
            <li key={scope} className="flex items-center gap-4 px-4 py-3">
              <span className="mr-auto">{text.pauses[scope]}</span>
              <Status kind={isPaused ? 'exception' : 'confirmed'}>
                {isPaused ? text.paused : text.running}
              </Status>
              <button
                type="button"
                className="button"
                disabled={isBusy}
                onClick={() => act(`pauses/${scope}`, 'PUT', { isPaused: !isPaused })}
              >
                {isPaused ? text.resume : text.pause}
              </button>
            </li>
          )
        })}
      </ul>
      <section>
        <h2 className="text-xl">{text.refunds}</h2>
        {value.payments.length === 0 && <p className="mt-2 text-stone">{text.noRefunds}</p>}
        <ul className="mt-4 divide-y divide-line">
          {value.payments.map(({ id, hbar, payer, refund }) => (
            <li key={id} className="flex flex-wrap items-center gap-4 py-3 tabular-nums">
              <span className="mr-auto">{hbar && payer ? text.from(hbar, payer) : id}</span>
              {refund && <Status kind="neutral">{refund}</Status>}
              {!refund && hbar && payer && (
                <button
                  type="button"
                  className="button"
                  disabled={isBusy}
                  onClick={() => {
                    if (confirm(text.confirm(hbar, payer)))
                      act('refunds', 'POST', { paymentId: id })
                  }}
                >
                  {text.refund}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="text-xl">{text.spends}</h2>
        <ul className="mt-4 space-y-2 text-stone tabular-nums">
          {value.spends.map((spend) => (
            <li key={spend.id}>
              {formatHbar(spend.tinybars)} · {spend.kind} · {spend.payee} ·{' '}
              {spend.reason ?? spend.status}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="text-xl">{text.history}</h2>
        <ul className="mt-4 space-y-2 text-stone tabular-nums">
          {value.history.map((entry) => (
            <li key={entry.id}>
              {copy.utc(entry.at.slice(0, 16).replace('T', ' '))} · {entry.address} · {entry.action}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
