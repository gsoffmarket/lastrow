/**
 * The agent's journal is published to a Hedera topic, so anyone can check its earnings and costs. Each
 * message carries the digest of the one before it. If a crash repeats a message, readers keep the first
 * one with each ID.
 */
import {
  type Client,
  type PrivateKey,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
} from '@hiero-ledger/sdk'
import { sha256 } from './ledger.ts'
import type { Network } from './mirror.ts'
import type { Sql } from './postgres.ts'

async function topicFor(sql: Sql, client: Client, key: PrivateKey, network: Network) {
  const [known] = await sql`select topic_id from topics where network = ${network}`
  if (known) return known.topic_id as string
  const created = await new TopicCreateTransaction()
    .setTopicMemo('LastRow agent journal')
    .setSubmitKey(key.publicKey)
    .execute(client)
  const { topicId } = await created.getReceipt(client)
  if (!topicId) throw new Error('the network created no topic')
  await sql`insert into topics ${sql({ network, topic_id: topicId.toString() })}`
  return topicId.toString()
}

/** publishNext publishes the oldest journal entry that is not public yet, and reports if there was one. */
export async function publishNext(
  sql: Sql,
  client: Client,
  key: PrivateKey,
  network: Network,
): Promise<boolean> {
  const [entry] = await sql`
    select j.id, j.kind, j.debit, j.credit, j.tinybars, j.at,
      coalesce(p.transaction_id, s.transaction_id) as transaction
    from journal j left join payments p on p.id = j.payment_id left join spends s on s.id = j.spend_id
    where j.published_at is null and j.network = ${network}
    order by j.id limit 1`
  if (!entry) return false
  const [last] = await sql`
    select digest from journal
    where published_at is not null and network = ${network} order by id desc limit 1`
  const topicId = await topicFor(sql, client, key, network)
  const message = JSON.stringify({ v: 1, ...entry, previous: last?.digest ?? null })
  const sent = await new TopicMessageSubmitTransaction()
    .setTopicId(topicId)
    .setMessage(message)
    .execute(client)
  await sent.getReceipt(client)
  await sql`
    update journal set published_at = now(), digest = ${sha256(message)} where id = ${entry.id}`
  return true
}
