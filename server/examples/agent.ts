/**
 * An agent that buys a repair: it uploads a file, pays the quoted price with x402, waits for the
 * result and prints the corrected CSV.
 *
 *   node examples/agent.ts history.csv 0.0.1234 2026-10-01 2026-11-01
 *
 * It needs LASTROW_URL, LASTROW_KEY, HEDERA_ACCOUNT_ID, HEDERA_PRIVATE_KEY (ECDSA) and MAX_TINYBARS.
 */
import { readFile } from 'node:fs/promises'
import { x402Client, x402HTTPClient } from '@x402/core/client'
import { createClientHederaSigner, HBAR_ASSET_ID, PrivateKey } from '@x402/hedera'
import { ExactHederaScheme } from '@x402/hedera/exact/client'

const required = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`set ${name}`)
  return value
}
const [path, account, from, to] = process.argv.slice(2)
if (!path || !account || !from || !to)
  throw new Error('usage: agent.ts <csv> <account> <from> <to>')

const base = required('LASTROW_URL')
const headers = { authorization: `Bearer ${required('LASTROW_KEY')}` }

async function call(route: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(base + route, { ...init, headers: { ...headers, ...init.headers } })
  if (response.ok || response.status === 402) return response
  throw new Error(`${route}: ${response.status} ${await response.text()}`)
}

const query = new URLSearchParams({
  network: 'mainnet',
  account,
  from: new Date(from).toISOString(),
  to: new Date(to).toISOString(),
  fileName: 'history.csv',
})
const created = await call(`/v1/jobs?${query}`, {
  method: 'POST',
  headers: { 'content-type': 'text/csv' },
  body: await readFile(path),
})
const { id } = (await created.json()) as { id: string }
const preview = (await (await call(`/v1/jobs/${id}/preview`)).json()) as { columns: object }
await call(`/v1/jobs/${id}/mapping`, {
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    columns: preview.columns,
    timezone: 'UTC',
    dateOrder: 'ymd',
    decimalSeparator: '.',
    feeIncluded: false,
    assets: [{ label: 'HBAR', id: 'HBAR' }],
  }),
})

const quote = await call(`/v1/jobs/${id}/start`, { method: 'POST' })
if (quote.status === 402) {
  const key = PrivateKey.fromStringECDSA(required('HEDERA_PRIVATE_KEY'))
  const network = process.env.HEDERA_NETWORK === 'mainnet' ? 'hedera:mainnet' : 'hedera:testnet'
  const signer = createClientHederaSigner(required('HEDERA_ACCOUNT_ID'), key, { network })
  // The client refuses to sign for more than this, whatever price the server asks.
  const budget = {
    network,
    asset: HBAR_ASSET_ID,
    maxAmountPerPayment: required('MAX_TINYBARS'),
  } as const
  const wallet = new x402Client()
    .register(network, new ExactHederaScheme(signer))
    .setSpendControls({ allowedAssets: [budget] })
  const client = new x402HTTPClient(wallet)
  const terms = client.getPaymentRequiredResponse((name) => quote.headers.get(name))
  const payment = await client.createPaymentPayload(terms)
  await call(`/v1/jobs/${id}/start`, {
    method: 'POST',
    headers: client.encodePaymentSignatureHeader(payment),
  })
}

let status = ''
while (status !== 'ready') {
  await new Promise((resolve) => setTimeout(resolve, 2000))
  const job = (await (await call(`/v1/jobs/${id}`)).json()) as { status: string; error: string }
  if (job.status === 'failed') throw new Error(job.error)
  status = job.status
}
const report = await call(`/v1/jobs/${id}/reports`, { method: 'POST' })
const { version } = (await report.json()) as { version: number }
const file = await call(`/v1/jobs/${id}/reports/${version}/corrected-history.csv`)
process.stdout.write(await file.text())
