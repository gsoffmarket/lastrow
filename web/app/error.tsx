'use client'
import { copy } from './copy.ts'

export default function ErrorPage({ retry }: { retry: () => void }) {
  return (
    <>
      <h1 className="heading">{copy.errors.unexpected}</h1>
      <div className="mt-8 flex flex-wrap gap-3">
        <button type="button" className="button button-primary" onClick={retry}>
          {copy.errors.retry}
        </button>
        <a href="/support" className="button">
          {copy.support.title}
        </a>
      </div>
    </>
  )
}
