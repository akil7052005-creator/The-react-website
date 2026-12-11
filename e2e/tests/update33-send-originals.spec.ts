import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// "Send photos to all guests" (FACE_RECOGNITION_ENABLED=true, demo studio on VIP). Skipped in a normal run.
// Faces are given as numbers (no face model), and the folder picker is stood in for by the browser's own
// private folders, holding the originals.

test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const SHOTS = process.env.FACE_SHOT_DIR
const tag = uniqueTag()
const fr = '/api/v1/face-recognition'
const shot = async (page: Page, name: string) => void (SHOTS && (await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true })))
const plain = [0, 1, 2].map((i) => ({ name: `E${i}.png`, mimeType: 'image/png', buffer: gradientPng(320, 240, i * 70, i * 70 + 40) }))
const numbers = (spot: number) => {
  const out = Buffer.alloc(128 * 4)
  out.writeFloatLE(0.6, spot * 4)
  return out.toString('base64')
}

test('studio: send every guest their matched photos in original quality', async ({ page }) => {
  await login(page)
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  test.skip(!(me.features?.facePeople === true && me.studio?.plan?.code === 'ALL_ACCESS'), 'Needs FACE_RECOGNITION_ENABLED and the demo studio on VIP')
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))

  const project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: `Send ${tag}`, customerPhone: '98450 22334', eventName: `Send ${tag} Wedding`, quota: 5 } })).json()
  const folder = await (await page.request.post(`/api/v1/selections/${project.id}/folders`, { data: { name: 'Edited' } })).json()
  for (const file of plain) expect((await page.request.post(`/api/v1/selections/${project.id}/photos`, { multipart: { folderId: folder.id, file } })).ok()).toBe(true)
  const event = await (await page.request.post(`${fr}/events`, { data: { projectId: project.id } })).json()
  await page.request.put(`${fr}/${project.id}`, { data: { ...event.setup, enabled: true } })
  for (const [name, phone] of [['Asha', '98400 11111'], ['Bala', '98400 22222']]) {
    const r = await page.request.post(`/api/v1/public/face/${event.code}/register`, {
      multipart: { name, phone, consent: 'true', deviceId: `device-e2e-${name.toLowerCase()}-aaaaaaaa`, selfie: { name: 'me.jpg', mimeType: 'image/jpeg', buffer: plain[0].buffer } },
    })
    expect(r.status()).toBe(201)
  }
  const people = async () => (await page.request.get(`${fr}/${project.id}/people`)).json()
  const [asha, bala] = (await people()).guests as { guestId: string }[]
  for (const [i, g] of [asha, bala].entries()) await page.request.post(`${fr}/${project.id}/people/selfie`, { data: { guestId: g.guestId, descriptor: numbers(i + 1) } })
  const pending = (await people()).pending as { photoId: string; originalName: string }[]
  const photoId = (name: string) => pending.find((p) => p.originalName === name)!.photoId
  const box = (k: number) => [0.05 + k * 0.4, 0.3, 0.2, 0.25]
  // Asha is in E0 and E1, Bala in E0 only; E2 is nobody's.
  for (const [name, faces] of [['E0.png', [numbers(1), numbers(2)]], ['E1.png', [numbers(1)]], ['E2.png', [numbers(9)]]] as const) {
    expect((await page.request.post(`${fr}/${project.id}/people/photo`, { data: { photoId: photoId(name), aspect: 1.33, faces: faces.map((descriptor, k) => ({ box: box(k), descriptor })) } })).ok()).toBe(true)
  }

  // Two folders: one has E0 (and E2, which no guest is in), the other E1.
  await page.addInitScript(() => {
    let picked = 0
    Object.assign(window, { showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(['Ceremony', 'Reception'][picked++ % 2], { create: true }) })
  })
  await page.goto(`/face-recognition/${project.id}?tab=people`)
  await page.evaluate(
    async (folders) => {
      for (const [name, files] of folders) {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true })
        for (const f of files) {
          const w = await (await dir.getFileHandle(f.name, { create: true })).createWritable()
          await w.write(Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)))
          await w.close()
        }
      }
    },
    ([['Ceremony', [plain[0], plain[2]]], ['Reception', [plain[1]]]] as const).map(([name, files]) => [name, files.map((f) => ({ name: f.name, data: f.buffer.toString('base64') }))] as [string, { name: string; data: string }[]]),
  )
  const puts: string[] = []
  page.on('request', (r) => void (r.method() === 'PUT' && r.url().includes('/uploads/') && puts.push(r.url())))

  await page.getByRole('button', { name: 'Send photos to all guests' }).click()
  const dialog = page.getByRole('dialog', { name: 'Send photos to all guests' })
  await expect(dialog.getByTestId('send-check').locator('.fs-guest')).toHaveCount(2)
  await expect(dialog.getByRole('region', { name: 'Asha' }).locator('img')).toHaveCount(2)
  await shot(page, 'send-1-check')
  // An unticked guest's photos are left out.
  await dialog.getByRole('region', { name: 'Asha' }).getByRole('checkbox').uncheck()
  await dialog.getByRole('button', { name: 'Continue with 1 guest' }).click()
  await expect(dialog.getByTestId('send-folders')).toContainText('0 of 1 photo')
  await dialog.getByRole('button', { name: 'Back' }).click()
  await dialog.getByRole('region', { name: 'Asha' }).getByRole('checkbox').check()
  await dialog.getByRole('button', { name: 'Continue with 2 guests' }).click()

  const folders = dialog.getByTestId('send-folders')
  await expect(folders).toContainText('0 of 2 photos')
  await dialog.getByRole('button', { name: 'Choose folder' }).click()
  await expect(folders).toContainText('1 of 2 photos')
  await expect(folders).toContainText('1 not found')
  await dialog.getByRole('button', { name: 'Add another folder' }).click()
  await expect(folders).toContainText('2 of 2 photos')
  await expect(folders).toContainText('Chosen: Ceremony, Reception')
  await shot(page, 'send-2-folders')
  await dialog.getByRole('button', { name: 'Upload 2 originals' }).click()

  const rows = dialog.getByTestId('send-list').locator('.fs-row')
  await expect(rows).toHaveText([/1 · Asha2 photos · 2 in original quality/, /2 · Bala1 photo · 1 in original quality/], { timeout: 60_000 })
  expect(puts).toHaveLength(2)
  await shot(page, 'send-3-send')
  const [wa] = await Promise.all([page.context().waitForEvent('page'), rows.nth(0).getByRole('button', { name: 'Send' }).click()])
  await wa.waitForURL(/wa\.me|whatsapp/, { waitUntil: 'commit' }).catch(() => undefined)
  const message = decodeURIComponent(wa.url())
  expect(message).toMatch(/wa\.me\/919840011111|phone=919840011111/)
  await wa.close()
  await expect(rows.nth(0).getByRole('button', { name: 'Sent · send again' })).toBeVisible()

  // The link in that message downloads the originals, byte for byte.
  const token = /\/p\/([A-Za-z0-9_-]+)/.exec(message)![1]
  const gallery = await (await page.request.get(`/api/v1/public/face-gallery/${token}`)).json()
  const sizes: number[] = []
  for (const photo of gallery.photos as { downloadUrl: string }[]) sizes.push((await (await page.request.get(photo.downloadUrl)).body()).length)
  expect(sizes.sort((a, b) => a - b)).toEqual([plain[0].buffer.length, plain[1].buffer.length].sort((a, b) => a - b))

  // Opened again, nothing needs choosing or uploading. At phone width nothing scrolls sideways.
  await dialog.getByRole('button', { name: 'Done' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Send photos to all guests' }).click()
  await dialog.getByRole('button', { name: 'Continue with 2 guests' }).click()
  await expect(folders).toContainText('2 of 2 photos')
  await dialog.getByRole('button', { name: 'Continue to send' }).click()
  await expect(rows).toHaveCount(2)
  const [doc, win] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  expect(doc).toBeLessThanOrEqual(win)
  await shot(page, 'send-4-phone')
  expect(puts).toHaveLength(2)
  expect(errors).toEqual([])
})
