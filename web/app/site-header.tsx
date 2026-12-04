'use client'
import Link from 'next/link'
import { useRef } from 'react'
import { copy } from './copy.ts'
import { Wordmark } from './wordmark.tsx'

const text = copy.landing.nav
const LINKS = [
  ['/#product', text.product],
  ['/#how', text.how],
  ['/developers', text.developers],
  ['/evidence', text.evidence],
] as const

/** SiteHeader is the top bar of every public page. Small screens get the links in a menu. */
export function SiteHeader() {
  const menu = useRef<HTMLDivElement>(null)
  return (
    <header className="sticky top-0 z-10 flex h-16 items-center justify-between gap-6 bg-canvas">
      <Wordmark href="/" />
      <nav className="flex items-center gap-3 md:gap-6" aria-label={text.label}>
        {LINKS.map(([href, name]) => (
          <Link key={href} href={href} className="py-3 uppercase hover:text-chalk max-md:hidden">
            {name}
          </Link>
        ))}
        <Link href="/sign-in" className="button">
          {copy.signIn.link}
        </Link>
        <button
          type="button"
          className="button w-10 px-0 md:hidden"
          popoverTarget="site-menu"
          aria-label={text.menu}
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
            <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
          </svg>
        </button>
        <div
          ref={menu}
          id="site-menu"
          popover="auto"
          className="inset-x-0 top-16 m-0 w-full border-line border-y bg-canvas px-6 text-bone md:hidden"
        >
          {LINKS.map(([href, name]) => (
            <Link
              key={href}
              href={href}
              className="block border-line py-4 text-xl not-first:border-t"
              onClick={() => menu.current?.hidePopover()}
            >
              {name}
            </Link>
          ))}
        </div>
      </nav>
    </header>
  )
}
