'use client'
import { useEffect, useState } from 'react'

/** Wallet is MetaMask, found through EIP-6963 or the older window.ethereum. */
export interface Wallet {
  provider: { request(call: { method: string; params?: unknown[] }): Promise<unknown> }
}

// MetaMask names itself io.metamask in its browser extension and io.metamask.mobile in its app.
const METAMASK = /^io\.metamask(\.|$)/
// MetaMask's in-app browser on older versions only sets window.ethereum and never announces
// itself, so after this wait that provider is used if it says it is MetaMask.
const LEGACY_WAIT_MS = 400

/**
 * useMetaMask finds MetaMask among the wallets in this browser. Other wallets are left out, because
 * LastRow pays through MetaMask's support for Hedera. It is undefined while still listening, and
 * null when MetaMask is not there.
 */
export function useMetaMask(): Wallet | null | undefined {
  const [wallet, setWallet] = useState<Wallet | null>()
  useEffect(() => {
    const add = (event: Event) => {
      const { info, provider } = (event as CustomEvent<{ info: { rdns: string } } & Wallet>).detail
      if (METAMASK.test(info.rdns)) setWallet({ provider })
    }
    addEventListener('eip6963:announceProvider', add)
    dispatchEvent(new Event('eip6963:requestProvider'))
    const legacy = setTimeout(() => {
      const provider = (window as { ethereum?: Wallet['provider'] & { isMetaMask?: boolean } })
        .ethereum
      setWallet((found) => found ?? (provider?.isMetaMask ? { provider } : null))
    }, LEGACY_WAIT_MS)
    return () => {
      clearTimeout(legacy)
      removeEventListener('eip6963:announceProvider', add)
    }
  }, [])
  return wallet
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
// The wallet's answer when the site may not use that account or method on this network.
const UNAUTHORIZED = 4100

/**
 * switchToHedera moves the wallet to Hedera, adding the network the first time. MetaMask grants a
 * site each network separately, so this comes before asking for the account that pays.
 */
export async function switchToHedera({ provider }: Wallet, network: Network): Promise<void> {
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

/**
 * sendHbar sends HBAR on Hedera to an Ethereum-style address and returns the transaction hash. The
 * sender must be written exactly as the wallet gave it: MetaMask compares it with the accounts the
 * site may use, in their mixed case, and refuses a lowercased one as not authorized.
 */
export async function sendHbar(
  { provider }: Wallet,
  transfer: { from: string; to: string; tinybars: string },
): Promise<string> {
  const value = `0x${(BigInt(transfer.tinybars) * WEIBARS_PER_TINYBAR).toString(16)}`
  const params = [{ from: transfer.from, to: transfer.to, value }]
  const send = () => provider.request({ method: 'eth_sendTransaction', params }) as Promise<string>
  try {
    return await send()
  } catch (reason) {
    if ((reason as { code?: number }).code !== UNAUTHORIZED) throw reason
    // MetaMask grants each network separately. Its permission window lets the person allow this
    // account on Hedera, after which the same payment is tried once more.
    await provider.request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] })
    return send()
  }
}
