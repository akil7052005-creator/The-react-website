import { expect, test, type Page } from '@playwright/test'
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// The People page (FACE_RECOGNITION_ENABLED=true, demo studio on VIP). Skipped in
// a normal run (flags off). The real face model runs in the browser.
// FACE_SAMPLE_DIR (optional): a folder of face photos with selfie.jpg (one person), priya_1.jpg (another)
// and noface.jpg; without it the parts that need real faces are skipped.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))
// These tests are about the standard engine (face-api): the Accurate engine is the default, so this computer chooses the standard one.
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('face-engine', 'standard')))

const SAMPLES = process.env.FACE_SAMPLE_DIR
const SHOTS = process.env.FACE_SHOT_DIR
const tag = uniqueTag()
const fr = '/api/v1/face-recognition'
const shot = async (page: Page, name: string) => void (SHOTS && (await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true })))

async function on(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.facePeople === true && me.studio?.plan?.code === 'ALL_ACCESS'
}

/** A project with Face Recognition on. */
async function setup(page: Page, name: string, photos: { name: string; mimeType: string; buffer: Buffer }[] = []) {
  const project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: `${name} ${tag}`, customerPhone: '98450 22334', eventName: `${name} ${tag} Wedding`, quota: 5 } })).json()
  const folder = await (await page.request.post(`/api/v1/selections/${project.id}/folders`, { data: { name: 'Edited' } })).json()
  for (const file of photos) expect((await page.request.post(`/api/v1/selections/${project.id}/photos`, { multipart: { folderId: folder.id, file } })).ok()).toBe(true)
  const event = await (await page.request.post(`${fr}/events`, { data: { projectId: project.id } })).json()
  await page.request.put(`${fr}/${project.id}`, { data: { ...event.setup, enabled: true } })
  return { id: project.id as string, code: event.code as string }
}

async function register(page: Page, code: string, name: string, phone: string, photo: Buffer) {
  const r = await page.request.post(`/api/v1/public/face/${code}/register`, {
    multipart: { name, phone, consent: 'true', deviceId: `device-e2e-${name.toLowerCase()}-aaaaaaaa`, selfie: { name: 'me.jpg', mimeType: 'image/jpeg', buffer: photo } },
  })
  expect(r.status()).toBe(201)
}

const guestsOf = async (page: Page, projectId: string) => (await (await page.request.get(`${fr}/${projectId}/people`)).json()).guests as { guestId: string; number: number; name: string; photos: number; doubtful: number }[]
const plain = [0, 1, 2].map((i) => ({ name: `E${i}.png`, mimeType: 'image/png', buffer: gradientPng(320, 240, i * 70, i * 70 + 40) }))

/** A "face" as 128 numbers, for the parts that don't need the model. */
const numbers = (spot: number, nudge = 0) => {
  const out = Buffer.alloc(128 * 4)
  out.writeFloatLE(0.6, spot * 4)
  out.writeFloatLE(nudge, 127 * 4)
  return out.toString('base64')
}

test('studio: only registered guests, numbered, with a "please check" circle for doubtful photos', async ({ page }) => {
  await login(page)
  test.skip(!(await on(page)), 'Needs FACE_RECOGNITION_ENABLED and the demo studio on VIP')
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const p = await setup(page, 'Nila', plain)
  await register(page, p.code, 'Kavin', '98400 11111', Buffer.from(plain[0].buffer))
  await register(page, p.code, 'Meena', '98400 22222', Buffer.from(plain[1].buffer))
  // Meena's photo is given as numbers; Kavin's (a plain picture) is read in the browser and has no face.
  const [, meena] = await guestsOf(page, p.id)
  await page.request.post(`${fr}/${p.id}/people/selfie`, { data: { guestId: meena.guestId, descriptor: numbers(1) } })
  const photos = (await (await page.request.get(`${fr}/${p.id}/people`)).json()).pending as { photoId: string }[]
  const box = [0.3, 0.3, 0.2, 0.25]
  for (const [i, faces] of [[numbers(1), numbers(7)], [numbers(1, 0.53)], [numbers(7)]].entries()) {
    expect((await page.request.post(`${fr}/${p.id}/people/photo`, { data: { photoId: photos[i].photoId, aspect: 1.33, faces: faces.map((descriptor) => ({ box, descriptor })) } })).ok()).toBe(true)
  }

  await page.goto(`/face-recognition/${p.id}?tab=people`)
  const grid = page.getByTestId('face-people')
  // Kavin's picture is read in this browser (the face model loads first), so allow it time.
  await expect(grid.getByRole('button')).toHaveText([/^1 · Kavin.*isn’t clear/, /^2 · Meena1 photo/, /^2 · Meena – please check1 photo/], { timeout: 60_000 })
  await expect(page.getByRole('button', { name: 'Person 1' })).toHaveCount(0)
  // A guest's own circle always shows the photo they registered with, even once photos of them are found.
  const selfie = new RegExp(`/guests/${meena.guestId}/selfie`)
  await expect(grid.locator('button.fr-person:not(.doubt)').nth(1).locator('img')).toHaveAttribute('src', selfie)
  await shot(page, 'guests')

  await grid.getByRole('button', { name: /please check/ }).click()
  await expect(page.getByRole('heading', { name: '2 · Meena – please check' })).toBeVisible()
  const ask = page.getByRole('region', { name: 'Photos to check for Meena' })
  await expect(ask.locator('.fr-photo')).toHaveCount(1)
  await shot(page, 'check')
  await ask.getByRole('button', { name: 'Yes' }).click()
  await expect(page.getByText('Nothing left to check.')).toBeVisible()
  await page.getByRole('button', { name: 'Back to Meena’s photos' }).click()
  const mine = page.getByRole('region', { name: 'Photos of Meena' })
  await expect(mine.locator('.fr-photo')).toHaveCount(2)
  await expect(page.locator('.fr-person-head .fr-face img')).toHaveAttribute('src', selfie)
  await expect(page.getByRole('button', { name: 'Add missed photos' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy originals to a folder' })).toBeVisible()
  await shot(page, 'guest')
  // A double click opens the photo large, with zoom; the arrows go to the other photo; Esc closes it.
  await mine.locator('.fr-photo img').first().dblclick()
  const viewer = page.getByRole('dialog', { name: 'Meena: photo 1 of 2' })
  await expect(viewer).toBeVisible()
  await expect(viewer.getByRole('button', { name: 'Zoom out' })).toBeDisabled()
  await viewer.getByRole('button', { name: 'Zoom in' }).click()
  await expect(viewer.getByText('150%')).toBeVisible()
  await viewer.locator('.fr-zoom-img').last().dblclick()
  await expect(viewer.getByText('100%')).toBeVisible()
  await viewer.locator('.fr-zoom-img').last().dblclick()
  await expect(viewer.getByText('250%')).toBeVisible()
  await shot(page, 'zoom')
  await viewer.getByRole('button', { name: 'Next photo' }).click()
  await expect(page.getByRole('dialog', { name: 'Meena: photo 2 of 2' })).toBeVisible()
  await expect(page.getByText('100%')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await mine.getByRole('button', { name: 'Remove this photo (not this person)' }).first().click()
  await expect(mine.locator('.fr-photo')).toHaveCount(1)
  const download = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download copies' }).click()
  expect((await download).suggestedFilename()).toBe('Meena.zip')
  const [wa] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('button', { name: /^Send$/ }).click()])
  await wa.waitForURL(/wa\.me|whatsapp/, { waitUntil: 'commit' }).catch(() => undefined)
  expect(decodeURIComponent(wa.url())).toMatch(/wa\.me\/919840022222|phone=919840022222/)
  await wa.close()

  // Phone width: no sideways scroll.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'All guests' }).click()
  await expect(grid).toBeVisible()
  const [doc, win] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  expect(doc).toBeLessThanOrEqual(win)
  await shot(page, 'phone')
  expect(errors).toEqual([])
})

test('studio: please check: an X on each photo (no “Not this person” button), Yes as before, “Delete all” asks first', async ({ page }) => {
  await login(page)
  test.skip(!(await on(page)), 'Needs FACE_RECOGNITION_ENABLED and the demo studio on VIP')
  const four = [0, 1, 2, 3].map((i) => ({ name: `C${i}.png`, mimeType: 'image/png', buffer: gradientPng(320, 240, i * 50, i * 50 + 30) }))
  const p = await setup(page, 'Chitra', four)
  await register(page, p.code, 'Meena', '98400 22222', Buffer.from(four[1].buffer))
  const [meena] = await guestsOf(page, p.id)
  await page.request.post(`${fr}/${p.id}/people/selfie`, { data: { guestId: meena.guestId, descriptor: numbers(1) } })
  const photos = (await (await page.request.get(`${fr}/${p.id}/people`)).json()).pending as { photoId: string }[]
  expect(photos).toHaveLength(4)
  // Four photos that are only just like her: all four are to check.
  for (const photo of photos) {
    expect((await page.request.post(`${fr}/${p.id}/people/photo`, { data: { photoId: photo.photoId, aspect: 1.33, faces: [{ box: [0.3, 0.3, 0.2, 0.25], descriptor: numbers(1, 0.53) }] } })).ok()).toBe(true)
  }

  await page.goto(`/face-recognition/${p.id}?tab=people`)
  await page.getByTestId('face-people').getByRole('button', { name: /please check/ }).click({ timeout: 60_000 })
  await expect(page.getByRole('heading', { name: '1 · Meena – please check' })).toBeVisible()
  const ask = page.getByRole('region', { name: 'Photos to check for Meena' })
  await expect(ask.locator('.fr-photo')).toHaveCount(4)

  // The text button under each photo is gone: Yes is the only button there, and the X sits top-right, opposite the zoom icon.
  await expect(ask.locator('figcaption.fr-ask button')).toHaveText(['Yes', 'Yes', 'Yes', 'Yes'])
  await expect(ask.getByText('Not this person', { exact: true })).toHaveCount(0)
  await expect(ask.getByRole('button', { name: 'Not this person' })).toHaveCount(4)
  const figure = (await ask.locator('.fr-photo').first().boundingBox())!
  const x = (await ask.locator('.fr-photo-x').first().boundingBox())!
  const zoom = (await ask.locator('.fr-photo-zoom').first().boundingBox())!
  expect(x.x + x.width).toBeGreaterThan(figure.x + figure.width - 10)
  expect(zoom.x).toBeLessThan(figure.x + 10)
  expect(Math.abs(x.y - zoom.y)).toBeLessThan(1)
  expect(Math.abs(x.width - zoom.width)).toBeLessThan(1)
  await shot(page, 'check-x')

  // "Delete all" is in the header row, next to the status badge, on this screen only.
  const head = page.locator('.fr-person-head p', { hasText: 'to check' })
  await expect(head.locator('.fr-status')).toBeVisible()
  await expect(head.getByRole('button', { name: 'Delete all' })).toBeVisible()
  await expect(head.getByRole('button', { name: 'Yes to all' })).toBeVisible()

  // The X does what "Not this person" did; Yes does what it did.
  await ask.getByRole('button', { name: 'Not this person' }).first().click()
  await expect(ask.locator('.fr-photo')).toHaveCount(3)
  await ask.getByRole('button', { name: 'Yes' }).first().click()
  await expect(ask.locator('.fr-photo')).toHaveCount(2)

  // Delete all asks first; Cancel leaves everything as it was.
  await head.getByRole('button', { name: 'Delete all' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Reject all 2 photos for Meena?')
  await shot(page, 'check-delete-all')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(ask.locator('.fr-photo')).toHaveCount(2)
  await head.getByRole('button', { name: 'Delete all' }).click()
  await dialog.getByRole('button', { name: 'Reject all' }).click()
  await expect(page.getByText('Nothing left to check.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Delete all' })).toHaveCount(0)
  expect((await guestsOf(page, p.id))[0]).toMatchObject({ photos: 1, doubtful: 0 })

  // Her own photos (the one she was confirmed in) keep their X, and no Delete all there.
  await page.getByRole('button', { name: 'Back to Meena’s photos' }).click()
  const mine = page.getByRole('region', { name: 'Photos of Meena' })
  await expect(mine.locator('.fr-photo')).toHaveCount(1)
  await expect(mine.getByRole('button', { name: 'Remove this photo (not this person)' })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Delete all' })).toHaveCount(0)
})

test('guest: a photo that isn’t clear brings up the note with an ✕, then takes it again', async ({ page, browser }) => {
  test.setTimeout(240_000)
  await login(page)
  test.skip(!(await on(page)), 'Needs FACE_RECOGNITION_ENABLED and the demo studio on VIP')
  const p = await setup(page, 'Latha')
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const guest = await context.newPage()
  await guest.goto(new URL(`/f/${p.code}`, page.url()).href)
  await guest.getByRole('button', { name: 'Get started' }).click()
  await guest.getByLabel('Your name').fill('Ravi')
  await guest.getByLabel('WhatsApp number').fill('98400 33333')
  await guest.getByRole('button', { name: 'Next' }).click()
  await expect(guest.getByText('Remove glasses, mask or cap.')).toBeVisible()
  const gallery = guest.locator('input[type=file]:not([capture])')
  const give = (buffer: Buffer, name = 'p.jpg') => gallery.setInputFiles({ name, mimeType: name.endsWith('png') ? 'image/png' : 'image/jpeg', buffer })

  await give(Buffer.from(plain[0].buffer), 'plain.png')
  const note = guest.getByRole('alertdialog')
  await expect(note).toContainText('Your photo isn’t clear. Please try again.', { timeout: 90_000 })
  for (const line of ['Face the camera in good light', 'Remove glasses, mask or cap', 'Only your face in the photo', 'Hold the phone steady']) await expect(note).toContainText(line)
  await shot(guest, 'note')
  await expect(note.getByRole('button', { name: 'Use this photo anyway' })).toHaveCount(0)
  await note.getByRole('button', { name: 'Close' }).click()
  await expect(note).toHaveCount(0)
  await expect(guest.getByRole('button', { name: 'Take a selfie' })).toBeVisible()
  await expect(guest.getByRole('button', { name: /^Use / })).toHaveCount(0)

  // Refused a second time: the guest is not left stuck, the photo can be sent as it is.
  await give(Buffer.from(plain[0].buffer), 'plain.png')
  await note.getByRole('button', { name: 'Use this photo anyway' }).click({ timeout: 90_000 })
  await guest.getByRole('button', { name: 'Use this selfie' }).click()
  await guest.getByRole('checkbox').check()
  await guest.getByRole('button', { name: 'Register' }).click()
  await expect(guest.getByRole('heading', { name: 'You’re registered!' })).toBeVisible()
  expect(await guestsOf(page, p.id)).toMatchObject([{ number: 1, name: 'Ravi' }])

  if (SAMPLES) {
    await guest.reload()
    await guest.getByRole('button', { name: 'Get started' }).click()
    await guest.getByLabel('Your name').fill('Ravi')
    await guest.getByLabel('WhatsApp number').fill('98400 33333')
    await guest.getByRole('button', { name: 'Next' }).click()
    await give(readFileSync(join(SAMPLES, 'selfie.jpg')))
    const use = guest.getByRole('button', { name: /^Use / })
    const more = guest.getByText('one more photo')
    await expect(use.or(more)).toBeVisible({ timeout: 90_000 })
    if (await more.isVisible()) {
      console.log('a second photo was asked for')
      await give(readFileSync(join(SAMPLES, 'selfie.jpg')))
    }
    await shot(guest, 'photo-taken')
    await use.click()
    await guest.getByRole('checkbox').check()
    await guest.getByRole('button', { name: 'Register' }).click()
    await expect(guest.getByRole('heading', { name: 'You’re registered!' })).toBeVisible()
    expect(await guestsOf(page, p.id)).toMatchObject([{ number: 1, name: 'Ravi' }])
  }
  await context.close()
})

test('studio: guests are found in the originals while a folder uploads', async ({ page }) => {
  test.setTimeout(600_000)
  await login(page)
  test.skip(!(await on(page)) || !SAMPLES, 'Needs FACE_RECOGNITION_ENABLED and FACE_SAMPLE_DIR')
  const p = await setup(page, 'Divya')
  await register(page, p.code, 'David', '98400 44444', readFileSync(join(SAMPLES!, 'selfie.jpg')))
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
  await expect(dialog.getByTestId('find-guests').getByRole('checkbox')).toBeChecked()
  await shot(page, 'upload')
  const started = Date.now()
  await dialog.getByTestId('start-upload').click()
  await expect(page.getByText(`Looked for guests in ${files.length} photos`)).toBeVisible({ timeout: 400_000 })
  console.log(`${files.length} photos uploaded and read in ${((Date.now() - started) / 1000).toFixed(0)} s`)

  const people = await (await page.request.get(`${fr}/${p.id}/people`)).json()
  expect(people.pending).toEqual([])
  const photos = await (await page.request.get(`${fr}/${p.id}/photos`)).json()
  const nameOf = new Map(photos.data.map((x: { photoId: string; name: string | null }) => [x.photoId, x.name]))
  for (const g of people.guests as { guestId: string; name: string; photos: number; doubtful: number }[]) {
    const d = await (await page.request.get(`${fr}/${p.id}/people/${g.guestId}`)).json()
    console.log(`  ${g.name}: ${d.photos.map((x: { photoId: string; doubtful: boolean }) => `${nameOf.get(x.photoId)}${x.doubtful ? ' (check)' : ''}`).join(', ')}`)
    // Each guest is found in their own pictures, and never surely in someone else's solo picture.
    const sure = d.photos.filter((x: { doubtful: boolean }) => !x.doubtful).map((x: { photoId: string }) => String(nameOf.get(x.photoId)))
    expect(sure.length).toBeGreaterThan(0)
    const others = ['david', 'priya', 'elena', 'marcus'].filter((o) => o !== g.name.toLowerCase())
    expect(sure.filter((n: string) => others.some((o) => n.startsWith(`${o}_`)))).toEqual([])
  }
  // The folder picker is stood in for by the browser's own private folder, holding the same originals.
  await page.addInitScript(() => Object.assign(window, { showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle('shoot', { create: true }) }))
  await page.goto(`/face-recognition/${p.id}?tab=people`)
  await expect(page.getByTestId('face-people-summary')).toContainText(`${files.length} photos read · 0 still to read`)
  await shot(page, 'found')
  await page.evaluate(
    async (list) => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('shoot', { create: true })
      const folder = await root.getDirectoryHandle('Reception', { create: true })
      for (const f of list) {
        const w = await (await folder.getFileHandle(f.name, { create: true })).createWritable()
        await w.write(Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)))
        await w.close()
      }
    },
    files.map((f) => ({ name: f, data: readFileSync(join(dir, f)).toString('base64') })),
  )
  await page.getByRole('button', { name: 'Copy originals for all guests' }).click()
  await expect(page.getByText(/copied into “Guest photos - Divya/)).toBeVisible({ timeout: 60_000 })
  const copies = await page.evaluate(async () => {
    type Dir = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> }
    const out: Record<string, number> = {}
    const walk = async (d: Dir, path: string) => {
      for await (const [name, h] of d.entries()) {
        if (h.kind === 'directory') await walk(h as Dir, `${path}${name}/`)
        else out[`${path}${name}`] = (await (h as FileSystemFileHandle).getFile()).size
      }
    }
    await walk((await (await navigator.storage.getDirectory()).getDirectoryHandle('shoot')) as Dir, '')
    return out
  })
  const guests = await guestsOf(page, p.id)
  for (const g of guests) {
    const mine = Object.entries(copies).filter(([path]) => path.startsWith('Guest photos - ') && path.includes(`/${g.number} - ${g.name} - `))
    expect(mine).toHaveLength(g.photos)
    // Byte for byte the originals.
    for (const [path, size] of mine) expect(size).toBe(readFileSync(join(dir, path.split('/').pop()!)).length)
  }
  console.log(`  folders: ${[...new Set(Object.keys(copies).filter((k) => k.startsWith('Guest photos - ')).map((k) => k.split('/')[1]))].join(' | ')}`)

  // A guest who registers afterwards: found by reading the originals again.
  await register(page, p.code, 'Elena', '98400 66666', readFileSync(join(SAMPLES!, 'elena_1.jpg')))
  await page.reload()
  await expect(page.getByTestId('face-people-summary')).toContainText(`${files.length} still to read`, { timeout: 90_000 })
  await page.getByLabel(/Read from the original photos/).check()
  await expect(page.getByRole('button', { name: 'Find guests' })).toBeEnabled({ timeout: 90_000 })
  // Find guests reads each new photo once, then looks again with the faces it kept: no photo is opened twice.
  const askedForAll: string[] = []
  page.on('request', (r) => void (/\/people\?all=1/.test(r.url()) && askedForAll.push(r.url())))
  await page.getByRole('button', { name: 'Find guests' }).click()
  await expect(page.getByTestId('face-people-summary')).toContainText('0 still to read', { timeout: 300_000 })
  await expect(page.getByText(/more found for your guests|No more photos found/)).toBeVisible({ timeout: 400_000 })
  expect(askedForAll).toEqual([])
  const after = await guestsOf(page, p.id)
  expect(after.map((g) => g.number)).toEqual([1, 2, 3])
  expect(after[2]).toMatchObject({ name: 'Elena' })
  expect(after[2].photos).toBeGreaterThan(0)
  console.log(`  Elena (registered late): ${after[2].photos} sure, ${after[2].doubtful} to check`)

  // "Look again": every photo is read once more, using each guest's found photos. Nobody loses a photo,
  // nobody gets another person's solo picture, and nothing is listed twice.
  await expect(page.getByText('Look again reads every photo once more.')).toBeVisible()
  await page.getByRole('button', { name: 'Look again for missed photos' }).click()
  await expect(page.getByText(/more found for your guests|No more photos found/)).toBeVisible({ timeout: 400_000 })
  await shot(page, 'looked-again')
  const again = await guestsOf(page, p.id)
  expect(again.map((g) => g.number)).toEqual([1, 2, 3])
  for (const [i, g] of again.entries()) {
    expect(g.photos).toBeGreaterThanOrEqual(after[i].photos)
    const d = await (await page.request.get(`${fr}/${p.id}/people/${g.guestId}`)).json()
    const ids = d.photos.map((x: { photoId: string }) => x.photoId)
    expect(new Set(ids).size).toBe(ids.length)
    const sure = d.photos.filter((x: { doubtful: boolean }) => !x.doubtful).map((x: { photoId: string }) => String(nameOf.get(x.photoId)))
    const others = ['david', 'priya', 'elena', 'marcus'].filter((o) => o !== g.name.toLowerCase())
    expect(sure.filter((n: string) => others.some((o) => n.startsWith(`${o}_`)))).toEqual([])
    console.log(`  after looking again, ${g.name}: ${g.photos} sure (was ${after[i].photos}), ${g.doubtful} to check`)
  }
  await expect(page.getByTestId('face-people-summary')).toContainText('0 still to read')
})

/**
 * An upload with two registered guests, where the server fails on the upload's second look (the requests that say
 * `again`). `failWith(photoId)` gives the status to fail with, or null to let the request through.
 */
async function uploadWhileSecondLookFails(page: Page, name: string, failWith: (photoId: string) => number | null) {
  const p = await setup(page, name)
  await register(page, p.code, 'David', '98400 44444', readFileSync(join(SAMPLES!, 'selfie.jpg')))
  await register(page, p.code, 'Priya', '98400 55555', readFileSync(join(SAMPLES!, 'priya_1.jpg')))
  const dir = join(test.info().outputPath('shoot'), 'Reception')
  mkdirSync(dir, { recursive: true })
  const files = readdirSync(SAMPLES!).filter((f) => f !== 'selfie.jpg' && /\.jpe?g$/i.test(f))
  for (const f of files) copyFileSync(join(SAMPLES!, f), join(dir, f))
  const failed: string[] = []
  // These tests are about the second look. The second face check (an 81 MB model) is a separate step, so it is switched off here: it just fails fast.
  await page.route('**/vendor/auraface/**', (route) => route.abort())
  await page.route('**/people/photo', async (route) => {
    const body = route.request().postDataJSON() as { photoId: string; again?: boolean }
    const status = body.again ? failWith(body.photoId) : null
    if (!status) return route.continue()
    failed.push(body.photoId)
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { code: 'E2E_INJECTED', message: 'Injected failure' } }) })
  })
  await page.goto(`/photo-selection/${p.id}`)
  const chooser = page.waitForEvent('filechooser')
  await page.locator('.ef-actions .ef-btn', { hasText: 'Upload Folder' }).click()
  await (await chooser).setFiles(dir)
  const dialog = page.getByRole('dialog', { name: 'Select Folders to Upload' })
  await expect(dialog.getByTestId('find-guests').getByRole('checkbox')).toBeChecked()
  await dialog.getByTestId('start-upload').click()
  await expect(page.getByText(`Looked for guests in ${files.length} photos`)).toBeVisible({ timeout: 400_000 })
  return { p, files, failed }
}

/** What the People page says about each guest after an upload: "name: N sure, M to check". */
async function foundFor(page: Page, projectId: string) {
  const people = await (await page.request.get(`${fr}/${projectId}/people`)).json()
  expect(people.pending).toEqual([])
  const out: string[] = []
  for (const g of people.guests as { guestId: string; name: string }[]) {
    const d = await (await page.request.get(`${fr}/${projectId}/people/${g.guestId}`)).json()
    const sure = d.photos.filter((x: { doubtful: boolean }) => !x.doubtful).length
    out.push(`${g.name}: ${sure} sure, ${d.photos.length - sure} to check`)
  }
  return out
}

test('studio: a photo the server fails on in the upload’s second look is tried again, and found', async ({ page }) => {
  test.setTimeout(600_000)
  await login(page)
  test.skip(!(await on(page)) || !SAMPLES, 'Needs FACE_RECOGNITION_ENABLED and FACE_SAMPLE_DIR')
  // The same upload twice: once with nothing going wrong, once where every photo fails its first second look (the server is busy).
  const calm = await uploadWhileSecondLookFails(page, 'Calm', () => null)
  expect(calm.failed).toEqual([])
  const found = await foundFor(page, calm.p.id)
  const seen = new Set<string>()
  const busy = await uploadWhileSecondLookFails(page, 'Busy', (id) => (seen.has(id) ? null : (seen.add(id), 503)))
  expect(busy.failed.length).toBeGreaterThan(0)
  // Nothing was left unchecked, so no warning, and every guest has exactly what the calm upload found.
  await expect(page.getByText(/could not be checked a second time/)).toHaveCount(0)
  expect(await foundFor(page, busy.p.id)).toEqual(found)
  console.log(`  ${busy.failed.length} second-look requests were failed on purpose and all recovered: ${found.join(' | ')}`)
})

test('studio: when the upload’s second look keeps failing, the upload says so and points to Look again', async ({ page }) => {
  test.setTimeout(600_000)
  await login(page)
  test.skip(!(await on(page)) || !SAMPLES, 'Needs FACE_RECOGNITION_ENABLED and FACE_SAMPLE_DIR')
  const { p, failed } = await uploadWhileSecondLookFails(page, 'Missed', () => 404)
  expect(failed.length).toBeGreaterThan(0)
  await expect(page.getByText(/could not be checked a second time/)).toBeVisible()
  await expect(page.getByText(/Press “Look again for missed photos” on the People page/)).toBeVisible()
  await shot(page, 'second-look-warning')
  // What step 1 found is kept, and the photos are all read: only the second look was left undone.
  const people = await (await page.request.get(`${fr}/${p.id}/people`)).json()
  expect(people.pending).toEqual([])
  console.log(`  ${failed.length} second-look requests failed for good; the upload said so`)
})

test('studio: QR & Setup keeps everything inside its box at common screen widths', async ({ page }) => {
  await login(page)
  test.skip(!(await on(page)), 'Needs FACE_RECOGNITION_ENABLED and the demo studio on VIP')
  const p = await setup(page, 'Qr')
  for (const width of [1366, 1147, 1000, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`/face-recognition/${p.id}?tab=setup`)
    await expect(page.getByAltText('Registration QR code')).toBeVisible()
    const spill = await page.evaluate(() =>
      ['.fr-qr-side', '.fr-window'].flatMap((sel) => {
        const root = document.querySelector(sel)!
        const edge = root.getBoundingClientRect().right
        return [...root.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().right > edge + 1).map((el) => `${sel} › ${el.tagName.toLowerCase()}.${String(el.className)}`)
      }),
    )
    expect(spill, `at ${width}px`).toEqual([])
  }
  await shot(page, 'qr-setup')
})
