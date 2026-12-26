import { expect, test, type Page } from '@playwright/test'
import { login, openNavGroup, uniqueTag } from './helpers'

// Expenses: sidebar → Page 1 → Add expenses (several rows) → Page 2 with a running Total row,
// the Expenses popup in the order added, edit and delete, and a new category from the dropdown.

test.describe.configure({ mode: 'serial' })

const tag = uniqueTag()
const name = `Meera ${tag}`
const iso = (days: number) => {
  const d = new Date(Date.now() + days * 86_400_000 + 5.5 * 3_600_000) // IST
  return d.toISOString().slice(0, 10)
}

/** Fills row i of the form: category, amount and an optional note. */
async function fillRow(page: Page, i: number, category: string, amount: string, note = '') {
  await page.locator(`#ex-cat-${i}`).selectOption({ label: category })
  await page.locator(`#ex-amt-${i}`).fill(amount)
  if (note) await page.locator(`#ex-note-${i}`).fill(note)
}

test('Expenses sits below Billing; three rows save as one entry; the Total row adds entries up', async ({ page }) => {
  await login(page)
  // A customer with an event (the same customers as Photo Selection).
  const client = await (await page.request.post('/api/v1/clients', { data: { name, phone: '98401 23456', city: 'Chennai' } })).json()
  await page.request.post('/api/v1/events', { data: { clientId: client.id, title: 'Reception', type: 'RECEPTION', date: iso(10), venue: 'Hall', city: 'Chennai' } })

  // Sidebar: Expenses right below Billing.
  if ((page.viewportSize()?.width ?? 1366) > 1024) {
    await openNavGroup(page, 'Business')
    const labels = await page.locator('#nav-group-business .nav-link span').allInnerTexts()
    expect(labels.slice(labels.indexOf('Billing'), labels.indexOf('Billing') + 2)).toEqual(['Billing', 'Expenses'])
  }
  await page.goto('/expenses')
  await expect(page.getByRole('heading', { name: 'Expenses', exact: true })).toBeVisible()

  // Yesterday: three rows from Page 1 (customer picked in the form).
  await page.getByRole('button', { name: /Add expenses/ }).first().click()
  const form = page.getByTestId('expense-form')
  await form.locator('#f-customerId').fill(name)
  await page.getByRole('option', { name: new RegExp(name) }).click()
  await expect(form.locator('#ex-event')).toContainText('Reception')
  await form.locator('#ex-event').selectOption({ index: 1 }) // the customer's event (0 = General)
  await form.locator('#f-date').fill(iso(-1))
  await fillRow(page, 0, 'Photographer salary', '5000')
  await page.getByRole('button', { name: 'Add another expense' }).click()
  await fillRow(page, 1, 'Travel', '3200', 'Cab to venue')
  await page.getByRole('button', { name: 'Add another expense' }).click()
  await fillRow(page, 2, 'Food', '3000')
  await expect(page.getByTestId('form-total')).toHaveText('₹11,200')
  await page.getByRole('button', { name: 'Save 3 expenses' }).click()
  await expect(page.getByText(/3 expenses saved · ₹11,200/)).toBeVisible()

  // Page 1: latest event, status, total; View opens the customer.
  const row = page.getByTestId('expense-customers').getByRole('row', { name: new RegExp(name) })
  await expect(row).toContainText('Reception')
  await expect(row).toContainText('Paid')
  await expect(row).toContainText('₹11,200')
  await row.getByRole('link', { name: `View expenses for ${name}` }).click()
  await expect(page).toHaveURL(/\/expenses\/customer\/[0-9a-f-]{36}$/)
  await expect(page.getByTestId('expense-grand-total')).toHaveText('₹11,200')

  // Today: ₹24,800, pending, with a category added from the dropdown → Total ₹36,000.
  await page.getByRole('button', { name: /Add expenses/ }).click()
  await page.locator('#ex-cat-0').selectOption({ label: '+ Add new category…' })
  await page.getByLabel('New category name').fill(`Drone ${tag}`)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.locator('#ex-cat-0')).toHaveValue(/[0-9a-f-]{36}/)
  await expect(page.locator('#ex-cat-0 option:checked')).toHaveText(`Drone ${tag}`)
  await page.locator('#ex-amt-0').fill('16000')
  await page.getByRole('button', { name: 'Add another expense' }).click()
  await fillRow(page, 1, 'Album printing', '8800')
  await page.getByText('Pending', { exact: true }).click()
  await page.getByRole('button', { name: 'Save 2 expenses' }).click()
  await expect(page.getByTestId('expense-grand-total')).toHaveText('₹36,000')
  const rows = page.getByTestId('expense-entries').locator('tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(1)).toContainText('₹24,800') // newest at the bottom

  // The popup lists the items in the order added, with the total.
  await rows.nth(0).getByRole('button', { name: /^Expenses on/ }).click()
  const items = page.getByTestId('expense-items')
  await expect(items.locator('tbody tr td:nth-child(2)')).toHaveText(['Photographer salary', 'Travel', 'Food'])
  await expect(items).toContainText('Cab to venue')
  await expect(page.getByTestId('items-total')).toHaveText('₹11,200')
  await page.getByRole('dialog').getByRole('button', { name: 'Edit' }).click()

  // Edit: Food 3,000 → 4,000; the Total row follows.
  await expect(page.locator('#ex-amt-2')).toHaveValue('3000')
  await expect(page.locator('#ex-event option:checked')).toContainText('Reception') // the saved event, not General
  await page.locator('#ex-amt-2').fill('4000')
  await page.getByRole('button', { name: 'Save 3 expenses' }).click()
  await expect(page.getByTestId('expense-grand-total')).toHaveText('₹37,000')

  // Delete today's entry: confirm, gone, Total back to ₹12,200.
  await rows.nth(1).getByRole('button', { name: /^Delete expense entry/ }).click()
  await expect(page.getByText(/Delete this expense entry \(₹24,800\)\? This can't be undone\./)).toBeVisible()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(rows).toHaveCount(1)
  await expect(page.getByTestId('expense-grand-total')).toHaveText('₹12,200')

  // Page 1 matches Page 2.
  await page.getByRole('link', { name: 'Back to all expenses' }).click()
  await expect(page.getByTestId('expense-customers').getByRole('row', { name: new RegExp(name) })).toContainText('₹12,200')
})

test('Add category: a duplicate is refused with a clear message', async ({ page }) => {
  await login(page)
  await page.goto('/expenses')
  await page.getByRole('button', { name: /Add category/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Add category' })
  await dialog.getByLabel(/^Category name/).fill('travel')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByText('A category with this name already exists')).toBeVisible()
})
