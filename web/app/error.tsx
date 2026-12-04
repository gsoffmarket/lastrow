'use client'
import { copy } from './copy.ts'

export default function ErrorPage({ retry }: { retry: () => void }) {
  return (
    <main id="main" className="mx-auto max-w-[1200px] px-6 py-24">
      <h1 className="heading">{copy.errors.unexpected}</h1>
      <button type="button" className="button mt-8" onClick={retry}>
        {copy.errors.retry}
      </button>
    </main>
  )
}
