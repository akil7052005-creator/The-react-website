import { expect, test, type Locator, type Page } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// The bookings table's Invoice column: "Create" while a booking has no invoice, then "View | Update". Update logs
// a payment received later and makes the next invoice; the earlier one stays. WA_SHOTS=<folder> keeps screenshots.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Runs on one screen size'))

const shots = process.env.WA_SHOTS
const shot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` })
}
const tag = uniqueTag()
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))
const seq = (number: string) => Number(number.slice(-4))
/** The app's own select: type to find the option, then pick it. */
async function pickMode(page: Page, within: Locator, mode: string) {
  await within.getByLabel('Payment mode').click()
  await page.getByRole('option', { name: mode, exact: true }).click()
}

test('Create, then View | Update: each update adds a payment and makes the next invoice number', async ({ page }) => {
  await login(page)
  const customer = `Kavin ${tag}`
  const res = await page.request.post('/api/v1/bookings', { data: { customerName: customer, phone: `98405 ${10000 + Math.floor(Math.random() * 89999)}`, eventName: 'Wedding', eventDate: iso(30), orderPrice: 100000, advance: 20000 } })
  expect(res.status()).toBe(201)
  await page.goto(`/booking-quotation/booking?search=${encodeURIComponent(customer)}`)
  const row = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) })
  await expect(row).toBeVisible()

  // No invoice yet: Create (and no Update).
  await expect(row.getByRole('button', { name: `Update invoice for ${customer}` })).toHaveCount(0)
  await row.getByRole('button', { name: `Create invoice for ${customer}` }).click()
  await page.getByRole('dialog', { name: 'Create invoice' }).getByRole('button', { name: /Create invoice$/ }).click()
  const first = page.getByRole('dialog', { name: /^Invoice INV/ })
  await expect(first).toBeVisible()
  const firstNumber = (await first.getByRole('heading').first().innerText()).replace(/^Invoice\s+/, '').trim()
  await page.keyboard.press('Escape')

  // Now View | Update.
  await expect(row.getByRole('button', { name: `Create invoice for ${customer}` })).toHaveCount(0)
  await expect(row.getByRole('button', { name: `View invoice ${firstNumber} for ${customer}` })).toBeVisible()
  await expect(row.getByRole('button', { name: `Update invoice for ${customer}` })).toBeVisible()
  await shot(page, 'view-update-buttons')

  // Update: amount, date, payment mode.
  await row.getByRole('button', { name: `Update invoice for ${customer}` }).click()
  const dialog = page.getByRole('dialog', { name: new RegExp(`Update invoice · ${firstNumber}`) })
  const form = dialog.getByTestId('booking-invoice-update-form')
  await expect(dialog.getByTestId('booking-invoice-update-now')).toContainText('₹80,000')
  await expect(form.getByLabel('Date')).toHaveValue(iso(0))
  await expect(form.getByLabel('Payment mode')).toBeVisible()
  // Too much is refused before it is sent.
  await form.getByLabel('Amount received (₹)').fill('90000')
  await dialog.getByRole('button', { name: 'Update invoice' }).click()
  await expect(dialog.getByText(/balance due/i).first()).toBeVisible()
  await form.getByLabel('Amount received (₹)').fill('30000')
  await pickMode(page, form, 'Cash')
  await expect(form.getByTestId('booking-invoice-update-after')).toContainText('₹50,000')
  await shot(page, 'update-form')
  await dialog.getByRole('button', { name: 'Update invoice' }).click()

  // The latest invoice opens: next number, both payments listed, totals worked out again.
  const second = page.getByRole('dialog', { name: /^Invoice INV/ })
  await expect(second).toBeVisible()
  const secondNumber = (await second.getByRole('heading').first().innerText()).replace(/^Invoice\s+/, '').trim()
  expect(seq(secondNumber)).toBe(seq(firstNumber) + 1)
  const payments = second.getByText('Payments received').locator('..')
  await expect(payments).toContainText('₹20,000')
  await expect(payments).toContainText('₹30,000')
  await expect(payments).toContainText('Cash')
  await expect(second.locator('.invoice-totals')).toContainText('₹50,000')
  await shot(page, 'second-invoice')
  // The earlier invoice is still there, as it was.
  const versions = second.getByLabel('Invoice versions for this booking')
  const label = (await versions.locator('option').allTextContents()).find((o) => o.startsWith(firstNumber))
  expect(label).toBeTruthy()
  await versions.selectOption({ label })
  await expect(page.getByRole('dialog', { name: `Invoice ${firstNumber}` })).toBeVisible()
  await expect(page.getByText(/An earlier version, kept as it was/)).toBeVisible()
  await page.keyboard.press('Escape')

  // View opens the latest one.
  await row.getByRole('button', { name: `View invoice ${secondNumber} for ${customer}` }).click()
  await expect(page.getByRole('dialog', { name: `Invoice ${secondNumber}` })).toBeVisible()
  await page.keyboard.press('Escape')

  // A second update: the next number again.
  await row.getByRole('button', { name: `Update invoice for ${customer}` }).click()
  const again = page.getByRole('dialog', { name: new RegExp(`Update invoice · ${secondNumber}`) })
  await again.getByLabel('Amount received (₹)').fill('50000')
  await pickMode(page, again, 'Bank transfer')
  await again.getByRole('button', { name: 'Update invoice' }).click()
  const third = page.getByRole('dialog', { name: /^Invoice INV/ })
  await expect(third).toBeVisible()
  const thirdNumber = (await third.getByRole('heading').first().innerText()).replace(/^Invoice\s+/, '').trim()
  expect(seq(thirdNumber)).toBe(seq(firstNumber) + 2)
  await expect(third.getByText('Payments received').locator('..')).toContainText('Bank transfer')
  await page.keyboard.press('Escape')

  // Fully paid: View stays, Update is off.
  await expect(row.getByRole('button', { name: `Update invoice for ${customer}` })).toBeDisabled()
  await expect(row.getByRole('button', { name: `View invoice ${thirdNumber} for ${customer}` })).toBeVisible()
  // Billing shows the newest version as the invoice; the earlier ones are not rows, they sit under "View history".
  await page.goto('/billing')
  const newest = page.getByRole('row', { name: new RegExp('^' + thirdNumber) })
  await expect(newest).toContainText(customer)
  await expect(page.getByRole('row', { name: new RegExp('^' + firstNumber) })).toHaveCount(0)
  await newest.getByRole('button', { name: /^View history \(2 earlier\)$/ }).click()
  await expect(page.getByTestId('invoice-earlier').filter({ hasText: firstNumber })).toContainText('Earlier version')
})
