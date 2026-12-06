'use client'
import { useCallback, useEffect, useState } from 'react'
import { copy } from './copy.ts'

export type JobStatus = keyof typeof copy.jobs.status
export type Column = keyof typeof copy.mapping.columns

export interface JobSummary {
  id: string
  network: 'mainnet' | 'testnet'
  accounts: string[]
  starts_at: string
  ends_at: string
  file_name: string
  status: JobStatus
}

export interface Balance {
  account: string
  asset: string
  label: string
  inFile: string
  onChain: string
  closing: string | null
  isProven: boolean | null
}

export interface Payment {
  network: JobSummary['network']
  pay_to: string
  /** pay_to_address is where MetaMask sends the payment, or null when it could not be looked up. */
  pay_to_address: string | null
  tinybars: string
  memo: string
  status: keyof typeof copy.payment.states
  transaction_id: string | null
  refund: string | null
  refund_id: string | null
}

export interface Job extends JobSummary {
  payment: Payment | null
  error: keyof typeof copy.progress.errors | null
  result: {
    matchedRows: number
    unreadableRows: number
    isHistoryComplete: boolean
    balances: Balance[]
  } | null
  events: { id: string; at: string; code: keyof typeof copy.progress.events; counts: number[] }[]
  reports: { version: number; created_at: string; files: string[] }[]
}

export interface Line {
  at: string
  source: string
  sent: string | null
  received: string | null
  fee: string | null
  note: string
}

export type Decision = 'accept' | 'keep_original'
export type FindingType = keyof typeof copy.review.types

export interface Finding {
  position: number
  suggestion: keyof typeof copy.review.suggestions | null
  decision: Decision | null
  finding: {
    id: string
    type: FindingType
    reason: keyof typeof copy.review.reasons
    rows: number[]
    correction: object | null
    automatic: boolean
    fileLines: Line[]
    chainLines: Line[]
  }
}

/** Failure is a refused request. Its message can be shown, and its code says which field it is about. */
export class Failure extends Error {
  readonly code: string | undefined
  constructor(message: string, code?: string) {
    super(message)
    this.code = code
  }
}

/** send calls the API and throws a Failure when it refuses. */
export async function send<T = void>(path: string, init: RequestInit = {}): Promise<T> {
  const isJson = typeof init.body === 'string'
  const response = await fetch(path, {
    ...init,
    headers: { ...(isJson && { 'content-type': 'application/json' }), ...init.headers },
  }).catch(() => {
    throw new Failure(copy.errors.offline)
  })
  if (response.status === 401 && path !== '/v1/session') goToSignIn()
  // 402 is the normal answer to starting a paid repair. The job itself then carries the terms.
  if (response.status === 402) return undefined as T
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    // Every refusal from the API explains itself. Any other answer means the API was not reached.
    const { message = copy.errors.unavailable, code, requestId } = body?.error ?? {}
    const reference = response.status >= 500 && requestId ? copy.errors.reference(requestId) : ''
    throw new Failure(`${message} ${reference}`.trim(), code)
  }
  return response.status === 204 || response.status === 202 ? (undefined as T) : response.json()
}

/** useApi loads a resource and reloads it every pollMs while pollMs is set. */
export function useApi<T>(path: string, pollMs: (value: T) => number | null = () => null) {
  const [value, setValue] = useState<T>()
  const [error, setError] = useState<string>()
  const load = useCallback(async () => {
    try {
      setValue(await send<T>(path))
      setError(undefined)
    } catch (failure) {
      setError((failure as Error).message)
    }
  }, [path])
  useEffect(() => {
    load()
  }, [load])
  const delay = value === undefined ? null : pollMs(value)
  useEffect(() => {
    if (delay === null) return
    const timer = setInterval(load, delay)
    return () => clearInterval(timer)
  }, [delay, load])
  return { value, error, load }
}

/** useSession tells who is signed in. The address is null for a visitor. */
export const useSession = () => useApi<{ address: string | null }>('/v1/session')

/** goToSignIn asks for a wallet, then returns to the current page. */
export function goToSignIn(): void {
  location.assign(`/sign-in?${new URLSearchParams({ next: location.pathname })}`)
}

/** useAction runs one request at a time and keeps its error for display next to the control. */
export function useAction() {
  const [isBusy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Failure>()
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setFailure(undefined)
    try {
      await action()
    } catch (error) {
      setFailure(error as Failure)
    } finally {
      setBusy(false)
    }
  }
  return { isBusy, error: failure?.message, code: failure?.code, run }
}

/** formatPeriod shows the stored half-open period as the two days the customer chose. */
export function formatPeriod(job: JobSummary): string {
  const lastDay = new Date(Date.parse(job.ends_at) - 1).toISOString()
  return `${job.starts_at.slice(0, 10)} – ${lastDay.slice(0, 10)}`
}

/** describeEvent puts a recorded step into words. */
export function describeEvent({ code, counts }: Job['events'][number]): string {
  const say: (...counts: number[]) => string = copy.progress.events[code]
  return say(...counts)
}

/** formatHbar writes tinybars as HBAR without rounding. */
export function formatHbar(tinybars: string): string {
  const digits = tinybars.replace('-', '').padStart(9, '0')
  const hbar = `${digits.slice(0, -8)}.${digits.slice(-8)}`.replace(/\.?0+$/, '')
  return copy.hbar(tinybars.startsWith('-') ? `-${hbar}` : hbar)
}

/** useTitle names the page in the browser tab and for screen readers. */
export function useTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} · ${copy.name}`
  }, [title])
}
