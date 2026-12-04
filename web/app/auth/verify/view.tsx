'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { send, useAction } from '../../client.ts'
import { copy } from '../../copy.ts'
import { ErrorNote } from '../../status.tsx'
import { Wordmark } from '../../wordmark.tsx'

/** The button keeps email scanners that open links from using up the single-use token. */
export default function Verify() {
  const router = useRouter()
  const { isBusy, error, run } = useAction()
  const finish = () =>
    run(async () => {
      const token = location.hash.slice(1)
      await send('/v1/session', { method: 'POST', body: JSON.stringify({ token }) })
      router.replace('/app')
    })
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-6">
      <Wordmark href="/" />
      <h1 className="heading">{copy.signIn.title}</h1>
      <button type="button" className="button button-primary" onClick={finish} disabled={isBusy}>
        {copy.signIn.confirm}
      </button>
      <ErrorNote message={error} />
      {error && (
        <Link className="underline underline-offset-4" href="/sign-in">
          {copy.signIn.again}
        </Link>
      )}
    </main>
  )
}
