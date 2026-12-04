import Image from 'next/image'
import Link from 'next/link'
import review from '../public/review.png'
import { copy } from './copy.ts'
import benchmark from './evidence/results.json'
import { Wordmark } from './wordmark.tsx'

const text = copy.landing

const runs = benchmark.results.filter((run) => run.hasReferences)
const total = (field: 'removed' | 'recovered' | 'damaged' | 'damagedFound' | 'wrong') =>
  runs.reduce((sum, run) => sum + run[field], 0)
const measured = [
  [text.proofLabels.recovered, copy.evidence.of(total('recovered'), total('removed'))],
  [text.proofLabels.flagged, copy.evidence.of(total('damagedFound'), total('damaged'))],
  [text.proofLabels.wrong, String(total('wrong'))],
]

export default function Landing() {
  return (
    <div className="mx-auto max-w-[1200px] px-6">
      <header className="flex h-16 items-center justify-between gap-6">
        <Wordmark href="/" />
        <nav className="flex items-center gap-6 uppercase">
          <a href="#product" className="py-3 max-md:hidden">
            {text.nav.product}
          </a>
          <a href="#how" className="py-3 max-md:hidden">
            {text.nav.how}
          </a>
          <Link href="/developers" className="py-3 max-sm:hidden">
            {text.nav.developers}
          </Link>
          <Link href="/sign-in" className="button normal-case">
            {copy.signIn.link}
          </Link>
        </nav>
      </header>
      <main id="main">
        <section className="py-24">
          <p className="label">{text.eyebrow}</p>
          <h1 className="mt-6 max-w-[18ch] text-balance text-[40px] leading-none tracking-[-0.04em] md:text-[72px]">
            {text.title}
          </h1>
          <p className="mt-8 max-w-[60ch] text-base leading-normal text-stone">{text.lead}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/app/jobs/new" className="button button-primary">
              {text.start}
            </Link>
            <Link href="/evidence" className="button">
              {text.verified}
            </Link>
          </div>
        </section>
        <figure id="product">
          <Image
            src={review}
            alt={text.exampleAlt}
            className="rounded-lg border border-line"
            sizes="(min-width: 1200px) 1152px, 100vw"
            preload
          />
          <figcaption className="mt-4 text-stone">{text.example}</figcaption>
        </figure>
        <section id="how" className="pt-24">
          <h2 className="heading">{text.howTitle}</h2>
          <ol className="mt-10 grid border-line border-y md:grid-cols-4">
            {text.steps.map(([name, detail]) => (
              <li
                key={name}
                className="border-line py-8 not-first:border-t md:px-6 md:first:pl-0 md:not-first:border-t-0 md:not-first:border-l"
              >
                <h3 className="text-xl">{name}</h3>
                <p className="mt-2 text-stone">{detail}</p>
              </li>
            ))}
          </ol>
        </section>
        <section className="grid gap-10 pt-24 md:grid-cols-2">
          <div>
            <h2 className="heading max-w-[14ch]">{text.proofTitle}</h2>
            <p className="mt-6 max-w-[60ch] text-base leading-normal text-stone">{text.proof}</p>
          </div>
          <div>
            <dl className="divide-y divide-line border-line border-y">
              {measured.map(([name, value]) => (
                <div key={name} className="flex items-baseline justify-between gap-6 py-5">
                  <dt className="label">{name}</dt>
                  <dd className="text-right text-2xl tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 text-stone">{text.proofNote}</p>
          </div>
        </section>
        <section className="grid gap-10 pt-24 md:grid-cols-2">
          <h2 className="heading max-w-[14ch]">{text.outputTitle}</h2>
          <ul className="max-w-[60ch] space-y-4 text-base leading-normal text-stone">
            {text.output.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
        <section className="grid gap-10 pt-24 md:grid-cols-2">
          <h2 className="heading max-w-[14ch]">{text.economyTitle}</h2>
          <div className="max-w-[60ch] text-base leading-normal text-stone">
            <p>{text.economy}</p>
            <Link
              href="/agent"
              className="mt-4 inline-block text-bone underline underline-offset-4"
            >
              {text.economyLink}
            </Link>
          </div>
        </section>
        <section className="mt-24 grid gap-10 rounded-lg bg-bone p-6 text-canvas md:grid-cols-2 md:p-10">
          <div>
            <h2 className="heading">{text.priceTitle}</h2>
            <Link
              href="/app/jobs/new"
              className="mt-8 inline-flex min-h-10 items-center rounded-sm bg-canvas px-3.5 text-bone hover:bg-raised focus-visible:outline-canvas"
            >
              {text.start}
            </Link>
          </div>
          <div className="divide-y divide-stone border-stone border-y">
            {text.questions.map(([question, answer]) => (
              <details key={question} className="py-4">
                <summary className="cursor-pointer text-base focus-visible:outline-canvas">
                  {question}
                </summary>
                <p className="mt-2 max-w-[60ch]">{answer}</p>
              </details>
            ))}
          </div>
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
