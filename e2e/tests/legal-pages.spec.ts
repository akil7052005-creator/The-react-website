import { expect, test, type Page } from '@playwright/test'

// Privacy Policy, Terms and Data deletion: public pages (no login) at /privacy, /terms, /data-deletion.
// They are plain HTML files, so a crawler that never runs JavaScript (Meta's) can read them too.

const noSidewaysScroll = async (page: Page, label: string) => {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow, label).toBeLessThanOrEqual(0)
}

const PAGES = [
  { path: '/privacy', h1: 'Privacy Policy', text: 'We do not sell personal data' },
  { path: '/terms', h1: 'Terms of Service', text: 'Face Recognition' },
  { path: '/data-deletion', h1: 'Data deletion', text: 'Delete my data' },
]

for (const p of PAGES) {
  test(`${p.path}: opens without login, one h1, contact, links, no sideways scroll`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    const res = await page.goto(p.path)
    expect(res?.status()).toBe(200)
    expect(res?.headers()['content-type']).toContain('text/html')
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(p.h1)
    await expect(page).toHaveTitle(`${p.h1} · Wedmanage`)
    await expect(page).toHaveURL(new RegExp(`${p.path}$`))
    await expect(page.getByText(p.text).first()).toBeVisible()
    await expect(page.locator('article').getByRole('link', { name: 'brandlift123@gmail.com' }).first()).toBeVisible()
    await expect(page.locator('footer').getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy')
    await expect(page.locator('footer').getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/terms')
    await expect(page.locator('footer').getByRole('link', { name: 'Data deletion' })).toHaveAttribute('href', '/data-deletion')
    await noSidewaysScroll(page, p.path)
    expect(errors).toEqual([])

    // The page works without the app: no script runs, and the brand link goes back to the website.
    await page.getByRole('link', { name: 'Wedmanage home' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Let the couple pick their favorites effortlessly')
  })
}

test('a crawler that never runs JavaScript reads the full policy', async ({ request }) => {
  for (const [path, text] of [
    ['/privacy', 'What we collect'],
    ['/privacy-policy', 'What we collect'],
    ['/privacy/', 'What we collect'],
    ['/terms', 'Plans and payments'],
    ['/data-deletion', 'What happens next'],
  ]) {
    const res = await request.get(path, { headers: { 'user-agent': 'facebookexternalhit/1.1' } })
    expect(res.status(), path).toBe(200)
    expect(await res.text(), path).toContain(text)
  }
})

test('the privacy policy "On this page" links jump to their heading', async ({ page }) => {
  await page.goto('/privacy')
  await page.locator('.toc').getByRole('link', { name: 'Face recognition' }).click()
  await expect(page).toHaveURL(/#face$/)
  await expect(page.locator('#face')).toBeInViewport()
})

test('home footer: Privacy Policy, Terms and Data deletion links open the pages', async ({ page }) => {
  await page.goto('/')
  const footer = page.locator('footer.pub-footer')
  for (const [name, path, h1] of [
    ['Privacy Policy', '/privacy', 'Privacy Policy'],
    ['Terms of Service', '/terms', 'Terms of Service'],
    ['Data deletion', '/data-deletion', 'Data deletion'],
  ]) {
    await page.goto('/')
    await footer.scrollIntoViewIfNeeded()
    await footer.getByRole('link', { name }).click()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(h1)
  }
  await page.goto('/')
  await noSidewaysScroll(page, 'home with the new footer links')
})

test('sitemap lists the pages', async ({ request }) => {
  const xml = await (await request.get('/sitemap.xml')).text()
  for (const p of ['privacy', 'terms', 'data-deletion']) expect(xml).toContain(`https://www.wedmanage.com/${p}</loc>`)
})
