import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// Face Recognition during the event (FACE_RECOGNITION_ENABLED=true, demo studio on VIP): a guest who registers while the
// Live tab is watching is looked for in the photos that went up before, by itself, without "Find guests". The event has
// photos in an earlier folder and the watched folder is empty, so nothing new goes up: the only thing that can start a
// search is the Live tab noticing, on its own, that a guest still has photos to be searched. The test selfie has no face,
// so nothing is matched here; what is checked is that the search starts, runs and ends by itself. The matching is the
// People page's "Find guests" code, checked in the face API and browser specs. Skipped in a normal run (flag off).

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const SHOTS = process.env.FACE_SHOT_DIR
const shot = async (page: Page, name: string) => void (SHOTS && (await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true })))
const tag = uniqueTag()
const customer = `Late ${tag}`
const EARLIER = 3

async function liveAndVip(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.faceRecognitionLive === true && me.studio?.plan?.code === 'ALL_ACCESS'
}

test('a guest who registers later is looked for in the earlier photos by itself', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  test.skip(!(await liveAndVip(page)), 'Needs FACE_RECOGNITION_ENABLED=true and the demo studio on VIP')

  // An event with photos already in it (an earlier folder), then Face Recognition and the live gallery on.
  const project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: customer, customerPhone: '98450 66778', eventName: `${customer} Wedding` } })).json()
  const folder = await (await page.request.post(`/api/v1/selections/${project.id}/folders`, { data: { name: 'Earlier' } })).json()
  for (let i = 0; i < EARLIER; i++) {
    const up = await page.request.post(`/api/v1/selections/${project.id}/photos`, {
      multipart: { folderId: folder.id, file: { name: `E${i}.png`, mimeType: 'image/png', buffer: gradientPng(80, 60, i * 20, i * 20 + 40) } },
    })
    expect(up.status()).toBe(201)
  }
  const made = await page.request.post('/api/v1/face-recognition/events', { data: { projectId: project.id } })
  expect(made.status()).toBe(201)
  const { code, setup } = await made.json()
  expect((await page.request.put(`/api/v1/face-recognition/${project.id}`, { data: { ...setup, enabled: true, liveGallery: true } })).ok()).toBe(true)

  // An empty folder stands in for the camera's: nothing new ever goes up. A flag is raised the moment the page says it
  // is looking for late guests (the line can be there for only a moment).
  await page.addInitScript(() => {
    const w = window as unknown as { showDirectoryPicker: unknown; __lateSearch: boolean }
    w.__lateSearch = false
    w.showDirectoryPicker = async () => ({ kind: 'directory', name: 'Camera FTP', values: async function* () {} })
    new MutationObserver(() => {
      if (document.body?.innerText.includes('registered later in the earlier photos')) w.__lateSearch = true
    }).observe(document, { childList: true, subtree: true, characterData: true })
  })
  await page.goto(`/face-recognition/${project.id}?tab=live`)
  await page.getByRole('button', { name: 'Choose folder and start' }).click()
  const status = page.getByRole('status').filter({ hasText: 'Watching' })
  await expect(status).toContainText('Watching “Camera FTP”')
  await expect(status).toContainText('last look')
  await shot(page, 'live-late-watching')

  // No guest yet: nothing to search, so nothing starts.
  await page.waitForTimeout(3_000)
  expect(await page.evaluate(() => (window as unknown as { __lateSearch: boolean }).__lateSearch)).toBe(false)

  // A guest registers from a phone while the folder is watched.
  const phone = await page.context().newPage()
  await phone.goto(`/f/${code}`)
  const b64 = await phone.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 400, height: 400 })
    const ctx = c.getContext('2d')!
    for (let y = 0; y < 400; y += 10) for (let x = 0; x < 400; x += 10) {
      ctx.fillStyle = (x + y) % 20 ? '#f4d2b8' : '#6b3b2a'
      ctx.fillRect(x, y, 10, 10)
    }
    return c.toDataURL('image/jpeg', 0.9).split(',')[1]
  })
  const reg = await phone.request.post(`/api/v1/public/face/${code}/register`, {
    multipart: { name: 'Meena', phone: '98400 88776', side: 'BRIDE', consent: 'true', deviceId: 'device-e2e-late-guest-aaaa', selfie: { name: 'me.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') } },
  })
  expect(reg.status()).toBe(201)
  await phone.close()

  // The Live tab notices by itself (it asks about once a minute) and starts looking, with no button pressed.
  await page.waitForFunction(() => (window as unknown as { __lateSearch: boolean }).__lateSearch === true, null, { timeout: 150_000, polling: 500 })
  await shot(page, 'live-late-searching')
  // ...and it ends by itself.
  await expect(status).not.toContainText('registered later in the earlier photos', { timeout: 90_000 })
  await expect(status).toContainText('Watching “Camera FTP”')

  await page.getByRole('button', { name: 'Stop watching' }).click()
  await expect(page.getByRole('button', { name: 'Choose folder and start' })).toBeVisible()
})
