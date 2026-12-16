import { expect, test, type Page } from '@playwright/test'
import { login } from './helpers'

// The home page's menu: a floating white pill on desktops; phones keep the flat bar with ☰. Studio pages are not touched.

const look = (page: Page) =>
  page.locator('.pub-header-row').evaluate((el) => {
    const s = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return { radius: parseFloat(s.borderTopLeftRadius), background: s.backgroundColor, shadow: s.boxShadow, top: r.top, left: r.left, right: window.innerWidth - r.right }
  })
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` })
}

test('desktop: a floating pill that stays while the page scrolls, with the same links', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop only')
  await page.goto('/')
  const nav = page.getByRole('navigation', { name: 'Main' })
  await expect(nav.getByRole('link', { name: 'Home' })).toBeVisible()
  await expect(nav.getByRole('button')).toHaveText([/About Us/, /Plans & Pricing/, /Login/])
  const top = await look(page)
  expect(top.radius).toBeGreaterThanOrEqual(32)
  expect(top.background).toBe('rgb(255, 255, 255)')
  expect(top.shadow).not.toBe('none')
  expect(top.top).toBe(12)
  expect(top.left).toBeGreaterThanOrEqual(16)
  expect(top.right).toBeGreaterThanOrEqual(16)
  // It floats over the hero, which starts at the very top of the page.
  expect(await page.locator('.pub-hero').evaluate((el) => el.getBoundingClientRect().top)).toBe(0)
  await shot(page, 'home-desktop')

  // The space beside the pill clicks through to the page, not the menu.
  expect(await page.evaluate(() => Boolean(document.elementFromPoint(4, 40)?.closest('.pub-header')))).toBe(false)

  await page.mouse.wheel(0, 1400)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(900)
  expect((await look(page)).top).toBe(12)
  await shot(page, 'home-desktop-scrolled')

  await page.goto('/')
  await nav.getByRole('button', { name: 'About Us' }).click()
  await expect(page.locator('#pub-panel-about')).toBeVisible()
  // Once its short fade-in is over it is solid.
  await page.locator('#pub-panel-about').evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  expect(await page.locator('#pub-panel-about').evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
  await shot(page, 'home-desktop-about')
})

test('phone: the flat bar and ☰ menu as before', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'phone only')
  await page.goto('/')
  const bar = await look(page)
  expect(bar.radius).toBe(0)
  expect(bar.top).toBe(0)
  expect(bar.left).toBe(0)
  await shot(page, 'home-phone')
  await page.getByRole('button', { name: 'Open menu' }).click()
  const drawer = page.getByRole('dialog', { name: 'Menu' })
  await expect(drawer.getByRole('link', { name: 'Home' })).toBeVisible()
  await expect(drawer.getByRole('button', { name: 'Login' })).toBeVisible()
})

test('a studio page has no floating public menu', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop only')
  await login(page)
  await page.goto('/')
  await expect(page.getByRole('link', { name: /New Selection/ })).toBeVisible()
  await expect(page.locator('.pub-header')).toHaveCount(0)
})
