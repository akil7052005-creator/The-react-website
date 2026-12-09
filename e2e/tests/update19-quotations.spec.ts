import { expect, test, type Page } from '@playwright/test'
import { closeNewInvoicePopup, login, uniqueTag } from './helpers'

// Quotations (QUOTATIONS_ENABLED=true on the API; skipped when it is off): the sidebar item, creating
// and sharing a quotation, the customer's form, Responses, and Add booking filled from a response.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const tag = uniqueTag()
const title = `Photography and videography ${tag}`
const customer = `Meera ${tag}`
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))
const phone = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`
let token = ''

async function live(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.quotations === true
}

/** ENQUIRY_FORMS_UI_HIDDEN with customer quotations on: no "My quotations" tab (update20 checks that page). */
async function formsHidden(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.enquiryFormsUiHidden === true
}

test('studio: Booking & Quotation sits above Billing; create a quotation with an offer and share it', async ({ page }) => {
  await login(page)
  test.skip(!(await live(page)), 'QUOTATIONS_ENABLED is off')
  test.skip(await formsHidden(page), 'My quotations is hidden (ENQUIRY_FORMS_UI_HIDDEN)')
  const nav = page.locator('.sidebar nav a.nav-link')
  const labels = (await nav.allTextContents()).map((t) => t.trim())
  expect(labels.indexOf('Booking & Quotation')).toBe(labels.indexOf('Billing') - 1)

  await page.goto('/quotations')
  await page.getByRole('button', { name: 'Create quotation' }).first().click()
  const form = page.getByTestId('quotation-form')
  await expect(form.getByTestId('qt-studio-name')).not.toBeEmpty()
  // The four default descriptions.
  await expect(form.getByRole('textbox', { name: /^Description \d$/ })).toHaveCount(4)
  await page.getByRole('button', { name: 'Create quotation' }).last().click()
  await expect(form.getByText('Quotation title is required')).toBeVisible()

  await form.getByLabel('Quotation title').fill(title)
  await form.getByRole('button', { name: 'Add item' }).click()
  await form.getByRole('textbox', { name: 'Item 1' }).fill('1 album (40 sheets)')
  await form.getByLabel('Price (₹, package total)').fill('90000')
  await form.getByLabel('Offer text').fill('Book this month')
  await form.getByLabel('Discount', { exact: true }).selectOption('PERCENT')
  await form.getByLabel('Discount (%)').fill('10')
  await expect(form.getByText('Final price:')).toContainText('₹81,000')
  await page.getByRole('button', { name: 'Create quotation' }).last().click()

  const row = page.getByTestId('quotations-table').getByRole('row', { name: new RegExp(title) })
  await expect(row).toContainText('₹81,000')
  await expect(row).toContainText('10% off')
  await row.getByRole('button', { name: `Share ${title}` }).click()
  const link = await page.getByLabel('Link', { exact: true }).inputValue()
  expect(link).toMatch(/\/q\/[A-Za-z0-9_-]{22,}$/)
  token = link.split('/q/')[1]
  await expect(page.getByRole('link', { name: 'Share on WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/\?text=/)
  await expect(page.getByRole('link', { name: 'Download QR' })).toHaveAttribute('download', /\.png$/)
})

test('customer: the public form validates, then sends; the offer, items and contact footer show', async ({ browser }) => {
  test.skip(!token, 'needs the quotation from the first test')
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.goto(`/q/${token}`)
  await expect(page.getByText(`Quotation for: ${title}`)).toBeVisible()
  await expect(page.getByTestId('qp-offer')).toContainText('10% off · Book this month')
  await expect(page.getByTestId('qp-items')).toContainText('1 album (40 sheets)')
  await expect(page.getByTestId('qp-final')).toHaveText('₹81,000')
  await expect(page.getByText('Want to talk to us?')).toBeVisible()

  const form = page.getByTestId('qp-form')
  await form.getByRole('button', { name: 'Submit' }).click()
  await expect(form.getByText('Name is required')).toBeVisible()
  await expect(form.getByText('Choose at least one service')).toBeVisible()
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill(customer)
  await form.getByRole('textbox', { name: 'Phone number', exact: true }).fill('12345')
  await form.getByRole('textbox', { name: 'Event', exact: true }).fill('Wedding')
  await form.getByRole('textbox', { name: 'Event location', exact: true }).fill('Madurai')
  await form.getByRole('textbox', { name: 'Event date', exact: true }).fill(iso(30))
  await form.getByRole('textbox', { name: 'End date', exact: true }).fill(iso(29))
  await form.getByRole('checkbox', { name: 'Candid photography' }).check()
  await form.getByRole('checkbox', { name: 'Drone' }).check()
  await form.getByRole('button', { name: 'Submit' }).click()
  await expect(form.getByText('Enter a valid 10-digit Indian mobile number')).toBeVisible()
  await expect(form.getByText('End date must be on or after the event date')).toBeVisible()
  await form.getByRole('textbox', { name: 'Phone number', exact: true }).fill(phone)
  await form.getByRole('textbox', { name: 'End date', exact: true }).fill(iso(31))
  await form.getByRole('button', { name: 'Submit' }).click()
  await expect(page.getByTestId('qp-thanks')).toContainText('will contact you soon')
  await ctx.close()
})

test('studio: the response is listed and notified; Add booking fills from it and marks it Booked', async ({ page }) => {
  test.skip(!token, 'needs the quotation from the first test')
  await login(page)
  await page.goto('/quotations?tab=responses')
  const row = page.getByTestId('qt-responses-table').getByRole('row', { name: new RegExp(customer) })
  await expect(row).toContainText('Candid photography, Drone')
  await expect(row).toContainText('₹81,000')
  await expect(row).toContainText('Madurai')
  await expect(row.getByRole('combobox', { name: `Status of ${customer}’s response` })).toHaveValue('NEW')
  const notes = await (await page.request.get('/api/v1/notifications')).json()
  expect(JSON.stringify(notes)).toContain(`from ${customer} (Wedding)`)

  await page.goto('/booking-quotation/booking')
  await page.getByRole('button', { name: 'Add booking' }).first().click()
  const bform = page.getByTestId('booking-form')
  await bform.getByRole('combobox', { name: /Customer name/ }).fill(customer.slice(0, 8))
  await page.getByRole('option', { name: new RegExp(`${customer} · \\+91`) }).click()
  await page.getByRole('dialog', { name: 'Fill details from this quotation?' }).getByRole('button', { name: 'Yes, fill' }).click()
  await expect(bform.getByLabel(/Customer phone/)).toHaveValue(phone)
  await expect(bform.getByLabel(/Event name/)).toHaveValue('Wedding')
  await expect(bform.getByLabel(/Event date/)).toHaveValue(iso(30))
  await expect(bform.getByLabel(/Order price/)).toHaveValue('81000')
  await page.getByRole('button', { name: 'Add booking' }).last().click()
  await expect(page.getByText(`Booking added for ${customer}`)).toBeVisible()
  await closeNewInvoicePopup(page)

  await page.goto('/quotations?tab=responses')
  await expect(page.getByTestId('qt-responses-table').getByRole('row', { name: new RegExp(customer) })).toContainText('Booked')
})

test('studio: turning a quotation off shows customers “no longer available”', async ({ page }) => {
  test.skip(!token, 'needs the quotation from the first test')
  await login(page)
  await page.goto('/quotations')
  await page.getByTestId('quotations-table').getByRole('row', { name: new RegExp(title) }).locator('label.toggle').click()
  await expect(page.getByText('Its link shows “no longer available”')).toBeVisible()
  await page.goto(`/q/${token}`)
  await expect(page.getByTestId('qp-unavailable')).toContainText('This quotation is no longer available.')
})
