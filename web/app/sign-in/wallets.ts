'use client'
import { useEffect, useState } from 'react'

/** Wallet is a browser wallet, found through EIP-6963 or the older window.ethereum. */
export interface Wallet {
  info: { uuid: string; name: string }
  provider: { request(call: { method: string; params?: string[] }): Promise<unknown> }
}

// Some in-app wallet browsers only set window.ethereum and never announce themselves, so after
// this wait that provider is used if nothing announced.
const LEGACY_WAIT_MS = 400

/**
 * useWallets lists the wallets in this browser, or null while it is still listening for them.
 * legacyName names a wallet found only through window.ethereum, which says nothing about itself.
 */
export function useWallets(legacyName: string): Wallet[] | null {
  const [wallets, setWallets] = useState<Wallet[] | null>(null)
  useEffect(() => {
    const add = (event: Event) => {
      const wallet = (event as CustomEvent<Wallet>).detail
      setWallets((known) =>
        known?.some(({ info }) => info.uuid === wallet.info.uuid)
          ? known
          : [...(known ?? []), wallet],
      )
    }
    addEventListener('eip6963:announceProvider', add)
    dispatchEvent(new Event('eip6963:requestProvider'))
    const legacy = setTimeout(() => {
      const provider = (window as { ethereum?: Wallet['provider'] }).ethereum
      const found = provider
        ? [{ info: { uuid: 'window.ethereum', name: legacyName }, provider }]
        : []
      setWallets((known) => (known?.length ? known : found))
    }, LEGACY_WAIT_MS)
    return () => {
      clearTimeout(legacy)
      removeEventListener('eip6963:announceProvider', add)
    }
  }, [legacyName])
  return wallets
}

/** connect asks the wallet which address to use. */
export async function connect({ provider }: Wallet): Promise<string> {
  const [address] = (await provider.request({ method: 'eth_requestAccounts' })) as string[]
  if (!address) throw new Error('the wallet shared no address')
  return address
}

/** signMessage asks the wallet to sign text. Wallets take it as hex. */
export function signMessage({ provider }: Wallet, address: string, message: string) {
  const bytes = new TextEncoder().encode(message)
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return provider.request({ method: 'personal_sign', params: [`0x${hex}`, address] })
}
