import { expect, test, type Page } from '@playwright/test'
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { login, uniqueTag } from './helpers'

// The Accurate engine (beta): YuNet + AuraFace, read and compared in the browser. FACE_RECOGNITION_ENABLED=true, demo
// studio on VIP, and FACE_SAMPLE_DIR (a folder of face photos: selfie.jpg and priya_1.jpg register the guests; david_*,
// priya_*, elena_*, marcus_* and noface.jpg are the photos). Skipped in a normal run. The real models run in the browser.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const SAMPLES = process.env.FACE_SAMPLE_DIR
const tag = uniqueTag()
const fr = '/api/v1/face-recognition'

async function on(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.facePeople === true && me.studio?.plan?.code === 'ALL_ACCESS'
}

async function setup(page: Page, name: string, photos: { name: string; mimeType: string; buffer: Buffer }[] = []) {
  const project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: `${name} ${tag}`, customerPhone: '98450 22334', eventName: `${name} ${tag} Wedding`, quota: 5 } })).json()
  const folder = await (await page.request.post(`/api/v1/selections/${project.id}/folders`, { data: { name: 'Edited' } })).json()
  for (const file of photos) expect((await page.request.post(`/api/v1/selections/${project.id}/photos`, { multipart: { folderId: folder.id, file } })).ok()).toBe(true)
  const event = await (await page.request.post(`${fr}/events`, { data: { projectId: project.id } })).json()
  await page.request.put(`${fr}/${project.id}`, { data: { ...event.setup, enabled: true } })
  return { id: project.id as string, code: event.code as string }
}

async function register(page: Page, code: string, name: string, phone: string, photo: Buffer, second?: Buffer) {
  const r = await page.request.post(`/api/v1/public/face/${code}/register`, {
    multipart: { name, phone, consent: 'true', deviceId: `device-e2e-${name.toLowerCase()}-aaaaaaaa`, selfie: { name: 'me.jpg', mimeType: 'image/jpeg', buffer: photo }, ...(second && { selfie2: { name: 'me2.jpg', mimeType: 'image/jpeg', buffer: second } }) },
  })
  expect(r.status()).toBe(201)
}

/** What each guest was found in: sure photos (by file name) and photos to check. */
async function foundFor(page: Page, projectId: string) {
  const photos = await (await page.request.get(`${fr}/${projectId}/photos`)).json()
  const nameOf = new Map(photos.data.map((x: { photoId: string; name: string | null }) => [x.photoId, x.name]))
  const people = await (await page.request.get(`${fr}/${projectId}/people`)).json()
  const out: Record<string, { sure: string[]; check: string[] }> = {}
  for (const g of people.guests as { guestId: string; name: string }[]) {
    const d = await (await page.request.get(`${fr}/${projectId}/people/${g.guestId}`)).json()
    const name = (x: { photoId: string }) => String(nameOf.get(x.photoId))
    out[g.name] = { sure: d.photos.filter((x: { doubtful: boolean }) => !x.doubtful).map(name), check: d.photos.filter((x: { doubtful: boolean }) => x.doubtful).map(name) }
  }
  return out
}

/** Each guest is found in their own pictures, and never surely in another person's solo picture. */
function expectOwnPhotos(found: Awaited<ReturnType<typeof foundFor>>) {
  for (const [guest, list] of Object.entries(found)) {
    expect(list.sure.length, `${guest} has sure photos`).toBeGreaterThan(0)
    const others = ['david', 'priya', 'elena', 'marcus'].filter((o) => o !== guest.toLowerCase())
    expect(list.sure.filter((n) => others.some((o) => n.startsWith(`${o}_`))), `${guest}: other people's solo photos`).toEqual([])
  }
}

function watch(page: Page) {
  const seen = { faceApi: 0, standardPhoto: 0, accurate: 0, photoFetches: 0, errors: [] as string[] }
  page.on('request', (r) => {
    // The engine downloads a photo to read it with fetch; thumbnails on the page are images.
    if (r.resourceType() === 'fetch' && /\/api\/v1\/files\/[^/?]+$/.test(r.url())) seen.photoFetches++
    if (/\/vendor\/face-api\//.test(r.url())) seen.faceApi++
    if (/\/people\/photo$/.test(r.url())) seen.standardPhoto++
    if (/\/people\/accurate$/.test(r.url())) seen.accurate++
  })
  page.on('pageerror', (e) => seen.errors.push(e.message))
  return seen
}

test('studio: the Accurate engine finds guests in the originals while a folder uploads', async ({ page }) => {
  test.setTimeout(900_000)
  await login(page)
  test.skip(!(await on(page)) || !SAMPLES, 'Needs FACE_RECOGNITION_ENABLED and FACE_SAMPLE_DIR')
  const seen = watch(page)
  const p = await setup(page, 'Esha')
  // David gave two registration photos: they are compared as one (their average).
  await register(page, p.code, 'David', '98400 44444', readFileSync(join(SAMPLES!, 'selfie.jpg')), readFileSync(join(SAMPLES!, 'david_2.jpg')))
  await register(page, p.code, 'Priya', '98400 55555', readFileSync(join(SAMPLES!, 'priya_1.jpg')))
  const dir = join(test.info().outputPath('shoot'), 'Reception')
  mkdirSync(dir, { recursive: true })
  const files = readdirSync(SAMPLES!).filter((f) => f !== 'selfie.jpg' && /\.jpe?g$/i.test(f))
  for (const f of files) copyFileSync(join(SAMPLES!, f), join(dir, f))

  await page.goto(`/photo-selection/${p.id}`)
  const chooser = page.waitForEvent('filechooser')
  await page.locator('.ef-actions .ef-btn', { hasText: 'Upload Folder' }).click()
  await (await chooser).setFiles(dir)
  const dialog = page.getByRole('dialog', { name: 'Select Folders to Upload' })
  await expect(dialog.getByTestId('find-guests')).toContainText('Find registered guests while uploading (2 registered)')
  // The engine choice sits under it, and the Accurate engine is the one in use unless this computer chose the standard one.
  const choice = dialog.getByTestId('engine-toggle').getByRole('checkbox')
  await expect(choice).toBeChecked()
  expect(await page.evaluate(() => localStorage.getItem('face-engine'))).toBeNull()
  const started = Date.now()
  await dialog.getByTestId('start-upload').click()
  await expect(page.getByText(`Looked for guests in ${files.length} photos`)).toBeVisible({ timeout: 800_000 })
  console.log(`${files.length} photos uploaded and read by the Accurate engine in ${((Date.now() - started) / 1000).toFixed(0)} s`)

  // Only the Accurate engine ran: no face-api model was fetched and no standard face was sent.
  expect(seen.faceApi).toBe(0)
  expect(seen.standardPhoto).toBe(0)
  expect(seen.accurate).toBeGreaterThanOrEqual(files.length)
  const people = await (await page.request.get(`${fr}/${p.id}/people?engine=accurate`)).json()
  expect(people.pending).toEqual([])
  const found = await foundFor(page, p.id)
  for (const [g, l] of Object.entries(found)) console.log(`  ${g}: sure ${l.sure.join(', ')}${l.check.length ? ` | check ${l.check.join(', ')}` : ''}`)
  expectOwnPhotos(found)
  expect(seen.errors).toEqual([])
})

test('studio: Find guests and Look again on the People page with the Accurate engine', async ({ page }) => {
  test.setTimeout(900_000)
  await login(page)
  test.skip(!(await on(page)) || !SAMPLES, 'Needs FACE_RECOGNITION_ENABLED and FACE_SAMPLE_DIR')
  const seen = watch(page)
  const files = readdirSync(SAMPLES!).filter((f) => f !== 'selfie.jpg' && /\.jpe?g$/i.test(f))
  const p = await setup(page, 'Farah', files.map((f) => ({ name: f, mimeType: 'image/jpeg', buffer: readFileSync(join(SAMPLES!, f)) })))
  await register(page, p.code, 'David', '98400 44444', readFileSync(join(SAMPLES!, 'selfie.jpg')))
  await register(page, p.code, 'Priya', '98400 55555', readFileSync(join(SAMPLES!, 'priya_1.jpg')))

  // The Accurate engine is the default: nothing is chosen on this computer.
  expect(await page.evaluate(() => localStorage.getItem('face-engine'))).toBeNull()
  await page.goto(`/face-recognition/${p.id}?tab=people`)
  await expect(page.getByTestId('face-people-summary')).toContainText(`${files.length} still to read`, { timeout: 60_000 })
  await expect(page.getByTestId('engine-toggle').getByRole('checkbox')).toBeChecked()
  await page.getByRole('button', { name: 'Find guests' }).click()
  await expect(page.getByTestId('face-people-summary')).toContainText('0 still to read', { timeout: 600_000 })
  await expect(page.getByText(/more found for your guests|No more photos found/)).toBeVisible({ timeout: 600_000 })
  expect(seen.faceApi).toBe(0)
  expect(seen.standardPhoto).toBe(0)
  const first = await foundFor(page, p.id)
  for (const [g, l] of Object.entries(first)) console.log(`  ${g}: sure ${l.sure.length}, check ${l.check.length}`)
  expectOwnPhotos(first)

  // Look again reads every photo once more: nobody loses a photo, nothing is listed twice.
  await expect(page.getByRole('button', { name: 'Look again for missed photos' })).toBeVisible()
  const downloaded = seen.photoFetches
  const startedAgain = Date.now()
  await page.getByRole('button', { name: 'Look again for missed photos' }).click()
  await expect(page.locator('.fr-progress')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('.fr-progress')).toHaveCount(0, { timeout: 600_000 })
  console.log(`Look again took ${((Date.now() - startedAgain) / 1000).toFixed(0)} s, ${seen.photoFetches - downloaded} photos downloaded again`)
  // The readings of the first run were kept on this computer: Look again only compares them, nothing is downloaded or read twice.
  expect(downloaded).toBeGreaterThanOrEqual(files.length)
  expect(seen.photoFetches).toBe(downloaded)
  const again = await foundFor(page, p.id)
  for (const [g, l] of Object.entries(again)) {
    expect(l.sure.length).toBeGreaterThanOrEqual(first[g].sure.length)
    expect(new Set([...l.sure, ...l.check]).size).toBe(l.sure.length + l.check.length)
  }
  expectOwnPhotos(again)

  // Unticked: the standard engine is chosen on this computer.
  await page.getByTestId('engine-toggle').getByRole('checkbox').uncheck()
  expect(await page.evaluate(() => localStorage.getItem('face-engine'))).toBe('standard')
  expect(seen.errors).toEqual([])
})

/** A photo made soft (drawn `side` pixels wide and back), like one from a poor phone camera. */
async function softened(page: Page, photo: Buffer, side: number) {
  const soft = await page.evaluate(
    async ([base64, side]) => {
      const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(base64 as string), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }))
      const draw = (from: CanvasImageSource, width: number, height: number) => {
        const canvas = new OffscreenCanvas(width, height)
        const c = canvas.getContext('2d')!
        c.imageSmoothingQuality = 'high'
        c.drawImage(from, 0, 0, width, height)
        return canvas
      }
      const small = draw(picture, side as number, Math.round((picture.height * (side as number)) / picture.width))
      const blob = await draw(small, picture.width, picture.height).convertToBlob({ type: 'image/jpeg', quality: 0.95 })
      return Array.from(new Uint8Array(await blob.arrayBuffer()), (n) => String.fromCharCode(n)).join('')
    },
    [photo.toString('base64'), side],
  )
  return Buffer.from(soft, 'latin1')
}

test('studio: the faces the studio says "Yes" to teach Look again what a guest looks like at the event', async ({ page }) => {
  test.setTimeout(900_000)
  await login(page)
  test.skip(!(await on(page)) || !SAMPLES, 'Needs FACE_RECOGNITION_ENABLED and FACE_SAMPLE_DIR')
  const seen = watch(page)
  const files = readdirSync(SAMPLES!).filter((f) => f !== 'selfie.jpg' && /\.jpe?g$/i.test(f))
  const p = await setup(page, 'Gita', files.map((f) => ({ name: f, mimeType: 'image/jpeg', buffer: readFileSync(join(SAMPLES!, f)) })))
  // David's registration photo is a soft one here, so some of David's photos wait in "please check" (with the sharp one all are sure).
  await register(page, p.code, 'David', '98400 44444', await softened(page, readFileSync(join(SAMPLES!, 'selfie.jpg')), 130))
  await register(page, p.code, 'Priya', '98400 55555', readFileSync(join(SAMPLES!, 'priya_1.jpg')))
  await page.goto(`/face-recognition/${p.id}?tab=people`)
  await expect(page.getByTestId('face-people-summary')).toContainText(`${files.length} still to read`, { timeout: 60_000 })
  await page.getByRole('button', { name: 'Find guests' }).click()
  await expect(page.getByTestId('face-people-summary')).toContainText('0 still to read', { timeout: 600_000 })
  await expect(page.getByText(/more found for your guests|No more photos found/)).toBeVisible({ timeout: 600_000 })
  const first = await foundFor(page, p.id)
  for (const [g, l] of Object.entries(first)) console.log(`  before: ${g}: sure ${l.sure.join(', ')}${l.check.length ? ` | check ${l.check.join(', ')}` : ''}`)

  // The studio says "Yes to all" on each guest's "please check" screen.
  let said = 0
  for (const [name, list] of Object.entries(first)) {
    if (!list.check.length) continue
    await page.getByRole('button', { name: new RegExp(`${name} – please check`) }).click()
    await page.getByRole('button', { name: 'Yes to all' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Yes to all' }).click()
    await expect(page.getByText('Nothing left to check.')).toBeVisible()
    await page.getByRole('button', { name: 'All guests' }).click()
    said += list.check.length
  }
  expect(said).toBeGreaterThan(0)
  const told = await (await page.request.get(`${fr}/${p.id}/people?engine=accurate`)).json()
  expect(told.taught.length).toBe(said)

  await page.reload()
  await page.getByRole('button', { name: 'Look again for missed photos' }).click()
  await expect(page.locator('.fr-progress')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('.fr-progress')).toHaveCount(0, { timeout: 600_000 })
  const again = await foundFor(page, p.id)
  for (const [g, l] of Object.entries(again)) {
    console.log(`  after: ${g}: sure ${l.sure.join(', ')}${l.check.length ? ` | check ${l.check.join(', ')}` : ''}`)
    // What the studio said yes to stays theirs, nobody loses a photo, nothing is listed twice.
    for (const n of first[g].sure) expect(l.sure, `${g} keeps ${n}`).toContain(n)
    for (const n of first[g].check) expect(l.sure, `${g}: yes to ${n} stays`).toContain(n)
    expect(new Set([...l.sure, ...l.check]).size).toBe(l.sure.length + l.check.length)
  }
  // Nobody is let in wrongly by what they learned: each guest is found only in their own pictures.
  expectOwnPhotos(again)
  expect(seen.errors).toEqual([])
})
