import type { ReactNode } from 'react'

/** ScrollArea holds a wide table. It takes focus so the arrow keys can scroll it. */
export function ScrollArea({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable by keyboard
    <section className="panel overflow-x-auto" aria-label={label} tabIndex={0}>
      {children}
    </section>
  )
}
