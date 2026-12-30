import { expect, test, type Locator, type Page } from '@playwright/test'
import { join } from 'node:path'
import { login, signupStudio, uniqueTag } from './helpers'

// Settings → Billing & tax: "Enable tax on invoices" with the GSTIN asked for right at the toggle, and what it does to
// new invoices (Taxable value + CGST + SGST for a customer in the studio's state, one IGST line for another state,
// nothing when tax is off). E2E_DEMO_GSTIN=1: the demo studio was given a GSTIN in the database (and never chose), so
// its toggle must start ON. TAX_SHOTS=<folder> keeps screenshots of the settings page, the form and the invoices.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Runs on one screen size'))

const tag = uniqueTag()
const shots = process.env.TAX_SHOTS
// A moment first, so the toggle has finished sliding.
const shot = async (target: Page | Locator, name: string) => {
  if (!shots) return
  await new Promise((r) => setTimeout(r, 600))
  await target.screenshot({ path: join(shots, name) })
}
const TN = '33AAAAA0000A1Z9' // Tamil Nadu: the studio's own state
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))

const flip = (page: Page) => page.locator('label.toggle', { hasText: 'Enable tax on invoices' }).click()
const tax = (page: Page) => page.getByRole('checkbox', { name: 'Enable tax on invoices' })
const form = (page: Page) => page.getByRole('dialog', { name: 'Add your GSTIN' })

/** A booking and its invoice, the customer being in `place` (33 = the studio's own state). */
async function invoiceFor(page: Page, customer: string, phone: string, place: string) {
  const booking = await (await page.request.post('/api/v1/bookings', { data: { customerName: customer, phone, eventName: 'Wedding', eventDate: iso(30), location: 'Mahal Hall, Madurai', orderPrice: 100000, advance: 0 } })).json()
  const res = await page.request.post('/api/v1/booking-invoices', {
    data: { bookingId: booking.id, issueDate: iso(0), dueDate: iso(15), placeOfSupply: place, description: 'Photography services – Wedding', amount: 100000, gstRate: 18, priceIncludesGst: true },
  })
  expect(res.status()).toBe(201)
  return ((await res.json()) as { id: string }).id
}

/** What the printed invoice lists above and in its totals. */
async function printed(page: Page, id: string) {
  await page.goto(`/invoices/${id}/print`)
  await expect(page.locator('.invoice-sheet')).toBeVisible()
  return { rows: await page.locator('.inv-totals dt').allInnerTexts(), sheet: await page.locator('.invoice-sheet').innerText() }
}

/** Opens the Create invoice form (Billing → Create Invoice) once it has heard the tax setting, with a ₹1,00,000 line filled in. */
async function createForm(page: Page, total = '₹1,18,000') {
  const settled = page.waitForResponse((r) => r.url().includes('/api/v1/settings/tax'))
  await page.goto('/billing?create=1')
  await settled
  // "Create GST Invoice" while GST is on for the invoice, "Create Invoice" while it is off.
  const dialog = page.getByRole('dialog', { name: /^Create (GST )?Invoice$/ })
  await dialog.getByLabel(/^Rate/).fill('100000')
  // With tax on GST is added to the line (₹1,18,000); with tax off there is no GST on it (₹1,00,000).
  await expect(dialog.getByTestId('grand-total')).toHaveText(total)
  return dialog
}

let samePlace: string
let otherState: string

test('a studio with no GSTIN: tax starts OFF, and turning it on asks for the GSTIN right there', async ({ page }) => {
  const { email } = await signupStudio(page, `tax.${tag}@example.com`)
  // The studio's state decides CGST + SGST or IGST; a new studio sets it in Studio details (done here through the API).
  const saved = await page.request.patch('/api/v1/studio/profile', { data: { ownerName: 'Asha Menon', studioName: 'Fresh Frames', email, phone: '98400 33445', city: 'Chennai', stateCode: '33' } })
  expect(saved.status()).toBe(200)

  await page.goto('/settings/billing')
  await expect(page.getByRole('heading', { name: 'Billing & tax', level: 2 })).toBeVisible()
  await expect(tax(page)).not.toBeChecked()
  await expect(page.getByText('New invoices show only the total, with no tax lines.')).toBeVisible()
  await shot(page, '1-tax-off.png')

  // Closing the form without a GSTIN leaves tax OFF.
  await flip(page)
  await expect(form(page)).toBeVisible()
  await expect(form(page).getByRole('textbox')).toHaveCount(1) // just the GSTIN
  await form(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(form(page)).toHaveCount(0)
  await expect(tax(page)).not.toBeChecked()

  // A wrong one is explained and nothing is saved.
  await flip(page)
  await form(page).getByLabel('GSTIN').fill('29AAAAA0000A1ZY') // Karnataka
  await form(page).getByRole('button', { name: 'Save and turn tax on' }).click()
  await expect(form(page).getByText(/registered in Karnataka, but your studio's state is Tamil Nadu/)).toBeVisible()
  await expect(form(page).getByRole('link', { name: 'Open Studio details' })).toBeVisible()
  await shot(page, '2-gstin-form-wrong-state.png')
  await form(page).getByLabel('GSTIN').fill('33AAAAA0000A1Z8')
  await form(page).getByRole('button', { name: 'Save and turn tax on' }).click()
  await expect(form(page).getByText(/check the last character/)).toBeVisible()

  // A valid one is saved and tax turns ON in the same step.
  await form(page).getByLabel('GSTIN').fill('33aaaaa0000a1z9')
  await form(page).getByRole('button', { name: 'Save and turn tax on' }).click()
  await expect(form(page)).toHaveCount(0)
  await expect(tax(page)).toBeChecked()
  await expect(page.getByTestId('tax-gstin-on-file')).toHaveText(TN)
  await shot(page, '3-tax-on.png')
  await page.reload()
  await expect(tax(page)).toBeChecked()
})

test('tax on: a customer in the studio’s state gets CGST + SGST, one in another state gets IGST, never both', async ({ page }) => {
  await login(page, `tax.${tag}@example.com`, 'Fresh2026x')
  samePlace = await invoiceFor(page, `Same State ${tag}`, '98400 11111', '33')
  otherState = await invoiceFor(page, `Other State ${tag}`, '98400 22222', '29')

  const same = await printed(page, samePlace)
  expect(same.rows).toEqual(['Taxable value', 'CGST (9%)', 'SGST (9%)', 'Invoice total', 'Amount paid', 'Balance due'])
  expect(same.sheet).toContain(`GSTIN: ${TN}`)
  expect(same.sheet).toContain('₹84,745.76')
  expect(same.sheet).not.toMatch(/IGST \(/)
  await shot(page.locator('.invoice-sheet'), '4-invoice-same-state.png')

  const other = await printed(page, otherState)
  expect(other.rows).toEqual(['Taxable value', 'IGST (18%)', 'Invoice total', 'Amount paid', 'Balance due'])
  expect(other.sheet).toContain('₹15,254.24')
  expect(other.sheet).not.toMatch(/CGST \(|SGST \(/)
  await shot(page.locator('.invoice-sheet'), '5-invoice-other-state.png')

  // The Create invoice form shows the same tax box (same state here: CGST + SGST, no IGST).
  const dialog = await createForm(page)
  await expect(dialog.getByText('Taxable value')).toBeVisible()
  await expect(dialog.getByTestId('cgst')).toHaveText('₹9,000')
  await expect(dialog.getByTestId('sgst')).toHaveText('₹9,000')
  await expect(dialog.getByTestId('igst')).toHaveCount(0)
  await shot(dialog, '7-create-form-tax-on.png')
})

test('tax off: new invoices show only the total; invoices already made are not changed', async ({ page }) => {
  await login(page, `tax.${tag}@example.com`, 'Fresh2026x')
  await page.goto('/settings/billing')
  await expect(tax(page)).toBeChecked()
  // With a GSTIN on file the toggle flips freely, with no form.
  await flip(page)
  await expect(tax(page)).not.toBeChecked()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByTestId('tax-gstin-on-file')).toHaveText(TN)

  const off = await invoiceFor(page, `Tax Off ${tag}`, '98400 33333', '33')
  const made = await printed(page, off)
  expect(made.rows).toEqual(['Invoice total', 'Amount paid', 'Balance due'])
  expect(made.sheet).not.toMatch(/GSTIN|Taxable value|CGST \(|SGST \(|IGST \(/)
  expect(made.sheet).toContain('₹1,00,000')
  await shot(page.locator('.invoice-sheet'), '6-invoice-tax-off.png')

  // The Create invoice form follows the toggle: only the total, no Taxable value / CGST / SGST / IGST.
  const dialog = await createForm(page, '₹1,00,000')
  await expect(dialog.getByLabel(/^SAC/)).toHaveCount(0)
  await expect(dialog.getByLabel(/^GST\b/)).toHaveCount(0)
  await expect(dialog.getByText('Taxable value')).toHaveCount(0)
  for (const id of ['cgst', 'sgst', 'igst']) await expect(dialog.getByTestId(id)).toHaveCount(0)
  await expect(dialog.getByText('Where the service is provided')).toHaveCount(0) // no Tax section, no Place of supply
  await expect(dialog.getByText('3 · Line items')).toBeVisible() // numbered 3 because the Tax section is hidden
  await shot(dialog, '8-create-form-tax-off.png')

  // The invoices made while it was on still show what they showed.
  expect((await printed(page, samePlace)).rows).toEqual(['Taxable value', 'CGST (9%)', 'SGST (9%)', 'Invoice total', 'Amount paid', 'Balance due'])
  expect((await printed(page, otherState)).rows).toEqual(['Taxable value', 'IGST (18%)', 'Invoice total', 'Amount paid', 'Balance due'])

  // And on again: the next invoice has the tax lines.
  await page.goto('/settings/billing')
  await flip(page)
  await expect(tax(page)).toBeChecked()
  const back = await invoiceFor(page, `Tax Back ${tag}`, '98400 44444', '33')
  expect((await printed(page, back)).rows).toEqual(['Taxable value', 'CGST (9%)', 'SGST (9%)', 'Invoice total', 'Amount paid', 'Balance due'])
  await expect((await createForm(page)).getByTestId('cgst')).toHaveText('₹9,000')
})

test('a studio that already has a GSTIN on file starts with tax ON', async ({ page }) => {
  test.skip(!process.env.E2E_DEMO_GSTIN, 'Needs the demo studio to have a GSTIN in the database')
  await login(page)
  await page.goto('/settings/billing')
  await expect(tax(page)).toBeChecked()
  await expect(page.getByTestId('tax-gstin-on-file')).toBeVisible()
})
