import Link from 'next/link'
import { copy } from './copy.ts'
import { Wordmark } from './wordmark.tsx'

const text = copy.footer
const LINK = 'inline-flex min-h-9 items-center gap-1.5 text-stone hover:text-bone'

/** SiteFooter is a ledger that ends in a filled last row, like the logo. */
export function SiteFooter() {
  return (
    <footer className="mx-auto mt-16 w-full max-w-[1200px] px-6 pb-6">
      {/* The gaps show the line colour behind the cells, so the rules stay whole at every width. */}
      <div className="panel grid grid-cols-2 gap-px overflow-hidden bg-line md:grid-cols-4 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
        <div className="col-span-full bg-canvas p-6 lg:col-span-1 lg:p-8">
          <div className="-mt-3 w-fit">
            <Wordmark href="/" />
          </div>
          <p className="mt-6 max-w-[24ch] text-balance text-2xl leading-tight tracking-[-0.02em]">
            {text.about}
          </p>
        </div>
        {text.groups.map(({ name, links }) => (
          <nav key={name} aria-label={name} className="bg-canvas p-6 lg:py-8">
            <h2 className="label">{name}</h2>
            <ul className="mt-4">
              {links.map(([href, label]) => (
                <li key={href}>
                  {href.startsWith('https://') ? (
                    <a href={href} className={LINK} target="_blank" rel="noreferrer">
                      {label}
                      <Arrow path="M5 11l6-6M6 5h5v5" />
                      <span className="sr-only">{text.newTab}</span>
                    </a>
                  ) : (
                    <Link href={href} className={LINK}>
                      {label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        ))}
        <div className="col-span-full flex flex-col gap-x-6 bg-exception px-6 py-3 text-canvas md:flex-row md:items-center md:justify-between lg:px-8">
          <p className="py-2">{text.legal}</p>
          <a
            href="#top"
            className="inline-flex w-fit items-center gap-1.5 py-2 underline-offset-4 hover:underline focus-visible:outline-canvas"
          >
            {text.top}
            <Arrow path="M8 12.5v-9M4 7.5l4-4 4 4" />
          </a>
        </div>
      </div>
    </footer>
  )
}

function Arrow({ path }: { path: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  )
}
