import { proto } from '@hiero-ledger/proto'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { expect, test } from 'vitest'
import { parseAccountKey } from '../src/mirror.ts'
import { connect, migrate } from '../src/postgres.ts'
import { answerChallenge, createChallenge, isSignedBy } from '../src/wallet.ts'
import { createWallet } from './wallet.ts'

const publicKeyOf = (signatureMap: string) =>
  proto.SignatureMap.decode(Buffer.from(signatureMap, 'base64')).sigPair[0]
    ?.pubKeyPrefix as Uint8Array

const keyOf = (type: string, key: Uint8Array) =>
  parseAccountKey(JSON.stringify({ key: { _type: type, key: Buffer.from(key).toString('hex') } }))

test('accepts an Ed25519 signature of the message and nothing else', () => {
  const wallet = createWallet()
  const other = createWallet()
  const signatureMap = wallet.sign('hello')
  const key = keyOf('ED25519', publicKeyOf(signatureMap))
  if (!key) throw new Error('parseAccountKey returned null for an Ed25519 key')
  expect(isSignedBy('hello', signatureMap, key)).toBe(true)
  expect(isSignedBy('hello!', signatureMap, key)).toBe(false)
  expect(isSignedBy('hello', other.sign('hello'), key)).toBe(false)
  for (const broken of ['', 'AAAA', '!!!', Buffer.from('not a map').toString('base64')]) {
    expect(isSignedBy('hello', broken, key)).toBe(false)
  }
})

test('accepts an ECDSA signature over the Keccak-256 hash, as Hedera wallets make it', () => {
  const secret = secp256k1.utils.randomSecretKey()
  const publicKey = secp256k1.getPublicKey(secret, true)
  const message = 'sign in'
  const signed = Buffer.from(`\x19Hedera Signed Message:\n${message.length}${message}`)
  const signature = secp256k1.sign(keccak_256(signed), secret, { prehash: false })
  const sigPair = [{ pubKeyPrefix: publicKey, ECDSASecp256k1: signature }]
  const signatureMap = Buffer.from(proto.SignatureMap.encode({ sigPair }).finish()).toString(
    'base64',
  )
  const key = keyOf('ECDSA_SECP256K1', publicKey)
  if (!key) throw new Error('parseAccountKey returned null for an ECDSA key')
  expect(isSignedBy(message, signatureMap, key)).toBe(true)
  expect(isSignedBy(`${message}.`, signatureMap, key)).toBe(false)
})

test('reads no single key from an account with a key list or none at all', () => {
  const keyList = { key: { _type: 'ProtobufEncoded', key: '2a0a0a' } }
  expect(parseAccountKey(JSON.stringify(keyList))).toBeNull()
  expect(parseAccountKey(JSON.stringify({ key: null }))).toBeNull()
})

test('signs in only the account whose key signed, once', async () => {
  const sql = connect(process.env.DATABASE_URL ?? '')
  await migrate(sql)
  const owner = createWallet()
  const stranger = createWallet()
  const keys = new Map([[owner.account, keyOf('ED25519', publicKeyOf(owner.sign('')))]])
  const keyLookup = async (account: string) => keys.get(account) ?? null
  const answer = async (account: string, sign: (message: string) => string) => {
    const challenge = await createChallenge(sql, account, 'testnet', 'https://lastrow.test')
    return answerChallenge(sql, challenge.id, sign(challenge.message), keyLookup)
  }
  expect(await answer(owner.account, owner.sign)).toBe(owner.account)
  expect(await answer(owner.account, stranger.sign)).toBeNull()
  expect(await answer(stranger.account, stranger.sign)).toBeNull()

  const challenge = await createChallenge(sql, owner.account, 'testnet', 'https://lastrow.test')
  const signatureMap = owner.sign(challenge.message)
  expect(await answerChallenge(sql, challenge.id, signatureMap, keyLookup)).toBe(owner.account)
  expect(await answerChallenge(sql, challenge.id, signatureMap, keyLookup)).toBeNull()
  await sql.end()
})
