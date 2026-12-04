'use client'
import { useState } from 'react'
import { copy } from './copy.ts'

const CONFIRM_MS = 2000

/** CopyButton puts a value on the clipboard. Its label says which value, for screen readers. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [isCopied, setCopied] = useState(false)
  const run = async () => {
    await navigator.clipboard.writeText(value)
    setCopied(true)
    setTimeout(() => setCopied(false), CONFIRM_MS)
  }
  return (
    <button type="button" className="button shrink-0" onClick={run}>
      <span aria-live="polite">{isCopied ? copy.clipboard.done : copy.clipboard.copy}</span>
      <span className="sr-only">{label}</span>
    </button>
  )
}
