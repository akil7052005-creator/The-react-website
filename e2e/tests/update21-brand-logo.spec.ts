import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { login } from './helpers'

// The Wedmanage logo (the red W): the browser-tab icon files, and the mark in place of the old letter box on the
// sidebar, login, public site and client pages. BRAND_SHOTS=<folder> keeps screenshots.

test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))
const shots = process.env.BRAND_SHOTS

const loaded = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate(async (img: HTMLImageElement) => {
    await img.decode().catch(() => undefined)
    return img.naturalWidth > 0
  })

test('the tab icon: .ico and PNG links, Apple touch icon and manifest all load as images', async ({ page, request }) => {
  await page.goto('/login')
  const icons = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((els) => els.map((e) => (e as HTMLLinkElement).href))
  expect(icons.length).toBeGreaterThanOrEqual(4)
  expect(icons.some((h) => h.includes('favicon.ico'))).toBe(true)
  expect(icons.some((h) => h.includes('apple-touch-icon.png'))).toBe(true)
  for (const href of icons) {
    const r = await request.get(href)
    expect(r.status(), href).toBe(200)
    expect(r.headers()['content-type'], href).toMatch(/image\//)
  }
  const manifest = await request.get(await page.locator('link[rel="manifest"]').evaluate((e) => (e as HTMLLinkElement).href))
  expect((await manifest.json()).icons.map((i: { sizes: string }) => i.sizes)).toEqual(['192x192', '512x512'])
  expect((await request.get('/logo.png')).status()).toBe(200)
})

test('the logo mark replaces the letter box: auth pages, public site, sidebar', async ({ page }) => {
  // Auth pages (here Forgot password) have the mark on the dark panel.
  await page.goto('/forgot-password')
  await expect(page.locator('.auth-shell .brand-mark img')).toBeVisible()
  expect(await loaded(page, '.auth-shell .brand-mark img')).toBe(true)
  await expect(page.locator('.auth-shell .brand-mark')).not.toHaveText('W')
  if (shots) await page.screenshot({ path: join(shots, 'auth.png') })

  await page.goto('/')
  await expect(page.locator('.pub-logo-mark img').first()).toBeVisible()
  expect(await loaded(page, '.pub-logo-mark img')).toBe(true)
  if (shots) await page.screenshot({ path: join(shots, 'home.png'), clip: { x: 0, y: 0, width: 1366, height: 200 } })

  await login(page)
  const mark = page.locator('aside.sidebar .brand-mark img')
  await expect(mark).toBeVisible()
  expect(await loaded(page, 'aside.sidebar .brand-mark img')).toBe(true)
  await expect(page.locator('aside.sidebar .brand-name')).toHaveText('Wedmanage')
  if (shots) await page.locator('aside.sidebar .brand').screenshot({ path: join(shots, 'sidebar.png') })
})
