import Link from 'next/link'
import { copy } from './copy.ts'

export default function NotFound() {
  return (
    <main className="mx-auto max-w-[1200px] px-6 py-24">
      <h1 className="heading">{copy.errors.missingTitle}</h1>
      <Link href="/app" className="button mt-8">
        {copy.errors.back}
      </Link>
    </main>
  )
}
