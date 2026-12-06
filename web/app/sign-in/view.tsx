'use client'
import Link from 'next/link'
import { useEffect } from 'react'
import { Failure, send, useAction, useSession } from '../client.ts'
import { copy } from '../copy.ts'
import { ErrorNote } from '../status.tsx'
import { connect, signMessage, useWallets, type Wallet } from './wallets.ts'

const text = copy.signIn

// Wallets throw plain objects, and this code means that the person said no.
const REJECTED = 4001

/** enterWorkspace opens the page that asked for a sign-in. Only workspace pages can ask. */
function enterWorkspace(): void {
  const next = new URLSearchParams(location.search).get('next')
  location.replace(next?.startsWith('/app/') ? next : '/app')
}

/** openInWalletApp opens this page inside MetaMask, because a phone browser cannot reach a wallet app. */
function openInWalletApp(): void {
  location.assign(
    `https://link.metamask.io/dapp/${location.host}${location.pathname}${location.search}`,
  )
}

export default function SignIn() {
  const { value: session } = useSession()
  const wallets = useWallets(text.legacyWallet)
  const { isBusy, error, run } = useAction()
  useEffect(() => {
    if (session?.address) enterWorkspace()
  }, [session])

  const signIn = (wallet: Wallet) =>
    run(async () => {
      const ask = <T,>(answer: Promise<T>) =>
        answer.catch((reason: { code?: number }) => {
          throw new Failure(reason.code === REJECTED ? text.declined : text.walletError)
        })
      const address = await ask(connect(wallet))
      const challenge = await send<{ id: string; message: string }>('/v1/sign-in-challenges', {
        method: 'POST',
        body: JSON.stringify({ address }),
      })
      const signature = await ask(signMessage(wallet, address, challenge.message))
      const answer = { challengeId: challenge.id, signature }
      await send('/v1/session', { method: 'POST', body: JSON.stringify(answer) })
      enterWorkspace()
    })

  return (
    <div className="mx-auto flex max-w-sm flex-col gap-8 py-8">
      <h1 className="heading">{text.title}</h1>
      <p className="text-base leading-normal text-stone">{text.lead}</p>
      {wallets === null ? null : wallets.length > 0 ? (
        <div className="grid gap-3">
          {wallets.map((wallet) => (
            <button
              key={wallet.info.uuid}
              type="button"
              className="button button-primary"
              disabled={isBusy}
              onClick={() => signIn(wallet)}
            >
              {text.with(wallet.info.name)}
            </button>
          ))}
        </div>
      ) : (
        <div className="panel flex flex-wrap gap-3 p-6">
          <p className="w-full">{text.noWallet}</p>
          <button
            type="button"
            className="button button-primary hidden pointer-coarse:inline-flex"
            onClick={openInWalletApp}
          >
            {text.openApp}
          </button>
          <a className="button" href="https://metamask.io/download" rel="noreferrer">
            {text.getWallet}
          </a>
        </div>
      )}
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
