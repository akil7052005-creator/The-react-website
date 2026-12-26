import { expect, test, type Page } from '@playwright/test'
import { login, openNavGroup, uniqueTag } from './helpers'

// The sidebar's Booking & Quotation (Quotation | Booking tabs), Reminders (Customer | Photo Selection | Team tabs) and
// Team members (what Staff reminders was). Each tab is the existing page as it was; the old addresses still open them.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const tag = uniqueTag()
const customer = `Meera ${tag}`
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))
const features = async (page: Page) => ((await (await page.request.get('/api/v1/auth/me')).json()).features ?? {}) as Record<string, boolean>
const sidebar = (page: Page) => page.locator('aside.sidebar')
const tab = (page: Page, name: string) => page.getByRole('tablist').first().getByRole('tab', { name, exact: true })

test('Booking & Quotation: the Quotation and Booking tabs show the existing pages; /quotations still opens it', async ({ page }) => {
  await login(page)
  const f = await features(page)
  const booking = await page.request.post('/api/v1/bookings', { data: { customerName: customer, phone: '98405 11111', eventName: 'Wedding', eventDate: iso(40), orderPrice: 150000, advance: 0 } })
  expect(booking.status()).toBe(201)

  await openNavGroup(page, 'Business')
  await sidebar(page).getByRole('link', { name: 'Booking & Quotation' }).click()
  if (f.quotations) {
    await expect(page).toHaveURL(/\/booking-quotation\/quotation$/)
    await expect(tab(page, 'Quotation')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('heading', { name: 'Quotations', level: 1 })).toBeVisible()
    // The old address, with its tab, opens the same page here.
    await page.goto('/quotations?tab=customer')
    await expect(page).toHaveURL(/\/booking-quotation\/quotation\?tab=customer$/)
    await expect(page.getByRole('heading', { name: 'Quotations', level: 1 })).toBeVisible()
  } else {
    await expect(page).toHaveURL(/\/booking-quotation\/booking$/)
    await expect(tab(page, 'Quotation')).toHaveCount(0)
  }
  await expect(sidebar(page).getByRole('link', { name: 'Booking & Quotation' })).toHaveClass(/active/)

  await tab(page, 'Booking').click()
  await expect(page).toHaveURL(/\/booking-quotation\/booking$/)
  await expect(page.getByRole('heading', { name: 'Bookings', level: 1 })).toBeVisible()
  await page.getByLabel('Search name or phone').fill(customer)
  await expect(page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) })).toContainText('Wedding')
  await expect(page.getByRole('button', { name: 'Add booking' }).first()).toBeVisible()
})

test('Reminders: Customer, Photo Selection and Team tabs show the existing reminders', async ({ page }) => {
  await login(page)
  const f = await features(page)
  await openNavGroup(page, 'Business')
  await sidebar(page).getByRole('link', { name: /Reminders$/ }).click()
  await expect(page).toHaveURL(/\/reminders\/customers$/)
  await expect(tab(page, 'Customer')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { name: 'Customer reminders', level: 1 })).toBeVisible()
  await page.getByLabel('Search name or phone').fill(customer)
  const row = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) })
  await row.getByRole('button', { name: `Reminders for ${customer}` }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Add reminder' })).toBeVisible()
  await page.keyboard.press('Escape')

  // Photo Selection: the projects, each with its Reminder popup.
  await tab(page, 'Photo Selection').click()
  await expect(page).toHaveURL(/\/reminders\/photo-selection$/)
  await expect(page.getByRole('heading', { name: 'Photo Selection reminders', level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Selection reminders', exact: true })).toBeVisible()
  const projects = page.getByTestId('selection-reminders-table').locator('tbody tr')
  await expect(projects.first()).toBeVisible()
  const ready = page.getByTestId('selection-reminders-table').locator('button[aria-label^="Reminder for"]:not([aria-disabled]), button[aria-label^="Selection done"]')
  if (await ready.count()) {
    await ready.first().click()
    await expect(page.getByRole('dialog', { name: /^Reminder · / })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Reminder history' })).toBeVisible()
    await page.keyboard.press('Escape')
  }
  await expect(sidebar(page).getByRole('link', { name: /Reminders$/ })).toHaveClass(/active/)

  // Team (Assign team on): a booking's team messages.
  if (!f.assignTeam) {
    await expect(tab(page, 'Team')).toHaveCount(0)
    return
  }
  const id = (await (await page.request.get('/api/v1/bookings', { params: { search: customer } })).json()).data[0].id
  const saved = await page.request.post(`/api/v1/bookings/${id}/team`, { data: { captain: { name: `Karthik ${tag}`, phone: '98405 22222' }, members: [] } })
  expect(saved.status(), await saved.text()).toBe(201)
  // Assigned behind the page's back (the app reloads its lists when a team is assigned in it).
  await page.reload()
  await tab(page, 'Team').click()
  await expect(page).toHaveURL(/\/reminders\/team$/)
  await expect(page.getByRole('heading', { name: 'Team reminders', level: 1 })).toBeVisible()
  await page.getByLabel('Search name or phone').fill(customer)
  await page.getByTestId('team-reminders-table').getByRole('button', { name: `Team reminders for ${customer}` }).click()
  const messages = page.getByRole('dialog', { name: new RegExp(`Team reminders · ${customer}`) }).getByTestId('team-messages-table')
  await expect(messages).toContainText(`Karthik ${tag}`)
  await expect(messages).toContainText(customer)
})

test('Team members is what Staff reminders was; the old address and its Templates tab still open it', async ({ page }) => {
  await login(page)
  await openNavGroup(page, 'Business')
  await sidebar(page).getByRole('link', { name: 'Team members' }).click()
  await expect(page).toHaveURL(/\/team-members$/)
  await expect(page.getByRole('heading', { name: 'Team members', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'Add staff' }).first().click()
  const form = page.getByTestId('staff-form')
  await form.getByLabel(/Staff name/).fill(`Ravi ${tag}`)
  await form.getByLabel(/Phone/).fill('98405 33333')
  await page.getByRole('dialog').getByRole('button', { name: /Add staff$/ }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.getByLabel('Search name or phone').fill(`Ravi ${tag}`)
  await expect(page.getByTestId('staff-table').getByRole('row', { name: new RegExp(`Ravi ${tag}`) })).toBeVisible()

  await page.goto('/reminders/staff?tab=templates')
  await expect(page).toHaveURL(/\/team-members\?tab=templates$/)
  await expect(page.getByRole('tab', { name: 'Templates' })).toHaveAttribute('aria-selected', 'true')
  await expect(sidebar(page).getByRole('link', { name: 'Team members' })).toHaveClass(/active/)
})

test('old and bare addresses land on the right tab', async ({ page }) => {
  await login(page)
  const f = await features(page)
  await page.goto('/reminders')
  await expect(page).toHaveURL(/\/reminders\/customers$/)
  await page.goto('/booking-quotation')
  await expect(page).toHaveURL(f.quotations ? /\/booking-quotation\/quotation$/ : /\/booking-quotation\/booking$/)
  await page.goto('/quotations')
  await expect(page).toHaveURL(f.quotations ? /\/booking-quotation\/quotation$/ : /\/booking-quotation\/booking$/)
  await page.goto('/settings/reminders')
  const templates = page.getByRole('link', { name: 'Team member templates' })
  if (await templates.count()) await expect(templates).toHaveAttribute('href', '/team-members?tab=templates')
})
