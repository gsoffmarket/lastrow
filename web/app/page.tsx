import Image from 'next/image'
import Link from 'next/link'
import review from '../public/review.png'
import { copy } from './copy.ts'
import { Wordmark } from './wordmark.tsx'

const text = copy.landing

export default function Landing() {
  return (
    <div className="mx-auto max-w-[1200px] px-6">
      <header className="flex h-16 items-center justify-between">
        <Wordmark href="/" />
        <Link href="/sign-in" className="button">
          {copy.signIn.link}
        </Link>
      </header>
      <main id="main">
        <section className="py-24">
          <p className="label">{text.eyebrow}</p>
          <h1 className="mt-6 max-w-[18ch] text-balance text-[40px] leading-none tracking-[-0.04em] md:text-[72px]">
            {text.title}
          </h1>
          <p className="mt-8 max-w-[60ch] text-base leading-normal text-stone">{text.lead}</p>
          <Link href="/app/jobs/new" className="button button-primary mt-8">
            {text.start}
          </Link>
        </section>
        <figure className="pb-24">
          <Image
            src={review}
            alt={text.exampleAlt}
            className="rounded-lg border border-line"
            sizes="(min-width: 1200px) 1152px, 100vw"
            preload
          />
          <figcaption className="mt-4 text-stone">{text.example}</figcaption>
        </figure>
        <ol className="grid border-line border-y md:grid-cols-4">
          {text.steps.map(([name, detail]) => (
            <li
              key={name}
              className="border-line py-8 not-first:border-t md:px-6 md:first:pl-0 md:not-first:border-t-0 md:not-first:border-l"
            >
              <h2 className="text-xl">{name}</h2>
              <p className="mt-2 text-stone">{detail}</p>
            </li>
          ))}
        </ol>
        <section className="grid gap-8 py-24 md:grid-cols-2">
          <h2 className="heading max-w-[14ch]">{text.proofTitle}</h2>
          <div className="max-w-[60ch] space-y-4 text-base leading-normal text-stone">
            <p>{text.proof}</p>
            <p>{text.caution}</p>
          </div>
        </section>
        <section className="rounded-lg bg-bone p-6 text-canvas md:p-10">
          <h2 className="heading">{text.privacyTitle}</h2>
          <p className="mt-4 max-w-[60ch] text-base leading-normal">{text.privacy}</p>
          <Link
            href="/app/jobs/new"
            className="mt-8 inline-flex min-h-10 items-center rounded-sm bg-canvas px-3.5 text-bone outline-offset-2 hover:bg-raised focus-visible:outline-canvas"
          >
            {text.start}
          </Link>
        </section>
      </main>
      <footer className="flex flex-wrap gap-x-6 gap-y-2 py-24 text-muted">
        <span className="mr-auto">{text.footer}</span>
        {Object.entries(text.links).map(([page, name]) => (
          <Link key={page} href={`/${page}`} className="hover:text-bone">
            {name}
          </Link>
        ))}
      </footer>
    </div>
  )
}
