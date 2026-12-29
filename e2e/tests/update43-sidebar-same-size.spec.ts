import { expect, test } from '@playwright/test'
import { login } from './helpers'

// The studio sidebar's main rows (Dashboard, the group rows, My Profile, Help Center, Support Tickets, Settings and Logout) are
// one size, one weight and one colour, start their icon and text at the same place, and sit the same distance apart: a closed
// group takes exactly one row, so the rows after it are not pushed down.

test('every main sidebar row has the same size, weight, colour, alignment and spacing', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1366) <= 1024, 'the phone menu is a drawer, not a fixed sidebar')
  await login(page)
  await page.goto('/')
  await expect(page.locator('aside.sidebar')).toBeVisible()
  // The page's own tooltip card or hover state must not matter: the pointer is moved well away.
  await page.mouse.move(900, 400)

  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('aside.sidebar .nav-link.nav-main')].map((el) => {
      const text = el.querySelector('span') as HTMLElement
      const icon = el.querySelector('i') as HTMLElement
      const r = el.getBoundingClientRect()
      const s = getComputedStyle(text)
      return {
        label: text.textContent,
        size: s.fontSize,
        weight: s.fontWeight,
        family: s.fontFamily,
        height: Math.round(r.height * 10) / 10,
        left: Math.round(r.left * 10) / 10,
        width: Math.round(r.width * 10) / 10,
        iconLeft: Math.round(icon.getBoundingClientRect().left * 10) / 10,
        textLeft: Math.round(text.getBoundingClientRect().left * 10) / 10,
        top: r.top,
        active: el.classList.contains('active'),
        color: s.color,
      }
    }),
  )
  // Dashboard, three groups, four account links, Logout.
  expect(rows.map((r) => r.label)).toEqual(['Dashboard', 'Services', 'Business', 'Plans & Wallet', 'My Profile', 'Help Center', 'Support Tickets', 'Settings', 'Logout'])
  const first = rows[0]!
  for (const r of rows) {
    expect(r.size, `${r.label}: font size`).toBe(first.size)
    expect(r.weight, `${r.label}: font weight`).toBe(first.weight)
    expect(r.family, `${r.label}: font`).toBe(first.family)
    expect(r.height, `${r.label}: row height`).toBe(first.height)
    expect(r.left, `${r.label}: row left`).toBe(first.left)
    expect(r.width, `${r.label}: row width`).toBe(first.width)
    expect(r.iconLeft, `${r.label}: icon position`).toBe(first.iconLeft)
    expect(r.textLeft, `${r.label}: text position`).toBe(first.textLeft)
    // The row you are on is shown in white; every other row is the same colour.
    if (!r.active) expect(r.color, `${r.label}: colour`).toBe(rows.find((x) => !x.active)!.color)
  }
  // The rows between Dashboard and Settings are the same distance apart (a closed group is one row tall).
  const gaps = rows.slice(1, 8).map((r, i) => r.top - rows[i]!.top)
  for (const g of gaps) expect(Math.abs(g - gaps[0]!), `row spacing ${gaps.join(', ')}`).toBeLessThanOrEqual(1)
})
