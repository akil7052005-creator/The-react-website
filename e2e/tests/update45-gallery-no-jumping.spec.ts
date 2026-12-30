import { expect, test, type Page } from '@playwright/test'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// The customer's photo grid must stay put while photos load and while the customer taps hearts:
// no photo hops to another column, nothing slides about as pictures arrive. The pictures here
// come back at different speeds (some quickly, some slowly), like a real phone connection, and
// there are more than one page of them, so the second page loads while the customer scrolls.

const tag = uniqueTag()

/** Shapes that mix portrait, landscape and square, like a real wedding folder. */
const SHAPES: [number, number][] = [
  [240, 320],
  [320, 240],
  [280, 280],
  [200, 360],
  [360, 200],
  [300, 400],
]

async function makeGallery(page: Page, count: number) {
  await login(page)
  const created = await page.request.post('/api/v1/selections/details', {
    data: { customerName: `Gallery ${tag}`, customerPhone: '98450 11223', eventName: `Gallery ${tag} Event`, quota: 500 },
  })
  expect(created.ok()).toBe(true)
  const sel: { id: string; code: string; publicToken: string } = await created.json()
  const folder = await (await page.request.post(`/api/v1/selections/${sel.id}/folders`, { data: { name: 'Wedding' } })).json()
  for (let i = 0; i < count; i++) {
    const [w, h] = SHAPES[i % SHAPES.length]
    const r = await page.request.post(`/api/v1/selections/${sel.id}/photos`, {
      multipart: { folderId: folder.id, folder: 'Wedding', file: { name: `P${String(i).padStart(3, '0')}.png`, mimeType: 'image/png', buffer: gradientPng(w, h, (i * 37) % 360, i) } },
    })
    expect(r.ok()).toBe(true)
  }
  return sel
}

/** Records, every 40 ms, the column (left edge) and the place on the page (top edge) of every tile, and the page's layout shifts. */
async function watchLayout(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __cols: Record<string, Set<number>>; __tops: Record<string, number[]>; __cls: number }
    w.__cols = {}
    w.__tops = {}
    w.__cls = 0
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) w.__cls += e.value
    }).observe({ type: 'layout-shift', buffered: true })
    setInterval(() => {
      document.querySelectorAll<HTMLElement>('[data-testid="cp-tile"]').forEach((t) => {
        const id = t.querySelector('img')?.getAttribute('src')
        if (!id) return
        const x = Math.round(t.getBoundingClientRect().left + window.scrollX)
        ;(w.__cols[id] ??= new Set()).add(x)
        // The top edge on the page (not the screen), so scrolling alone does not count; only a tile that slides does.
        const top = Math.round(t.getBoundingClientRect().top + window.scrollY)
        const tops = (w.__tops[id] ??= [])
        if (tops[tops.length - 1] !== top) tops.push(top)
      })
    }, 40)
  })
}

/** Every picture takes between 0 and 1.3 s to arrive, in a fixed but scrambled order. */
async function slowPictures(page: Page) {
  await page.route('**/items/*/file*', async (route) => {
    const id = route.request().url().split('/items/')[1]
    let h = 0
    for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
    await new Promise((r) => setTimeout(r, (h % 14) * 100))
    await route.continue()
  })
}

async function openFolder(page: Page, sel: { id: string; code: string; publicToken: string }) {
  await page.goto(`/select/${sel.publicToken}`)
  await page.getByLabel('Digit 1').click()
  await page.keyboard.type(sel.code)
  await expect(page).toHaveURL(new RegExp(`/selection/${sel.id}$`))
  await page.getByRole('link', { name: /^Open Wedding/ }).click()
  await expect(page.locator('[data-testid="cp-tile"]').first()).toBeVisible()
}

/** Scrolls down a little at a time (so lazy pictures and the second page load as they would), tapping hearts on the way. */
async function scrollAndTap(page: Page) {
  let taps = 0
  for (let step = 0; step < 40; step++) {
    await page.mouse.wheel(0, 500)
    await page.waitForTimeout(160)
    if (step % 2 === 0) {
      const hearts = page.locator('.cp-pick-heart[aria-pressed="false"]')
      const n = await hearts.count()
      for (let i = 0; i < n && taps < 24; i++) {
        const box = await hearts.nth(i).boundingBox()
        if (box && box.y > 80 && box.y < (page.viewportSize()?.height ?? 700) - 80) {
          await hearts.nth(i).click()
          taps++
          await page.waitForTimeout(120)
          break
        }
      }
    }
  }
  await page.waitForTimeout(1800)
  return taps
}

test('the customer grid does not shuffle or slide while photos load and hearts are tapped', async ({ page, browser }) => {
  test.setTimeout(240_000)
  const sel = await makeGallery(page, 75)
  const customer = await (await browser.newContext({ viewport: page.viewportSize() ?? undefined })).newPage()
  await watchLayout(customer)
  await slowPictures(customer)
  await openFolder(customer, sel)
  const taps = await scrollAndTap(customer)
  expect(taps).toBeGreaterThan(5)
  // Both pages arrived (75 photos, 60 to a page).
  await expect(customer.locator('[data-testid="cp-tile"]')).toHaveCount(75)

  const result = await customer.evaluate(() => {
    const w = window as unknown as { __cols: Record<string, Set<number>>; __tops: Record<string, number[]>; __cls: number }
    const moved = Object.entries(w.__cols).filter(([, xs]) => xs.size > 1).length
    // A tile whose place on the page changed by more than 2 px after it first showed (a picture arriving above it pushed it).
    const slid = Object.values(w.__tops).filter((t) => Math.max(...t) - Math.min(...t) > 2).length
    return { moved, slid, seen: Object.keys(w.__cols).length, cls: w.__cls }
  })
  console.log(`tiles seen ${result.seen}, tiles that changed column ${result.moved}, tiles that slid ${result.slid}, layout shift ${result.cls.toFixed(3)}`)
  expect(result.moved).toBe(0)
  expect(result.slid).toBe(0)
  expect(result.cls).toBeLessThan(0.1)
  await customer.context().close()
})
