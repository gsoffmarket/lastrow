import Link from 'next/link'
import { copy } from './copy.ts'

/** Wordmark is the logo: a column and a completed last row, which together make an L. */
export function Wordmark({ href }: { href: string }) {
  return (
    <Link
      href={href}
      className="flex items-center gap-2.5 py-3 font-mono text-xs uppercase tracking-[0.2em]"
    >
      <svg viewBox="4 4 24 24" className="size-5" aria-hidden="true">
        <path
          className="fill-bone"
          d="M5 4h6a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM5 12h6a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1z"
        />
        <path
          className="fill-exception"
          d="M5 20h22a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z"
        />
      </svg>
      {copy.name}
    </Link>
  )
}
