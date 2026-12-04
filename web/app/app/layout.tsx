import Link from 'next/link'
import type { ReactNode } from 'react'
import { copy } from '../copy.ts'
import { Wordmark } from '../wordmark.tsx'

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="sticky top-0 z-10 border-line border-b bg-canvas">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-4 px-6">
          <Wordmark href="/app" />
          <nav className="flex items-center gap-2">
            <Link href="/app/jobs/new" className="button">
              {copy.jobs.create}
            </Link>
            <Link href="/app/settings" className="px-2 py-3 text-stone hover:text-bone">
              {copy.settings.title}
            </Link>
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-[1200px] px-6 py-10">
        {children}
      </main>
    </>
  )
}
