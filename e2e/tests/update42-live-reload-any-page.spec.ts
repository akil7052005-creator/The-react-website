import { expect, test, type Page } from '@playwright/test'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// Face Recognition → Live: reloading on ANY page of Wedmanage (not only the event's own page) carries on watching the folder
// from the same totals, and a thin bar on every page says so. Needs the installed Chrome (E2E_CHANNEL=chrome): the headless
// browser Playwright uses by default cannot keep a folder handle in its database. Skipped in a normal run (flag off).

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => {
  test.skip(test.info().project.name !== 'desktop', 'Desktop run only')
  test.skip(test.info().project.use.channel !== 'chrome', 'Needs the installed Chrome: run with E2E_CHANNEL=chrome')
})

const tag = uniqueTag()
const customer = `Reload ${tag}`
let projectId = ''

async function liveAndVip(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.faceRecognitionLive === true && me.studio?.plan?.code === 'ALL_ACCESS'
}

/** The page's "folder picker" gives a real folder handle from the browser's private file system, holding three photos. */
async function stubPicker(page: Page) {
  const files = Array.from({ length: 3 }, (_, i) => gradientPng(80, 60, i * 20, i * 20 + 40).toString('base64'))
  await page.evaluate(async (list) => {
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('camera', { create: true })
    for (const [i, b64] of list.entries()) {
      const file = await dir.getFileHandle(`IMG_${String(i + 1).padStart(4, '0')}.png`, { create: true })
      const w = await file.createWritable()
      await w.write(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
      await w.close()
    }
  }, files)
  await page.evaluate(() => {
    ;(window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('camera')
  })
}

/**
 * What an earlier run of watching had sent, written into the remembered folder (the totals a reload must carry on from). The
 * page writes the folder a moment after "Watching" shows, so this waits for it: reloading before it is written would lose it.
 */
async function rememberTotals(page: Page, sent: number) {
  await page.evaluate(
    (n) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('wedmanage-live-folder', 1)
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tries = { left: 100 }
          const attempt = () => {
            const store = open.result.transaction('folders', 'readwrite').objectStore('folders')
            const all = store.getAll()
            all.onsuccess = () => {
              if (!all.result.length && tries.left-- > 0) return void setTimeout(attempt, 100)
              for (const rec of all.result) store.put({ ...rec, counts: { sent: n, readTotal: 0, addedTotal: 0 } })
            }
            store.transaction.oncomplete = () => all.result.length && resolve()
          }
          attempt()
        }
      }),
    sent,
  )
}

test('set up: an event with Face Recognition on', async ({ page }) => {
  await login(page)
  test.skip(!(await liveAndVip(page)), 'Needs FACE_RECOGNITION_ENABLED=true and the demo studio on VIP')
  const project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: customer, customerPhone: '98450 22334', eventName: `${customer} Wedding` } })).json()
  projectId = project.id
  const made = await page.request.post('/api/v1/face-recognition/events', { data: { projectId } })
  expect(made.status()).toBe(201)
  const { setup } = await made.json()
  expect((await page.request.put(`/api/v1/face-recognition/${projectId}`, { data: { ...setup, enabled: true } })).ok()).toBe(true)
})

test('reloading on the Photo Selection page carries on watching, with the same totals, and the bar says so', async ({ page }) => {
  test.skip(!projectId, 'Set-up step skipped')
  test.setTimeout(120_000)
  await login(page)
  // The browser's "reload this site?" question is what a reload shows while watching.
  page.on('dialog', (d) => void d.accept())
  await page.goto(`/face-recognition/${projectId}?tab=live`)
  await stubPicker(page)
  await page.getByRole('button', { name: 'Choose folder and start' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Watching' })).toContainText('Watching “camera”')
  // On the event's own Live tab the bar stays away (the tab says it all).
  await expect(page.locator('.live-bar')).toHaveCount(0)
  await rememberTotals(page, 12)

  // Reload on a page that has nothing to do with Face Recognition.
  await page.goto('/photo-selection')
  const bar = page.locator('.live-bar')
  await expect(bar).toContainText('Watching the folder “camera” for live photos · 12 sent so far', { timeout: 30_000 })

  // The Live tab shows the same totals, with no "Choose folder and start" in between.
  await bar.getByRole('link', { name: 'Open Live tab' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'last look' })).toContainText('12 sent')
  await expect(page.getByRole('button', { name: 'Choose folder and start' })).toHaveCount(0)

  // Stop is final: reloading on another page leaves it stopped, and no bar.
  await page.getByRole('button', { name: 'Stop watching' }).click()
  await page.goto('/photo-selection')
  await page.waitForTimeout(3_000)
  await expect(page.locator('.live-bar')).toHaveCount(0)
})

test('when the browser wants the folder allowed again, the bar on that page offers one click', async ({ page }) => {
  test.skip(!projectId, 'Set-up step skipped')
  test.setTimeout(120_000)
  await login(page)
  page.on('dialog', (d) => void d.accept())
  await page.goto(`/face-recognition/${projectId}?tab=live`)
  await stubPicker(page)
  await page.getByRole('button', { name: 'Choose folder and start' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Watching' })).toContainText('Watching “camera”')
  await rememberTotals(page, 7)

  await page.addInitScript(() => {
    const proto = (window as unknown as { FileSystemDirectoryHandle: { prototype: Record<string, unknown> } }).FileSystemDirectoryHandle.prototype
    proto.queryPermission = async () => 'prompt'
    proto.requestPermission = async () => 'granted'
  })
  await page.goto('/photo-selection')
  const bar = page.locator('.live-bar')
  await expect(bar).toContainText('stopped when the page was reloaded', { timeout: 30_000 })
  await bar.getByRole('button', { name: 'Continue watching' }).click()
  await expect(bar).toContainText('Watching the folder “camera” for live photos · 7 sent so far')
  await bar.getByRole('link', { name: 'Open Live tab' }).click()
  await page.getByRole('button', { name: 'Stop watching' }).click()
})
