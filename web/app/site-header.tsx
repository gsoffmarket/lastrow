'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { useSession } from './client.ts'
import { copy } from './copy.ts'
import { Wordmark } from './wordmark.tsx'

const text = copy.nav
const SITE_LINKS = [
  ['/#product', text.product],
  ['/#how', text.how],
  ['/developers', text.developers],
  ['/evidence', text.evidence],
] as const
const WORKSPACE_LINKS = [
  ['/app', text.jobs],
  ['/app/settings', copy.settings.title],
  ['/developers', text.developers],
] as const

/** SiteHeader is the top bar of every page. Small screens get the links in a menu. */
export function SiteHeader() {
  const pathname = usePathname()
  const { value: session } = useSession()
  const menu = useRef<HTMLDivElement>(null)
  const [isOpen, setOpen] = useState(false)
  const isWorkspace = pathname === '/app' || pathname.startsWith('/app/')
  const links = isWorkspace ? WORKSPACE_LINKS : SITE_LINKS
  const close = () => menu.current?.hidePopover()

  // biome-ignore lint/correctness/useExhaustiveDependencies: the browser's back button also changes the page
  useEffect(close, [pathname])

  const isCurrent = (href: string) => (href === pathname ? 'page' : undefined)
  const [actionHref, action] = isWorkspace
    ? ['/app/jobs/new', copy.jobs.create]
    : session?.account
      ? ['/app', text.workspace]
      : ['/sign-in', copy.signIn.link]
  return (
    <header className="sticky top-0 z-10 border-line border-b bg-canvas">
      <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-4 px-6">
        <Wordmark href={isWorkspace ? '/app' : '/'} />
        <nav className="flex items-center gap-3 md:gap-6" aria-label={text.label}>
          {links.map(([href, name]) => (
            <Link
              key={href}
              href={href}
              aria-current={isCurrent(href)}
              className="py-3 text-stone hover:text-bone aria-[current]:text-bone max-md:hidden"
            >
              {name}
            </Link>
          ))}
          <Link href={actionHref} className="button max-md:min-h-11">
            {action}
          </Link>
          <button
            type="button"
            className="button size-11 px-0 md:hidden"
            popoverTarget="site-menu"
            aria-controls="site-menu"
            aria-expanded={isOpen}
            aria-label={isOpen ? text.close : text.open}
          >
            <svg
              viewBox="0 0 16 16"
              className="size-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d={isOpen ? 'M4 4l8 8M12 4l-8 8' : 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11'} />
            </svg>
          </button>
          <div
            ref={menu}
            id="site-menu"
            popover="auto"
            onToggle={(event) => setOpen(event.newState === 'open')}
            className="inset-x-0 top-16 m-0 w-full -translate-y-2 border-line border-b bg-canvas px-6 text-bone opacity-0 transition-[opacity,translate,display,overlay] transition-discrete open:translate-y-0 open:opacity-100 md:hidden starting:open:-translate-y-2 starting:open:opacity-0"
          >
            {links.map(([href, name]) => (
              <Link
                key={href}
                href={href}
                aria-current={isCurrent(href)}
                className="block border-line py-4 text-stone text-xl not-first:border-t aria-[current]:text-bone"
                onClick={close}
              >
                {name}
              </Link>
            ))}
          </div>
        </nav>
      </div>
    </header>
  )
}
