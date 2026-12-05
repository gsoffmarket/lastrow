import Link from 'next/link'
import { copy } from './copy.ts'

/** Mark is the logo: a column and a completed last row, which together make an L. */
export function Mark({ isWorking = false }: { isWorking?: boolean }) {
  return (
    <svg
      viewBox="4 4 24 24"
      className={`mark size-5 ${isWorking ? 'mark-working' : ''}`}
      aria-hidden="true"
    >
      <rect className="fill-bone" x="4" y="4" width="8" height="6" rx="1" />
      <rect className="fill-bone" x="4" y="12" width="8" height="6" rx="1" />
      <rect className="fill-exception" x="4" y="20" width="24" height="8" rx="1" />
    </svg>
  )
}

/** Wordmark links the logo and the name. Its last row fills in again when pointed at. */
export function Wordmark({ href }: { href: string }) {
  return (
    <Link
      href={href}
      className="wordmark flex items-center gap-2.5 py-3 font-mono text-xs uppercase tracking-[0.2em]"
    >
      <Mark />
      {copy.name}
    </Link>
  )
}

/** Loading says what is being read, next to the logo at work. */
export function Loading({ children }: { children: string }) {
  return (
    <p className="flex items-center gap-2.5 text-stone">
      <Mark isWorking />
      {children}
    </p>
  )
}
