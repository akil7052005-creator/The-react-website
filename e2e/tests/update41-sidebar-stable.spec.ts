import { expect, test, type Page } from '@playwright/test'
import { login, openNavGroup } from './helpers'

// The studio sidebar keeps one size and one set of link widths while the mouse moves over it (the hover cards open beside
// the links) and while pages are picked from its groups; it never grows a sideways scrollbar and never hangs.

const probe = (page: Page) =>
  page.evaluate(() => {
    const s = document.querySelector('aside.sidebar') as HTMLElement
    const r = s.getBoundingClientRect()
    const main = s.querySelector('a.nav-main') as HTMLElement
    return {
      width: r.width,
      height: r.height,
      scrollW: s.scrollWidth,
      clientW: s.clientWidth,
      scrollLeft: s.scrollLeft,
      sideScrollbar: s.offsetHeight - s.clientHeight,
      linkW: Math.round(main.getBoundingClientRect().width * 10) / 10,
      navW: Math.round((s.querySelector('nav.nav') as HTMLElement).getBoundingClientRect().width * 10) / 10,
    }
  })

test('the sidebar keeps its size while the mouse moves over its links and while pages are picked', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1366) <= 1024, 'the phone menu is a drawer, not a fixed sidebar')
  const logs: string[] = []
  page.on('pageerror', (e) => logs.push(e.message))
  await login(page)
  await page.goto('/')
  const sidebar = page.locator('aside.sidebar')
  await expect(sidebar).toBeVisible()
  const base = await probe(page)
  const seen: Record<string, unknown>[] = []
  const check = async (what: string) => {
    const now = await probe(page)
    seen.push({ what, ...now })
    expect(now.width, `${what}: sidebar width`).toBe(base.width)
    expect(now.linkW, `${what}: link width`).toBe(base.linkW)
    expect(now.navW, `${what}: nav width`).toBe(base.navW)
    expect(now.scrollW, `${what}: nothing sticks out sideways`).toBe(now.clientW)
    expect(now.scrollLeft, `${what}: not scrolled sideways`).toBe(0)
    expect(now.sideScrollbar, `${what}: no sideways scrollbar`).toBe(0)
  }

  // Hover every link of every group, one after the other, the way a mouse travels down the menu.
  for (const group of ['Services', 'Business', 'Plans & Wallet']) {
    await openNavGroup(page, group as 'Services')
    await check(`opened ${group}`)
    const links = sidebar.locator('.nav-group.open a.nav-link')
    for (let i = 0; i < (await links.count()); i++) {
      await links.nth(i).hover()
      await page.waitForTimeout(260) // past the hover card's 100 ms delay and its opening animation
      await check(`${group} link ${i + 1} hovered`)
    }
  }
  const card = page.locator('.feature-hover-popover')
  for (const name of ['Dashboard', 'My Profile', 'Help Center', 'Support Tickets', 'Settings']) {
    await sidebar.getByRole('link', { name }).first().hover()
    await expect(card).toHaveCount(1) // opens once the mouse has rested on the link
    await page.waitForTimeout(260)
    await check(`${name} hovered`)
    // The card is on the screen beside the sidebar (not cut off inside it) and fully inside the window.
    const [box, side, view] = await Promise.all([card.boundingBox(), sidebar.boundingBox(), page.viewportSize()])
    expect(box!.x, `${name}: card starts beside the sidebar`).toBeGreaterThanOrEqual(side!.x + side!.width)
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height).toBeLessThanOrEqual(view!.height)
  }
  // A mouse only passing over the links opens nothing.
  await page.mouse.move(700, 400)
  await expect(card).toHaveCount(0)
  for (const name of ['Dashboard', 'My Profile', 'Help Center']) {
    await sidebar.getByRole('link', { name }).first().hover()
    await page.waitForTimeout(120)
  }
  await page.mouse.move(700, 400)
  await expect(card).toHaveCount(0)
  // The upsell card is only there for a studio that is not on VIP (the seeded demo studio is on VIP, so it may be absent).
  const upsell = sidebar.getByRole('link', { name: 'Go All-Access' })
  if ((await upsell.count()) > 0) {
    await upsell.hover()
    await page.waitForTimeout(500)
    await check('upsell hovered')
  }

  // Pick pages from the groups: the size stays the same on every page.
  const picks: [string, string][] = [
    ['Services', 'Photo Selection'],
    ['Business', 'Billing'],
    ['Business', 'Reports'],
    ['Plans & Wallet', 'My Subscription'],
    ['Business', 'Booking & Quotation'],
  ]
  for (const [group, name] of picks) {
    await openNavGroup(page, group as 'Services')
    const link = sidebar.locator('.nav-group.open').getByRole('link', { name })
    await link.click()
    await expect(link).toHaveClass(/active/) // the page has changed (and the sidebar has settled on it)
    await page.waitForLoadState('networkidle')
    await check(`page ${name}`)
  }
  for (const name of ['Settings', 'Help Center', 'My Profile', 'Dashboard']) {
    const link = sidebar.getByRole('link', { name }).first()
    await link.click()
    await expect(link).toHaveClass(/active/)
    await page.waitForLoadState('networkidle')
    await check(`page ${name}`)
  }
  console.log(JSON.stringify(seen.slice(0, 6)))
  expect(logs).toEqual([])
})

test('on a short window the links keep their width whether or not the menu has to scroll', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 1366) <= 1024, 'the phone menu is a drawer, not a fixed sidebar')
  await page.setViewportSize({ width: 1366, height: 560 })
  await login(page)
  await page.goto('/')
  const sidebar = page.locator('aside.sidebar')
  const widths = async () =>
    page.evaluate(() => {
      const s = document.querySelector('aside.sidebar') as HTMLElement
      const link = s.querySelector('a.nav-main') as HTMLElement
      return { link: Math.round(link.getBoundingClientRect().width * 10) / 10, scrolls: s.scrollHeight > s.clientHeight, w: s.getBoundingClientRect().width }
    })
  const closed = await widths()
  const seen = [closed]
  for (const group of ['Services', 'Business', 'Plans & Wallet', 'Business']) {
    await openNavGroup(page, group as 'Services')
    await page.waitForTimeout(450) // the group's opening animation
    seen.push(await widths())
  }
  // The menu has to scroll for some of these (Business is long) and not for others: the width is the same throughout...
  expect(seen.some((s) => s.scrolls)).toBe(true)
  for (const s of seen) {
    expect(s.link).toBe(closed.link)
    expect(s.w).toBe(272)
  }
  // ...and a long menu still scrolls with the wheel, down to Logout, without a scrollbar being drawn.
  await openNavGroup(page, 'Business')
  await page.waitForTimeout(450)
  await sidebar.hover({ position: { x: 100, y: 200 } })
  await page.mouse.wheel(0, 2000)
  await expect(sidebar.locator('.sidebar-foot').getByRole('link', { name: 'Logout' })).toBeInViewport()
  expect(await sidebar.evaluate((el) => el.offsetWidth - el.clientWidth)).toBe(0)
  const billing = sidebar.locator('.nav-group.open').getByRole('link', { name: 'Billing' })
  await billing.click()
  await expect(billing).toHaveClass(/active/)
  await page.waitForLoadState('networkidle')
  expect((await widths()).link).toBe(closed.link)
})
