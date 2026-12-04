import type { NextConfig } from 'next'

const apiUrl = process.env.API_URL ?? 'http://localhost:4000'

const config: NextConfig = {
  // One origin for pages and API keeps the session cookie first-party and needs no CORS.
  rewrites: async () => [
    { source: '/v1/:path*', destination: `${apiUrl}/v1/:path*` },
    { source: '/.well-known/lastrow-agent.json', destination: `${apiUrl}/v1/agent` },
  ],
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'content-security-policy', value: "frame-ancestors 'none'; base-uri 'self'" },
        { key: 'referrer-policy', value: 'same-origin' },
        { key: 'x-content-type-options', value: 'nosniff' },
      ],
    },
  ],
  // Rewrites cut a request body off at this size too, and the upload then hangs. The API caps at 20 MiB.
  experimental: { proxyClientMaxBodySize: '21mb' },
  poweredByHeader: false,
  devIndicators: false,
}

export default config
