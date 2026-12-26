import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { login, openNavGroup, uniqueTag } from './helpers'

// Reports: sidebar item below Team members, the same figures as Billing and Expenses, one booking opened,
// Excel and PDF downloads. The page only reads.

const tag = uniqueTag()
const customer = `Rani ${tag}`
const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
const phone = (page: Page) => (page.viewportSize()?.width ?? 1366) <= 1024
/** Where to leave the downloads and screenshots for a person to look at. */
const out = (info: { outputPath: (n: string) => string; project: { name: string } }, name: string) =>
  process.env.REPORT_OUT ? `${process.env.REPORT_OUT}/${info.project.name}-${name}` : info.outputPath(name)

/** The value on the stat card with this label. */
const card = (page: Page, label: string | RegExp) =>
  page
    .locator('.stat-card')
    .filter({ has: page.getByText(label, { exact: typeof label === 'string' }) })
    .locator('.stat-value')

async function openReports(page: Page) {
  await openNavGroup(page, 'Business')
  await page.locator('aside.sidebar').getByRole('link', { name: 'Reports' }).click()
  await expect(page).toHaveURL(/\/reports/)
  await expect(page.getByRole('heading', { name: 'Reports', exact: true, level: 1 })).toBeVisible()
}

test('Reports shows the money of the period, opens a booking and downloads both files', async ({ page }, info) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await login(page)

  // A booking with its invoice (₹20,000 received) and one expense.
  const post = async (url: string, data: object) => {
    const res = await page.request.post(`/api/v1${url}`, { data })
    expect(res.ok(), `${url}: ${await res.text()}`).toBe(true)
    return res.json()
  }
  const booking = await post('/bookings', { customerName: customer, phone: `9${String(Date.now()).slice(-9)}`, eventName: 'Wedding', eventDate: today, orderPrice: 100000, advance: 20000 })
  const invoice = await post('/booking-invoices', { bookingId: booking.id, description: 'Photography', issueDate: today, amount: 100000, gstRate: 18, priceIncludesGst: true, received: 20000, placeOfSupply: '33', dueDate: today })
  const categories = await (await page.request.get('/api/v1/expenses/categories')).json()
  await post('/expenses/entries', { customerId: invoice.client.id, eventId: '', date: today, paymentMode: 'UPI', status: 'PAID', items: [{ categoryId: categories[0].id, amount: 5000 }] })

  await openReports(page)
  // Monthly is the first view.
  await expect(page.getByTestId('report-period')).toHaveText(new RegExp(today.slice(0, 4)))
  const row = page.getByTestId('report-jobs').getByRole('row', { name: new RegExp(customer) })
  await expect(row).toContainText('₹20,000')
  await expect(row).toContainText('₹80,000')
  await expect(row).toContainText('₹15,000')
  // The pointer is left where the menu link was: on a phone that is over a card, whose hover note sticks out.
  await page.mouse.move(0, 0)
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await page.screenshot({ path: out(info, 'month.png'), fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no sideways scroll').toBe(true)

  // The booking opened: its invoice as Billing has it.
  await row.getByRole('button', { name: new RegExp(customer) }).click()
  const job = page.getByTestId('report-job')
  await expect(job.getByTestId('report-invoices')).toContainText(invoice.number)
  await expect(job.getByTestId('report-invoices')).toContainText('₹1,00,000')
  await page.screenshot({ path: out(info, 'booking.png') })
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // The tabs: Bookings and events first; each one shows its own section only, with the cards always on top.
  const sections = [
    ['Bookings and events', page.getByTestId('report-jobs')],
    ['Expenses', page.getByTestId('report-categories')],
    ['Profit & margin', page.getByRole('img', { name: 'Revenue, expenses and profit' })],
    ['Revenue', page.getByRole('img', { name: 'Revenue collected' })],
  ] as const
  await expect(page.getByRole('tab', { name: 'Bookings and events' })).toHaveAttribute('aria-selected', 'true')
  for (const [name, section] of sections) {
    await page.getByRole('tab', { name }).click()
    await expect(section).toBeVisible()
    for (const [other, hidden] of sections) if (other !== name) await expect(hidden).toBeHidden()
    await expect(page.getByTestId('report-kpis')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${name}: no sideways scroll`).toBe(true)
    await page.screenshot({ path: out(info, `tab-${name.split(' ')[0].toLowerCase()}.png`), fullPage: true })
  }

  // Yearly: twelve months. The open tab is kept.
  await page.getByRole('tab', { name: 'Yearly' }).click()
  await expect(page.getByTestId('report-period')).toHaveText(today.slice(0, 4))
  await expect(page.getByRole('tab', { name: 'Revenue', exact: true })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: 'Profit & margin' }).click()
  await page.getByRole('button', { name: 'Show numbers' }).click()
  await expect(page.getByTestId('report-numbers').locator('tbody tr')).toHaveCount(12)
  await page.getByRole('img', { name: 'Revenue, expenses and profit' }).hover()
  await expect(page.locator('.rp-tip')).toContainText('Margin')
  await page.screenshot({ path: out(info, 'year.png'), fullPage: true })

  // Both downloads.
  for (const [button, magic] of [
    ['Excel', 'PK'],
    ['PDF', '%PDF'],
  ]) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()])
    const path = out(info, file.suggestedFilename())
    await file.saveAs(path)
    expect(readFileSync(path).subarray(0, magic.length).toString()).toBe(magic)
  }

  // Custom with no dates is all time: the very figures Billing and Expenses show.
  await page.getByRole('tab', { name: 'Custom' }).click()
  await expect(page.getByTestId('report-period')).toHaveText('All time')
  const values = async (list: [string, string | RegExp][]) => {
    const found: string[] = []
    for (const [path, label] of list) {
      await page.goto(path)
      await expect(card(page, label)).toHaveText(/₹/)
      found.push(await card(page, label).innerText())
    }
    return found
  }
  const reports = await values([
    ['/reports?mode=custom', 'Revenue collected'],
    ['/reports?mode=custom', 'Revenue outstanding'],
    ['/reports?mode=custom', 'Expenses (paid + pending)'],
  ])
  const sources = await values([
    ['/billing', 'Collected'],
    ['/billing', 'Outstanding'],
    ['/expenses', 'Total expenses'],
  ])
  expect(reports).toEqual(sources)
  expect(errors).toEqual([])
})

test('every other sidebar link still opens its page', async ({ page }) => {
  test.skip(phone(page), 'the same list in the phone menu')
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await login(page)
  const links = page.locator('aside.sidebar nav a.nav-link')
  await openNavGroup(page, 'Business')
  await expect(links.filter({ hasText: 'Reports' })).toBeVisible()
  // Logout is a sidebar link too (in Account); it would end the session, so it is left out of the walk.
  const targets = (await links.evaluateAll((all) => all.map((a) => a.getAttribute('href')!))).filter((h) => h !== '/logout')
  expect(targets).toContain('/reports')
  for (const href of targets) {
    const link = page.locator(`aside.sidebar nav a.nav-link[href="${href}"]`)
    // Open the group the link sits in (the toggle is its group's first button).
    const toggle = link.locator('xpath=ancestor::div[contains(@class,"nav-group")]').getByRole('button').first()
    if ((await toggle.count()) && (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
    await link.click()
    await expect(page, href).toHaveURL(new RegExp(href === '/' ? '/$' : href))
    await expect(page.getByRole('heading', { level: 1 }).first(), href).toBeVisible()
    await expect(page.getByText(/Something went wrong|Page not found/), href).toHaveCount(0)
  }
  expect(errors).toEqual([])
})
