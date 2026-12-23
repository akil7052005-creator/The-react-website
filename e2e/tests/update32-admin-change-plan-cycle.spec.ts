import { expect, test } from '@playwright/test'
import { login } from './helpers'

// Admin → Subscriptions → Change plan (no payment): moving a paid plan to a yearly cycle starts a full year from today, and
// the dialog says so before anything is saved. The same cycle keeps the deadline. Nothing is saved here.

const ADMIN = { email: 'admin@weddyzone.app', password: 'Admin@2026' }
const istDate = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })

test('Change plan: a yearly cycle shows a full year from today; the same cycle keeps the deadline', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'Desktop run only')
  await login(page, ADMIN.email, ADMIN.password)
  await page.goto('/admin/subscriptions?search=Candid')
  const row = page.getByRole('row', { name: /Candid Clicks/ })
  await expect(row).toContainText('Pro · Monthly')
  const deadline = (await row.getByRole('cell').nth(5).innerText()).trim()
  await row.getByRole('button', { name: /^Actions for / }).click()
  await page.getByRole('menuitem', { name: /Change plan/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Change plan' })
  await expect(dialog).toBeVisible()

  // Same cycle: nothing moves.
  await expect(dialog).toContainText(`the deadline (${deadline}) stays the same`)

  // Yearly: a full year from today, shown before saving.
  await dialog.getByLabel('Billing cycle').selectOption('YEARLY')
  const nextYear = new Date()
  nextYear.setFullYear(nextYear.getFullYear() + 1)
  await expect(dialog).toContainText(`starts today and ends on ${istDate(nextYear)}`)

  // Back to monthly: the deadline stays again.
  await dialog.getByLabel('Billing cycle').selectOption('MONTHLY')
  await expect(dialog).toContainText(`the deadline (${deadline}) stays the same`)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
})
