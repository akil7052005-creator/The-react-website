import { expect, test, type Page } from '@playwright/test'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// Reviews (REVIEWS_ENABLED=true on the API; skipped when it is off). A customer rates the studio from
// the photo-selection page; the studio sees it in the bell and on Reviews and shows it on My Website.
// The studio rates Wedmanage from the dashboard; the admin puts it on the home page.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const ADMIN = { email: 'admin@weddyzone.app', password: 'Admin@2026' }
const tag = uniqueTag()
const customer = `Nila ${tag}`
const eventTitle = `${customer} Wedding`
let sel: { id: string; code: string; publicToken: string }

async function reviewsOn(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.reviews === true
}

async function openAsCustomer(page: Page) {
  await page.goto(`/select/${sel.publicToken}`)
  await page.getByLabel('Digit 1').click()
  await page.keyboard.type(sel.code)
  await expect(page.getByRole('heading', { name: `${eventTitle} Photo Selection` })).toBeVisible()
}

test('studio: the "rate Wedmanage" popup on the dashboard', async ({ page }) => {
  await login(page)
  test.skip(!(await reviewsOn(page)), 'REVIEWS_ENABLED is off')
  // Make the customer's project now (one photo).
  sel = await (await page.request.post('/api/v1/selections/details', { data: { customerName: customer, customerPhone: '98450 22334', eventName: eventTitle, quota: 2 } })).json()
  const folder = await (await page.request.post(`/api/v1/selections/${sel.id}/folders`, { data: { name: 'Haldi' } })).json()
  const up = await page.request.post(`/api/v1/selections/${sel.id}/photos`, { multipart: { folderId: folder.id, file: { name: 'H0.png', mimeType: 'image/png', buffer: gradientPng(60, 40, 30, 90) } } })
  expect(up.ok()).toBe(true)
  // A studio is asked once it has shared a selection (or after 7 days), so share it (copy link).
  expect((await page.request.post(`/api/v1/selections/${sel.id}/mark-shared`)).ok()).toBe(true)

  await page.goto('/')
  const pop = page.getByRole('dialog', { name: 'How are you enjoying Wedmanage?' })
  await expect(pop).toBeVisible()
  // Not blocking: the dashboard behind still works.
  await expect(page.getByRole('link', { name: /New Selection/ })).toBeEnabled()
  await expect(pop.getByRole('button', { name: 'Don’t show again' })).toHaveCount(0)
  await pop.getByRole('button', { name: 'Submit' }).click()
  await expect(pop.getByRole('alert')).toHaveText('Please choose 1 to 5 stars')
  await pop.getByRole('button', { name: 'Rate 5 out of 5' }).click()
  await pop.getByLabel('Your feedback').fill('Selection used to take us days. Now one link.')
  await pop.getByLabel('Allow Wedmanage to show my review on its website').check()
  await pop.getByRole('button', { name: 'Submit' }).click()
  await expect(page.getByRole('dialog', { name: 'Thank you!' })).toBeVisible()
  await page.getByRole('dialog', { name: 'Thank you!' }).getByRole('button', { name: 'Close' }).click()
  // Reviewed: never again, even in a new session.
  await page.evaluate(() => sessionStorage.clear())
  await page.reload()
  await page.waitForTimeout(3500)
  await expect(page.getByRole('dialog', { name: 'How are you enjoying Wedmanage?' })).toHaveCount(0)
})

test('customer: the review popup on the selection page; X until the next visit; review once', async ({ page, browser }) => {
  test.skip(!sel, 'REVIEWS_ENABLED is off')
  await openAsCustomer(page)
  const pop = page.getByRole('dialog', { name: /How was your experience with/ })
  await expect(pop).toBeVisible()
  await expect(pop.getByRole('button', { name: /Don.t show again/ })).toHaveCount(0)
  // Picking still works with it open.
  await expect(page.getByRole('link', { name: /^Open Haldi/ })).toBeVisible()
  await pop.getByRole('button', { name: 'Close' }).click()
  await expect(pop).toHaveCount(0)
  // Same visit: not again.
  await page.reload()
  await page.waitForTimeout(3500)
  await expect(page.getByRole('dialog', { name: /How was your experience with/ })).toHaveCount(0)

  // Next visit (a new browser): it is back; the review is sent as plain text.
  const next = await (await browser.newContext()).newPage()
  await openAsCustomer(next)
  const again = next.getByRole('dialog', { name: /How was your experience with/ })
  await expect(again).toBeVisible()
  await again.getByRole('button', { name: 'Rate 5 out of 5' }).click()
  await again.getByLabel('Your review').fill('<b>Amazing</b> photos <script>window.__xss = 1</script>')
  await again.getByRole('button', { name: 'Submit' }).click()
  await expect(next.getByRole('dialog', { name: 'Thank you for your feedback.' })).toBeVisible()

  // Reviewed: never again for this project.
  const third = await (await browser.newContext()).newPage()
  await openAsCustomer(third)
  await third.waitForTimeout(3500)
  await expect(third.getByRole('dialog', { name: /How was your experience with/ })).toHaveCount(0)
})

test('studio: bell, Reviews page, My Website; text stays plain text', async ({ page }) => {
  test.skip(!sel, 'REVIEWS_ENABLED is off')
  await login(page)
  await page.getByRole('button', { name: /^Notifications/ }).click()
  await expect(page.locator('.notif-menu .notif-item', { hasText: `New review from ${customer}` }).first()).toBeVisible()
  await page.keyboard.press('Escape')

  await page.goto('/reviews')
  await expect(page.getByRole('heading', { name: 'Reviews', level: 1 })).toBeVisible()
  const row = page.getByTestId('reviews-table').getByRole('row', { name: new RegExp(customer) })
  await expect(row).toContainText('<b>Amazing</b> photos <script>window.__xss = 1</script>')
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined()
  await expect(page.getByTestId('review-summary')).toContainText('Total reviews')
  // The switch turns on once the server confirms.
  await row.getByRole('checkbox').click({ force: true })
  await expect(page.getByText('Shown on My Website')).toBeVisible()
  await expect(row.getByRole('checkbox')).toBeChecked()

  // Photo Selection: the Projects table no longer carries the Reviewed badge (the rows are there, the badge is not)...
  await page.goto(`/photo-selection?search=${encodeURIComponent(customer)}`)
  await expect(page.locator('.pl-c-status').first()).toBeVisible()
  await expect(page.locator('.pl-c-status .rv-badge')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /Reviewed/ })).toHaveCount(0)
  // ...it is on the event's own page instead.
  await page.goto(`/photo-selection/${sel.id}`)
  await expect(page.getByRole('link', { name: 'Reviewed: 5 out of 5 stars' })).toBeVisible()

  // My Website shows it.
  const site = await (await page.request.get('/api/v1/website')).json()
  await page.goto(new URL(site.publicUrl).pathname)
  const section = page.locator('#reviews')
  await expect(section).toContainText(customer)
  await expect(section).toContainText('<b>Amazing</b>')
})

test('admin: a studio review it allowed is on the home page by itself; App Reviews → Show on Home takes it down and puts it back', async ({ page, browser }) => {
  test.skip(!sel, 'REVIEWS_ENABLED is off')
  await login(page, ADMIN.email, ADMIN.password)
  await page.goto('/admin/app-reviews')
  await expect(page.getByRole('heading', { name: 'App Reviews', level: 1 })).toBeVisible()
  const row = page.getByTestId('app-reviews-table').getByRole('row', { name: /Selection used to take us days/ })
  await expect(row).toContainText('Yes')
  // The studio allowed it, so it is on already: no admin step.
  await expect(row.getByRole('checkbox')).toBeChecked()

  const visitor = await (await browser.newContext()).newPage()
  await visitor.goto('/')
  const home = visitor.getByRole('region', { name: 'What studios say' })
  await expect(home).toBeVisible()
  await expect(home).toContainText('Selection used to take us days. Now one link.')

  // The admin can still take it down, and put it back.
  await row.getByRole('checkbox').click({ force: true })
  await expect(page.getByText('Removed from the home page')).toBeVisible()
  await expect(row.getByRole('checkbox')).not.toBeChecked()
  await visitor.reload()
  await expect(visitor.getByRole('region', { name: 'What studios say' })).toHaveCount(0)
  await row.getByRole('checkbox').click({ force: true })
  await expect(page.getByText('Shown on the home page')).toBeVisible()
  await expect(row.getByRole('checkbox')).toBeChecked()
  await visitor.reload()
  await expect(home).toContainText('Selection used to take us days. Now one link.')

  // The couple's review (the studio shows it on My Website) goes on the home page only when the admin says so.
  await expect(home).not.toContainText(customer)
  const couple = page.getByTestId('couple-reviews-table').getByRole('row', { name: new RegExp(customer) })
  await couple.getByRole('checkbox').click({ force: true })
  await expect(couple.getByRole('checkbox')).toBeChecked()

  await visitor.reload()
  const both = visitor.getByRole('region', { name: 'What studios and couples say' })
  await expect(both).toBeVisible()
  const card = both.locator('figure', { hasText: customer })
  await expect(card).toContainText('Couple')
  await expect(card).toContainText('about ')
  await expect(card).toContainText('<b>Amazing</b> photos')
  await expect(both.locator('figure', { hasText: 'Selection used to take us days' }).locator('.rv-home-tag')).toHaveText('Studio')
  // Directly below the hero and above "How it works".
  expect(await visitor.locator('section.pub-hero + section').getAttribute('aria-labelledby')).toBe('rv-home-title')
  expect(await visitor.locator('section[aria-labelledby="rv-home-title"] + section').getAttribute('aria-labelledby')).toBe('how')
  if (process.env.SHOT_DIR) await both.screenshot({ path: `${process.env.SHOT_DIR}/reviews-section.png` })
})
