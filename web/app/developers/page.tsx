import Link from 'next/link'
import { copy } from '../copy.ts'
import { CopyButton } from '../copy-button.tsx'
import { ScrollArea } from '../scroll-area.tsx'

const text = copy.developers
const EXAMPLE = 'https://github.com/gsoffmarket/lastrow/blob/main/server/examples/agent.ts'

export const metadata = { title: text.title }

export default function Developers() {
  return (
    <>
      <h1 className="heading">{text.title}</h1>
      <p className="mt-4 max-w-[65ch] text-base leading-normal text-stone">{text.lead}</p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link className="button button-primary" href="/app/settings">
          {copy.keys.create}
        </Link>
        <a className="button" href="/v1/openapi.json">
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
            <div className="mb-3 flex items-center justify-between gap-4">
              <h2 className="text-xl">{name}</h2>
              <CopyButton value={command ?? ''} label={name ?? ''} />
            </div>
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
    </>
  )
}
