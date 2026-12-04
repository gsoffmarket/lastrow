import { type ReactNode, useId } from 'react'
import { Status } from './status.tsx'

interface Control {
  id: string
  'aria-invalid': boolean
  'aria-describedby': string | undefined
}

/** Field names a control and ties its error to it, so a screen reader reads both together. */
export function Field({
  label,
  error,
  children,
}: {
  label: string
  error?: string | undefined
  children: (control: Control) => ReactNode
}) {
  const id = useId()
  const errorId = `${id}-error`
  const description = error ? errorId : undefined
  return (
    <div className="space-y-2">
      <label className="block" htmlFor={id}>
        {label}
      </label>
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': description })}
      <div id={errorId} role="alert">
        {error && <Status kind="blocked">{error}</Status>}
      </div>
    </div>
  )
}
