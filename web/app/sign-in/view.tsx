'use client'
import { useRouter } from 'next/navigation'
import { Failure, send, useAction } from '../client.ts'
import { copy } from '../copy.ts'
import { ErrorNote } from '../status.tsx'
import { Wordmark } from '../wordmark.tsx'
import { connect, signMessage, useWallets, type Wallet } from './wallets.ts'

const text = copy.signIn

// Wallets throw plain objects, and this code means that the person said no.
const REJECTED = 4001

export default function SignIn() {
  const router = useRouter()
  const wallets = useWallets()
  const { isBusy, error, run } = useAction()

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
      router.replace('/app')
    })

  return (
    <main
      id="main"
      className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-6 py-16"
    >
      <Wordmark href="/" />
      <h1 className="heading">{text.title}</h1>
      <p className="text-base leading-normal text-stone">{text.lead}</p>
      {wallets.length > 0 ? (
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
        <div className="panel space-y-4 p-6">
          <p>{text.noWallet}</p>
          <a className="button" href="https://metamask.io/download" rel="noreferrer">
            {text.getWallet}
          </a>
        </div>
      )}
      <p aria-live="polite" className="text-stone">
        {isBusy && text.waiting}
      </p>
      <ErrorNote message={error} />
    </main>
  )
}
