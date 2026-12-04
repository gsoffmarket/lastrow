'use client'
import { useRouter } from 'next/navigation'
import type { FormEvent } from 'react'
import { send, useAction } from '../../../client.ts'
import { copy } from '../../../copy.ts'
import { ErrorNote } from '../../../status.tsx'

const text = copy.upload
const DAY_MS = 86_400_000

export default function NewJob() {
  const router = useRouter()
  const { isBusy, error, run } = useAction()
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
      <h1 className="heading">{text.title}</h1>
      <label className="block space-y-2">
        <span>{text.file}</span>
        <input
          className="field file:mr-4 file:rounded-sm file:bg-raised file:px-3 file:py-1"
          type="file"
          name="file"
          accept=".csv,text/csv"
          required
        />
      </label>
      <label className="block space-y-2">
        <span>{text.account}</span>
        <input
          className="field"
          name="account"
          placeholder={text.accountHint}
          pattern="\s*(0\.0\.\d+|0x[0-9a-fA-F]{40})(\s*,\s*(0\.0\.\d+|0x[0-9a-fA-F]{40}))*\s*"
          title={text.accountHint}
          autoComplete="off"
          spellCheck={false}
          required
        />
      </label>
      <label className="block space-y-2">
        <span>{text.network}</span>
        <select className="field" name="network">
          <option value="mainnet">{text.networks.mainnet}</option>
          <option value="testnet">{text.networks.testnet}</option>
        </select>
      </label>
      <div className="grid gap-6 sm:grid-cols-2">
        <label className="block space-y-2">
          <span>{text.from}</span>
          <input className="field" type="date" name="from" required />
        </label>
        <label className="block space-y-2">
          <span>{text.to}</span>
          <input className="field" type="date" name="to" required />
        </label>
      </div>
      <label className="flex items-center gap-3 py-2">
        <input type="checkbox" className="size-4 accent-bone" required />
        <span>{text.consent}</span>
      </label>
      <button type="submit" className="button button-primary" disabled={isBusy}>
        {text.submit}
      </button>
      <ErrorNote message={error} />
    </form>
  )
}
