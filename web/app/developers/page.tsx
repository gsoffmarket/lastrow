import { copy } from '../copy.ts'
import { ScrollArea } from '../scroll-area.tsx'
import { Wordmark } from '../wordmark.tsx'

const text = copy.developers
const EXAMPLE = 'https://github.com/gsoffmarket/lastrow/blob/main/server/examples/agent.ts'

export const metadata = { title: text.title }

export default function Developers() {
  return (
    <div className="mx-auto max-w-[1200px] px-6">
      <header className="flex h-16 items-center">
        <Wordmark href="/" />
      </header>
      <main id="main" className="py-16">
        <h1 className="heading">{text.title}</h1>
        <p className="mt-4 max-w-[65ch] text-base leading-normal text-stone">{text.lead}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <a className="button button-primary" href="/v1/openapi.json">
            {text.reference}
          </a>
          <a className="button" href={EXAMPLE}>
            {text.example}
          </a>
          <a className="button" href="/.well-known/lastrow-agent.json">
            {text.discover}
          </a>
        </div>
        <ol className="mt-16 space-y-8">
          {text.steps.map(([name, command]) => (
            <li key={name}>
              <h2 className="mb-3 text-xl">{name}</h2>
              <ScrollArea label={name ?? ''}>
                <pre className="p-4 font-mono text-xs leading-normal">{command}</pre>
              </ScrollArea>
            </li>
          ))}
        </ol>
        <h2 className="mt-16 text-xl">{text.limitsTitle}</h2>
        <ul className="mt-3 space-y-2 text-stone">
          {text.limits.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
      </main>
    </div>
  )
}
