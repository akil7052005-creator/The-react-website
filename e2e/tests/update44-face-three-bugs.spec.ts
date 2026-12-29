import { expect, test, type Page } from '@playwright/test'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// Three Face Recognition bugs, each with its own tests (FACE_RECOGNITION_ENABLED=true, demo studio on VIP; skipped otherwise):
//  1. The "Watching ... stopped when the page was reloaded" bar showed up although this browser tab never watched that event.
//  2. The guest's registration page froze while the guest typed (the face checker started up on the details step).
//  3. "Face Recognition event not found" with only a Retry button, when an event's page is opened for an event that is gone.
// The folder tests need the installed Chrome (E2E_CHANNEL=chrome): the default headless browser cannot keep a folder handle.

// Every test makes its own events (a failing test restarts the browser worker, so nothing is shared between tests).
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const tag = uniqueTag()
const fr = '/api/v1/face-recognition'
const needChrome = () => test.skip(test.info().project.use.channel !== 'chrome', 'Needs the installed Chrome: run with E2E_CHANNEL=chrome')
const ghost = '0b6f3a52-9d1e-4c7a-8f34-5a1c2e9d7b10'

type Ev = { projectId: string; code: string }

/** Signs in; the test is skipped unless Face Recognition is on and the demo studio is on VIP. */
async function signIn(page: Page) {
  await login(page)
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  test.skip(!(me.features?.faceRecognitionLive === true && me.studio?.plan?.code === 'ALL_ACCESS'), 'Needs FACE_RECOGNITION_ENABLED=true and the demo studio on VIP')
}

async function makeEvent(page: Page, name: string): Promise<Ev> {
  const project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: name, customerPhone: '98450 22334', eventName: `${name} Wedding` } })).json()
  const made = await page.request.post(`${fr}/events`, { data: { projectId: project.id } })
  expect(made.status()).toBe(201)
  const event = await made.json()
  expect((await page.request.put(`${fr}/${project.id}`, { data: { ...event.setup, enabled: true } })).ok()).toBe(true)
  return { projectId: project.id, code: event.code }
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

/** What an earlier visit left behind: a folder remembered as "being watched" for an event, which this tab never started. */
async function leftOverFolder(page: Page, projectId: string) {
  await page.evaluate(async (id) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('camera', { create: true })
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('wedmanage-live-folder', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('folders', { keyPath: 'projectId' })
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('folders', 'readwrite')
      tx.objectStore('folders').put({ projectId: id, handle: dir, name: 'camera', watching: true, at: Date.now(), counts: { sent: 5, readTotal: 0, addedTotal: 0 } })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }, projectId)
}

/** Waits until the browser's database holds the folder being watched (it is written a moment after "Watching" shows). */
const folderRemembered = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const open = indexedDB.open('wedmanage-live-folder', 1)
            open.onsuccess = () => {
              const all = open.result.transaction('folders').objectStore('folders').getAll()
              all.onsuccess = () => resolve(all.result.filter((r: { watching: boolean }) => r.watching).length)
            }
          }),
      ),
    )
    .toBeGreaterThan(0)

/** The browser wants the folder allowed again after a reload (so the bar offers one click instead of starting by itself). */
const askAgain = (page: Page) =>
  page.addInitScript(() => {
    const proto = (window as unknown as { FileSystemDirectoryHandle: { prototype: Record<string, unknown> } }).FileSystemDirectoryHandle.prototype
    proto.queryPermission = async () => 'prompt'
    proto.requestPermission = async () => 'granted'
  })

// ---------------------------------------------------------------- Bug 1

test.describe('bug 1: the "watching stopped" bar only for a folder this tab was watching', () => {
  test('a folder remembered by an earlier visit brings no bar and does not start by itself', async ({ page }) => {
    needChrome()
    test.setTimeout(90_000)
    await signIn(page)
    const a = await makeEvent(page, `Bug A ${tag}`)
    await page.goto('/photo-selection')
    await leftOverFolder(page, a.projectId)

    // The browser would let the folder be used again at once: nothing may start by itself.
    await page.goto('/photo-selection')
    await page.waitForTimeout(3_000)
    await expect(page.locator('.live-bar')).toHaveCount(0)
    await page.goto(`/face-recognition/${a.projectId}?tab=live`)
    await expect(page.getByRole('button', { name: 'Choose folder and start' })).toBeVisible()
    await expect(page.getByText(/Watching “camera”/)).toHaveCount(0)

    // The browser would ask for the folder again: no "stopped when the page was reloaded" anywhere.
    await askAgain(page)
    await page.goto('/photo-selection')
    await page.waitForTimeout(3_000)
    await expect(page.locator('.live-bar')).toHaveCount(0)
    await page.goto(`/face-recognition/${a.projectId}?tab=live`)
    await expect(page.getByRole('button', { name: 'Choose folder and start' })).toBeVisible()
    await expect(page.getByText(/stopped when the page was reloaded/)).toHaveCount(0)
    await page.goto(`/face-recognition/${a.projectId}?tab=people`)
    await page.waitForTimeout(2_000)
    await expect(page.locator('.live-bar')).toHaveCount(0)
  })

  test('after a real reload the bar is on that event only, not on another event', async ({ page }) => {
    needChrome()
    test.setTimeout(120_000)
    await signIn(page)
    page.on('dialog', (d) => void d.accept())
    const a = await makeEvent(page, `Bug A ${tag}`)
    const b = await makeEvent(page, `Bug B ${tag}`)
    await page.goto(`/face-recognition/${a.projectId}?tab=live`)
    await stubPicker(page)
    await page.getByRole('button', { name: 'Choose folder and start' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Watching' })).toContainText('Watching “camera”')
    await folderRemembered(page)

    await askAgain(page)
    // Reload on the OTHER event's page: its own page has nothing to do with the folder.
    await page.goto(`/face-recognition/${b.projectId}?tab=people`)
    await page.waitForTimeout(3_000)
    await expect(page.locator('.live-bar')).toHaveCount(0)

    // On the event that was being watched, the same reload offers one click.
    await page.goto(`/face-recognition/${a.projectId}?tab=people`)
    const bar = page.locator('.live-bar')
    await expect(bar).toContainText('stopped when the page was reloaded', { timeout: 30_000 })
    await bar.getByRole('button', { name: 'Continue watching' }).click()
    await expect(bar).toContainText('Watching the folder “camera” for live photos')
    await bar.getByRole('link', { name: 'Open Live tab' }).click()
    await page.getByRole('button', { name: 'Stop watching' }).click()
  })

  test('a start that failed leaves no bar behind', async ({ page }) => {
    needChrome()
    test.setTimeout(90_000)
    await signIn(page)
    page.on('dialog', (d) => void d.accept())
    const a = await makeEvent(page, `Bug A ${tag}`)
    await page.goto(`/face-recognition/${a.projectId}?tab=live`)
    await stubPicker(page)
    await page.route(/\/api\/v1\/selections\/[^/]+\/folders$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { message: 'Server is busy' } }) : route.continue()))
    await page.getByRole('button', { name: 'Choose folder and start' }).click()
    await expect(page.locator('.fr-live-error')).toBeVisible()
    await page.unroute(/\/api\/v1\/selections\/[^/]+\/folders$/)

    await askAgain(page)
    await page.goto('/photo-selection')
    await page.waitForTimeout(3_000)
    await expect(page.locator('.live-bar')).toHaveCount(0)
  })

  test('an event that no longer exists brings no bar, so there is no link into a "not found" page', async ({ page }) => {
    needChrome()
    test.setTimeout(120_000)
    await signIn(page)
    page.on('dialog', (d) => void d.accept())
    const gone = await makeEvent(page, `Bug gone ${tag}`)
    await page.goto(`/face-recognition/${gone.projectId}?tab=live`)
    await stubPicker(page)
    await page.getByRole('button', { name: 'Choose folder and start' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Watching' })).toContainText('Watching “camera”')
    await folderRemembered(page)
    // The event is deleted (from another tab, say) while this tab watches it; then this tab is reloaded.
    expect((await page.request.delete(`${fr}/${gone.projectId}`)).ok()).toBe(true)

    await askAgain(page)
    await page.goto('/photo-selection')
    await page.waitForTimeout(3_000)
    await expect(page.locator('.live-bar')).toHaveCount(0)
  })
})

// ---------------------------------------------------------------- Bug 3

test.describe('bug 3: "Face Recognition event not found"', () => {
  test('an event that is gone says so and offers the way back, not a Retry that can never work', async ({ page }) => {
    await signIn(page)
    await page.goto(`/face-recognition/${ghost}?tab=live`)
    await expect(page.getByRole('heading', { name: 'This event is not available' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0)
    await page.getByRole('link', { name: 'Back to Face Recognition' }).click()
    await expect(page).toHaveURL(/\/face-recognition$/)
  })

  test('deleting the setup does not flash the "not found" page while it goes', async ({ page }) => {
    test.setTimeout(90_000)
    await signIn(page)
    const doomed = await makeEvent(page, `Bug delete ${tag}`)
    let asked = 0
    page.on('response', (r) => r.url().endsWith(`${fr}/${doomed.projectId}`) && r.request().method() === 'GET' && r.status() === 404 && asked++)
    await page.goto(`/face-recognition/${doomed.projectId}?tab=setup`)
    // Records every moment the page shows an error instead of the event.
    await page.evaluate(() => {
      const w = window as unknown as { __sawError: number }
      w.__sawError = 0
      new MutationObserver(() => {
        if (document.querySelector('.error-state')) w.__sawError++
      }).observe(document.body, { childList: true, subtree: true })
    })
    await page.getByRole('button', { name: 'Delete setup' }).click()
    await page.getByRole('button', { name: 'Delete setup' }).last().click()
    await expect(page).toHaveURL(/\/face-recognition$/)
    expect(await page.evaluate(() => (window as unknown as { __sawError: number }).__sawError)).toBe(0)
    expect(asked).toBe(0)
  })

  test('switching tabs, paging and reloading inside an event never loses the event', async ({ page }) => {
    test.setTimeout(120_000)
    await signIn(page)
    const a = await makeEvent(page, `Bug A ${tag}`)
    const missing: string[] = []
    page.on('response', (r) => r.url().includes(`${fr}/`) && r.status() === 404 && missing.push(r.url()))
    await page.goto(`/face-recognition/${a.projectId}`)
    const tabs = ['People', 'Guests', 'Live', 'QR & Setup']
    for (let round = 0; round < 3; round++) {
      for (const name of tabs) {
        await page.getByRole('tab', { name }).click()
        await expect(page.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')
        await expect(page.locator('.error-state')).toHaveCount(0)
      }
    }
    await page.getByRole('tab', { name: 'Guests' }).click()
    await page.reload()
    await expect(page.getByRole('tab', { name: 'Guests' })).toHaveAttribute('aria-selected', 'true')
    await page.goBack()
    await page.goto(`/face-recognition`)
    await page.getByRole('link', { name: /^Open Bug A/ }).first().click()
    await expect(page).toHaveURL(new RegExp(`/face-recognition/${a.projectId}`))
    await expect(page.locator('.error-state')).toHaveCount(0)
    expect(missing).toEqual([])
  })
})

// ---------------------------------------------------------------- Bug 2

test.describe('bug 2: the guest registration page stays usable while the guest types', () => {
  test('on a slow phone, the page is never held up for seconds on the details step, and what is typed shows at once', async ({ browser, page }) => {
    test.setTimeout(180_000)
    await signIn(page)
    const a = await makeEvent(page, `Bug A ${tag}`)
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
    const guest = await context.newPage()
    // A phone is several times slower than this computer.
    const cdp = await context.newCDPSession(guest)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    await guest.addInitScript(() => {
      const w = window as unknown as { __long: { at: number; ms: number }[]; __lag: number[] }
      w.__long = []
      w.__lag = []
      new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__long.push({ at: Math.round(e.startTime), ms: Math.round(e.duration) }))).observe({ type: 'longtask', buffered: true })
      let down = 0
      window.addEventListener('keydown', (e) => (down = e.timeStamp), true)
      window.addEventListener('input', () => w.__lag.push(Math.round(performance.now() - down)), true)
    })
    await guest.goto(new URL(`/f/${a.code}`, page.url()).href)
    await guest.getByRole('button', { name: 'Get started' }).click()
    // The details step is on screen from here: typing, then a pause (the old page began its photo checker in the pause).
    const from = await guest.evaluate(() => Math.round(performance.now()))
    await guest.getByLabel('Your name').click()
    for (const ch of 'Asha Menon Kumar') {
      await guest.keyboard.type(ch)
      await guest.waitForTimeout(150)
    }
    await guest.waitForTimeout(3_000)
    await guest.getByLabel('WhatsApp number').click()
    for (const ch of '9840033333') {
      await guest.keyboard.type(ch)
      await guest.waitForTimeout(400)
    }
    await guest.waitForTimeout(6_000)
    const seen = await guest.evaluate(() => {
      const w = window as unknown as { __long: { at: number; ms: number }[]; __lag: number[] }
      return { long: w.__long, lag: w.__lag, name: (document.getElementById('fg-name') as HTMLInputElement).value, phone: (document.getElementById('fg-phone') as HTMLInputElement).value, to: Math.round(performance.now()) }
    })
    expect(seen.name).toBe('Asha Menon Kumar')
    expect(seen.phone).toBe('9840033333')
    // No stretch of 2.5 seconds or more in which the page could not answer a tap or a key, while the details step was showing.
    const held = seen.long.filter((l) => l.at >= from && l.at <= seen.to)
    expect(Math.max(0, ...held.map((l) => l.ms))).toBeLessThan(2_500)
    expect(Math.max(0, ...seen.lag)).toBeLessThan(1_000)

    // Next still opens the selfie screen at once.
    await guest.getByRole('button', { name: 'Next' }).click()
    await expect(guest.getByRole('button', { name: 'Take a selfie' })).toBeVisible({ timeout: 5_000 })
    await context.close()
  })
})
