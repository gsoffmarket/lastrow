/**
 * The agent's identity is an HCS-14 identifier inside an HCS-11 profile. The profile is stored in a
 * Hedera topic, and the agent's account memo names that topic. Only the account's key can set its memo,
 * which is what ties the identity to the account.
 */
import { createHash } from 'node:crypto'
import { zstdCompressSync } from 'node:zlib'
import {
  AccountUpdateTransaction,
  type Client,
  type PrivateKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
} from '@hiero-ledger/sdk'
import { z } from 'zod'
import { sha256 } from './ledger.ts'
import { fetchMirror, type Network } from './mirror.ts'

const VERSION = '1.0.0'
// "Transaction Analytics" in both the HCS-11 capability list and the HCS-14 skill list.
const SKILLS = [10]
const CHUNK_CHARS = 900
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

function base58(bytes: Buffer): string {
  let value = BigInt(`0x${bytes.toString('hex')}`)
  let text = ''
  for (; value > 0n; value /= 58n) text = BASE58[Number(value % 58n)] + text
  return bytes.reduceRight((lead, byte) => (byte === 0 ? `1${lead}` : ''), '') + text
}

/** uaidOf derives the identifier from public facts, so anyone can recompute it. */
export function uaidOf(network: Network, account: string): string {
  const nativeId = `hedera:${network}:${account}`
  // HCS-14 hashes exactly these six fields with their keys in alphabetical order.
  const canonical = JSON.stringify({
    name: 'LastRow',
    nativeId,
    protocol: 'rest',
    registry: 'self',
    skills: SKILLS,
    version: VERSION,
  })
  const id = base58(createHash('sha384').update(canonical).digest())
  return `uaid:aid:${id};uid=0;registry=self;proto=rest;nativeId=${nativeId}`
}

const memo = z.object({ memo: z.string().nullable() })

/** readProfileTopic returns the topic the account's memo names as its profile, if any. */
export async function readProfileTopic(network: Network, account: string): Promise<string | null> {
  const body = await fetchMirror(network, `/api/v1/accounts/${account}?transactions=false`)
  return (
    /^hcs-11:hcs:\/\/1\/(0\.0\.\d+)$/.exec(memo.parse(JSON.parse(body)).memo ?? '')?.[1] ?? null
  )
}

/** publishIdentity writes the profile if it is missing or has changed since it was last written. */
export async function publishIdentity(
  client: Client,
  key: PrivateKey,
  network: Network,
  account: string,
  model: string,
): Promise<void> {
  const profile = JSON.stringify({
    version: '1.0',
    type: 1,
    display_name: 'LastRow',
    uaid: uaidOf(network, account),
    bio: 'Finds missing Hedera transactions and repairs accounting CSVs. Paid with x402.',
    properties: { source: 'https://github.com/gsoffmarket/lastrow' },
    aiAgent: { type: 1, capabilities: SKILLS, model },
  })
  const fileMemo = `${sha256(profile)}:zstd:base64`
  const current = await readProfileTopic(network, account)
  if (current) {
    const topic = await fetchMirror(network, `/api/v1/topics/${current}`)
    if (memo.parse(JSON.parse(topic)).memo === fileMemo) return
  }

  // HCS-1 stores a file in a topic with a submit key and no admin key, so it can never be deleted.
  const created = await new TopicCreateTransaction()
    .setTopicMemo(fileMemo)
    .setSubmitKey(key.publicKey)
    .execute(client)
  const { topicId } = await created.getReceipt(client)
  if (!topicId) throw new Error('the network created no topic')
  const packed = zstdCompressSync(profile).toString('base64')
  const file = `data:application/json;base64,${packed}`
  for (let order = 0; order * CHUNK_CHARS < file.length; order++) {
    const chunk = file.slice(order * CHUNK_CHARS, (order + 1) * CHUNK_CHARS)
    const message = JSON.stringify({ o: order, c: chunk })
    const sent = await new TopicMessageSubmitTransaction()
      .setTopicId(topicId)
      .setMessage(message)
      .execute(client)
    await sent.getReceipt(client)
  }
  const update = await new AccountUpdateTransaction()
    .setAccountId(account)
    .setAccountMemo(`hcs-11:hcs://1/${topicId}`)
    .execute(client)
  await update.getReceipt(client)
}
