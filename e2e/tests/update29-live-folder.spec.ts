import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// Face Recognition during the event (FACE_RECOGNITION_ENABLED=true, demo studio on VIP): the Live tab's switch, the folder
// watcher (a stand-in for the browser's folder picker holds 40 photos, so groups of 15 go up one after the other after the second look), and a
// guest's live page. Matching itself is checked in the API tests (face-live.e2e-spec.ts); no guest is registered while the
// folder is watched, so no face model is loaded here. Skipped in a normal run (flag off).

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const SHOTS = process.env.FACE_SHOT_DIR
const shot = async (page: Page, name: string) => void (SHOTS && (await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true })))
const tag = uniqueTag()
const customer = `Anu ${tag}`
const PHOTOS = 40
let project: { id: string }
let code = ''

async function liveAndVip(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.faceRecognitionLive === true && me.studio?.plan?.code === 'ALL_ACCESS'
}

/** A detailed (sharp, bright) test "selfie", drawn in the page. */
async function selfie(page: Page) {
  const b64 = await page.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 400, height: 400 })
    const ctx = c.getContext('2d')!
    for (let y = 0; y < 400; y += 10) for (let x = 0; x < 400; x += 10) {
      ctx.fillStyle = (x + y) % 20 ? '#f4d2b8' : '#6b3b2a'
      ctx.fillRect(x, y, 10, 10)
    }
    return c.toDataURL('image/jpeg', 0.9).split(',')[1]
  })
  return Buffer.from(b64, 'base64')
}

test('studio: the Live tab, the live gallery is on for a new event and can be turned off and on', async ({ page }) => {
  await login(page)
  test.skip(!(await liveAndVip(page)), 'Needs FACE_RECOGNITION_ENABLED=true and the demo studio on VIP')
  project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: customer, customerPhone: '98450 33445', eventName: `${customer} Wedding`, quota: 5 } })).json()
  const made = await page.request.post('/api/v1/face-recognition/events', { data: { projectId: project.id } })
  expect(made.status()).toBe(201)
  code = (await made.json()).code
  const ev = await (await page.request.get(`/api/v1/face-recognition/${project.id}`)).json()
  expect((await page.request.put(`/api/v1/face-recognition/${project.id}`, { data: { ...ev.setup, enabled: true } })).ok()).toBe(true)

  await page.goto(`/face-recognition/${project.id}`)
  await page.getByRole('tab', { name: 'Live' }).click()
  await expect(page.getByRole('heading', { name: 'Live gallery for guests' })).toBeVisible()
  const toggle = page.getByLabel('Guests see their photos during the event')
  // A new event starts with it ON: every guest's link fills up by itself.
  await expect(toggle).toBeChecked()
  expect((await (await page.request.get(`/api/v1/face-recognition/${project.id}`)).json()).setup.liveGallery).toBe(true)
  // The switch changes once the server has saved it, so click its label and wait for that.
  await page.getByText('Guests see their photos during the event').click()
  await expect(page.getByText('Live gallery is off')).toBeVisible()
  await expect(toggle).not.toBeChecked()
  await page.getByText('Guests see their photos during the event').click()
  await expect(page.getByText('Live gallery is on')).toBeVisible()
  await expect(toggle).toBeChecked()
  await shot(page, 'live-tab-on')

  // The camera guide: closed sections that open, with the official FileZilla link.
  await expect(page.getByRole('heading', { name: 'Connect your camera (step by step)' })).toBeVisible()
  const laptop = page.getByText('1. Set up the laptop (FileZilla Server, free)')
  await laptop.click()
  await expect(page.getByRole('link', { name: 'filezilla-project.org' })).toBeVisible()
  await page.getByText('2. Tell the camera where to send photos').click()
  await expect(page.getByRole('rowheader', { name: 'Port' })).toBeVisible()
  await shot(page, 'live-guide-open')
  const after = await (await page.request.get(`/api/v1/face-recognition/${project.id}`)).json()
  expect(after.setup.liveGallery).toBe(true)

  // Saving the QR & Setup page afterwards leaves the switch as it is.
  await page.getByRole('tab', { name: 'QR & Setup' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  const kept = await (await page.request.get(`/api/v1/face-recognition/${project.id}`)).json()
  expect(kept.setup.liveGallery).toBe(true)
})

test('studio: the folder watcher sends the photos that arrive, once each', async ({ page }) => {
  test.skip(!code, 'Studio step skipped')
  test.setTimeout(180_000)
  await login(page)
  const bytes = Array.from({ length: PHOTOS }, (_, i) => gradientPng(80, 60, i * 5, i * 5 + 40).toString('base64'))
  // The browser's folder picker, standing in for a camera's FTP folder with photos in it.
  await page.addInitScript((files: string[]) => {
    const entries = files.map((b64, i) => {
      const data = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      const name = `IMG_${String(i + 1).padStart(4, '0')}.png`
      return { kind: 'file', name, getFile: async () => new File([data], name, { type: 'image/png', lastModified: 1_700_000_000_000 + i }) }
    })
    ;(window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async () => ({
      kind: 'directory',
      name: 'Camera FTP',
      values: async function* () {
        yield* entries
      },
    })
  }, bytes)

  await page.goto(`/face-recognition/${project.id}?tab=live`)
  await expect(page.getByRole('heading', { name: 'Send photos from a folder on this computer' })).toBeVisible()
  await page.getByRole('button', { name: 'Choose folder and start' }).click()
  const status = page.getByRole('status').filter({ hasText: 'Watching' })
  await expect(status).toContainText('Watching “Camera FTP”')
  await shot(page, 'live-watching')
  // A photo goes up once two looks (10 s apart) found it unchanged; a full group of 15 goes at once, the rest follow.
  await expect(status).toContainText(`${PHOTOS} sent`, { timeout: 120_000 })
  await expect(status).toContainText('0 waiting')
  await shot(page, 'live-sent')

  const photos = await (await page.request.get(`/api/v1/selections/${project.id}/photos`)).json()
  const live = await (await page.request.get(`/api/v1/selections/${project.id}/folders`)).json()
  const folder = live.find((f: { name: string }) => f.name === 'Live photos')
  expect(folder).toBeTruthy()
  expect(photos.filter((p: { folderId: string }) => p.folderId === folder.id)).toHaveLength(PHOTOS)
  // The folder is searched for guests like any other.
  const ev = await (await page.request.get(`/api/v1/face-recognition/${project.id}`)).json()
  expect(ev.setup.scanFolderIds).toContain(folder.id)

  // Another look finds nothing new to send.
  await page.waitForTimeout(25_000)
  await expect(status).toContainText(`${PHOTOS} sent`)
  const again = await (await page.request.get(`/api/v1/selections/${project.id}/photos`)).json()
  expect(again.filter((p: { folderId: string }) => p.folderId === folder.id)).toHaveLength(PHOTOS)

  await page.getByRole('button', { name: 'Stop watching' }).click()
  await expect(page.getByRole('button', { name: 'Choose folder and start' })).toBeVisible()
})

test('guest: registers and gets a live page that says more photos are coming', async ({ browser }) => {
  test.skip(!code, 'Studio step skipped')
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await phone.goto(`/f/${code}`)
  await expect(phone.getByRole('heading', { name: customer })).toBeVisible()
  const r = await phone.request.post(`/api/v1/public/face/${code}/register`, {
    multipart: { name: 'Kavin', phone: '98400 77777', side: 'GROOM', consent: 'true', deviceId: 'device-e2e-kavin-live-aaaa', selfie: { name: 'me.jpg', mimeType: 'image/jpeg', buffer: await selfie(phone) } },
  })
  expect(r.status()).toBe(201)
  const { galleryUrl } = await r.json()
  expect(galleryUrl).toMatch(/\/p\/[A-Za-z0-9_-]{22,}$/)

  await phone.goto(new URL(galleryUrl).pathname)
  await expect(phone.getByText(/Hi Kavin, your photos will appear here/)).toBeVisible()
  await expect(phone.getByText(/Live: more photos appear here as they are found/)).toBeVisible()
  await expect(phone.locator('.fg-gallery img')).toHaveCount(0)
  await shot(phone, 'live-guest-page')
  await phone.close()
})
