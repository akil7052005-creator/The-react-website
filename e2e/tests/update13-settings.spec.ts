import { expect, test, type Page } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// Sidebar order (desktop and the phone menu), the collapsible Reminders group, and the Settings page,
// whose sections edit the same settings as their original place.

test.describe.configure({ mode: 'serial' })

const phone = (page: Page) => (page.viewportSize()?.width ?? 1366) <= 1024
async function openMenu(page: Page) {
  if (phone(page)) await page.getByRole('button', { name: 'Open menu' }).click()
}

test('sidebar order, Reminders collapsed by default, Settings below Support Tickets', async ({ page }) => {
  await login(page)
  await openMenu(page)
  const sidebar = page.locator('aside.sidebar')
  await expect(sidebar.getByRole('button', { name: 'Bookings & Reminders' })).toBeVisible()
  expect(await sidebar.locator('.nav-label').allInnerTexts()).toEqual(['SERVICES', 'BUSINESS', 'PLANS & WALLET', 'ACCOUNT'].map((s) => expect.stringMatching(new RegExp(`^${s}$`, 'i'))))
  const items = (label: string) => sidebar.locator('.nav-section').filter({ has: page.locator('.nav-label', { hasText: new RegExp(`^${label}$`, 'i') }) }).locator('.nav-link:visible > span:first-of-type')
  expect(await items('Services').allInnerTexts()).toEqual(['Dashboard', 'Photo Selection'])
  expect((await items('Business').allInnerTexts()).filter((l) => l !== 'Quotations')).toEqual(['Billing', 'Expenses', 'Bookings & Reminders', 'My Website', 'Gallery Banner'])
  expect(await items('Plans & Wallet').allInnerTexts()).toEqual(['All Subscriptions', 'My Subscription', 'VIP', 'Refer & Earn', 'WhatsApp Credit'])
  expect(await items('Account').allInnerTexts()).toEqual(['My Profile', 'Help Center', 'Support Tickets', 'Settings'])
  await expect(sidebar.locator('.nav-badge', { hasText: 'New' })).toBeVisible()

  // Only "Bookings & Reminders" until clicked; clicking toggles without navigating.
  const toggle = sidebar.getByRole('button', { name: 'Bookings & Reminders' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(sidebar.getByRole('link', { name: 'Customer reminders' })).toBeHidden()
  const url = page.url()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(sidebar.getByRole('link', { name: 'Customer reminders' })).toBeVisible()
  expect(page.url()).toBe(url)
  await toggle.click()
  await expect(sidebar.getByRole('link', { name: 'Customer reminders' })).toBeHidden()

  // Settings opens /settings.
  await sidebar.getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL(/\/settings\/studio$/)
  await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible()
})

test('a Reminders page opens the group with its sub-item highlighted; Settings is highlighted on /settings/*', async ({ page }) => {
  await login(page)
  await page.goto('/reminders/staff')
  await openMenu(page)
  const sidebar = page.locator('aside.sidebar')
  await expect(sidebar.getByRole('button', { name: 'Bookings & Reminders' })).toHaveAttribute('aria-expanded', 'true')
  await expect(sidebar.getByRole('link', { name: 'Staff reminders' })).toHaveClass(/active/)
  await page.goto('/settings/security')
  await openMenu(page)
  await expect(page.locator('aside.sidebar').getByRole('link', { name: 'Settings' })).toHaveClass(/active/)
})

test('Settings edits the same Photo Selection defaults as the Photo Selection page', async ({ page }) => {
  await login(page)
  await page.goto('/settings/photo-selection')
  const card = page.locator('.sw-defaults')
  const summary = card.getByTestId('defaults-summary')
  await expect(summary).not.toHaveText('Loading…')
  const before = await summary.innerText()
  const wasOn = before.startsWith('Watermark on')
  await card.getByRole('button', { name: 'Edit' }).click()
  await card.getByText('Watermark previews').click()
  await card.getByRole('button', { name: 'Save defaults' }).click()
  await expect(summary).toContainText(wasOn ? 'No watermark' : 'Watermark on')

  await page.goto('/photo-selection')
  await expect(page.getByTestId('defaults-summary')).toContainText(wasOn ? 'No watermark' : 'Watermark on')

  // And back from the Photo Selection page: Settings shows it.
  const ps = page.locator('.sw-defaults')
  await ps.getByRole('button', { name: 'Edit' }).click()
  await ps.getByText('Watermark previews').click()
  await ps.getByRole('button', { name: 'Save defaults' }).click()
  await expect(ps.getByTestId('defaults-summary')).toHaveText(before)
  await page.goto('/settings/photo-selection')
  await expect(page.getByTestId('defaults-summary')).toHaveText(before)
})

test('Settings: reminder send time, expense category and notifications save', async ({ page }) => {
  await login(page)
  const tag = uniqueTag()
  await page.goto('/settings/reminders')
  const hour = page.getByLabel('Hour')
  await expect(hour).toBeVisible()
  const next = (await hour.inputValue()) === '10' ? { h: '11', m: '15', label: '11:15 AM' } : { h: '10', m: '30', label: '10:30 AM' }
  await hour.selectOption(next.h)
  await page.getByLabel('Minute').selectOption(next.m)
  await page.getByRole('group', { name: 'Time' }).getByRole('button', { name: 'AM', exact: true }).click()
  await page.getByRole('button', { name: /Save/ }).first().click()
  await expect(page.getByText(`New reminders will default to ${next.label}`)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Buy credit' })).toHaveAttribute('href', '/whatsapp-credit')

  await page.getByRole('link', { name: 'Expenses' }).filter({ has: page.locator('.bi-wallet2') }).last().click()
  await page.getByLabel('Category name').fill(`Drone ${tag}`)
  await page.getByRole('button', { name: /Add category/ }).click()
  await expect(page.getByTestId('st-categories')).toContainText(`Drone ${tag}`)
  await page.getByLabel('Category name').fill('travel')
  await page.getByRole('button', { name: /Add category/ }).click()
  await expect(page.getByText('A category with this name already exists')).toBeVisible()

  await page.goto('/settings/notifications')
  const events = page.locator('.st-toggle', { hasText: 'Events' }).getByRole('checkbox')
  await expect(events).toBeChecked()
  await page.locator('.st-toggle', { hasText: 'Events' }).locator('.toggle').click()
  await page.getByRole('button', { name: /Save/ }).click()
  await expect(page.getByText('Notification settings saved')).toBeVisible()
  await page.reload()
  await expect(page.locator('.st-toggle', { hasText: 'Events' }).getByRole('checkbox')).not.toBeChecked()
  await page.locator('.st-toggle', { hasText: 'Events' }).locator('.toggle').click()
  await page.getByRole('button', { name: /Save/ }).click()
  await expect(page.getByText('Notification settings saved')).toBeVisible()
})
