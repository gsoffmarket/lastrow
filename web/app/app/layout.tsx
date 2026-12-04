'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import type { ReactNode } from 'react'
import { send } from '../client.ts'
import { copy } from '../copy.ts'
import { Wordmark } from '../wordmark.tsx'

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  const router = useRouter()
  const signOut = async () => {
    await send('/v1/session', { method: 'DELETE' })
    router.replace('/')
  }
  return (
    <>
      <header className="sticky top-0 z-10 border-line border-b bg-canvas">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-4 px-6">
          <Wordmark href="/app" />
          <nav className="flex items-center gap-2">
            <Link href="/app/jobs/new" className="button">
              {copy.jobs.create}
            </Link>
            <Link href="/app/keys" className="px-2 py-3 text-stone hover:text-bone max-sm:hidden">
              {copy.keys.title}
            </Link>
            <button
              type="button"
              className="px-2 py-3 text-stone hover:text-bone"
              onClick={signOut}
            >
              {copy.signIn.out}
            </button>
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-[1200px] px-6 py-10">
        {children}
      </main>
    </>
  )
}
