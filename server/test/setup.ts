import postgres from 'postgres'

/** Tests run in a database of their own, so they never touch development data. */
export default async function createDatabase(): Promise<void> {
  const sql = postgres('postgres://lastrow:lastrow@localhost:54377/lastrow', { max: 1 })
  const [existing] = await sql`select 1 from pg_database where datname = 'lastrow_test'`
  if (!existing) await sql`create database lastrow_test`
  await sql.end()
}
