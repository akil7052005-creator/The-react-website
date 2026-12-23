import { expect, test } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// Photo Selection → Projects table: the Action buttons (Upload & Download, the bell, Manage, Delete)
// stay in one straight line at every computer width. When the window is narrow the buttons get a little
// smaller and, if that is still not enough, the table scrolls inside its card. They never wrap to a second
// row, and the page itself never scrolls sideways.

const tag = uniqueTag()
const customer = `Lakshmi ${tag}`
const eventTitle = `${customer} Wedding Reception`

test('the Action buttons stay on one line at every computer width', async ({ page }, testInfo) => {
  await login(page)
  // A long event name, so the row is as wide as it gets.
  // (`quota` is only read while the form still has a limit field; it is ignored once that is gone.)
  const made = await page.request.post('/api/v1/selections/details', { data: { customerName: customer, customerPhone: '98450 31001', eventName: eventTitle, quota: 100 } })
  expect(made.ok()).toBe(true)

  for (const width of [1101, 1180, 1280, 1366, 1440, 1441, 1600, 1920]) {
    await test.step(`${width}px wide`, async () => {
      await page.setViewportSize({ width, height: 860 })
      await page.goto('/photo-selection')
      const row = page.getByTestId('selections-table').locator('tbody tr', { hasText: customer })
      await expect(row).toBeVisible()

      // Four buttons: Upload & Download, the bell, Manage, Delete.
      const buttons = row.locator('.pl-actions > *')
      await expect(buttons).toHaveCount(4)
      const boxes = await buttons.evaluateAll((els) =>
        els.map((e) => {
          const b = e.getBoundingClientRect()
          return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }
        }),
      )
      // One straight line: the tops line up (to the pixel) and they go left to right without overlapping.
      expect(Math.max(...boxes.map((b) => b.top)) - Math.min(...boxes.map((b) => b.top)), `buttons wrapped at ${width}px`).toBeLessThanOrEqual(1)
      for (let i = 1; i < boxes.length; i++) expect(boxes[i].left).toBeGreaterThanOrEqual(boxes[i - 1].right - 0.5)

      // The page itself never scrolls sideways; a narrow window scrolls the table inside its card instead.
      const [doc, win] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
      expect(doc).toBeLessThanOrEqual(win)
      // Every button can still be reached (scrolled to inside the card when the window is narrow).
      await row.getByRole('button', { name: /^Delete/ }).scrollIntoViewIfNeeded()
      await expect(row.getByRole('button', { name: /^Delete/ })).toBeInViewport()

      if ([1101, 1280, 1440, 1920].includes(width)) await page.screenshot({ path: testInfo.outputPath(`actions-${width}.png`) })
    })
  }
})
