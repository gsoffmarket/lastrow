import Link from 'next/link'
import { copy } from './copy.ts'
import { Wordmark } from './wordmark.tsx'

const text = copy.footer

/** SiteFooter closes every page with the product in one line and the way to everything else. */
export function SiteFooter() {
  return (
    <footer className="mt-16 border-line border-t">
      <div className="mx-auto max-w-[1200px] px-6">
        <div className="grid grid-cols-2 gap-x-6 gap-y-10 py-12 md:grid-cols-4 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
          <div className="col-span-full lg:col-span-1">
            <Wordmark href="/" />
            <p className="mt-2 max-w-[36ch] text-stone">{text.about}</p>
          </div>
          {text.groups.map(({ name, links }) => (
            <nav key={name} aria-label={name}>
              <h2 className="label">{name}</h2>
              <ul className="mt-3">
                {links.map(([href, label]) => (
                  <li key={href}>
                    {href.startsWith('https://') ? (
                      <a
                        href={href}
                        className="inline-block py-1.5 text-stone hover:text-bone"
                        target="_blank"
                        rel="noreferrer"
                      >
                        {label} <span aria-hidden="true">↗</span>
                        <span className="sr-only">{text.newTab}</span>
                      </a>
                    ) : (
                      <Link href={href} className="inline-block py-1.5 text-stone hover:text-bone">
                        {label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="flex flex-col gap-2 border-line border-t py-6 text-stone md:flex-row md:items-center md:justify-between">
          <p>{text.legal}</p>
          <a href="#top" className="w-fit py-2 hover:text-bone">
            {text.top}
          </a>
        </div>
      </div>
    </footer>
  )
}
