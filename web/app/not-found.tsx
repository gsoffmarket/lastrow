import Link from 'next/link'
import { copy } from './copy.ts'

const text = copy.errors

export const metadata = { title: text.missingTitle }

export default function NotFound() {
  return (
    <>
      <h1 className="heading">{text.missingTitle}</h1>
      <p className="mt-4 max-w-[60ch] text-base text-stone">{text.missing}</p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/" className="button button-primary">
          {text.home}
        </Link>
        <Link href="/app" className="button">
          {copy.nav.workspace}
        </Link>
      </div>
    </>
  )
}
