import { expect, test } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// Admin → Festival greetings: a greeting appears in every studio's bell (top of the screen).
const ADMIN = { email: 'admin@weddyzone.app', password: 'Admin@2026' }

test.describe.configure({ mode: 'serial' })

test('the admin sends a festival greeting and the studio sees it in the bell', async ({ page, browser }) => {
  const tag = uniqueTag()
  await login(page, ADMIN.email, ADMIN.password)
  await page.goto('/admin/festivals')
  await expect(page.getByRole('heading', { name: 'Festival greetings', level: 1 })).toBeVisible()

  // Schedule one from a suggestion: Christmas fills the title, message, icon and date.
  await page.getByRole('button', { name: 'New greeting' }).first().click()
  const form = page.getByTestId('festival-form')
  await form.getByRole('button', { name: /Christmas/ }).click()
  await expect(form.getByLabel(/^Title/)).toHaveValue('Merry Christmas!')
  await expect(form.locator('#fg-date')).toHaveValue(/-12-25$/)
  await expect(form.getByRole('radio', { name: 'Tree' })).toHaveAttribute('aria-checked', 'true')
  await form.getByRole('group', { name: 'Time' }).getByLabel('Hour').selectOption('9')
  await form.getByRole('group', { name: 'Time' }).getByLabel('Minute').selectOption('0')
  await form.getByRole('group', { name: 'Time' }).getByRole('button', { name: 'AM', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Schedule greeting/ }).click()
  await expect(page.getByText(/“Merry Christmas!” scheduled for 25 Dec \d{4}, 9:00 AM/)).toBeVisible()

  // One sent now, with the live bell preview.
  await page.getByRole('button', { name: 'New greeting' }).first().click()
  await form.getByLabel(/^Title/).fill(`Happy Diwali ${tag}!`)
  await form.getByLabel(/^Message/).fill('Wishing you a bright and prosperous Diwali.')
  await form.getByRole('radio', { name: 'Stars' }).click()
  await expect(page.getByLabel("Preview in the studio's bell")).toContainText(`Happy Diwali ${tag}!`)
  await form.getByText('Send now', { exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Send now/ }).click()
  await expect(page.getByText(new RegExp(`“Happy Diwali ${tag}!” sent to \\d+ studios`))).toBeVisible()
  const table = page.getByTestId('festival-table')
  await expect(table.getByRole('row', { name: new RegExp(`Happy Diwali ${tag}`) })).toContainText('Sent')
  await expect(table.getByRole('row', { name: /Merry Christmas/ }).first()).toContainText('Scheduled')

  // The studio sees it in the bell at the top of the screen.
  const studio = await (await browser.newContext()).newPage()
  await login(studio)
  await studio.getByRole('button', { name: /^Notifications/ }).click()
  const item = studio.locator('.notif-menu .notif-item', { hasText: `Happy Diwali ${tag}!` })
  await expect(item).toBeVisible()
  await expect(item).toContainText('Wishing you a bright and prosperous Diwali.')
  await expect(item.locator('.bi-stars')).toBeVisible()
})
