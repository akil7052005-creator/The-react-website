import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// Customer quotations (CUSTOMER_QUOTATIONS_ENABLED=true on the API; skipped when it is off): the third tab on
// Quotations, a quotation with items and an offer, one without (Tamil name), the image drawn in the browser
// (a 2160px JPEG), downloads, the list, and editing into version 2. CQ_SAMPLE_DIR=<folder> keeps the samples.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const tag = uniqueTag()
const first = `Divya ${tag}`
const second = `தமிழ் செல்வி ${tag}`
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))
const samples = process.env.CQ_SAMPLE_DIR

async function live(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.customerQuotations === true
}

async function details(page: Page, name: string, price: string) {
  await page.locator('#cq-customerName').fill(name)
  await page.locator('#cq-phone').fill('98402 55555')
  await page.locator('#cq-event').fill('Wedding')
  await page.locator('#cq-location').fill('Chennai')
  await page.locator('#cq-eventDate').fill(iso(60))
  await page.locator('#cq-endDate').fill(iso(61))
  await page.locator('#cq-title').fill('Photography and videography')
  await page.locator('#cq-price').fill(price)
}

/** Generate & send → the image (drawn in the browser) → Download JPEG and PDF. */
async function generateAndDownload(page: Page, name: string, sample: string) {
  await page.getByRole('button', { name: 'Generate & send' }).click()
  const img = page.getByTestId('cq-image')
  await expect(img).toBeVisible({ timeout: 30_000 })
  expect(await img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(2160)
  expect(await img.evaluate((i: HTMLImageElement) => i.naturalHeight)).toBeGreaterThan(2400)
  const send = page.getByRole('dialog', { name: new RegExp(name) })
  const jpg = page.waitForEvent('download')
  await send.getByRole('button', { name: 'Download JPEG' }).click()
  const j = await jpg
  expect(j.suggestedFilename()).toMatch(/^[A-Z]{2,4}-\d{4}-.*\.jpg$/)
  const pdf = page.waitForEvent('download')
  await send.getByRole('button', { name: 'Download PDF' }).click()
  const p = await pdf
  expect(p.suggestedFilename()).toMatch(/\.pdf$/)
  if (samples) {
    await j.saveAs(join(samples, `${sample}.jpg`))
    await p.saveAs(join(samples, `${sample}.pdf`))
  }
  await send.getByRole('button', { name: 'Close' }).click()
}

test('with items and an offer: Preview, Generate & send (2160px JPEG), download; the list shows it as Sent', async ({ page }) => {
  await login(page)
  test.skip(!(await live(page)), 'CUSTOMER_QUOTATIONS_ENABLED is off')
  await page.request.put('/api/v1/customer-quotations/branding', { data: { tagline: 'Capturing your special moments…', brandColour: '#0C447C', contactName: 'Karthik', contactRole: 'Founder' } })
  await page.goto('/settings')
  await expect(page.getByTestId('cq-branding').getByLabel('Tagline')).toHaveValue('Capturing your special moments…')

  await page.goto('/quotations')
  await page.getByRole('tab', { name: 'Customer quotations' }).click()
  await page.getByRole('button', { name: 'New customer quotation' }).first().click()
  await expect(page.locator('#cq-contactName')).toHaveValue('Karthik')
  await page.getByRole('button', { name: 'Generate & send' }).click()
  await expect(page.locator('#cq-customerName')).toHaveAttribute('aria-invalid', 'true')

  await details(page, first, '60000')
  await page.locator('#cq-q-2').fill('2')
  const form = page.getByTestId('cq-form')
  await form.getByRole('button', { name: 'Add item' }).click()
  await page.locator('#cq-item-0').fill('1 album (40 sheets)')
  await form.getByRole('button', { name: 'Add item' }).click()
  await page.locator('#cq-item-1').fill('Full HD video')
  await page.locator('#cq-offerText').fill('Early booking')
  await page.locator('#cq-discountType').selectOption('PERCENT')
  await page.locator('#cq-discountValue').fill('10')
  await page.locator('#cq-offerValidTill').fill(iso(30))

  // Preview: drawn in the browser, nothing saved.
  await page.getByRole('button', { name: 'Preview' }).click()
  const prev = page.getByTestId('cq-preview')
  await expect(prev).toBeVisible({ timeout: 30_000 })
  expect(await prev.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(2160)
  await page.getByRole('dialog', { name: 'Preview' }).getByRole('button', { name: 'Close' }).click()

  await generateAndDownload(page, first, 'sample-with-items-and-offer')
  const row = page.getByTestId('cq-table').getByRole('row', { name: new RegExp(first) })
  await expect(row).toContainText('Sent')
  await expect(row).toContainText('54,000')
  await expect(row).toContainText(/[A-Z]{2,4}-\d{4}/)
})

test('without items or an offer, with a Tamil name: the image is drawn too', async ({ page }) => {
  await login(page)
  test.skip(!(await live(page)), 'CUSTOMER_QUOTATIONS_ENABLED is off')
  await page.goto('/quotations?tab=customer')
  await page.getByRole('button', { name: 'New customer quotation' }).first().click()
  await details(page, second, '45000')
  await generateAndDownload(page, tag, 'sample-without-items-or-offer')
  await expect(page.getByTestId('cq-table').getByRole('row', { name: new RegExp(tag) }).filter({ hasText: '45,000' })).toContainText('Sent')
})

test('editing a sent quotation makes version 2; version 1 stays viewable', async ({ page }) => {
  await login(page)
  test.skip(!(await live(page)), 'CUSTOMER_QUOTATIONS_ENABLED is off')
  await page.goto('/quotations?tab=customer')
  const row = page.getByTestId('cq-table').getByRole('row', { name: new RegExp(first) })
  await row.getByRole('button', { name: /^Edit / }).click()
  await page.locator('#cq-price').fill('70000')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText(/saved \(version 2\)/)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('dialog', { name: /^Edit / }).getByRole('button', { name: 'Close' }).click()
  await row.getByRole('button', { name: /^View / }).click()
  await expect(page.getByTestId('cq-image')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByLabel('Versions')).toHaveValue('2')
  await page.getByLabel('Versions').selectOption('1')
  await expect(page.getByText('You’re viewing version 1')).toBeVisible()
})
