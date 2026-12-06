import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { createWallet } from '../../server/test/wallet.ts'

// The file is a controlled example: a public service account's real history with known faults added.
const FILE = fileURLToPath(new URL('october-november.csv', import.meta.url))

test('a customer repairs a file from sign-in to download', async ({ page }) => {
  const wallet = createWallet()
  await page.exposeFunction('signWithTestWallet', (hex: string) =>
    wallet.sign(Buffer.from(hex.slice(2), 'hex').toString()),
  )
  // Announces wallets the way browser extensions do.
  await page.addInitScript((address) => {
    const request = ({ method, params }: { method: string; params: string[] }) =>
      method === 'personal_sign'
        ? (window as unknown as { signWithTestWallet(hex: string): unknown }).signWithTestWallet(
            params[0] ?? '',
          )
        : Promise.resolve([address])
    // Another wallet answers first, and the page must still pick MetaMask.
    const refuse = () => Promise.reject(new Error('this is not MetaMask'))
    const phantom = { info: { rdns: 'app.phantom' }, provider: { request: refuse } }
    const metamask = { info: { rdns: 'io.metamask' }, provider: { request } }
    addEventListener('eip6963:requestProvider', () => {
      for (const detail of [phantom, metamask]) {
        dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail }))
      }
    })
  }, wallet.address)
  await page.goto('/sign-in')
  await page.getByRole('button', { name: 'Continue with MetaMask' }).click()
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
  // Koinly itself is never contacted; only the address each export opens matters here.
  await page.context().route('https://app.koinly.io/**', (route) => route.fulfill({ body: '' }))
  const exportTo = async (address: string) => {
    const koinly = page.waitForEvent('popup')
    const download = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Export to Koinly' }).click()
    const popup = await koinly
    expect(popup.url()).toBe(address)
    await popup.close()
    expect((await download).suggestedFilename()).toBe('corrected-history.csv')
  }
  await exportTo('https://app.koinly.io/p/wallets/select?search=hedera')

  const upload = 'https://app.koinly.io/p/wallets/CE2A2DF0D4A38DC7/upload'
  await page
    .getByLabel('Your Koinly upload page')
    .fill('https://example.com/p/wallets/CE2A2DF0D4A38DC7/upload')
  await page.getByRole('button', { name: 'Save page' }).click()
  await expect(page.getByText('This is not a Koinly upload page.', { exact: false })).toBeVisible()
  await page.getByLabel('Your Koinly upload page').fill(`${upload}?tab=1`)
  await page.getByRole('button', { name: 'Save page' }).click()
  await page.reload()
  await expect(page.getByText(upload)).toBeVisible()
  await exportTo(upload)
})

test('MetaMask on a phone that only sets window.ethereum can sign in', async ({ page }) => {
  const wallet = createWallet()
  await page.setViewportSize({ width: 375, height: 812 })
  await page.exposeFunction('signWithTestWallet', (hex: string) =>
    wallet.sign(Buffer.from(hex.slice(2), 'hex').toString()),
  )
  // Sets the provider the way some in-app wallet browsers do, without announcing it.
  await page.addInitScript((address) => {
    const request = ({ method, params }: { method: string; params: string[] }) =>
      method === 'personal_sign'
        ? (window as unknown as { signWithTestWallet(hex: string): unknown }).signWithTestWallet(
            params[0] ?? '',
          )
        : Promise.resolve([address])
    Object.assign(window, { ethereum: { request, isMetaMask: true } })
  }, wallet.address)
  await page.goto('/sign-in?next=/app/jobs/new')
  await page.getByRole('button', { name: 'Continue with MetaMask' }).click()
  await expect(page).toHaveURL(/\/app\/jobs\/new$/)
})
