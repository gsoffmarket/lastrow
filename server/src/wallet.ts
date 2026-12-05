/**
 * Signing in with a Hedera wallet. The server writes the message, the wallet signs it as HIP-820
 * describes, and the signature is checked against the key the account holds on the ledger. No
 * transaction is made and nothing can be spent.
 */
import { randomBytes } from 'node:crypto'
import { proto } from '@hiero-ledger/proto'
import { ed25519 } from '@noble/curves/ed25519.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import type { AccountKey, Network } from './mirror.ts'
import type { Sql } from './postgres.ts'

const CHALLENGE_TTL = '10 minutes'
const STATEMENT = 'Sign in to LastRow. This is free and cannot move your money.'

/** isSignedBy says whether a base64 SignatureMap holds a valid signature of message by key. */
export function isSignedBy(message: string, signatureMap: string, key: AccountKey): boolean {
  // HIP-820 prefixes the text so that a signed message can never also be a valid transaction. The
  // length is counted in UTF-16 units, as the reference library does.
  const signed = Buffer.from(`\x19Hedera Signed Message:\n${message.length}${message}`)
  try {
    const { sigPair } = proto.SignatureMap.decode(Buffer.from(signatureMap, 'base64'))
    return sigPair.some(({ ed25519: edSignature, ECDSASecp256k1: ecdsaSignature }) => {
      if (key.type === 'ED25519' && edSignature) {
        return ed25519.verify(edSignature, signed, key.bytes)
      }
      if (key.type === 'ECDSA_SECP256K1' && ecdsaSignature) {
        // Hedera signs the Keccak-256 hash and does not insist on low-S signatures.
        return secp256k1.verify(ecdsaSignature, keccak_256(signed), key.bytes, {
          prehash: false,
          lowS: false,
        })
      }
      return false
    })
  } catch {
    return false
  }
}

/** createChallenge writes the message one account has to sign. It names the site and the ledger. */
export async function createChallenge(
  sql: Sql,
  account: string,
  network: Network,
  siteUrl: string,
) {
  const message = `${new URL(siteUrl).host} wants you to sign in with your Hedera account:
${account}

${STATEMENT}

URI: ${siteUrl}
Network: ${network}
Nonce: ${randomBytes(16).toString('hex')}
Issued At: ${new Date().toISOString()}`
  const [challenge] = await sql`
    insert into sign_in_challenges ${sql({ account, message })} returning id`
  return { id: challenge?.id as string, message }
}

/**
 * answerChallenge returns the account that signed the message, once and only in time. keyOf reads
 * the key the account holds now, so a key rotated away from no longer signs in.
 */
export async function answerChallenge(
  sql: Sql,
  id: string,
  signatureMap: string,
  keyOf: (account: string) => Promise<AccountKey | null>,
): Promise<string | null> {
  const [challenge] = await sql`
    delete from sign_in_challenges
    where id = ${id} and created_at > now() - ${CHALLENGE_TTL}::interval
    returning account, message`
  if (!challenge) return null
  const key = await keyOf(challenge.account)
  if (!key) return null
  return isSignedBy(challenge.message, signatureMap, key) ? challenge.account : null
}
