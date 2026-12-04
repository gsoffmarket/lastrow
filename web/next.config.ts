import type { NextConfig } from 'next'

const config: NextConfig = {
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
