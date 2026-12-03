import { expect, test, type Page } from '@playwright/test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// The People page (FACE_RECOGNITION_ENABLED=true FACE_PEOPLE_ENABLED=true, demo studio on VIP). Skipped in
// a normal run (flags off). The real face model runs in the browser.
// FACE_SAMPLE_DIR (optional): a folder of face photos to group, containing selfie.jpg of one of the people;
// without it, plain pictures are used and only "no face" is checked.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const SAMPLES = process.env.FACE_SAMPLE_DIR
const tag = uniqueTag()
const customer = `Nila ${tag}`

async function on(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.facePeople === true && me.studio?.plan?.code === 'ALL_ACCESS'
}

test('studio: find people in the browser, name them from a selfie, correct and send', async ({ page, context }) => {
  test.setTimeout(900_000)
  await login(page)
  test.skip(!(await on(page)), 'Needs FACE_RECOGNITION_ENABLED, FACE_PEOPLE_ENABLED and the demo studio on VIP')

  const project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: customer, customerPhone: '98450 22334', eventName: `${customer} Wedding`, quota: 5 } })).json()
  const folder = await (await page.request.post(`/api/v1/selections/${project.id}/folders`, { data: { name: 'Edited' } })).json()
  const files = SAMPLES
    ? readdirSync(SAMPLES)
        .filter((f) => f !== 'selfie.jpg' && /\.jpe?g$/i.test(f))
        .map((f) => ({ name: f, mimeType: 'image/jpeg', buffer: readFileSync(join(SAMPLES, f)) }))
    : [0, 1, 2].map((i) => ({ name: `E${i}.png`, mimeType: 'image/png', buffer: gradientPng(320, 240, i * 70, i * 70 + 40) }))
  for (const file of files) expect((await page.request.post(`/api/v1/selections/${project.id}/photos`, { multipart: { folderId: folder.id, file } })).ok()).toBe(true)

  const fr = `/api/v1/face-recognition`
  const event = await (await page.request.post(`${fr}/events`, { data: { projectId: project.id } })).json()
  await page.request.put(`${fr}/${project.id}`, { data: { ...event.setup, enabled: true } })
  const selfie = SAMPLES ? readFileSync(join(SAMPLES, 'selfie.jpg')) : null
  if (selfie) {
    const r = await page.request.post(`/api/v1/public/face/${event.code}/register`, {
      multipart: { name: 'Kavin', phone: '98400 77777', consent: 'true', deviceId: 'device-e2e-aaaaaaaaaaaa', selfie: { name: 'me.jpg', mimeType: 'image/jpeg', buffer: selfie } },
    })
    expect(r.status()).toBe(201)
  }

  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`/face-recognition/${project.id}`)
  await expect(page.getByRole('tab')).toHaveText([/People/, /Guests/, /QR & Setup/])
  await page.getByRole('tab', { name: /People/ }).click()
  const started = Date.now()
  await page.getByRole('button', { name: 'Find people' }).click()
  const summary = page.getByTestId('face-people-summary')
  await expect(summary).toContainText(`${files.length} photos read`, { timeout: 600_000 })
  await expect(summary).toContainText('0 still to read')
  await expect(page.getByRole('button', { name: 'Find people' })).toBeVisible({ timeout: 120_000 })
  console.log(`${files.length} photos read in ${((Date.now() - started) / 1000).toFixed(0)} s: ${await summary.innerText()}`)

  if (!selfie) {
    await expect(summary).toContainText(`${files.length} with no face`)
    await expect(page.getByText('No people yet')).toBeVisible()
    expect(errors).toEqual([])
    return
  }

  const grid = page.getByTestId('face-people')
  const list = async () => (await (await page.request.get(`${fr}/${project.id}/people`)).json()).people as { id: string; number: number; guestName: string | null; photos: number }[]
  for (const p of await list()) {
    const d = await (await page.request.get(`${fr}/${project.id}/people/${p.id}`)).json()
    const names = await (await page.request.get(`${fr}/${project.id}/photos`)).json()
    const byId = new Map(names.data.map((x: { photoId: string; name: string | null }) => [x.photoId, x.name]))
    console.log(`  ${p.guestName ?? `Person ${p.number}`} (${p.photos}): ${d.photos.map((x: { photoId: string }) => byId.get(x.photoId) ?? x.photoId).join(', ')}`)
  }
  if (process.env.FACE_SHOT_DIR) await page.screenshot({ path: join(process.env.FACE_SHOT_DIR, 'people.png'), fullPage: true })

  // The guest's group carries their name and opens with their photos.
  await grid.getByRole('button', { name: /Kavin/ }).first().click()
  await expect(page.getByRole('heading', { name: 'Kavin' })).toBeVisible()
  const photos = page.getByRole('region', { name: 'Photos of Kavin' }).locator('.fr-photo')
  const before = await photos.count()
  expect(before).toBeGreaterThan(1)
  if (process.env.FACE_SHOT_DIR) await page.screenshot({ path: join(process.env.FACE_SHOT_DIR, 'person.png'), fullPage: true })
  await page.getByRole('button', { name: 'Remove this photo (not this person)' }).first().click()
  await expect(photos).toHaveCount(before - 1)
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download photos' }).click()
  expect((await download).suggestedFilename()).toBe('Kavin.zip')

  // A typed name stays on its person after a reload.
  await page.getByRole('button', { name: 'All people' }).click()
  const other = (await list()).find((p) => !p.guestName)!
  await grid.getByRole('button', { name: new RegExp(`^Person ${other.number} `) }).click()
  await page.getByRole('textbox', { name: 'Name' }).fill('Aunt Meena')
  await page.getByRole('button', { name: 'Save name' }).click()
  await expect(page.getByRole('heading', { name: 'Aunt Meena' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Aunt Meena' })).toBeVisible()

  await page.getByRole('button', { name: 'All people' }).click()
  await grid.getByRole('button', { name: /Kavin/ }).first().click()
  const [wa] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: /^Send$/ }).click()])
  await wa.waitForURL(/wa\.me|whatsapp/, { waitUntil: 'commit' }).catch(() => undefined)
  const sentTo = decodeURIComponent(wa.url())
  expect(sentTo).toMatch(/wa\.me\/919840077777|phone=919840077777/)
  const token = /\/p\/([A-Za-z0-9_-]{22,})/.exec(sentTo)![1]
  await wa.close()
  const guest = await (await context.browser()!.newContext({ viewport: { width: 390, height: 844 } })).newPage()
  await guest.goto(new URL(`/p/${token}`, page.url()).href)
  await expect(guest.locator('.fg-gallery img')).toHaveCount(before - 1)

  // Phone width: no sideways scroll.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'All people' }).click()
  await expect(grid).toBeVisible()
  const [doc, win] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  expect(doc).toBeLessThanOrEqual(win)
  if (process.env.FACE_SHOT_DIR) await page.screenshot({ path: join(process.env.FACE_SHOT_DIR, 'phone.png'), fullPage: true })
  expect(errors).toEqual([])
})
