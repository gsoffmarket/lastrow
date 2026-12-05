'use client'
import { useRouter } from 'next/navigation'
import { type FormEvent, useEffect } from 'react'
import { goToSignIn, send, useAction, useSession } from '../../../client.ts'
import { copy } from '../../../copy.ts'
import { Field } from '../../../field.tsx'
import { Price } from '../../../price.tsx'
import { ErrorNote } from '../../../status.tsx'

const text = copy.upload
const DAY_MS = 86_400_000
// Which field each refusal is about. Any other refusal is shown below the form.
const FIELD_OF: Record<string, string> = {
  INVALID_CSV: 'file',
  UNKNOWN_ACCOUNT: 'account',
  SCOPE_LIMIT: 'to',
}

export default function NewJob() {
  const router = useRouter()
  const { isBusy, error, code, run } = useAction()
  const { value: session } = useSession()
  // Without this, a visitor would fill in the form and lose it to the sign-in page.
  useEffect(() => {
    if (session?.account === null) goToSignIn()
  }, [session])
  const errorOf = (field: string) => (FIELD_OF[code ?? ''] === field ? error : undefined)
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const file = form.get('file') as File
    const lastDay = Date.parse(String(form.get('to')))
    const query = new URLSearchParams({
      network: String(form.get('network')),
      account: String(form.get('account')).trim(),
      from: new Date(String(form.get('from'))).toISOString(),
      to: new Date(lastDay + DAY_MS).toISOString(),
      fileName: file.name,
    })
    run(async () => {
      const headers = { 'content-type': 'text/csv' }
      const job = await send<{ id: string }>(`/v1/jobs?${query}`, {
        method: 'POST',
        headers,
        body: file,
      })
      router.push(`/app/jobs/${job.id}`)
    })
  }
  return (
    <form onSubmit={submit} className="max-w-xl space-y-6">
      <div>
        <h1 className="heading">{text.title}</h1>
        <div className="mt-4 space-y-2 text-base text-stone">
          <p>{text.lead}</p>
          <Price />
        </div>
        <a
          className="mt-4 inline-block text-stone underline underline-offset-4"
          href="/template.csv"
          download
        >
          {text.template}
        </a>
      </div>
      <Field label={text.file} error={errorOf('file')}>
        {(control) => (
          <input
            {...control}
            className="field file:mr-4 file:rounded-sm file:bg-raised file:px-3 file:py-1"
            type="file"
            name="file"
            accept=".csv,text/csv"
            required
          />
        )}
      </Field>
      <Field label={text.account} error={errorOf('account')}>
        {(control) => (
          <input
            {...control}
            className="field"
            name="account"
            placeholder={text.accountHint}
            pattern="\s*(0\.0\.\d+|0x[0-9a-fA-F]{40})(\s*,\s*(0\.0\.\d+|0x[0-9a-fA-F]{40}))*\s*"
            title={text.accountHint}
            autoComplete="off"
            spellCheck={false}
            required
          />
        )}
      </Field>
      <label className="grid gap-2">
        <span>{text.network}</span>
        <select className="field" name="network">
          <option value="mainnet">{text.networks.mainnet}</option>
          <option value="testnet">{text.networks.testnet}</option>
        </select>
      </label>
      <div className="grid gap-6 sm:grid-cols-2">
        <Field label={text.from}>
          {(control) => <input {...control} className="field" type="date" name="from" required />}
        </Field>
        <Field label={text.to} error={errorOf('to')}>
          {(control) => <input {...control} className="field" type="date" name="to" required />}
        </Field>
      </div>
      <label className="flex items-center gap-3 py-2">
        <input type="checkbox" className="size-4 accent-bone" required />
        <span>{text.consent}</span>
      </label>
      <button type="submit" className="button button-primary" disabled={isBusy}>
        {text.submit}
      </button>
      <ErrorNote message={FIELD_OF[code ?? ''] ? undefined : error} />
    </form>
  )
}
