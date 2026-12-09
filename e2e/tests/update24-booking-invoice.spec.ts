import { expect, test, type Page } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// Invoice from a booking: the bookings table's Invoice column, just before Reminders. Works with or without
// Assign team. WA_SHOTS=<folder> keeps screenshots.

test.describe.configure({ mode: 'serial' })
// The first test runs on the desktop; the phone check runs on the phone.
test.beforeEach(() => test.skip(test.info().project.name !== (test.info().title.includes('[phone]') ? 'mobile' : 'desktop'), 'Runs on one screen size'))

const shots = process.env.WA_SHOTS
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${test.info().project.name}-${name}.png` })
}
const tag = uniqueTag()
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))

async function bookingFor(page: Page, customerName: string, phone: string) {
  const res = await page.request.post('/api/v1/bookings', { data: { customerName, phone, eventName: 'Wedding', eventDate: iso(30), endDate: iso(32), orderPrice: 100000, advance: 10000 } })
  expect(res.status()).toBe(201)
  await page.goto(`/booking-quotation/booking?search=${encodeURIComponent(customerName)}`)
  const row = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customerName) })
  await expect(row).toBeVisible()
  return row
}

test('Invoice column before Reminders: create from the booking, see it, find it in Billing', async ({ page }) => {
  await login(page)
  const customer = `Nila ${tag}`
  const row = await bookingFor(page, customer, '98403 12121')
  const headers = (await page.getByTestId('bookings-table').locator('thead th').allTextContents()).map((h) => h.trim())
  // Booking & Quotation → Booking: the Invoice column, and no Reminders column (that's on Reminders → Customer).
  expect(headers).toContain('Invoice')
  expect(headers).not.toContain('Reminders')
  await shot(page, 'bookings-table')

  await row.getByRole('button', { name: `Create invoice for ${customer}` }).click()
  const form = page.getByTestId('booking-invoice-form')
  // Filled from the booking: the price (GST inside it), the dates in the description, what was received.
  await expect(form.getByLabel('Booking price (₹)')).toHaveValue('100000')
  await expect(form.getByLabel('Description')).toHaveValue(/^Photography services – Wedding \(/)
  await expect(form.getByLabel('The price already includes GST')).toBeChecked()
  await expect(form.getByLabel('Already received (₹)')).toHaveValue('10000')
  await expect(form.getByTestId('booking-invoice-total')).toHaveText(/₹1,00,000/)
  await expect(form.getByTestId('booking-invoice-balance')).toHaveText(/₹90,000/)
  await shot(page, 'create-invoice')
  // GST on top changes the total; back to included.
  await form.getByLabel('The price already includes GST').uncheck()
  await expect(form.getByTestId('booking-invoice-total')).toHaveText(/₹1,18,000/)
  await form.getByLabel('The price already includes GST').check()

  await page.getByRole('dialog', { name: 'Create invoice' }).getByRole('button', { name: /Create invoice$/ }).click()
  const opened = page.getByRole('dialog', { name: /^Invoice INV/ })
  await expect(opened).toBeVisible()
  await expect(opened).toContainText(customer)
  await expect(opened.getByRole('button', { name: /Print \/ PDF/ })).toBeVisible()
  await expect(opened.getByRole('button', { name: /WhatsApp/ })).toBeVisible()
  const number = (await opened.getByRole('heading').first().innerText()).replace(/^Invoice\s+/, '').trim()
  await shot(page, 'invoice-created')
  await page.keyboard.press('Escape')

  await expect(row.getByRole('button', { name: `View invoice ${number} for ${customer}` })).toBeVisible()
  await expect(row.getByRole('button', { name: `Create invoice for ${customer}` })).toHaveCount(0)
  await row.getByRole('button', { name: `View invoice ${number} for ${customer}` }).click()
  await expect(page.getByRole('dialog', { name: `Invoice ${number}` })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.goto('/billing')
  await expect(page.getByRole('row', { name: new RegExp(number) })).toContainText(customer)
})

test('[phone] the Create invoice form fits the screen', async ({ page }) => {
  await login(page)
  const customer = `Phone ${tag}`
  const row = await bookingFor(page, customer, '98403 34343')
  await row.getByRole('button', { name: `Create invoice for ${customer}` }).click()
  const form = page.getByTestId('booking-invoice-form')
  await expect(form.getByTestId('booking-invoice-total')).toBeVisible()
  const [doc, win] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  expect(doc).toBeLessThanOrEqual(win)
  const box = (await form.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(win + 1)
  await shot(page, 'phone-create-invoice')
})
