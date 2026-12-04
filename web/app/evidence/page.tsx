import { copy } from '../copy.ts'
import { ScrollArea } from '../scroll-area.tsx'
import { SiteHeader } from '../site-header.tsx'
import benchmark from './results.json'

const text = copy.evidence
const SOURCE = 'https://github.com/gsoffmarket/lastrow/blob/main/server/examples/evaluate.ts'

export const metadata = { title: text.title }

export default function Evidence() {
  return (
    <div className="mx-auto max-w-[1200px] px-6">
      <SiteHeader />
      <main id="main" className="py-16">
        <h1 className="heading">{text.title}</h1>
        <div className="mt-8 max-w-[65ch] space-y-4 text-base leading-normal text-stone">
          {text.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
        <div className="mt-10">
          <ScrollArea label={text.title}>
            <table className="w-full min-w-[900px] tabular-nums">
              <thead>
                <tr>
                  {Object.values(text.columns).map((name) => (
                    <th key={name}>{name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {benchmark.results.map((run) => (
                  <tr key={`${run.account} ${run.hasReferences}`}>
                    <td>
                      <a
                        className="underline underline-offset-4"
                        href={`https://hashscan.io/mainnet/account/${run.account}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {run.account}
                      </a>
                    </td>
                    <td>{run.hasReferences ? text.yes : text.no}</td>
                    <td>{run.transactions.toLocaleString('en')}</td>
                    <td>{text.of(run.recovered, run.removed)}</td>
                    <td>{text.of(run.damagedFound, run.damaged)}</td>
                    <td>{run.wrong}</td>
                    <td>{run.baselineWrong.toLocaleString('en')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollArea>
        </div>
        <a className="button mt-8" href={SOURCE}>
          {text.source}
        </a>
      </main>
    </div>
  )
}
