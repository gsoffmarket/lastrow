'use client'
/**
 * Hedera wallets, reached through WalletConnect as HIP-820 describes. HashPack's browser extension
 * answers directly. Any other Hedera wallet connects by QR code on a computer, or by a link to the
 * wallet app on a phone. The library is loaded only when a page needs a wallet, because it is large.
 *
 * The library's main entry also loads its wallet-side code, which needs Reown's WalletKit, so only
 * the connector files are imported.
 *
 * Browser tests cannot drive a real wallet. A build made with NEXT_PUBLIC_TEST_WALLET set uses
 * window.lastrowTestWallet instead. Production builds never set it, and a stand-in wallet could
 * not sign in anyway, because the server checks every signature against the ledger.
 */
import type { DAppConnector } from '@hashgraph/hedera-wallet-connect/dist/lib/dapp/index.js'

export type Network = 'mainnet' | 'testnet'

/** Wallet is one connected Hedera account. */
export interface Wallet {
  account: string
  /** signMessage returns the base64 SignatureMap of a HIP-820 message signature. */
  signMessage(message: string): Promise<string>
  /** pay sends tinybars with a memo and returns the transaction ID once the network accepts it. */
  pay(transfer: { to: string; tinybars: string; memo: string }): Promise<string>
}

let connector: Promise<DAppConnector> | undefined

function connectorOf(network: Network): Promise<DAppConnector> {
  connector ??= (async () => {
    const [{ DAppConnector }, shared, { LedgerId }] = await Promise.all([
      import('@hashgraph/hedera-wallet-connect/dist/lib/dapp/index.js'),
      import('@hashgraph/hedera-wallet-connect/dist/lib/shared/index.js'),
      import('@hiero-ledger/sdk'),
    ])
    const origin = location.origin
    const dapp = new DAppConnector(
      {
        name: 'LastRow',
        description: 'Repairs Hedera accounting files',
        url: origin,
        icons: [`${origin}/brand/logo-512.png`],
      },
      network === 'mainnet' ? LedgerId.MAINNET : LedgerId.TESTNET,
      process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? '',
      Object.values(shared.HederaJsonRpcMethod),
      [shared.HederaSessionEvent.ChainChanged, shared.HederaSessionEvent.AccountsChanged],
      [network === 'mainnet' ? shared.HederaChainId.Mainnet : shared.HederaChainId.Testnet],
      'error',
    )
    await dapp.init({ logger: 'error' })
    return dapp
  })()
  return connector
}

/** prepareWallets starts the connector early, so HashPack's extension has answered by the first click. */
export function prepareWallets(network: Network): void {
  connectorOf(network).catch(() => undefined)
}

/** connectWallet returns the connected account, asking a wallet to connect when none is. */
export async function connectWallet(network: Network): Promise<Wallet> {
  if (process.env.NEXT_PUBLIC_TEST_WALLET) {
    const test = (window as { lastrowTestWallet?: Wallet }).lastrowTestWallet
    if (test) return test
  }
  const dapp = await connectorOf(network)
  if (dapp.signers.length === 0) {
    const hashpack = dapp.extensions.find(
      (extension) => extension.available && /hashpack/i.test(extension.name ?? ''),
    )
    if (hashpack) await dapp.connectExtension(hashpack.id)
    else await dapp.openModal(undefined, true)
  }
  const signer = dapp.signers.at(-1)
  if (!signer) throw new Error('the wallet connected no account')
  const account = signer.getAccountId().toString()
  return {
    account,
    async signMessage(message) {
      // The library types the answer as a JSON-RPC envelope, but it resolves to the result itself.
      const answer = (await dapp.signMessage({
        signerAccountId: `hedera:${network}:${account}`,
        message,
      })) as unknown as { signatureMap: string }
      return answer.signatureMap
    },
    async pay({ to, tinybars, memo }) {
      const { Hbar, TransferTransaction } = await import('@hiero-ledger/sdk')
      const amount = Hbar.fromTinybars(tinybars)
      const transfer = new TransferTransaction()
        .addHbarTransfer(account, amount.negated())
        .addHbarTransfer(to, amount)
        .setTransactionMemo(memo)
      await transfer.freezeWithSigner(signer)
      const response = await transfer.executeWithSigner(signer)
      return response.transactionId.toString()
    },
  }
}

/** isRejection says whether a wallet error means the person said no. Wallets word it differently. */
export function isRejection(reason: unknown): boolean {
  const message = String((reason as { message?: unknown } | null)?.message ?? reason)
  return /reject|declin|denied|cancel/i.test(message)
}

/** isClosed says whether the person closed the connect window before choosing a wallet. */
export function isClosed(reason: unknown): boolean {
  return /rejected pairing/i.test(String((reason as { message?: unknown } | null)?.message))
}
