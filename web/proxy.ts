import { type NextRequest, NextResponse } from 'next/server'

/**
 * proxy passes API calls to the backend, so pages and API share one origin and the session cookie stays
 * first-party. The backend may be on another server, where every visitor seems to come from this one.
 * The secret lets it believe the visitor's address that is sent along.
 */
export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl
  const path = pathname.startsWith('/v1/') ? pathname : '/v1/agent'
  const headers = new Headers(request.headers)
  headers.set('x-proxy-secret', process.env.PROXY_SECRET ?? '')
  headers.set('x-client-address', request.headers.get('x-real-ip') ?? '')
  const backend = process.env.API_URL ?? 'http://localhost:4000'
  return NextResponse.rewrite(new URL(path + search, backend), { request: { headers } })
}

// Uploads to /v1/jobs take the rewrite in next.config.ts, because Vercel limits what a proxy may carry.
export const config = { matcher: ['/v1/((?!jobs$).*)', '/.well-known/lastrow-agent.json'] }
