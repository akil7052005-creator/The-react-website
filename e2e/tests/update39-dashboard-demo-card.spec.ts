import { expect, test } from '@playwright/test'
import { login } from './helpers'

// The studio dashboard's stats row: "Total Events" and "Photo Selection" as before, plus a "Watch demo" tile that opens
// the same demo popup as the home page's Watch demo button (the same YouTube video, the same guide list).

test('dashboard: Watch demo sits in the stats row beside Total Events and Photo Selection, which are unchanged; it plays the home page demo', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  // (The 401 is the sign-in page asking "who am I?" before the login.)
  page.on('console', (m) => m.type() === 'error' && !/status of 401/.test(m.text()) && errors.push(m.text()))
  // No network to YouTube in tests: a stand-in page.
  await page.route('https://www.youtube-nocookie.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>player</p>' }))
  await login(page)
  const dash = page.waitForResponse((r) => r.url().endsWith('/api/v1/dashboard') && r.ok())
  await page.goto('/')
  const body = await (await dash).json()
  const d = body.data ?? body

  const stats = page.getByTestId('stat-cards')
  const total = stats.getByRole('link', { name: /^Total Events/ })
  const selection = stats.getByRole('link', { name: /^Photo Selection/ })
  const demo = stats.getByRole('button', { name: /Watch demo/ })
  await expect(total).toBeVisible()
  await expect(selection).toBeVisible()
  await expect(demo).toBeVisible()
  await expect(demo).toContainText('Watch demo')
  await expect(demo).toContainText('2 min · how it works')

  // The two number cards are exactly as before: same links, same numbers from the same data.
  await expect(total).toHaveAttribute('href', '/photo-selection')
  await expect(selection).toHaveAttribute('href', '/photo-selection')
  await expect(total).toContainText('Total Events')
  await expect(total).toContainText(String(d.stats.totalEvents.value))
  await expect(selection).toContainText('Photo Selection')
  await expect(selection).toContainText(String(d.stats.photoSelections.value))
  await expect(stats.locator('.db-stat')).toHaveCount(3)

  // Same row and same height on a wide screen; stacked (one column) on a phone.
  await page.evaluate(() => document.fonts.ready)
  const [a, b, c] = await page.evaluate(() =>
    ['a.db-stat.red', 'a.db-stat.royal', '.db-demo'].map((s) => document.querySelector(s)!.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number }),
  )
  if (page.viewportSize()!.width >= 900) {
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(b.y - c.y)).toBeLessThanOrEqual(1) // the demo tile is in the same row
    expect(c.x).toBeGreaterThan(b.x + b.width - 1) // after Photo Selection
    expect(Math.abs(c.height - b.height)).toBeLessThanOrEqual(1)
  } else {
    expect(c.y).toBeGreaterThan(b.y + b.height - 1)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)

  // No player until it is opened; opening it does not leave the dashboard.
  await expect(page.locator('iframe[title="Wedmanage demo"]')).toHaveCount(0)
  await demo.click()
  await expect(page).toHaveURL(/\/$/)
  const popup = page.getByRole('dialog', { name: 'Wedmanage demo' })
  const frame = popup.locator('iframe[title="Wedmanage demo"]')
  // The same video as the home page's Watch demo button.
  await expect(frame).toHaveAttribute('src', 'https://www.youtube-nocookie.com/embed/TD5uY9BHh8U?autoplay=1&rel=0&modestbranding=1&playsinline=1')
  await expect(popup.getByRole('button', { name: /Product demo/ })).toHaveAttribute('aria-pressed', 'true')
  const box = await frame.boundingBox()
  expect(Math.abs(box!.width / box!.height - 16 / 9)).toBeLessThan(0.02)

  // The guide video in the list plays from the site's own file, then the demo comes back.
  await popup.getByRole('button', { name: /Quotation to Team guide/ }).click()
  await expect(popup.locator('video')).toHaveAttribute('src', '/videos/quotation-to-team-guide.mp4')
  await expect(frame).toHaveCount(0)
  await popup.getByRole('button', { name: /Product demo/ }).click()
  await expect(frame).toBeVisible()

  // Esc closes it and stops the player; focus goes back to the tile. Then ✕ closes it too.
  await page.keyboard.press('Escape')
  await expect(popup).toHaveCount(0)
  await expect(page.locator('iframe[title="Wedmanage demo"]')).toHaveCount(0)
  await expect(demo).toBeFocused()
  await demo.click()
  await popup.getByRole('button', { name: 'Close video' }).click()
  await expect(popup).toHaveCount(0)

  // Total Events still opens the Photo Selection list.
  await total.click()
  await expect(page).toHaveURL(/\/photo-selection/)
  expect(errors).toEqual([])
})
