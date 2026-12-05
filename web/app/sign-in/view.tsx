'use client'
import Link from 'next/link'
import { useEffect } from 'react'
import { Failure, send, useAction, useSession } from '../client.ts'
import { copy } from '../copy.ts'
import { connectWallet, isClosed, isRejection, prepareWallets } from '../hedera.ts'
import { ErrorNote } from '../status.tsx'

const text = copy.signIn

/** enterWorkspace opens the page that asked for a sign-in. Only workspace pages can ask. */
function enterWorkspace(): void {
  const next = new URLSearchParams(location.search).get('next')
  location.replace(next?.startsWith('/app/') ? next : '/app')
}

/** walletFailure turns what a wallet threw into words. */
function walletFailure(reason: unknown): Failure {
  if (isClosed(reason)) return new Failure(text.closed)
  return new Failure(isRejection(reason) ? text.declined : text.walletError)
}

export default function SignIn() {
  const { value: session } = useSession()
  const { isBusy, error, run } = useAction()
  useEffect(() => {
    if (session?.account) enterWorkspace()
    else if (session) prepareWallets(session.network)
  }, [session])

  const signIn = (network: 'mainnet' | 'testnet') =>
    run(async () => {
      const wallet = await connectWallet(network).catch((reason) => {
        throw walletFailure(reason)
      })
      const challenge = await send<{ id: string; message: string }>('/v1/sign-in-challenges', {
        method: 'POST',
        body: JSON.stringify({ account: wallet.account }),
      })
      const signatureMap = await wallet.signMessage(challenge.message).catch((reason) => {
        throw walletFailure(reason)
      })
      const answer = { challengeId: challenge.id, signatureMap }
      await send('/v1/session', { method: 'POST', body: JSON.stringify(answer) })
      enterWorkspace()
    })

  return (
    <div className="mx-auto flex max-w-sm flex-col gap-8 py-8">
      <h1 className="heading">{text.title}</h1>
      <p className="text-base leading-normal text-stone">{text.lead}</p>
      <div className="grid gap-3">
        <button
          type="button"
          className="button button-primary"
          disabled={isBusy || !session}
          onClick={() => session && signIn(session.network)}
        >
          {text.connect}
        </button>
        <p className="text-stone">{text.connectHint}</p>
        <a
          className="w-fit text-stone underline underline-offset-4 hover:text-chalk"
          href="https://www.hashpack.app/download"
          target="_blank"
          rel="noreferrer"
        >
          {text.getWallet}
        </a>
      </div>
      <p aria-live="polite" className="text-stone">
        {isBusy && text.waiting}
      </p>
      <ErrorNote message={error} />
      <p className="text-stone">
        <Link className="underline underline-offset-4" href="/terms">
          {copy.terms.title}
        </Link>{' '}
        ·{' '}
        <Link className="underline underline-offset-4" href="/privacy">
          {copy.privacy.title}
        </Link>
      </p>
    </div>
  )
}
