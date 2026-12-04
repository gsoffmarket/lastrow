'use client'
import { useEffect, useState } from 'react'

/** Wallet is a browser wallet that announced itself with EIP-6963. */
export interface Wallet {
  info: { uuid: string; name: string }
  provider: { request(call: { method: string; params?: string[] }): Promise<unknown> }
}

/** useWallets lists the wallets installed in this browser. */
export function useWallets(): Wallet[] {
  const [wallets, setWallets] = useState<Wallet[]>([])
  useEffect(() => {
    const add = (event: Event) => {
      const wallet = (event as CustomEvent<Wallet>).detail
      setWallets((known) =>
        known.some(({ info }) => info.uuid === wallet.info.uuid) ? known : [...known, wallet],
      )
    }
    addEventListener('eip6963:announceProvider', add)
    dispatchEvent(new Event('eip6963:requestProvider'))
    return () => removeEventListener('eip6963:announceProvider', add)
  }, [])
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
