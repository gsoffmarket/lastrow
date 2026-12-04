'use client'
import { useEffect, useState } from 'react'
import { type Column, send, useAction, useApi } from '../../../client.ts'
import { copy } from '../../../copy.ts'
import { ScrollArea } from '../../../scroll-area.tsx'
import { ErrorNote, Status } from '../../../status.tsx'

const text = copy.mapping
const COLUMNS = Object.keys(text.columns) as Column[]
// Columns whose values the customer has to match to something exact.
const NAMED = ['sentCurrency', 'receivedCurrency', 'feeCurrency', 'account'] as const

interface Preview {
  header: string[]
  rows: string[][]
  columns: Partial<Record<Column, string>>
  labels: string[]
  tokens: { id: string; symbol: string }[]
  accounts: string[]
  accountLabels: string[]
}

interface Check {
  readableRows: number
  invalidRows: number
  invalid: { number: number; error: keyof typeof text.errors; cells: string[] }[]
}

export function MappingForm({ jobId, onStart }: { jobId: string; onStart: () => void }) {
  const [chosen, setChosen] = useState<Preview['columns']>()
  const [assets, setAssets] = useState<Record<string, string>>({})
  const [owners, setOwners] = useState<Record<string, string>>({})
  const [check, setCheck] = useState<Check>()
  const [isDirty, setDirty] = useState(false)
  const { isBusy, error, run } = useAction()
  useEffect(() => {
    if (!isDirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [isDirty])

  const named = NAMED.flatMap((column) => {
    const name = chosen?.[column]
    return name ? [[column, name]] : []
  })
  const query = chosen ? `?${new URLSearchParams(named)}` : ''
  const preview = useApi<Preview>(`/v1/jobs/${jobId}/preview${query}`)
  if (!preview.value) return <ErrorNote message={preview.error} onRetry={preview.load} />
  const { header, rows, labels, tokens, accounts, accountLabels } = preview.value
  const columns = chosen ?? preview.value.columns
  const assetOf = (label: string) => assets[label] ?? (label.toUpperCase() === 'HBAR' ? 'HBAR' : '')

  const ownerOf = (label: string) => owners[label] ?? (accounts.includes(label) ? label : '')

  const validate = (form: FormData) => {
    const mapping = {
      columns: Object.fromEntries(Object.entries(columns).filter(([, name]) => name)),
      timezone: form.get('timezone'),
      dateOrder: form.get('dateOrder'),
      decimalSeparator: form.get('decimalSeparator'),
      feeIncluded: form.get('feeIncluded') === 'on',
      accounts: accountLabels.filter(ownerOf).map((label) => ({ label, id: ownerOf(label) })),
      assets: labels.filter(assetOf).map((label) => ({ label, id: assetOf(label) })),
    }
    run(async () => {
      const body = JSON.stringify(mapping)
      setCheck(await send<Check>(`/v1/jobs/${jobId}/mapping`, { method: 'PUT', body }))
      setDirty(false)
    })
  }
  const start = () =>
    run(async () => {
      // The job may wait for a memo payment even if the x402 service is down, so always reload it.
      await send(`/v1/jobs/${jobId}/start`, { method: 'POST' }).finally(onStart)
    })

  return (
    <form
      className="space-y-10"
      onChange={() => {
        setCheck(undefined)
        setDirty(true)
      }}
      onSubmit={(event) => {
        event.preventDefault()
        validate(new FormData(event.currentTarget))
      }}
    >
      <div>
        <h1 className="heading">{text.title}</h1>
        <p className="mt-4 text-base text-stone">{text.lead}</p>
      </div>
      <section>
        <h2 className="text-xl">{text.previewTitle}</h2>
        <div className="mt-4">
          <ScrollArea label={text.previewTitle}>
            <table className="w-full whitespace-nowrap">
              <thead>
                <tr>
                  {header.map((name) => (
                    <th key={name}>{name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: file rows have no identity but their position
                  <tr key={i}>
                    {header.map((name, column) => (
                      <td key={name} className="max-w-60 truncate tabular-nums">
                        {row[column]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollArea>
        </div>
      </section>
      <section>
        <h2 className="text-xl">{text.columnsTitle}</h2>
        <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          {COLUMNS.map((column) => (
            <label key={column} className="grid gap-2">
              <span>{text.columns[column]}</span>
              <select
                className="field"
                required={column === 'date' || (column === 'account' && accounts.length > 1)}
                value={columns[column] ?? ''}
                onChange={(event) => setChosen({ ...columns, [column]: event.target.value })}
              >
                <option value="">{text.notInFile}</option>
                {header.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </section>
      {columns.account && (
        <section>
          <h2 className="text-xl">{text.accountsTitle}</h2>
          <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            {accountLabels.map((label) => (
              <label key={label} className="grid gap-2">
                <span>{label}</span>
                <select
                  className="field"
                  value={ownerOf(label)}
                  onChange={(event) => setOwners({ ...owners, [label]: event.target.value })}
                >
                  <option value="">{text.noAccount}</option>
                  {accounts.map((account) => (
                    <option key={account}>{account}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </section>
      )}
      <section>
        <h2 className="text-xl">{text.assetsTitle}</h2>
        <p className="mt-2 text-stone">{labels.length > 0 ? text.assetsLead : text.noAssets}</p>
        <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          {labels.map((label) => (
            <label key={label} className="grid gap-2">
              <span>{label}</span>
              <input
                className="field tabular-nums"
                list="tokens"
                pattern="HBAR|0\.0\.\d+"
                value={assetOf(label)}
                onChange={(event) => setAssets({ ...assets, [label]: event.target.value.trim() })}
              />
            </label>
          ))}
        </div>
        <datalist id="tokens">
          <option value="HBAR" />
          {tokens.map((token) => (
            <option key={token.id} value={token.id}>
              {token.symbol}
            </option>
          ))}
        </datalist>
      </section>
      <section>
        <h2 className="text-xl">{text.formatTitle}</h2>
        <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-3">
          <label className="grid gap-2">
            <span>{text.timezone}</span>
            <select className="field" name="timezone" defaultValue="UTC">
              <option>UTC</option>
              {Intl.supportedValuesOf('timeZone').map((zone) => (
                <option key={zone}>{zone}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-2">
            <span>{text.dateOrder}</span>
            <select className="field" name="dateOrder">
              {Object.entries(text.dateOrders).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-2">
            <span>{text.decimal}</span>
            <select className="field" name="decimalSeparator">
              {Object.entries(text.decimals).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="mt-4 flex items-center gap-3 py-2">
          <input type="checkbox" name="feeIncluded" className="size-4 accent-bone" />
          <span>{text.feeIncluded}</span>
        </label>
      </section>
      <div className="space-y-6" aria-live="polite">
        {check && (
          <div className="space-y-3">
            <Status kind={check.invalidRows === 0 ? 'confirmed' : 'exception'}>
              {text.readable(check.readableRows, check.invalidRows)}
            </Status>
            {check.invalid.map((row) => (
              <p key={row.number} className="text-stone">
                {text.row(row.number)}: {text.errors[row.error]}
              </p>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            className={`button ${check ? '' : 'button-primary'}`}
            disabled={isBusy}
          >
            {text.check}
          </button>
          {check && (
            <button
              type="button"
              className="button button-primary"
              onClick={start}
              disabled={isBusy || check.readableRows === 0}
            >
              {text.start}
            </button>
          )}
        </div>
        <ErrorNote message={error ?? preview.error} />
      </div>
    </form>
  )
}
