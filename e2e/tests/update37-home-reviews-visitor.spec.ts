import { expect, test, type Page } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// Home page reviews (REVIEWS_ENABLED=true on the API; the visitor tests skip when it is off):
//  1. the reviews row glides right to left when the cards don't fit, holds still on hover / touch / focus, and just sits when they fit;
//  2. a visitor who stays 3 minutes is asked once for a review (never twice in the same browser, answered or not);
//  3. the review is stored as a Visitor review and shows on Home at once; the admin can switch it off (Show on Home).

const ADMIN = { email: 'admin@weddyzone.app', password: 'Admin@2026' }
const tag = uniqueTag()
const AFTER = 180_000

const card = (n: number) => ({
  audience: (['studio', 'couple', 'visitor'] as const)[n % 3],
  studioName: n % 3 === 1 ? `Studio ${n}` : n % 3 === 0 ? `Golden Hour ${n}` : 'Wedmanage',
  studioLogoUrl: null,
  customerName: n % 3 === 0 ? null : `Person ${n}`,
  rating: 5 - (n % 2),
  text: `Review number ${n}: it saved us a lot of time, and the couple loved picking their photos in one link.`,
})
async function stubReviews(page: Page, count: number) {
  await page.route('**/api/v1/public/app-reviews', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ on: true, average: 4.5, total: count, reviews: Array.from({ length: count }, (_, i) => card(i)) }) })
      : route.continue(),
  )
}
const viewport = (page: Page) => page.locator('.rv-viewport')
const track = (page: Page) => page.locator('.rv-viewport .rv-track')
const playState = (page: Page) => track(page).evaluate((el) => getComputedStyle(el).animationPlayState)
const shift = (page: Page) => track(page).evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m41)

async function reviewsOn(page: Page) {
  const r = await page.request.get('/api/v1/public/app-reviews')
  return r.ok() && (await r.json()).on === true
}

test.describe('reviews row', () => {
  test('many cards: they glide right to left, the second copy is hidden from screen readers, and the row holds still when touched or hovered', async ({ page }) => {
    await stubReviews(page, 8)
    await page.goto('/')
    await expect(viewport(page)).toHaveAttribute('data-marquee', 'on')
    await expect(page.locator('.rv-viewport .rv-clone')).toHaveAttribute('aria-hidden', 'true')
    await expect(page.locator('.rv-viewport .rv-set')).toHaveCount(2)
    await expect(page.getByRole('region', { name: 'What studios, couples and visitors say' })).toBeVisible()
    expect(await track(page).evaluate((el) => getComputedStyle(el).animationName)).toBe('rv-marquee')
    expect(await playState(page)).toBe('running')

    // Moving left: the position gets more negative.
    const a = await shift(page)
    await page.waitForTimeout(800)
    const b = await shift(page)
    expect(b).toBeLessThan(a)

    // A finger on it holds it; it starts again a moment after the finger lifts.
    await viewport(page).dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true })
    await expect(viewport(page)).toHaveClass(/held/)
    expect(await playState(page)).toBe('paused')
    await viewport(page).dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true })
    await page.waitForTimeout(600)
    expect(await playState(page)).toBe('paused') // still resting
    await expect(viewport(page)).not.toHaveClass(/held/, { timeout: 5000 })
    expect(await playState(page)).toBe('running')

    // A mouse over it holds it (on screens that have a mouse); moving away starts it again.
    if (await page.evaluate(() => matchMedia('(hover: hover)').matches)) {
      await viewport(page).hover()
      await expect.poll(() => playState(page)).toBe('paused')
      const c = await shift(page)
      await page.waitForTimeout(500)
      expect(await shift(page)).toBe(c)
      await page.mouse.move(2, 2)
      await expect.poll(() => playState(page)).toBe('running')
    }
  })

  test('cards that all fit just sit there: nothing moves, no second copy', async ({ page }) => {
    await stubReviews(page, 1)
    await page.goto('/')
    await expect(viewport(page)).toHaveAttribute('data-marquee', 'off')
    await expect(page.locator('.rv-viewport .rv-set')).toHaveCount(1)
    expect(await track(page).evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
    await expect(page.locator('.rv-home-card')).toHaveCount(1)
  })

  test('"reduce motion": nothing moves; the row scrolls by hand', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await stubReviews(page, 8)
    await page.goto('/')
    await expect(viewport(page)).toHaveAttribute('data-marquee', 'on')
    expect(await track(page).evaluate((el) => getComputedStyle(el).animationName)).toBe('none')
    expect(await viewport(page).evaluate((el) => getComputedStyle(el).overflowX)).toBe('auto')
    await expect(page.locator('.rv-viewport .rv-clone')).toBeHidden()
  })

  test('the page does not scroll sideways, and the row follows the window size', async ({ page }) => {
    await stubReviews(page, 8)
    await page.goto('/')
    await expect(viewport(page)).toHaveAttribute('data-marquee', 'on')
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await page.setViewportSize({ width: 1700, height: 900 })
    await expect(viewport(page)).toHaveAttribute('data-marquee', 'on') // 8 cards are wider than any window here
    await page.unroute('**/api/v1/public/app-reviews')
    await stubReviews(page, 3)
    await page.reload()
    const narrow = (page.viewportSize()?.width ?? 0) < 1100
    await expect(viewport(page)).toHaveAttribute('data-marquee', narrow ? 'on' : 'off')
  })
})

test.describe('visitor review card', () => {
  test.describe.configure({ mode: 'serial' })
  const who = (project: string) => `Priya ${tag}${project === 'mobile' ? 'm' : 'd'}`
  const ask = async (page: Page) => {
    await page.clock.install()
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  }
  // The card is named by its heading, which becomes "Thank you!" once sent, so it is found by class.
  const prompt = (page: Page) => page.locator('aside.rv-visit')
  const asking = (page: Page) => page.getByRole('complementary', { name: 'Enjoying the site?' })

  test('after 3 minutes a small card appears (not a blocking pop-up); an answer is stored as a Visitor review', async ({ page }, info) => {
    test.skip(!(await reviewsOn(page)), 'REVIEWS_ENABLED is off')
    await ask(page)
    await page.clock.runFor(AFTER - 1000)
    await expect(prompt(page)).toHaveCount(0)
    await page.clock.runFor(2000)
    await expect(asking(page)).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.waitForTimeout(700) // let it finish sliding in
    // The page behind it still works: it scrolls, and the card doesn't cover the middle of the screen.
    expect(await page.evaluate(() => getComputedStyle(document.body).overflow)).not.toBe('hidden')
    const box = (await prompt(page).boundingBox())!
    const vp = page.viewportSize()!
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height)
    if (vp.width > 640) expect(box.width).toBeLessThanOrEqual(360)

    // Checks first, then sends.
    await prompt(page).getByRole('button', { name: 'Send review' }).click()
    await expect(prompt(page).getByText('Choose a rating')).toBeVisible()
    await expect(prompt(page).getByText('Enter your name')).toBeVisible()
    await prompt(page).getByRole('button', { name: 'Rate 5 out of 5' }).click()
    await prompt(page).getByLabel('Your name').fill(who(info.project.name))
    await prompt(page).getByLabel('Your review (optional)').fill('Easy to use <i>and quick</i>')
    await prompt(page).getByRole('button', { name: 'Send review' }).click()
    await expect(prompt(page).getByText('Thank you!')).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('wm-visitor-review-asked'))).not.toBeNull()
    // No approval step: the review is already in the reviews section behind the card.
    await expect(page.locator('.rv-home-card', { hasText: who(info.project.name) }).first()).toBeAttached()
    await page.clock.runFor(8000)
    await expect(prompt(page)).toHaveCount(0)

    // A new visit in the same browser: never asked again.
    await page.reload()
    await page.clock.runFor(AFTER * 3)
    await expect(prompt(page)).toHaveCount(0)
  })

  test('closing it without answering is also the end: it does not come back in that browser', async ({ page }) => {
    test.skip(!(await reviewsOn(page)), 'REVIEWS_ENABLED is off')
    await ask(page)
    await page.clock.runFor(AFTER + 1000)
    await expect(prompt(page)).toBeVisible()
    await prompt(page).getByRole('button', { name: 'Close' }).click()
    await expect(prompt(page)).toHaveCount(0)
    await page.clock.runFor(AFTER * 3)
    await expect(prompt(page)).toHaveCount(0)
    await page.reload()
    await page.clock.runFor(AFTER * 3)
    await expect(prompt(page)).toHaveCount(0)
    expect(await page.evaluate(() => localStorage.getItem('wm-visitor-review-asked'))).not.toBeNull()
  })

  test('a visitor who is asked and ignores it is not asked on the next visit either', async ({ page }) => {
    test.skip(!(await reviewsOn(page)), 'REVIEWS_ENABLED is off')
    await ask(page)
    await page.clock.runFor(AFTER + 1000)
    await expect(prompt(page)).toBeVisible()
    await page.reload() // leaves without answering
    await page.clock.runFor(AFTER * 3)
    await expect(prompt(page)).toHaveCount(0)
  })

  test('it never runs inside the studio panel or for a signed-in studio on the home address', async ({ page }) => {
    test.skip(!(await reviewsOn(page)), 'REVIEWS_ENABLED is off')
    await login(page)
    await page.clock.install()
    await page.goto('/')
    await page.clock.runFor(AFTER * 2)
    await expect(prompt(page)).toHaveCount(0)
    await page.goto('/settings')
    await page.clock.runFor(AFTER * 2)
    await expect(prompt(page)).toHaveCount(0)
    expect(await page.evaluate(() => localStorage.getItem('wm-visitor-review-asked'))).toBeNull()
  })

  test('admin: the Visitor review is on the Home page by itself, tagged Visitor; Show on Home takes it down and puts it back', async ({ page, browser }, info) => {
    test.skip(info.project.name !== 'desktop', 'Admin screen: desktop run only')
    test.skip(!(await reviewsOn(page)), 'REVIEWS_ENABLED is off')
    const name = who('desktop')
    const home = async () => {
      const v = await (await browser.newContext()).newPage()
      await v.goto('/')
      return v
    }
    // On Home with no admin step.
    let v = await home()
    const shown = v.locator('.rv-home-card', { hasText: name }).first()
    await expect(shown).toBeAttached()
    await expect(shown.locator('.rv-home-tag')).toHaveText('Visitor')
    await expect(shown).toContainText('Easy to use <i>and quick</i>')
    await expect(v.locator('#rv-home-title')).toContainText('visitors')
    await v.close()

    await login(page, ADMIN.email, ADMIN.password)
    await page.goto('/admin/app-reviews')
    const row = page.getByTestId('app-reviews-table').getByRole('row', { name: new RegExp(name) })
    await expect(row).toContainText('Visitor')
    await expect(row).toContainText('Easy to use <i>and quick</i>')
    await expect(row.getByRole('checkbox')).toBeChecked()

    // Switching it off takes it away.
    await row.getByRole('checkbox').click({ force: true })
    await expect(page.getByText('Removed from the home page')).toBeVisible()
    await expect(row.getByRole('checkbox')).not.toBeChecked()
    v = await home()
    await expect(v.locator('.rv-home-card', { hasText: name })).toHaveCount(0)
    await v.close()

    // And switching it on puts it back.
    await row.getByRole('checkbox').click({ force: true })
    await expect(page.getByText('Shown on the home page')).toBeVisible()
    await expect(row.getByRole('checkbox')).toBeChecked()
    v = await home()
    await expect(v.locator('.rv-home-card', { hasText: name }).first()).toBeAttached()
    await v.close()
  })
})

// No approved review yet: the Home page shows an invitation box instead of nothing, and a Write a review button opens the
// same card as the 3-minute prompt. (The server's answers are stubbed here, so these run with Reviews on or off.)
test.describe('Write a review box', () => {
  const empty = (on = true) => ({ on, average: null, total: 0, reviews: [] })
  async function stub(page: Page, body: unknown) {
    await page.route('**/api/v1/public/app-reviews', (route) =>
      route.request().method() === 'GET' ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }) : route.continue(),
    )
  }
  const prompt = (page: Page) => page.locator('aside.rv-visit')
  const box = (page: Page) => page.getByRole('region', { name: 'What people say' })

  test('no review yet: an invitation box above How it works; Write a review opens the card at once, and the review is sent once', async ({ page }) => {
    await stub(page, empty())
    const posts: unknown[] = []
    await page.route('**/api/v1/public/app-reviews', (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      posts.push(route.request().postDataJSON())
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
    })
    await page.clock.install()
    await page.goto('/')
    await expect(box(page)).toBeVisible()
    await expect(box(page).getByText('Be the first to review')).toBeVisible()
    await expect(page.locator('.rv-viewport')).toHaveCount(0)
    // It sits where the reviews row sits: hero, reviews, How it works, About, touching with no gap; the page is not widened.
    expect(await page.locator('section.pub-hero + section').getAttribute('aria-labelledby')).toBe('rv-home-title')
    expect(await page.locator('section[aria-labelledby="rv-home-title"] + section').getAttribute('aria-labelledby')).toBe('how')
    expect(await page.locator('section[aria-labelledby="how"] + section').getAttribute('id')).toBe('about')
    const gaps = await page.evaluate(() => {
      const all = ['section.pub-hero', 'section[aria-labelledby="rv-home-title"]', 'section[aria-labelledby="how"]', '#about'].map((q) => document.querySelector(q)!.getBoundingClientRect())
      return all.slice(1).map((r, i) => Math.round(r.top - all[i]!.bottom))
    })
    expect(gaps).toEqual([0, 0, 0])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await expect(prompt(page)).toHaveCount(0)

    await box(page).getByRole('button', { name: 'Write a review' }).click()
    await expect(prompt(page)).toBeVisible()
    await expect(prompt(page).getByRole('heading', { name: 'Enjoying the site?' })).toBeVisible()
    await expect(prompt(page).getByRole('button', { name: 'Rate 1 out of 5' })).toBeFocused()
    expect(await page.evaluate(() => localStorage.getItem('wm-visitor-review-asked'))).not.toBeNull()
    await page.waitForTimeout(700) // let it finish sliding in
    const card = (await prompt(page).boundingBox())!
    expect(card.y + card.height).toBeLessThanOrEqual(page.viewportSize()!.height)

    await prompt(page).getByRole('button', { name: 'Rate 4 out of 5' }).click()
    await prompt(page).getByLabel('Your name').fill('Meena')
    await prompt(page).getByRole('button', { name: 'Send review' }).click()
    await expect(prompt(page).getByText('Thank you!')).toBeVisible()
    expect(posts).toEqual([{ name: 'Meena', rating: 4 }])
    await page.clock.runFor(8000)
    await expect(prompt(page)).toHaveCount(0)
    // The 3-minute card does not come after a review the visitor wrote by choice.
    await page.clock.runFor(AFTER * 3)
    await expect(prompt(page)).toHaveCount(0)
  })

  test('a visitor who closed the 3-minute card earlier can still write a review from the box', async ({ page }) => {
    await stub(page, empty())
    await page.addInitScript(() => localStorage.setItem('wm-visitor-review-asked', 'earlier'))
    await page.goto('/')
    await box(page).getByRole('button', { name: 'Write a review' }).click()
    await expect(prompt(page)).toBeVisible()
    await prompt(page).getByRole('button', { name: 'No thanks' }).click()
    await expect(prompt(page)).toHaveCount(0)
    await box(page).getByRole('button', { name: 'Write a review' }).click()
    await expect(prompt(page)).toBeVisible()
  })

  test('Reviews off: no box and no button', async ({ page }) => {
    await stub(page, empty(false))
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect(box(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Write a review' })).toHaveCount(0)
  })

  test('with reviews showing: the same button sits under the row and opens the card', async ({ page }) => {
    await stubReviews(page, 4)
    await page.goto('/')
    await expect(viewport(page)).toBeVisible()
    await expect(page.getByText('Be the first to review')).toHaveCount(0)
    await page.getByRole('button', { name: 'Write a review' }).click()
    await expect(prompt(page)).toBeVisible()
  })

  test('a signed-in studio on a public page (/about) gets no box and no button', async ({ page }) => {
    await login(page)
    await stub(page, empty())
    await page.goto('/about')
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect(box(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Write a review' })).toHaveCount(0)
  })
})
