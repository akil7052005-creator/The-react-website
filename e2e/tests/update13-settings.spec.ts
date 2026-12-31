import { expect, test, type Page } from '@playwright/test'
import { login, openNavGroup, uniqueTag } from './helpers'

// Sidebar order (desktop and the phone menu), Reminders and Team members highlighted on their pages, and the Settings page,
// whose sections edit the same settings as their original place.

test.describe.configure({ mode: 'serial' })

const phone = (page: Page) => (page.viewportSize()?.width ?? 1366) <= 1024
async function openMenu(page: Page) {
  if (phone(page)) await page.getByRole('button', { name: 'Open menu' }).click()
}

test('sidebar: Dashboard alone, then Services, Business, Plans & Wallet (one open at a time), then My Profile, Help Center, Support Tickets and Settings as plain links', async ({ page }) => {
  await login(page)
  await openMenu(page)
  const sidebar = page.locator('aside.sidebar')
  // Dashboard is a plain link; the three groups are buttons that open their links.
  await expect(sidebar.getByRole('link', { name: 'Dashboard' })).toBeVisible()
  expect(await sidebar.locator('.nav-group-toggle > span').allInnerTexts()).toEqual(['Services', 'Business', 'Plans & Wallet'])
  const items = async (group: 'Services' | 'Business' | 'Plans & Wallet', id: string) => {
    await openNavGroup(page, group)
    return sidebar.locator(`#nav-group-${id} .nav-link > span:first-of-type`).allInnerTexts()
  }
  // "Face Recognition" sits under Services only while FACE_RECOGNITION_ENABLED is on (it is on for the live site).
  expect((await items('Services', 'services')).filter((t) => t !== 'Face Recognition')).toEqual(['Photo Selection'])
  // "Reviews" sits between Reports and My Website only while REVIEWS_ENABLED is on.
  expect((await items('Business', 'business')).filter((t) => t !== 'Reviews')).toEqual(['Booking & Quotation', 'Billing', 'Expenses', 'Reminders', 'Team members', 'Reports', 'My Website'])
  expect(await items('Plans & Wallet', 'plans-wallet')).toEqual(['All Subscriptions', 'My Subscription', 'VIP', 'Refer & Earn', 'WhatsApp Credit'])
  await expect(sidebar.locator('.nav-badge', { hasText: 'New' })).toBeVisible()
  // Opening Plans & Wallet closed the group before it.
  await expect(sidebar.getByRole('button', { name: 'Business', exact: true })).toHaveAttribute('aria-expanded', 'false')
  // There is no Account group: its four links are plain single links after the groups (Dashboard is the other one).
  await expect(sidebar.getByRole('button', { name: 'Account', exact: true })).toHaveCount(0)
  expect(await sidebar.locator('nav.nav > .nav-section a.nav-main > span:first-of-type').allInnerTexts()).toEqual(['Dashboard', 'My Profile', 'Help Center', 'Support Tickets', 'Settings'])
  await expect(sidebar.locator('.nav-group a', { hasText: /My Profile|Help Center|Support Tickets|Settings/ })).toHaveCount(0)
  // Logout is at the bottom of the sidebar, outside the groups.
  await expect(sidebar.locator('.sidebar-foot').getByRole('link', { name: 'Logout' })).toBeVisible()
  // The old items are gone.
  await expect(sidebar.getByRole('button', { name: 'Bookings & Reminders' })).toHaveCount(0)
  await expect(sidebar.getByRole('link', { name: /^(Quotations|Staff reminders|Customer reminders)$/ })).toHaveCount(0)

  // Settings opens /settings.
  await sidebar.getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL(/\/settings\/studio$/)
  await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible()
})

test('Reminders is highlighted on each of its tabs, Team members on its page; Settings is highlighted on /settings/*', async ({ page }) => {
  await login(page)
  await page.goto('/reminders/photo-selection')
  await openMenu(page)
  const sidebar = page.locator('aside.sidebar')
  await expect(sidebar.getByRole('link', { name: /Reminders$/ })).toHaveClass(/active/)
  await page.goto('/reminders/staff')
  await expect(page).toHaveURL(/\/team-members$/)
  await openMenu(page)
  await expect(page.locator('aside.sidebar').getByRole('link', { name: 'Team members' })).toHaveClass(/active/)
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
