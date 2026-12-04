import { readdir, readFile } from 'node:fs/promises'
import postgres from 'postgres'

export type Sql = postgres.Sql

export function connect(url: string): Sql {
  return postgres(url, { max: 10, onnotice: () => {} })
}

const MIGRATIONS = new URL('../migrations/', import.meta.url)

/** migrate applies new migration files in order. The lock makes a concurrent start wait its turn. */
export async function migrate(sql: Sql): Promise<void> {
  const files = (await readdir(MIGRATIONS)).sort()
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(7203)`
    await tx`create table if not exists migrations (name text primary key)`
    const applied = new Set((await tx`select name from migrations`).map((row) => row.name))
    for (const name of files.filter((file) => !applied.has(file))) {
      await tx.unsafe(await readFile(new URL(name, MIGRATIONS), 'utf8'))
      await tx`insert into migrations ${tx({ name })}`
    }
  })
}
