/**
 * Signing in with a wallet. The server writes the message (EIP-4361), the wallet signs it (EIP-191), and
 * the signature reveals the address that signed. No transaction is made and nothing can be spent.
 */
import { randomBytes } from 'node:crypto'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import type { Sql } from './postgres.ts'

const CHALLENGE_TTL = '10 minutes'
const HEDERA_CHAIN_ID = 295
const STATEMENT = 'Sign in to LastRow. This is free and cannot move your money.'

const hash = (text: string | Uint8Array) =>
  Buffer.from(keccak_256(typeof text === 'string' ? Buffer.from(text) : text))

/** checksum writes an address in the mixed case of EIP-55, which wallets expect in a message. */
function checksum(address: string): string {
  const digits = address.slice(2)
  const digest = hash(digits).toString('hex')
  const letters = [...digits].map((digit, i) =>
    Number.parseInt(digest[i] ?? '0', 16) >= 8 ? digit.toUpperCase() : digit,
  )
  return `0x${letters.join('')}`
}

/** signerOf returns the address that signed a message, or null if the signature is not valid. */
export function signerOf(message: string, signature: string): string | null {
  const bytes = Buffer.from(signature.slice(2), 'hex')
  const recovery = (bytes[64] ?? 0) % 27
  if (bytes.length !== 65 || recovery > 1) return null
  const prefix = `\x19Ethereum Signed Message:\n${Buffer.byteLength(message)}`
  try {
    const key = secp256k1.Signature.fromBytes(bytes.subarray(0, 64), 'compact')
      .addRecoveryBit(recovery)
      .recoverPublicKey(hash(prefix + message))
      .toBytes(false)
    return `0x${hash(key.subarray(1)).subarray(12).toString('hex')}`
  } catch {
    return null
  }
}

/** createChallenge writes the message one address has to sign. It names the site it is meant for. */
export async function createChallenge(sql: Sql, address: string, siteUrl: string) {
  const message = `${new URL(siteUrl).host} wants you to sign in with your Ethereum account:
${checksum(address)}

${STATEMENT}

URI: ${siteUrl}
Version: 1
Chain ID: ${HEDERA_CHAIN_ID}
Nonce: ${randomBytes(16).toString('hex')}
Issued At: ${new Date().toISOString()}`
  const [challenge] = await sql`
    insert into sign_in_challenges ${sql({ address, message })} returning id`
  return { id: challenge?.id as string, message }
}

/** answerChallenge returns the address that signed the message, once and only in time. */
export async function answerChallenge(
  sql: Sql,
  id: string,
  signature: string,
): Promise<string | null> {
  const [challenge] = await sql`
    delete from sign_in_challenges
    where id = ${id} and created_at > now() - ${CHALLENGE_TTL}::interval
    returning address, message`
  if (!challenge) return null
  return signerOf(challenge.message, signature) === challenge.address ? challenge.address : null
}
