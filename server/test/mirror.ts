/**
 * A stand-in for the testnet Mirror Node. It answers for the accounts a test registers, because
 * test wallets have no real account to sign in with, and passes every other read to the real
 * testnet Mirror Node. Run it directly for the browser tests: node server/test/mirror.ts
 */
import { createServer, type Server } from 'node:http'

const PORT = 4999
const TESTNET = 'https://testnet.mirrornode.hedera.com'

/** startMirror serves the key of each account registered with PUT /api/v1/accounts/{id}. */
export function startMirror(port = PORT): Promise<Server> {
  const keys = new Map<string, string>()
  const server = createServer(async (request, response) => {
    const path = request.url ?? ''
    const account = /^\/api\/v1\/accounts\/(0\.0\.\d+)$/.exec(path)?.[1]
    if (request.method === 'PUT' && account) {
      let key = ''
      for await (const chunk of request) key += chunk
      keys.set(account, key)
      return response.writeHead(204).end()
    }
    const key = account && keys.get(account)
    if (!key) {
      // A failed read answers 502, which the server retries like any Mirror Node outage.
      const real = await fetch(TESTNET + path, { signal: AbortSignal.timeout(15_000) }).catch(
        () => null,
      )
      if (!real) return response.writeHead(502).end()
      const body = await real.text()
      return response.writeHead(real.status, { 'content-type': 'application/json' }).end(body)
    }
    const body = JSON.stringify({ account, key: { _type: 'ED25519', key } })
    return response.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  return new Promise((resolve) => server.listen(port, () => resolve(server)))
}

if (import.meta.main) await startMirror()
