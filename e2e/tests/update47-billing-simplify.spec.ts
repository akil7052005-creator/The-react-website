import { expect, test, type Page } from '@playwright/test'
import { login, signupStudio, uniqueTag } from './helpers'

// Billing: the simpler list (one Outstanding card, one row per booking with "View history", Amount header and GST badge
// only with tax on), the Create Invoice form in numbered sections with Net 15 / Net 30 and a GST switch for that one
// invoice, and the invoice detail / print showing tax lines only on invoices made with GST on.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Runs on one screen size'))

const tag = uniqueTag()
const email = `bill.${tag}@example.com`
const TN = '33AAAAA0000A1Z9'
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))
const tax = (page: Page) => page.getByRole('checkbox', { name: 'Enable tax on invoices' })
const dialogOf = (page: Page) => page.getByRole('dialog', { name: /^Create (GST )?Invoice$/ })

let clientName: string
let oldNumber: string
let newNumber: string

async function pickClient(page: Page) {
  await page.locator('#f-clientId').fill(clientName.split(' ')[0])
  await page.getByRole('option', { name: new RegExp(clientName) }).first().click()
}

/** Opens the form once it has heard the tax setting. */
async function openForm(page: Page) {
  const settled = page.waitForResponse((r) => r.url().includes('/api/v1/settings/tax'))
  await page.goto('/billing?create=1')
  await settled
  const dialog = dialogOf(page)
  await expect(dialog).toBeVisible()
  return dialog
}

test('set up: a studio with no GSTIN, one booking whose invoice was updated once (so it has an earlier version)', async ({ page }) => {
  await signupStudio(page, email)
  const saved = await page.request.patch('/api/v1/studio/profile', { data: { ownerName: 'Asha Menon', studioName: 'Fresh Frames', email, phone: '98400 33445', city: 'Chennai', stateCode: '33' } })
  expect(saved.status()).toBe(200)

  clientName = `Meera ${tag}`
  const client = await page.request.post('/api/v1/clients', { data: { name: clientName, phone: '98400 55555', stateCode: '33' } })
  expect(client.status()).toBe(201)

  const booking = await (await page.request.post('/api/v1/bookings', { data: { customerName: `Kavin ${tag}`, phone: '98400 66666', eventName: 'Wedding', eventDate: iso(30), location: 'Mahal Hall, Madurai', orderPrice: 100000, advance: 0 } })).json()
  const first = await page.request.post('/api/v1/booking-invoices', {
    data: { bookingId: booking.id, issueDate: iso(0), dueDate: iso(15), placeOfSupply: '33', description: 'Photography services – Wedding', amount: 100000, gstRate: 18, priceIncludesGst: true },
  })
  expect(first.status()).toBe(201)
  oldNumber = ((await first.json()) as { number: string }).number
  const second = await page.request.post(`/api/v1/booking-invoices/${booking.id}/payments`, { data: { amount: 20000, paidOn: iso(0), method: 'CASH' } })
  expect(second.status()).toBe(201)
  newNumber = ((await second.json()) as { number: string }).number
  expect(newNumber).not.toBe(oldNumber)
})

test('list, GST off: one Outstanding card, plain "Amount", no GST badge, one row per booking with a View history link', async ({ page }) => {
  await login(page, email, 'Fresh2026x')

  await page.goto('/billing')
  await expect(page.getByRole('heading', { name: 'Billing & Invoicing' })).toBeVisible()
  await expect(page.locator('.stat-card')).toHaveCount(2)
  await expect(page.locator('.stat-card .stat-label')).toHaveText(['Outstanding', 'Collected'])
  await expect(page.getByText('GST Ready')).toHaveCount(0)
  await expect(page.getByRole('columnheader', { name: /^Amount/ })).toHaveText(/^Amount\s*$/)

  // The booking's newest invoice is the row; the earlier one is not a row until the link is opened.
  await expect(page.getByRole('row', { name: new RegExp(newNumber) })).toBeVisible()
  await expect(page.getByRole('row', { name: new RegExp(oldNumber) })).toHaveCount(0)
  const link = page.getByRole('button', { name: 'View history (1 earlier)' })
  await expect(link).toBeVisible()
  await link.click()
  const earlier = page.getByTestId('invoice-earlier')
  await expect(earlier).toHaveCount(1)
  await expect(earlier).toContainText(oldNumber)
  await expect(earlier).toContainText('Earlier version')
  await page.getByRole('button', { name: 'Hide history' }).click()
  await expect(earlier).toHaveCount(0)
})

test('Create Invoice, GST off: numbered sections, no Tax section, Net 15 / Net 30 / Custom, footer has no tax note', async ({ page }) => {
  await login(page, email, 'Fresh2026x')

  const dialog = await openForm(page)
  await expect(dialog.getByText("1 · Who's this for")).toBeVisible()
  await expect(dialog.getByText("2 · When it's due")).toBeVisible()
  await expect(dialog.getByText('3 · Line items')).toBeVisible()
  await expect(dialog.getByText(/· Tax$/)).toHaveCount(0)
  await expect(dialog.getByText('Place of supply')).toHaveCount(0)
  await expect(dialog.getByTestId('foot-tax-note')).toHaveCount(0)

  // Due date = Issue date + N, with a note; a hand-typed date always wins.
  await expect(dialog.getByLabel('Due date')).toHaveValue(iso(15))
  await dialog.getByRole('radio', { name: 'Net 30' }).click()
  await expect(dialog.getByLabel('Due date')).toHaveValue(iso(30))
  await expect(dialog.getByText("Auto-set from 'Net 30' above — edit the date directly to override")).toBeVisible()
  await dialog.getByLabel('Due date').fill(iso(20))
  await expect(dialog.getByRole('radio', { name: 'Custom' })).toBeChecked()
  await expect(dialog.getByText(/Auto-set from/)).toHaveCount(0)
  await dialog.getByLabel('Issue date').fill(iso(1))
  await expect(dialog.getByLabel('Due date')).toHaveValue(iso(20)) // Custom: not overwritten

  // Make this one a plain invoice.
  await dialog.getByLabel('Issue date').fill(iso(0))
  await pickClient(page)
  await dialog.getByLabel(/^Item 1/).fill('Reception coverage')
  await dialog.getByLabel(/^Rate/).fill('100000')
  // GST off: no SAC and GST boxes on the line, and no GST added.
  await expect(dialog.getByLabel(/^SAC/)).toHaveCount(0)
  await expect(dialog.getByLabel(/^GST\b/)).toHaveCount(0)
  await expect(dialog.getByTestId('grand-total')).toHaveText('₹1,00,000')
  await dialog.getByRole('button', { name: 'Create invoice' }).click()
  const created = page.getByText(/Invoice INV-\d{4}(-\d{2})?-\d{4} created/)
  await expect(created).toBeVisible()
  const number = (await created.innerText()).match(/INV-[\d-]+/)![0]

  // Its detail: no SAC, no Taxable value / CGST / SGST / IGST; the total stays.
  await page.getByRole('row', { name: new RegExp(number) }).getByRole('button', { name: `More actions for ${number}` }).click()
  const detail = page.getByRole('dialog', { name: `Invoice ${number}` })
  await expect(detail.getByText('Reception coverage')).toBeVisible()
  await expect(detail.getByText('SAC', { exact: true })).toHaveCount(0)
  await expect(detail.getByRole('columnheader', { name: 'GST' })).toHaveCount(0)
  for (const word of ['Taxable value', 'CGST', 'SGST', 'IGST']) await expect(detail.getByText(word)).toHaveCount(0)
  await expect(detail.getByText('Balance due')).toBeVisible()
})

test('Create Invoice with GST turned on for one invoice: GSTIN asked right there, Billing default stays off, tax lines only on that invoice', async ({ page, context }) => {
  await login(page, email, 'Fresh2026x')

  const dialog = await openForm(page)
  await expect(dialog).toHaveAccessibleName('Create Invoice')
  // The switch itself is slid by clicking its label.
  await dialog.locator('label.toggle', { hasText: 'Charge GST on this invoice' }).click()

  // No GSTIN on file: the small form opens on top (the studio is not sent to Settings).
  const gst = page.getByRole('dialog', { name: 'Add your GSTIN' })
  await expect(gst).toBeVisible()
  await gst.getByLabel('GSTIN').fill(TN.toLowerCase())
  await gst.getByRole('button', { name: 'Save and charge GST on this invoice' }).click()
  await expect(gst).toHaveCount(0)

  // Now: "Create GST Invoice", Tax section numbered 3, Line items 4, and the footer says which tax.
  await expect(page.getByRole('dialog', { name: 'Create GST Invoice' })).toBeVisible()
  await expect(dialog.getByText('3 · Tax')).toBeVisible()
  await expect(dialog.getByText('Place of supply').first()).toBeVisible()
  await expect(dialog.getByText('4 · Line items')).toBeVisible()
  // The SAC and GST boxes are back on the line, with their usual values.
  await expect(dialog.getByLabel(/^SAC/)).toHaveValue('998386')
  await expect(dialog.getByLabel(/^GST\b/)).toBeVisible()
  await pickClient(page)
  await dialog.getByLabel(/^Item 1/).fill('Engagement coverage')
  await dialog.getByLabel(/^Rate/).fill('100000')
  await expect(dialog.getByTestId('foot-tax-note')).toHaveText('incl. CGST + SGST (intra-state)')
  await dialog.getByRole('button', { name: 'Create invoice' }).click()
  const created = page.getByText(/Invoice INV-\d{4}(-\d{2})?-\d{4} created/)
  await expect(created).toBeVisible()
  const number = (await created.innerText()).match(/INV-[\d-]+/)![0]

  // Its detail has the full breakup.
  await page.getByRole('row', { name: new RegExp(number) }).getByRole('button', { name: `More actions for ${number}` }).click()
  const detail = page.getByRole('dialog', { name: `Invoice ${number}` })
  await expect(detail.getByText('SAC', { exact: true })).toBeVisible()
  for (const word of ['Taxable value', 'CGST', 'SGST']) await expect(detail.getByText(word, { exact: true })).toBeVisible()
  await expect(detail.getByText('IGST')).toHaveCount(0)

  // And the printed invoice: Tax type + GSTIN + tax rows.
  const popup = context.waitForEvent('page')
  await detail.getByRole('button', { name: 'Print / PDF' }).click()
  const print = await popup
  await expect(print.locator('.invoice-sheet')).toContainText('Tax type: Intra-state (CGST + SGST)')
  await expect(print.locator('.invoice-sheet')).toContainText(`GSTIN: ${TN}`)
  expect(await print.locator('.inv-totals dt').allInnerTexts()).toEqual(['Taxable value', 'CGST (9%)', 'SGST (9%)', 'Invoice total', 'Amount paid', 'Balance due'])
  await print.close()
})

test('the studio Billing setting never changed; an invoice made with GST off still has no tax lines when printed; the list header follows the setting', async ({ page, context }) => {
  await login(page, email, 'Fresh2026x')

  // The GSTIN is on file now, but the studio's own default is still OFF: saving it from the invoice form did not turn it on.
  await page.goto('/settings/billing')
  await expect(tax(page)).not.toBeChecked()
  await expect(page.getByTestId('tax-gstin-on-file')).toHaveText(TN)

  // So the next form starts as a plain invoice again.
  const dialog = await openForm(page)
  await expect(dialog).toHaveAccessibleName('Create Invoice')
  await expect(dialog.getByText('3 · Line items')).toBeVisible()
  await page.keyboard.press('Escape')

  // The invoice made with GST off (the first one in the list for this client) prints with no tax words.
  await page.goto('/billing')
  const rows = page.getByRole('row', { name: new RegExp(clientName) })
  await expect(rows).toHaveCount(2)
  const off = rows.filter({ hasText: '₹1,00,000' })
  await off.getByRole('button', { name: /^More actions for/ }).click()
  const detail = page.getByRole('dialog', { name: /^Invoice INV/ })
  const popup = context.waitForEvent('page')
  await detail.getByRole('button', { name: 'Print / PDF' }).click()
  const print = await popup
  await expect(print.locator('.invoice-sheet')).toBeVisible()
  const sheet = await print.locator('.invoice-sheet').innerText()
  expect(sheet).toContain('₹1,00,000')
  expect(sheet).not.toMatch(/Tax type|Taxable value|CGST|SGST|IGST|SAC/)
  await print.close()
  await page.keyboard.press('Escape')

  // Turning the studio setting ON changes the list header and badge; turning it back off restores them. Invoices stay as made.
  await page.goto('/settings/billing')
  await page.locator('label.toggle', { hasText: 'Enable tax on invoices' }).click()
  await expect(tax(page)).toBeChecked()
  await page.goto('/billing')
  await expect(page.getByText('GST Ready · SAC Code 9983')).toBeVisible()
  await expect(page.getByRole('columnheader', { name: /Amount \(incl\. GST\)/ })).toBeVisible()
  const onForm = await openForm(page)
  await expect(onForm).toHaveAccessibleName('Create GST Invoice')
  await expect(onForm.getByText('3 · Tax')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.goto('/settings/billing')
  await page.locator('label.toggle', { hasText: 'Enable tax on invoices' }).click()
  await expect(tax(page)).not.toBeChecked()
})
