'use client'
import { formatHbar, useApi } from '../client.ts'
import { copy } from '../copy.ts'
import { ErrorNote, Status } from '../status.tsx'
import { Wordmark } from '../wordmark.tsx'

const text = copy.agent
const ROWS = Object.keys(text.rows) as (keyof typeof text.rows)[]

interface Agent {
  network: 'mainnet' | 'testnet'
  account: string
  uaid: string
  profileTopic: string | null
  journalTopic: string | null
  delivered: number
  balanceTinybars: string
  isBalanced: boolean
  tinybars: Record<keyof typeof text.rows, string>
}

export default function AgentPage() {
  const { value: agent, error } = useApi<Agent>('/v1/agent')
  return (
    <div className="mx-auto max-w-[1200px] px-6">
      <header className="flex h-16 items-center">
        <Wordmark href="/" />
      </header>
      <main id="main" className="py-16">
        <h1 className="heading">{text.title}</h1>
        <p className="mt-4 max-w-[65ch] text-base leading-normal text-stone">{text.lead}</p>
        <div className="mt-8">
          <ErrorNote message={error && text.off} />
          {agent && <Books agent={agent} />}
        </div>
      </main>
    </div>
  )
}

function Books({ agent }: { agent: Agent }) {
  const explorer = `https://hashscan.io/${agent.network}`
  const links = [
    [text.links.account, agent.account, 'account'],
    [text.links.journalTopic, agent.journalTopic, 'topic'],
    [text.links.profileTopic, agent.profileTopic, 'topic'],
  ] as const
  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-2">
        <Status kind={agent.isBalanced ? 'confirmed' : 'exception'}>
          {agent.isBalanced ? text.balanced : text.unbalanced}
        </Status>
        <Status kind="neutral">{text.delivered(agent.delivered)}</Status>
        {agent.network === 'testnet' && <Status kind="neutral">{text.testnet}</Status>}
      </div>
      <div className="panel max-w-xl">
        <table className="w-full tabular-nums">
          <tbody>
            {ROWS.map((row) => (
              <tr key={row} className="first:border-t-0!">
                <td className="text-stone">{text.rows[row]}</td>
                <td className="whitespace-nowrap text-right">
                  {formatHbar(agent.tinybars[row])} HBAR
                </td>
              </tr>
            ))}
            <tr>
              <td>{text.balance}</td>
              <td className="whitespace-nowrap text-right">
                {formatHbar(agent.balanceTinybars)} HBAR
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <dl className="grid max-w-xl grid-cols-[auto_1fr] gap-x-8 gap-y-3">
        {links.map(([name, id, kind]) => (
          <div key={name} className="contents">
            <dt className="text-stone">{name}</dt>
            <dd>
              {id ? (
                <a
                  className="underline underline-offset-4"
                  href={`${explorer}/${kind}/${id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {id}
                </a>
              ) : (
                copy.review.balances.unknown
              )}
            </dd>
          </div>
        ))}
        <dt className="text-stone">{text.uaid}</dt>
        <dd className="break-all font-mono text-xs">{agent.uaid}</dd>
      </dl>
    </div>
  )
}
