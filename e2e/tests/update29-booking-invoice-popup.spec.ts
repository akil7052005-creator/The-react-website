import { expect, test, type Page } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// Add booking (Bookings page, or Create booking on a quotation): once the booking is saved, its first invoice
// is made and shown once, with Send on WhatsApp, Download PDF and Not now; when it can't be made by itself, the
// Create invoice form opens. It does not come back on View, nor on Update. WA_SHOTS=<folder> keeps screenshots.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Runs on one screen size'))

const shots = process.env.WA_SHOTS
const tag = uniqueTag()
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))
const phone = () => `98406 ${10000 + Math.floor(Math.random() * 89999)}`

/** The share box is stubbed: it records what it was given. */
const stubShareBox = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { shared: unknown }
    Object.assign(navigator, {
      canShare: (d: ShareData) => Boolean(d.files?.length),
      share: async (d: ShareData) => {
        const f = d.files![0]
        w.shared = { count: d.files!.length, name: f.name, type: f.type, given: Object.keys(d) }
      },
    })
  })

async function addBooking(page: Page, customer: string) {
  await page.goto('/booking-quotation/booking')
  await page.getByRole('button', { name: 'Add booking' }).first().click()
  const form = page.getByTestId('booking-form')
  await form.getByLabel(/Customer name/).fill(customer)
  await form.getByLabel(/Customer phone/).fill(phone())
  await form.getByLabel(/Event name/).fill('Wedding')
  await form.getByLabel(/Event date/).fill(iso(25))
  await form.getByLabel(/Order price/).fill('100000')
  await form.getByLabel(/Advance paid/).fill('25000')
  await page.getByRole('dialog').getByRole('button', { name: /Add booking$/ }).click()
  await expect(page.getByText(`Booking added for ${customer}`)).toBeVisible()
}

test('saving a new booking shows its invoice at once; Send on WhatsApp sends it like the usual Send', async ({ page }) => {
  await stubShareBox(page)
  await login(page)
  const customer = `Roja ${tag}`
  await addBooking(page, customer)

  const popup = page.getByRole('dialog', { name: /^Invoice INV-\d{4}-\d{4} is ready$/ })
  await expect(popup).toBeVisible()
  await expect(popup.getByTestId('invoice-ready-note')).toBeVisible()
  // The same content as View: the customer, the total and the advance under Payments received.
  await expect(popup).toContainText(customer)
  await expect(popup.locator('.invoice-totals')).toContainText('₹1,00,000')
  await expect(popup.getByText('Payments received').locator('..')).toContainText('₹25,000')
  await expect(popup.getByRole('button', { name: 'Not now' })).toBeVisible()
  await expect(popup.getByRole('button', { name: /Download PDF/ })).toBeVisible()
  // None of View's other actions here.
  await expect(popup.getByRole('button', { name: /Record payment|Mark paid|Cancel invoice/ })).toHaveCount(0)
  const number = (await popup.getByRole('heading').first().innerText()).replace(/^Invoice\s+/, '').replace(/\s+is ready$/, '').trim()
  if (shots) await page.screenshot({ path: `${shots}/invoice-popup.png` })

  // Download PDF: the invoice as a PDF file.
  const [file] = await Promise.all([page.waitForEvent('download'), popup.getByRole('button', { name: /Download PDF/ }).click()])
  expect(file.suggestedFilename()).toBe(`${number}.pdf`)

  // Send on WhatsApp: the usual send dialog for this invoice, and the picture goes to the share box.
  await popup.getByRole('button', { name: 'Send on WhatsApp' }).click()
  const send = page.getByRole('dialog', { name: `Send ${number} on WhatsApp?` })
  await expect(send).toBeVisible()
  await expect(send.getByRole('button', { name: 'Send on WhatsApp' })).toBeEnabled({ timeout: 30_000 })
  await send.getByRole('button', { name: 'Send on WhatsApp' }).click()
  await expect(page.getByText(`Invoice ${number} sent to ${customer}`)).toBeVisible()
  const shared = await page.evaluate(() => (window as unknown as { shared: { count: number; type: string; given: string[] } }).shared)
  expect(shared).toMatchObject({ count: 1, type: 'image/png', given: ['files'] })
})

test('Not now keeps the booking and its invoice; the popup never comes back on View or Update', async ({ page }) => {
  await login(page)
  const customer = `Selvi ${tag}`
  await addBooking(page, customer)
  const popup = page.getByRole('dialog', { name: /is ready$/ })
  await expect(popup).toBeVisible()
  const number = (await popup.getByRole('heading').first().innerText()).replace(/^Invoice\s+/, '').replace(/\s+is ready$/, '').trim()
  await popup.getByRole('button', { name: 'Not now' }).click()
  await expect(popup).toHaveCount(0)

  // Saved, and in the table as View | Update.
  const row = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) })
  await expect(row.getByRole('button', { name: `View invoice ${number} for ${customer}` })).toBeVisible()
  await expect(row.getByRole('button', { name: `Update invoice for ${customer}` })).toBeEnabled()

  // View: the usual dialog, not the popup.
  await row.getByRole('button', { name: `View invoice ${number} for ${customer}` }).click()
  await expect(page.getByRole('dialog', { name: `Invoice ${number}` })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Not now' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Record payment/ })).toBeVisible()
  await page.keyboard.press('Escape')

  // A reload: nothing pops up.
  await page.reload()
  await expect(page.getByTestId('bookings-table')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // Update keeps its own flow: the next invoice in the usual dialog, no popup.
  await row.getByRole('button', { name: `Update invoice for ${customer}` }).click()
  const update = page.getByRole('dialog', { name: new RegExp(`Update invoice · ${number}`) })
  await update.getByLabel('Amount received (₹)').fill('5000')
  await update.getByRole('button', { name: 'Update invoice' }).click()
  const next = page.getByRole('dialog', { name: /^Invoice INV-\d{4}-\d{4}$/ })
  await expect(next).toBeVisible()
  await expect(page.getByRole('dialog', { name: /is ready$/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Not now' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // Editing the booking shows no popup either.
  await page.getByRole('button', { name: `Edit booking for ${customer}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Save/ }).click()
  await expect(page.getByText(/Booking saved/)).toBeVisible()
  await expect(page.getByRole('dialog', { name: /is ready$/ })).toHaveCount(0)
})

test('Create booking on a customer quotation shows the new booking’s invoice too', async ({ page }) => {
  await login(page)
  const features = (await (await page.request.get('/api/v1/auth/me')).json()).features ?? {}
  test.skip(features.customerQuotations !== true, 'CUSTOMER_QUOTATIONS_ENABLED is off')
  const customer = `Kavya ${tag}`
  const made = await page.request.post('/api/v1/customer-quotations', {
    data: { customerName: customer, phone: phone(), event: 'Wedding', eventDate: iso(40), location: 'Chennai', title: 'Wedding photography', descriptions: [{ label: 'Candid photography' }], price: 59500 },
  })
  expect(made.ok()).toBe(true)
  const q = (await made.json()) as { id: string; number: string }
  expect((await page.request.patch(`/api/v1/customer-quotations/${q.id}/status`, { data: { status: 'ACCEPTED' } })).ok()).toBe(true)

  await page.goto('/quotations?tab=customer')
  await page.getByRole('button', { name: `Create booking from ${q.number}` }).click()
  const form = page.getByRole('dialog', { name: 'Add booking' })
  await expect(form.locator('#bk-orderPrice')).toHaveValue('59500')
  await form.getByRole('button', { name: 'Add booking' }).click()
  await expect(page.getByText(`Booking added for ${customer}`)).toBeVisible()

  const popup = page.getByRole('dialog', { name: /^Invoice INV-\d{4}-\d{4} is ready$/ })
  await expect(popup).toBeVisible()
  await expect(popup).toContainText(customer)
  await expect(popup.locator('.invoice-totals')).toContainText('₹59,500')
  await expect(popup.getByRole('button', { name: 'Send on WhatsApp' })).toBeVisible()
  await popup.getByRole('button', { name: 'Not now' }).click()
  await expect(popup).toHaveCount(0)
  // The quotation is booked, and the booking has its invoice.
  await expect(page.getByTestId('cq-table').getByRole('row', { name: new RegExp(customer) })).toContainText('Booked')
  await page.goto('/booking-quotation/booking')
  await expect(page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) }).getByRole('button', { name: new RegExp(`View invoice INV-\\d{4}-\\d{4} for ${customer}`) })).toBeVisible()
})

test('when the invoice can’t be made by itself, the Create invoice form opens instead (never nothing)', async ({ page }) => {
  await login(page)
  // The server refuses the first try.
  let refused = false
  await page.route('**/api/v1/booking-invoices', async (route) => {
    if (route.request().method() !== 'POST' || refused) return route.continue()
    refused = true
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ statusCode: 409, message: 'Not now' }) })
  })
  const customer = `Meena ${tag}`
  await addBooking(page, customer)
  const create = page.getByRole('dialog', { name: 'Create invoice' })
  await expect(create).toBeVisible()
  await expect(create).toContainText(customer)
  await create.getByRole('button', { name: 'Create invoice' }).click()
  const popup = page.getByRole('dialog', { name: /^Invoice INV-\d{4}-\d{4} is ready$/ })
  await expect(popup).toBeVisible()
  await expect(popup).toContainText(customer)
  await popup.getByRole('button', { name: 'Not now' }).click()
  await expect(page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) }).getByRole('button', { name: new RegExp(`View invoice INV-\\d{4}-\\d{4} for ${customer}`) })).toBeVisible()
})
