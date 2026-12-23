import { expect, test, type Page } from '@playwright/test'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// Face Recognition → Live: reloading the page does not send the studio back to "Choose folder and start". The folder that
// was being watched is remembered by the browser and watched again by itself; when the browser asks to allow the folder
// again, one click on "Continue watching" carries on; and Stop is final (not started again after a reload). The folder is
// a real browser folder handle (the browser's private file system, which a page can fill itself), kept like a picked folder.
// Needs the installed Chrome (E2E_CHANNEL=chrome): the headless browser Playwright uses by default cannot keep a folder handle
// in its database. Skipped in a normal run (flag off).

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => {
  test.skip(test.info().project.name !== 'desktop', 'Desktop run only')
  test.skip(test.info().project.use.channel !== 'chrome', 'Needs the installed Chrome: run with E2E_CHANNEL=chrome')
})

const tag = uniqueTag()
const customer = `Resume ${tag}`
let projectId = ''

async function liveAndVip(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.faceRecognitionLive === true && me.studio?.plan?.code === 'ALL_ACCESS'
}

/** The page's "folder picker" gives a real folder handle from the browser's private file system, holding three photos. */
async function stubPicker(page: Page, files: string[]) {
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
  // Set now, on the page that is open (an init script only works from the next page load).
  await page.evaluate(() => {
    ;(window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('camera')
  })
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

test('a reload carries on watching by itself; Stop is final', async ({ page }) => {
  test.skip(!projectId, 'Set-up step skipped')
  test.setTimeout(120_000)
  await login(page)
  // Leaving through the browser's "leave this page?" question is what a reload does while watching.
  page.on('dialog', (d) => void d.accept())
  await page.goto(`/face-recognition/${projectId}?tab=live`)
  await stubPicker(page, Array.from({ length: 3 }, (_, i) => gradientPng(80, 60, i * 20, i * 20 + 40).toString('base64')))
  await page.getByRole('button', { name: 'Choose folder and start' }).click()
  const status = page.getByRole('status').filter({ hasText: 'Watching' })
  await expect(status).toContainText('Watching “camera”')
  await expect(status).toContainText('last look')

  await page.reload()
  // No "Choose folder and start" first: watching is back by itself.
  await expect(page.getByRole('status').filter({ hasText: 'Watching' })).toContainText('Watching “camera”', { timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Choose folder and start' })).toHaveCount(0)

  // Reloaded on another tab: still watched again.
  await page.goto(`/face-recognition/${projectId}?tab=people`)
  await page.getByRole('tab', { name: 'Live' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Watching' })).toContainText('Watching “camera”', { timeout: 30_000 })

  // Stop is final: a reload leaves it stopped.
  await page.getByRole('button', { name: 'Stop watching' }).click()
  await expect(page.getByRole('button', { name: 'Choose folder and start' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Choose folder and start' })).toBeVisible()
  await page.waitForTimeout(3_000)
  await expect(page.getByRole('status').filter({ hasText: 'Watching' })).toHaveCount(0)
})

test('when the browser asks to allow the folder again, one click carries on', async ({ page }) => {
  test.skip(!projectId, 'Set-up step skipped')
  test.setTimeout(120_000)
  await login(page)
  page.on('dialog', (d) => void d.accept())
  await page.goto(`/face-recognition/${projectId}?tab=live`)
  await stubPicker(page, Array.from({ length: 3 }, (_, i) => gradientPng(80, 60, i * 20, i * 20 + 40).toString('base64')))
  await page.getByRole('button', { name: 'Choose folder and start' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Watching' })).toContainText('Watching “camera”')

  // After the reload the browser wants the folder allowed again (its question, as after the browser was closed).
  await page.addInitScript(() => {
    const proto = (window as unknown as { FileSystemDirectoryHandle: { prototype: Record<string, unknown> } }).FileSystemDirectoryHandle.prototype
    proto.queryPermission = async () => 'prompt'
    proto.requestPermission = async () => 'granted'
  })
  await page.reload()
  const button = page.getByRole('button', { name: /Continue watching “camera”/ })
  await expect(button).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Stop watching' })).toHaveCount(0)
  await button.click()
  await expect(page.getByRole('button', { name: 'Stop watching' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'last look' })).toContainText('Watching “camera”')
  await expect(button).toHaveCount(0)
  await page.getByRole('button', { name: 'Stop watching' }).click()
})
