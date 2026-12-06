'use client'
import { useEffect, useState } from 'react'

/** Wallet is a browser wallet, found through EIP-6963 or the older window.ethereum. */
export interface Wallet {
  info: { uuid: string; name: string }
  provider: { request(call: { method: string; params?: unknown[] }): Promise<unknown> }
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

type Network = 'mainnet' | 'testnet'

// Hedera's JSON-RPC relay lets an Ethereum wallet use Hedera. HBAR has 18 decimals there and 8 on
// Hedera itself, so one tinybar is 10^10 of the wallet's smallest unit.
const WEIBARS_PER_TINYBAR = 10n ** 10n
const CHAINS: Record<
  Network,
  { chainId: string; chainName: string; rpcUrls: string[]; blockExplorerUrls: string[] }
> = {
  mainnet: {
    chainId: '0x127',
    chainName: 'Hedera Mainnet',
    rpcUrls: ['https://mainnet.hashio.io/api'],
    blockExplorerUrls: ['https://hashscan.io/mainnet'],
  },
  testnet: {
    chainId: '0x128',
    chainName: 'Hedera Testnet',
    rpcUrls: ['https://testnet.hashio.io/api'],
    blockExplorerUrls: ['https://hashscan.io/testnet'],
  },
}
// The wallet's answer when it does not know a network yet.
const UNKNOWN_CHAIN = 4902

/** evmAddressOf writes a Hedera account ID such as 0.0.1234 as the address Ethereum wallets use. */
export function evmAddressOf(account: string): string {
  const number = BigInt(account.split('.').at(-1) ?? '0')
  return `0x${number.toString(16).padStart(40, '0')}`
}

/** switchToHedera moves the wallet to Hedera, adding the network the first time. */
async function switchToHedera({ provider }: Wallet, network: Network): Promise<void> {
  const chain = CHAINS[network]
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: chain.chainId }],
    })
  } catch (reason) {
    if ((reason as { code?: number }).code !== UNKNOWN_CHAIN) throw reason
    const nativeCurrency = { name: 'HBAR', symbol: 'HBAR', decimals: 18 }
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [{ ...chain, nativeCurrency }],
    })
  }
}

/** pay sends HBAR from the signed-in address on Hedera and returns the transaction hash. */
export async function pay(
  wallet: Wallet,
  network: Network,
  transfer: { from: string; to: string; tinybars: string },
): Promise<string> {
  await switchToHedera(wallet, network)
  const value = `0x${(BigInt(transfer.tinybars) * WEIBARS_PER_TINYBAR).toString(16)}`
  const params = [{ from: transfer.from, to: evmAddressOf(transfer.to), value }]
  return (await wallet.provider.request({ method: 'eth_sendTransaction', params })) as string
}
