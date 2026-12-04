import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'

/** createWallet stands in for a browser wallet: it has an address and signs messages. */
export function createWallet() {
  const key = secp256k1.utils.randomSecretKey()
  const digest = keccak_256(secp256k1.getPublicKey(key, false).subarray(1))
  return {
    address: `0x${Buffer.from(digest).subarray(12).toString('hex')}`,
    sign(message: string): string {
      const text = `\x19Ethereum Signed Message:\n${Buffer.byteLength(message)}${message}`
      const bytes = secp256k1.sign(keccak_256(Buffer.from(text)), key, {
        prehash: false,
        format: 'recovered',
      })
      // noble puts the recovery bit first. Wallets put it last and add 27.
      return `0x${Buffer.from([...bytes.subarray(1), (bytes[0] ?? 0) + 27]).toString('hex')}`
    },
  }
}
