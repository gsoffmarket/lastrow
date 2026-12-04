import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

const MAIL = 'http://localhost:54380/api/v1'

// The file is a controlled example: a public service account's real history with known faults added.
const FILE = fileURLToPath(new URL('october-november.csv', import.meta.url))

test('a customer repairs a file from sign-in to download', async ({ page, request }) => {
  const email = `${crypto.randomUUID()}@lastrow.test`
  await page.goto('/sign-in')
  await page.getByLabel('Email address').fill(email)
  await page.getByRole('button', { name: 'Send sign-in link' }).click()
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()

  let link = ''
  await expect(async () => {
    const { messages } = await (await request.get(`${MAIL}/search?query=to:${email}`)).json()
    const { Text } = await (await request.get(`${MAIL}/message/${messages[0].ID}`)).json()
    link = /http\S+/.exec(Text)?.[0] ?? ''
    expect(link).not.toBe('')
  }).toPass()
  await page.goto(link)
  await page.getByRole('button', { name: 'Finish signing in' }).click()
  await expect(page.getByText('No repair jobs yet')).toBeVisible()

  await page.getByRole('main').getByRole('link', { name: 'New repair job' }).click()
  await page.getByLabel('Accounting CSV').setInputFiles(FILE)
  await page.getByLabel('Hedera account').fill('0.0.10571514')
  await page.getByLabel('First day (UTC)').fill('2026-10-01')
  await page.getByLabel('Last day (UTC)').fill('2026-11-30')
  await page.getByLabel('I am authorized').check()
  await page.getByRole('button', { name: 'Validate file' }).click()

  await page.getByRole('button', { name: 'Check mapping' }).click()
  await expect(page.getByText('All 11 rows can be read.')).toBeVisible()
  await page.getByRole('button', { name: 'Confirm mapping and compare' }).click()

  await expect(page.getByText('History complete')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Missing records 4' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Possible duplicates 1' })).toBeVisible()
  if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT })

  await page.getByRole('button', { name: 'Accept correction' }).click()
  await expect(page.getByText('Correction accepted')).toBeVisible()
  await page.getByRole('button', { name: 'Create repaired file' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download corrected CSV' }).click()
  expect((await download).suggestedFilename()).toBe('corrected-history.csv')
})
