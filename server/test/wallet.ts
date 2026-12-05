import { randomInt } from 'node:crypto'
import { proto } from '@hiero-ledger/proto'
import { ed25519 } from '@noble/curves/ed25519.js'

/**
 * createWallet stands in for a Hedera wallet: it holds the key of an account and signs messages as
 * HIP-820 describes. register tells the stand-in Mirror Node about the account.
 */
export function createWallet() {
  const secret = ed25519.utils.randomSecretKey()
  const publicKey = ed25519.getPublicKey(secret)
  const account = `0.0.${randomInt(1_000_000, 2 ** 40)}`
  return {
    account,
    async register(mirrorUrl = process.env.MIRROR_TESTNET_URL): Promise<void> {
      const key = Buffer.from(publicKey).toString('hex')
      const response = await fetch(`${mirrorUrl}/api/v1/accounts/${account}`, {
        method: 'PUT',
        body: key,
      })
      if (!response.ok) throw new Error(`register ${account}: mirror answered ${response.status}`)
    },
    sign(message: string): string {
      const signed = Buffer.from(`\x19Hedera Signed Message:\n${message.length}${message}`)
      const sigPair = [{ pubKeyPrefix: publicKey, ed25519: ed25519.sign(signed, secret) }]
      return Buffer.from(proto.SignatureMap.encode({ sigPair }).finish()).toString('base64')
    },
  }
}
