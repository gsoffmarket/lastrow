import Link from 'next/link'
import { copy } from './copy.ts'

export function Wordmark({ href }: { href: string }) {
  return (
    <Link href={href} className="py-3 font-mono text-xs uppercase tracking-[0.2em]">
      {copy.name}
    </Link>
  )
}
