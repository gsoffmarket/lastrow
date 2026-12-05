import type { ReactNode } from 'react'
import { copy } from './copy.ts'

const SHAPES = {
  confirmed: { className: 'text-confirmed', path: 'M3.5 8.5 6.5 11.5 12.5 5' },
  exception: { className: 'text-exception', path: 'M8 3.5v5.5M8 12v.5' },
  blocked: { className: 'text-blocked', path: 'M4.5 4.5l7 7M11.5 4.5l-7 7' },
  neutral: { className: 'text-stone', path: 'M4 8h8' },
  live: { className: 'text-stone', path: null },
}

/** Status pairs a colour with a shape and words, so it never relies on colour alone. Live ones pulse. */
export function Status({ kind, children }: { kind: keyof typeof SHAPES; children: ReactNode }) {
  const { className, path } = SHAPES[kind]
  return (
    <span className={`inline-flex items-start gap-1.5 ${className}`}>
      {path === null ? (
        <span className="pulse mx-[5px] mt-[7px]" />
      ) : (
        <svg
          viewBox="0 0 16 16"
          className="mt-0.5 size-4 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {/* The key makes a changed status draw itself again. */}
          <path key={path} d={path} pathLength="1" className="draw" />
        </svg>
      )}
      <span>{children}</span>
    </span>
  )
}

interface ErrorNoteProps {
  message: string | undefined
  /** onRetry offers another try. Pass it only where repeating is safe. */
  onRetry?: () => void
}

export function ErrorNote({ message, onRetry }: ErrorNoteProps) {
  return (
    <div role="alert">
      {message && <Status kind="blocked">{message}</Status>}
      {message && onRetry && (
        <button type="button" className="button mt-3 block" onClick={onRetry}>
          {copy.errors.retry}
        </button>
      )}
    </div>
  )
}
