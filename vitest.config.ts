import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Server tests share one database, and some pause the whole service for a moment.
    fileParallelism: false,
    projects: [
      { test: { name: 'core', include: ['core/test/**/*.test.ts'] } },
      {
        // Runs the real API and worker against Postgres and public chain history.
        test: {
          name: 'server',
          include: ['server/test/**/*.test.ts'],
          env: {
            DATABASE_URL: 'postgres://lastrow:lastrow@localhost:54377/lastrow_test',
            APP_URL: 'http://localhost:3000',
            PAY_NETWORK: 'testnet',
            MIRROR_TESTNET_URL: 'http://localhost:4999',
          },
          globalSetup: 'server/test/setup.ts',
          testTimeout: 120_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
})
