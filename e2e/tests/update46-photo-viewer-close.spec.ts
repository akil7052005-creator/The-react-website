import { expect, test } from '@playwright/test'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// The studio's photo viewer (the pop-up with the photo, its notes and the Original button) has an X
// in its top right corner. It used to be white on the white side panel, so nobody could see it.

const tag = uniqueTag()

/** Relative luminance of an "rgb(…)" / "rgba(…)" colour, and its alpha. */
function parse(css: string) {
  const m = css.match(/[\d.]+/g)!.map(Number)
  const [r, g, b] = m.slice(0, 3).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return { lum: 0.2126 * r + 0.7152 * g + 0.0722 * b, alpha: m[3] ?? 1 }
}
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)

test('the photo viewer shows a clear X in its top right corner, and it closes the viewer', async ({ page }) => {
  await login(page)
  const created = await page.request.post('/api/v1/selections/details', { data: { customerName: `Viewer ${tag}`, customerPhone: '98450 33445', eventName: `Viewer ${tag} Event`, quota: 20 } })
  expect(created.ok()).toBe(true)
  const sel: { id: string } = await created.json()
  const folder = await (await page.request.post(`/api/v1/selections/${sel.id}/folders`, { data: { name: 'Haldi' } })).json()
  for (let i = 0; i < 2; i++) {
    const r = await page.request.post(`/api/v1/selections/${sel.id}/photos`, {
      multipart: { folderId: folder.id, folder: 'Haldi', file: { name: `V${i}.png`, mimeType: 'image/png', buffer: gradientPng(300, 200, 40 + i * 90, i) } },
    })
    expect(r.ok()).toBe(true)
  }

  await page.goto(`/photo-selection/${sel.id}`)
  await page.getByTestId('folder-grid').getByRole('button', { name: /Open photo folder Haldi/ }).click()
  await page.getByTestId('folder-photos').locator('.photo-tile').first().click()
  const viewer = page.locator('.lightbox-inner')
  await expect(viewer).toBeVisible()
  await expect(page.locator('.lb-comments')).toBeVisible()

  const close = page.getByRole('dialog').getByRole('button', { name: 'Close' })
  await expect(close).toBeVisible()
  // In the top right corner of the pop-up.
  const v = (await viewer.boundingBox())!
  const c = (await close.boundingBox())!
  expect(v.x + v.width - (c.x + c.width)).toBeLessThan(24)
  expect(c.y - v.y).toBeLessThan(24)
  // Drawn on its own solid background, so it shows over the light side panel or over the photo: opaque, and the X clear against it.
  const look = await close.evaluate((el) => {
    const cs = getComputedStyle(el)
    return { bg: cs.backgroundColor, color: cs.color }
  })
  const bg = parse(look.bg)
  const ink = parse(look.color)
  expect(bg.alpha).toBeGreaterThanOrEqual(0.9)
  expect(contrast(bg.lum, ink.lum)).toBeGreaterThanOrEqual(4.5)
  // It stays visible when the mouse is over it.
  await close.hover()
  const hover = parse(await close.evaluate((el) => getComputedStyle(el).backgroundColor))
  expect(hover.alpha).toBeGreaterThanOrEqual(0.9)
  expect(contrast(hover.lum, ink.lum)).toBeGreaterThanOrEqual(4.5)

  await page.screenshot({ path: `test-results/viewer-x-${test.info().project.name}.png` })
  await close.click()
  await expect(page.locator('.lightbox')).toHaveCount(0)
})
