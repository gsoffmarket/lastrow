import type { ReactNode } from 'react'

const SHAPES = {
  confirmed: { className: 'text-confirmed', path: 'M3.5 8.5 6.5 11.5 12.5 5' },
  exception: { className: 'text-exception', path: 'M8 3.5v5.5M8 12v.5' },
  blocked: { className: 'text-blocked', path: 'M4.5 4.5l7 7M11.5 4.5l-7 7' },
  neutral: { className: 'text-stone', path: 'M4 8h8' },
}

/** Status pairs a colour with a shape and words, so it never relies on colour alone. */
export function Status({ kind, children }: { kind: keyof typeof SHAPES; children: ReactNode }) {
  const { className, path } = SHAPES[kind]
  return (
    <span className={`inline-flex items-start gap-1.5 ${className}`}>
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
        <path d={path} />
      </svg>
      <span>{children}</span>
    </span>
  )
}

export function ErrorNote({ message }: { message: string | undefined }) {
  return <div role="alert">{message && <Status kind="blocked">{message}</Status>}</div>
}
