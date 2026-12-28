import { expect, test, type Page } from '@playwright/test'
import { login, openNavGroup } from './helpers'

// The studio sidebar: Dashboard alone, then Services, Business and Plans & Wallet as collapsible groups holding the
// same links as before, then My Profile, Help Center, Support Tickets and Settings as plain links of their own (the old
// Account group). One group is open at a time, and the group with the page you are on opens by itself.

const GROUPS = ['Services', 'Business', 'Plans & Wallet'] as const
const ACCOUNT_LINKS = ['My Profile', 'Help Center', 'Support Tickets', 'Settings']
const sidebar = (page: Page) => page.locator('aside.sidebar')
const toggle = (page: Page, name: string) => sidebar(page).getByRole('button', { name, exact: true })
const expanded = async (page: Page) => {
  const open: string[] = []
  for (const g of GROUPS) if ((await toggle(page, g).getAttribute('aria-expanded')) === 'true') open.push(g)
  return open
}
async function menu(page: Page) {
  if ((page.viewportSize()?.width ?? 1366) <= 1024 && (await page.locator('.app.nav-open').count()) === 0) await page.getByRole('button', { name: 'Open menu' }).click()
}

test('Dashboard is a plain link; the three groups start closed on the dashboard and open one at a time; the account links are always there', async ({ page }) => {
  await login(page)
  await menu(page)
  await expect(sidebar(page).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/')
  await expect(sidebar(page).getByRole('button', { name: 'Dashboard' })).toHaveCount(0)
  expect(await expanded(page)).toEqual([])
  await expect(sidebar(page).getByRole('link', { name: 'Billing' })).toHaveCount(0) // hidden while Business is closed

  // The account links are plain links after the groups, there with every group closed (no Account group any more).
  await expect(sidebar(page).getByRole('button', { name: 'Account', exact: true })).toHaveCount(0)
  for (const name of ACCOUNT_LINKS) await expect(sidebar(page).getByRole('link', { name })).toBeVisible()
  expect(await sidebar(page).locator('nav.nav > .nav-section a.nav-main > span:first-of-type').allInnerTexts()).toEqual(['Dashboard', ...ACCOUNT_LINKS])

  // Business opens and shows its links; Plans & Wallet then takes its place.
  await toggle(page, 'Business').click()
  expect(await expanded(page)).toEqual(['Business'])
  for (const name of ['Booking & Quotation', 'Billing', 'Expenses', 'Reminders', 'Team members', 'Reports', 'My Website']) await expect(sidebar(page).locator('#nav-group-business').getByRole('link', { name })).toBeVisible()
  await toggle(page, 'Plans & Wallet').click()
  expect(await expanded(page)).toEqual(['Plans & Wallet'])
  await expect(sidebar(page).getByRole('link', { name: 'Billing' })).toHaveCount(0)
  for (const name of ACCOUNT_LINKS) await expect(sidebar(page).getByRole('link', { name })).toBeVisible()
  // Logout is at the bottom of the sidebar, outside the groups: there with a group open and with every group closed.
  const logout = sidebar(page).locator('.sidebar-foot').getByRole('link', { name: 'Logout' })
  await expect(logout).toBeVisible()
  // A second click closes it.
  await toggle(page, 'Plans & Wallet').click()
  expect(await expanded(page)).toEqual([])
  await expect(sidebar(page).getByRole('link', { name: 'All Subscriptions' })).toHaveCount(0)
  await expect(logout).toBeVisible()
  // ...and it sits below the groups and below the account links.
  const [a, s, b] = await Promise.all([toggle(page, 'Plans & Wallet').boundingBox(), sidebar(page).getByRole('link', { name: 'Settings' }).boundingBox(), logout.boundingBox()])
  expect(s!.y).toBeGreaterThan(a!.y + a!.height)
  expect(b!.y).toBeGreaterThan(s!.y + s!.height)
})

test('main items are bigger and bolder than the indented, lighter links under them', async ({ page }) => {
  await login(page)
  await menu(page)
  await toggle(page, 'Business').click()
  const style = (loc: ReturnType<Page['locator']>) =>
    loc.evaluate((el) => {
      const s = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      return { size: parseFloat(s.fontSize), weight: Number(s.fontWeight), alpha: Number((s.color.match(/[\d.]+/g) ?? [])[3] ?? 1), x: r.x + parseFloat(s.paddingLeft) }
    })
  const main = await style(toggle(page, 'Business'))
  const dashboard = await style(sidebar(page).getByRole('link', { name: 'Dashboard' }))
  const sub = await style(sidebar(page).getByRole('link', { name: 'Billing' }))
  expect(main.size).toBeGreaterThan(sub.size)
  expect(main.weight).toBeGreaterThan(sub.weight)
  expect(main.alpha).toBeGreaterThan(sub.alpha) // lighter, secondary text
  expect(sub.x).toBeGreaterThan(main.x + 10) // indented
  expect(dashboard.size).toBe(main.size) // Dashboard is a main item too
})

test('the group with the page you are on opens by itself, on load and when you move to another group', async ({ page }) => {
  await login(page)
  await page.goto('/billing')
  await menu(page)
  expect(await expanded(page)).toEqual(['Business'])
  await expect(sidebar(page).getByRole('link', { name: 'Billing' })).toHaveClass(/active/)
  // Another group's page, reached from the sidebar: that group opens, Business closes.
  await openNavGroup(page, 'Plans & Wallet')
  await sidebar(page).getByRole('link', { name: 'My Subscription' }).click()
  await expect(page).toHaveURL(/\/my-subscription$/)
  await menu(page)
  expect(await expanded(page)).toEqual(['Plans & Wallet'])
  // An account link is no group: it opens its page, is highlighted, and the open group stays as it was.
  await sidebar(page).getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL(/\/settings\//)
  await menu(page)
  expect(await expanded(page)).toEqual(['Plans & Wallet'])
  await expect(sidebar(page).getByRole('link', { name: 'Settings' })).toHaveClass(/active/)
  // A page reached any other way (the address bar) opens its group.
  await page.goto('/billing')
  await menu(page)
  expect(await expanded(page)).toEqual(['Business'])
  await page.goto('/my-subscription')
  await menu(page)
  expect(await expanded(page)).toEqual(['Plans & Wallet'])
  await expect(sidebar(page).getByRole('link', { name: 'My Subscription' })).toHaveClass(/active/)
})

test('every link in every group and every account link still opens its page; Logout at the bottom opens the sign-out page', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await login(page)
  const links: Record<(typeof GROUPS)[number], { name: string; url: RegExp }[]> = {
    Services: [{ name: 'Photo Selection', url: /\/photo-selection$/ }],
    Business: [
      { name: 'Booking & Quotation', url: /\/booking-quotation\// },
      { name: 'Billing', url: /\/billing$/ },
      { name: 'Expenses', url: /\/expenses$/ },
      { name: 'Reminders', url: /\/reminders\// },
      { name: 'Team members', url: /\/team-members$/ },
      { name: 'Reports', url: /\/reports/ },
      { name: 'My Website', url: /\/my-website$/ },
    ],
    'Plans & Wallet': [
      { name: 'All Subscriptions', url: /\/subscriptions$/ },
      { name: 'My Subscription', url: /\/my-subscription$/ },
      { name: 'VIP', url: /\/all-access$/ },
      { name: 'WhatsApp Credit', url: /\/whatsapp-credit$/ },
    ],
  }
  const accountLinks = [
    { name: 'My Profile', url: /\/profile$/ },
    { name: 'Help Center', url: /\/help$/ },
    { name: 'Support Tickets', url: /\/support$/ },
    { name: 'Settings', url: /\/settings\// },
  ]
  const ids = { Services: 'services', Business: 'business', 'Plans & Wallet': 'plans-wallet' }
  for (const g of GROUPS) {
    for (const l of links[g]) {
      await openNavGroup(page, g)
      await sidebar(page).locator(`#nav-group-${ids[g]}`).getByRole('link', { name: l.name }).click()
      await expect(page, l.name).toHaveURL(l.url)
      await expect(page.getByRole('heading', { level: 1 }).first(), l.name).toBeVisible()
      await expect(page.getByText(/Something went wrong|Page not found/), l.name).toHaveCount(0)
    }
  }
  // The four account links are plain links: one click each, no group to open first.
  for (const l of accountLinks) {
    await menu(page)
    await sidebar(page).getByRole('link', { name: l.name }).click()
    await expect(page, l.name).toHaveURL(l.url)
    await expect(page.getByRole('heading', { level: 1 }).first(), l.name).toBeVisible()
    await expect(page.getByText(/Something went wrong|Page not found/), l.name).toHaveCount(0)
  }
  // Dashboard from anywhere.
  await menu(page)
  await sidebar(page).getByRole('link', { name: 'Dashboard' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('stat-cards')).toBeVisible()
  // Logout, at the bottom of the sidebar, opens the sign-out page.
  await menu(page)
  await sidebar(page).locator('.sidebar-foot').getByRole('link', { name: 'Logout' }).click()
  await expect(page).toHaveURL(/\/logout$/)
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  expect(errors).toEqual([])
})
