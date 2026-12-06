import type { NextConfig } from 'next'

const backend = process.env.API_URL ?? 'http://localhost:4000'

const config: NextConfig = {
  // Everything else goes through proxy.ts, which also sends the visitor's address.
  rewrites: async () => [{ source: '/v1/jobs', destination: `${backend}/v1/jobs` }],
  // The site moved after security tools flagged its first address. Wallets warn when a page on
  // one address asks to sign in to another, so the old address forwards everything.
  redirects: async () => [
    {
      source: '/:path*',
      has: [{ type: 'host', value: 'lastrow-rust.vercel.app' }],
      destination: 'https://lastrow-app.vercel.app/:path*',
      permanent: true,
    },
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
  // The proxy cuts a request body off at this size, and the upload then hangs. The API caps at 20 MiB.
  experimental: { proxyClientMaxBodySize: '21mb' },
  poweredByHeader: false,
  devIndicators: false,
}

export default config
