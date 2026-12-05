import { type ReactNode, useId } from 'react'
import { Status } from './status.tsx'

interface Control {
  id: string
  'aria-invalid': boolean
  'aria-describedby': string | undefined
}

/** Field names a control and ties its hint and error to it, so a screen reader reads them together. */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string
  hint?: string
  error?: string | undefined
  children: (control: Control) => ReactNode
}) {
  const id = useId()
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const description = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined
  return (
    <div className="space-y-2">
      <label className="block" htmlFor={id}>
        {label}
      </label>
      {hint && (
        <p id={hintId} className="max-w-[75ch] text-stone">
          {hint}
        </p>
      )}
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': description })}
      <div id={errorId} role="alert">
        {error && <Status kind="blocked">{error}</Status>}
      </div>
    </div>
  )
}
