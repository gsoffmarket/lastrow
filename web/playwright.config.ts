import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'test',
  testMatch: '*.e2e.ts',
  timeout: 90_000,
  use: {
    baseURL: 'http://localhost:3000',
    channel: 'chrome',
    viewport: { width: 1200, height: 860 },
    deviceScaleFactor: 2,
    trace: 'retain-on-failure',
  },
  // Test wallets sign in against a stand-in Mirror Node, and the website is built to use them.
  webServer: [
    { command: 'node ../server/test/mirror.ts', port: 4999, reuseExistingServer: true },
    {
      command: 'pnpm -w dev',
      url: 'http://localhost:3000',
      reuseExistingServer: true,
      env: { MIRROR_TESTNET_URL: 'http://localhost:4999', NEXT_PUBLIC_TEST_WALLET: '1' },
    },
  ],
})
