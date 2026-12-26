import { expect, test } from '@playwright/test'
import { login, openNavGroup } from './helpers'

// A tab opened before a deploy asks for a page file the new version no longer has; the live site answers a
// removed file with an HTML page. That used to show "Something went wrong" whenever the user changed pages.
// Now the app reloads itself once to get the newest version, and the page opens.

test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const GONE = { status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><html><head><title>Wedmanage</title></head><body><div id="root"></div></body></html>' }

test('a page whose file was replaced by a deploy reloads once and opens, not "Something went wrong"', async ({ page }) => {
  await login(page)
  let asked = 0
  // The first request for the Expenses page's code gets what the live site gives for a removed file.
  await page.route(/\/(src\/pages\/Expenses\.tsx|assets\/Expenses-[\w-]+\.js)/, (route) => (asked++ === 0 ? route.fulfill(GONE) : route.continue()))
  await openNavGroup(page, 'Business')
  await page.locator('aside.sidebar').getByRole('link', { name: 'Expenses' }).click()
  await expect(page.getByRole('heading', { name: 'Expenses', level: 1 })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Something went wrong')).toHaveCount(0)
  expect(asked).toBeGreaterThan(1) // it asked again after the reload
})

test('if the new version still can’t load (a real outage), it reloads once, then says so instead of looping', async ({ page }) => {
  await login(page)
  let asked = 0
  await page.route(/\/(src\/pages\/Expenses\.tsx|assets\/Expenses-[\w-]+\.js)/, (route) => {
    asked++
    return route.fulfill(GONE)
  })
  await openNavGroup(page, 'Business')
  await page.locator('aside.sidebar').getByRole('link', { name: 'Expenses' }).click()
  await expect(page.getByText('A new version is available')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible()
  const seen = asked
  await page.waitForTimeout(2500)
  expect(asked).toBe(seen) // no reload loop
  expect(asked).toBeGreaterThanOrEqual(2)
})
