import { expect, test } from '@playwright/test'
import { login, signupStudio } from './helpers'

// Admin → Subscriptions → Change plan (no payment): the plan's dates follow the plan. Moving a paid plan to a yearly cycle
// starts a full year from today; a plan the admin gave (never paid for) starts again today on any change; one the studio paid
// for keeps its deadline on the same cycle. The dialog says so before anything is saved.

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

test('Change plan: a plan the admin gave starts again today when it changes, even on the same cycle', async ({ page, browser }) => {
  test.skip(test.info().project.name !== 'desktop', 'Desktop run only')
  // A new studio (on the free trial) that the admin moves to Pro monthly, then gives a deadline ten days away.
  const studio = await (await browser.newContext()).newPage()
  const { email } = await signupStudio(studio, `given.${Date.now()}@example.com`)
  await login(page, ADMIN.email, ADMIN.password)
  const list = await (await page.request.get(`/api/v1/admin/subscriptions?search=${encodeURIComponent(email)}`)).json()
  const id = list.data[0].id as string
  const plans = await (await page.request.get('/api/v1/admin/plans')).json()
  const pro = plans.find((p: { code: string }) => p.code === 'PRO')
  expect((await page.request.post(`/api/v1/admin/subscriptions/${id}/change-plan`, { data: { planId: pro.id, billingCycle: 'MONTHLY', note: 'Given Pro' } })).ok()).toBe(true)
  const soon = new Date(Date.now() + 10 * 86_400_000)
  const day = soon.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  expect((await page.request.post(`/api/v1/admin/subscriptions/${id}/deadline`, { data: { date: day, note: 'Ten days' } })).ok()).toBe(true)

  await page.goto(`/admin/subscriptions/${id}`)
  await page.getByRole('button', { name: 'Change plan' }).click()
  const dialog = page.getByRole('dialog', { name: 'Change plan' })
  // Same plan, same cycle: nothing changes, so the deadline stays.
  await expect(dialog).toContainText('stays the same')
  // Another plan on the same monthly cycle: a whole month from today.
  const vip = plans.find((p: { code: string }) => p.code === 'STUDIO')
  await dialog.getByLabel('Plan').selectOption(vip.id)
  const nextMonth = new Date()
  nextMonth.setMonth(nextMonth.getMonth() + 1)
  await expect(dialog).toContainText(`starts today and ends on ${istDate(nextMonth)}`)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
})
