'use client'
import { type FormEvent, useState } from 'react'
import { send, useAction } from '../client.ts'
import { copy } from '../copy.ts'
import { Field } from '../field.tsx'
import { Wordmark } from '../wordmark.tsx'

export default function SignIn() {
  const [isSent, setSent] = useState(false)
  const { isBusy, error, run } = useAction()
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const email = new FormData(event.currentTarget).get('email')
    run(async () => {
      await send('/v1/sign-in-links', { method: 'POST', body: JSON.stringify({ email }) })
      setSent(true)
    })
  }
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-6">
      <Wordmark href="/" />
      {isSent ? (
        <div role="status">
          <h1 className="heading">{copy.signIn.sentTitle}</h1>
          <p className="mt-4 text-base text-stone">{copy.signIn.sent}</p>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-6">
          <h1 className="heading">{copy.signIn.title}</h1>
          <Field label={copy.signIn.email} error={error}>
            {(control) => (
              <input
                {...control}
                className="field"
                type="email"
                name="email"
                autoComplete="email"
                required
              />
            )}
          </Field>
          <button type="submit" className="button button-primary w-full" disabled={isBusy}>
            {copy.signIn.send}
          </button>
        </form>
      )}
    </main>
  )
}
