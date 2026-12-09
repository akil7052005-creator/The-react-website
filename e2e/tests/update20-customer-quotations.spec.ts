import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { closeNewInvoicePopup, login, uniqueTag } from './helpers'

// Customer quotations (CUSTOMER_QUOTATIONS_ENABLED=true on the API; skipped when it is off): the tab on
// Quotations (the default one when ENQUIRY_FORMS_UI_HIDDEN hides "My quotations"), a quotation with items and
// an offer, one without (Tamil name), the image drawn in the browser (a 2400px-wide JPEG, about as tall as
// wide), downloads, the list, and editing into version 2. CQ_SAMPLE_DIR=<folder> keeps the samples.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const tag = uniqueTag()
const first = `Divya ${tag}`
const second = `தமிழ் செல்வி ${tag}`
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))
const samples = process.env.CQ_SAMPLE_DIR

async function features(page: Page): Promise<{ customerQuotations?: boolean; enquiryFormsUiHidden?: boolean }> {
  return (await (await page.request.get('/api/v1/auth/me')).json()).features ?? {}
}
async function live(page: Page) {
  return (await features(page)).customerQuotations === true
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
  // 1200px wide at 2x; height follows the content (no tall, narrow image).
  expect(await img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(2400)
  const h = await img.evaluate((i: HTMLImageElement) => i.naturalHeight)
  expect(h).toBeGreaterThan(2000)
  expect(h).toBeLessThan(3000)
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

test('the page: only Customer quotations when ENQUIRY_FORMS_UI_HIDDEN (no tab bar, old tab links open it); Customer name / Phone suggest bookings', async ({ page }) => {
  await login(page)
  test.skip(!(await live(page)), 'CUSTOMER_QUOTATIONS_ENABLED is off')
  await page.goto('/quotations')
  const tabs = page.getByRole('tablist', { name: 'Quotations' })
  const newCq = page.getByRole('button', { name: 'New customer quotation' }).first()
  if (!(await features(page)).enquiryFormsUiHidden) {
    // Shown again (ENQUIRY_FORMS_UI_HIDDEN=false): the three tabs as before.
    await expect(tabs.getByRole('tab', { name: 'My quotations' })).toHaveAttribute('aria-selected', 'true')
    await tabs.getByRole('tab', { name: 'Responses' }).click()
    await expect(tabs.getByRole('tab', { name: 'Responses' })).toHaveAttribute('aria-selected', 'true')
    return
  }
  await expect(tabs).toHaveCount(0)
  await expect(page.getByText('Create a quotation for your customer and send it as an image on WhatsApp.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create quotation' })).toHaveCount(0)
  await expect(newCq).toBeVisible()
  for (const tab of ['responses', 'my']) {
    await page.goto(`/quotations?tab=${tab}`)
    // The old address opens Booking & Quotation → Quotation.
    await expect(page).toHaveURL(/\/booking-quotation\/quotation$/)
    await expect(newCq).toBeVisible()
  }

  // No "Pick from" field: Customer name (2+ letters) and Phone (4+ digits) suggest the studio's customers
  // (here a booking with a location and an end date); picking one fills their details.
  const name = `Pick ${tag}`
  const res = await page.request.post('/api/v1/bookings', { data: { customerName: name, phone: '9840011223', eventName: 'Reception', location: 'Anna Nagar, Chennai', eventDate: iso(45), endDate: iso(46), orderPrice: 50000, advance: 0 } })
  expect(res.status()).toBe(201)
  await newCq.click()
  await expect(page.getByLabel(/Pick from/)).toHaveCount(0)
  const found = page.getByRole('listbox', { name: 'Customers found' })
  await page.locator('#cq-phone').fill('98400112')
  await expect(found.getByRole('option', { name: new RegExp(name) })).toContainText('Booking')
  await page.locator('#cq-phone').fill('')
  await page.locator('#cq-customerName').fill(name.slice(0, -2))
  const option = found.getByRole('option', { name: new RegExp(name) })
  await expect(option).toContainText('Reception')
  await expect(option).toContainText('Anna Nagar, Chennai')
  await option.click()
  await expect(page.locator('#cq-customerName')).toHaveValue(name)
  await expect(page.locator('#cq-phone')).toHaveValue('9840011223')
  await expect(page.locator('#cq-event')).toHaveValue('Reception')
  await expect(page.locator('#cq-location')).toHaveValue('Anna Nagar, Chennai')
  await expect(page.locator('#cq-eventDate')).toHaveValue(iso(45))
  await expect(page.locator('#cq-endDate')).toHaveValue(iso(46))
  // The bookings table shows the date range and the location.
  await page.goto('/booking-quotation/booking')
  const row = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(name) })
  await expect(row).toContainText('Anna Nagar, Chennai')
  await expect(row).toContainText(/\d+ – \d+ \w{3} \d{4}|\d+ \w{3} – \d+ \w{3} \d{4}/)
})

test('with items and an offer: Preview, Generate & send (2400px JPEG), download; the list shows the final price, Sent', async ({ page }) => {
  await login(page)
  test.skip(!(await live(page)), 'CUSTOMER_QUOTATIONS_ENABLED is off')
  await page.request.put('/api/v1/customer-quotations/branding', { data: { tagline: 'Capturing your special moments…', brandColour: '#0C447C', contactName: 'Karthik', contactRole: 'Founder' } })
  await page.goto('/settings')
  await expect(page.getByTestId('cq-branding').getByLabel('Tagline')).toHaveValue('Capturing your special moments…')

  await page.goto('/quotations?tab=customer')
  await page.getByRole('button', { name: 'New customer quotation' }).first().click()
  await expect(page.locator('#cq-contactName')).toHaveValue('Karthik')
  await page.getByRole('button', { name: 'Generate & send' }).click()
  await expect(page.locator('#cq-customerName')).toHaveAttribute('aria-invalid', 'true')

  // 4 descriptions (the defaults, Candid × 2), 5 items, ₹1,00,000 with 15% off.
  await details(page, first, '100000')
  await page.locator('#cq-q-2').fill('2')
  const form = page.getByTestId('cq-form')
  const items = ['1 album ( 40 sheets)', 'Full HD video', 'Highlight reel (3–5 min)', 'All edited photos on a pen drive', '2 photo frames (12×18)']
  for (const [i, label] of items.entries()) {
    await form.getByRole('button', { name: 'Add item' }).click()
    await page.locator(`#cq-item-${i}`).fill(label)
  }
  await page.locator('#cq-offerText').fill('Book before 31st December')
  await page.locator('#cq-discountType').selectOption('PERCENT')
  await page.locator('#cq-discountValue').fill('15')
  // An offer valid after the event: a warning, not a block.
  await page.locator('#cq-offerValidTill').fill(iso(90))
  await expect(page.getByTestId('cq-late-offer')).toBeVisible()
  await page.locator('#cq-offerValidTill').fill(iso(30))
  await expect(page.getByTestId('cq-late-offer')).toHaveCount(0)

  // Preview: drawn in the browser, nothing saved.
  await page.getByRole('button', { name: 'Preview' }).click()
  const prev = page.getByTestId('cq-preview')
  await expect(prev).toBeVisible({ timeout: 30_000 })
  expect(await prev.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(2400)
  await page.getByRole('dialog', { name: 'Preview' }).getByRole('button', { name: 'Close' }).click()

  await generateAndDownload(page, first, 'sample-with-items-and-offer')
  const row = page.getByTestId('cq-table').getByRole('row', { name: new RegExp(first) })
  await expect(row).toContainText('Sent')
  await expect(row).toContainText('85,000')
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

test('Add booking: Customer name suggests the quotation; Yes fills it (its final price) and saving links it: Accepted, Booked', async ({ page }) => {
  await login(page)
  test.skip(!(await live(page)), 'CUSTOMER_QUOTATIONS_ENABLED is off')
  // The quotation form suggests earlier quotations too.
  await page.goto('/quotations?tab=customer')
  await page.getByRole('button', { name: 'New customer quotation' }).first().click()
  await page.locator('#cq-customerName').fill(first)
  await expect(page.getByRole('listbox', { name: 'Customers found' }).getByRole('option', { name: new RegExp(first) })).toContainText(/Quotation [A-Z]{2,4}-\d{4}/)

  // Add booking: ₹70,000 with 15% off → ₹59,500 (the quotation's final price).
  await page.goto('/booking-quotation/booking')
  await page.getByRole('button', { name: 'Add booking' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Add booking' })
  await dialog.locator('#bk-customerName').fill(first.slice(0, 8))
  const option = page.getByRole('listbox', { name: 'Customers from quotations' }).getByRole('option', { name: new RegExp(first) })
  await expect(option).toContainText('59,500')
  await option.click()
  await page.getByRole('dialog', { name: 'Fill details from this quotation?' }).getByRole('button', { name: 'Yes, fill' }).click()
  await expect(dialog.locator('#bk-customerName')).toHaveValue(first)
  await expect(dialog.locator('#bk-phone')).toHaveValue('9840255555')
  await expect(dialog.locator('#bk-eventName')).toHaveValue('Wedding')
  await expect(dialog.locator('#bk-location')).toHaveValue('Chennai')
  await expect(dialog.locator('#bk-eventDate')).toHaveValue(iso(60))
  await expect(dialog.locator('#bk-endDate')).toHaveValue(iso(61))
  await expect(dialog.locator('#bk-orderPrice')).toHaveValue('59500')
  await expect(dialog.locator('#bk-advance')).toHaveValue('')
  await dialog.getByRole('button', { name: 'Add booking' }).click()
  await expect(page.getByText(`Booking added for ${first}`)).toBeVisible()
  await closeNewInvoicePopup(page)
  await page.goto('/quotations?tab=customer')
  const row = page.getByTestId('cq-table').getByRole('row', { name: new RegExp(first) })
  await expect(row).toContainText('Accepted')
  await expect(row).toContainText('Booked')
})
