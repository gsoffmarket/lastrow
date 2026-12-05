import postgres from 'postgres'
import { startMirror } from './mirror.ts'

/**
 * Tests run in a database of their own, so they never touch development data. Sign-in reads account
 * keys from a stand-in Mirror Node, because test wallets have no account on the ledger.
 */
export default async function setup(): Promise<() => Promise<void>> {
  const sql = postgres('postgres://lastrow:lastrow@localhost:54377/lastrow', { max: 1 })
  const [existing] = await sql`select 1 from pg_database where datname = 'lastrow_test'`
  if (!existing) await sql`create database lastrow_test`
  await sql.end()
  const mirror = await startMirror()
  return () => new Promise((resolve) => mirror.close(() => resolve()))
}
