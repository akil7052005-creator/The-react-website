import { expect, test, type Page } from '@playwright/test'
import { login, signupStudio } from './helpers'

test.describe.configure({ mode: 'serial' })

async function pickOption(page: Page, inputId: string, text: string, option: string | RegExp) {
  await page.locator(`#${inputId}`).fill(text)
  await page.getByRole('option', { name: option }).first().click()
}

test.beforeEach(async ({ context }) => {
  await context.route('https://wa.me/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>WhatsApp</p>' }))
})

test('create a GST invoice, record a payment, mark it paid and print it', async ({ page, context }) => {
  await login(page)
  await page.goto('/billing')
  await page.getByRole('button', { name: 'Create Invoice' }).click()
  // The title says "GST" only while GST is being charged on the invoice; this studio has no GSTIN, so it starts as a plain invoice.
  const dialog = page.getByRole('dialog', { name: /^Create (GST )?Invoice$/ })

  await pickOption(page, 'f-clientId', 'Ananya', /Ananya Iyer/)
  await dialog.getByLabel(/^Item 1/).fill('Reception coverage')
  await dialog.getByLabel(/^Rate/).fill('100000')
  // This studio has no GSTIN, so "Enable tax on invoices" is off: no Tax section, no Place of supply, only the total (update36 covers tax on).
  await expect(dialog.getByLabel('Place of supply')).toHaveCount(0)
  await expect(dialog.getByTestId('igst')).toHaveCount(0)
  // GST off: no SAC and GST boxes on the line, and no GST added (₹1,00,000 is the amount).
  await expect(dialog.getByLabel(/^SAC/)).toHaveCount(0)
  await expect(dialog.getByLabel(/^GST\b/)).toHaveCount(0)
  await expect(dialog.getByTestId('grand-total')).toHaveText('₹1,00,000')
  await dialog.getByRole('button', { name: 'Split 30/30/40' }).click()
  await dialog.getByRole('button', { name: 'Create invoice' }).click()

  const created = page.getByText(/Invoice INV-\d{4}-\d{4} created/)
  await expect(created).toBeVisible()
  const number = (await created.innerText()).match(/INV-\d{4}-\d{4}/)![0]
  const row = page.getByRole('row', { name: new RegExp(number) })
  await expect(row).toContainText('₹1,00,000')
  await expect(row).toContainText('Pending')

  await row.getByRole('button', { name: `Record payment for ${number}` }).click()
  const pay = page.getByRole('dialog', { name: `Record payment · ${number}` })
  await pay.getByLabel(/^Amount received/).fill('30000')
  await pay.getByRole('button', { name: 'Record payment' }).click()
  await expect(page.getByText(`Payment recorded on ${number} · ₹70,000 still due`)).toBeVisible()

  await row.getByRole('button', { name: `More actions for ${number}` }).click()
  const detail = page.getByRole('dialog', { name: `Invoice ${number}` })
  await detail.getByRole('button', { name: 'Mark paid' }).click()
  await page.getByTestId('confirm-ok').click()
  await expect(page.getByText(`Invoice ${number} marked as paid`)).toBeVisible()
  await expect(detail.getByText('Paid').first()).toBeVisible()

  const popup = context.waitForEvent('page')
  await detail.getByRole('button', { name: 'Print / PDF' }).click()
  const print = await popup
  await expect(print.getByRole('heading', { name: 'Invoice', exact: true })).toBeVisible()
  // Made with GST off: no Tax type line and no tax lines on the printed invoice (update47 covers the detail view and tax on).
  await expect(print.getByText('Tax type:')).toHaveCount(0)
  await expect(print.getByText(/CGST|SGST|IGST/)).toHaveCount(0)
  await expect(print.getByText('Rupees One Lakh Only')).toBeVisible()
})

test('buy WhatsApp credits in test mode', async ({ page }) => {
  await login(page)
  await page.goto('/whatsapp-credit')
  const before = Number((await page.getByTestId('credit-balance').innerText()).replace(/,/g, ''))
  await page.getByRole('button', { name: '500 credits for ₹399' }).click()
  await page.getByRole('button', { name: 'Buy 500 Credits for ₹399' }).click()
  await expect(page.getByText('Test mode, no real charge').first()).toBeVisible()
  await page.getByTestId('confirm-ok').click()
  await expect(page.getByText('500 credits added')).toBeVisible()
  await expect(page.getByTestId('credit-balance')).toHaveText((before + 500).toLocaleString('en-IN'))
  await expect(page.getByTestId('credit-chip')).toContainText((before + 500).toLocaleString('en-IN'))
})

test('upgrade to VIP yearly, then cancel and resume', async ({ page }) => {
  // A fresh trial studio, so the run on the other viewport (same database) can't have upgraded it already.
  await signupStudio(page)
  await page.goto('/subscriptions?months=12')
  await page.getByRole('button', { name: 'Choose VIP' }).click()
  // ₹10,000 a year, GST included (prices are charged exactly as shown)
  await expect(page.getByText(/₹10,000/).last()).toBeVisible()
  await page.getByTestId('confirm-ok').click()
  await expect(page.getByText("You're now on the VIP plan")).toBeVisible()
  await expect(page.getByRole('button', { name: 'Active Studio Plan' })).toBeDisabled()

  await page.goto('/my-subscription')
  await expect(page.getByRole('heading', { name: /VIP Studio Plan/ })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel plan' }).click()
  const dialog = page.getByRole('dialog', { name: /Cancel your VIP plan/ })
  await dialog.getByRole('button', { name: 'Cancel plan' }).click()
  await expect(dialog.getByText('Tell us why you are cancelling')).toBeVisible()
  await dialog.getByLabel(/Why are you cancelling/).selectOption('NOT_ENOUGH_WORK')
  await dialog.getByRole('button', { name: 'Cancel plan' }).click()
  await expect(page.getByText(/VIP will end on/)).toBeVisible()
  await page.getByRole('button', { name: 'Resume my plan' }).click()
  await expect(page.getByText('VIP will renew as usual')).toBeVisible()
})
