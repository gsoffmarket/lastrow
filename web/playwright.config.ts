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
  webServer: { command: 'pnpm -w dev', url: 'http://localhost:3000', reuseExistingServer: true },
})
