import { expect, test, type Page } from '@playwright/test'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// Face Recognition end to end, on the stand-in provider (FACE_RECOGNITION_ENABLED=true FACE_PROVIDER=mock,
// demo studio on VIP). Skipped in a normal run (flag off). The stand-in matches every scanned photo,
// so this checks the screens and the flow, not the AI.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const tag = uniqueTag()
const customer = `Meera ${tag}`
let project: { id: string }
let code = ''

async function liveAndVip(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.faceRecognitionLive === true && me.studio?.plan?.code === 'ALL_ACCESS'
}

/** A detailed (sharp, bright) test "selfie" that passes the phone's checks, drawn in the page. */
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

test('studio: the sidebar item, enable for an event, set up the QR', async ({ page }) => {
  await login(page)
  test.skip(!(await liveAndVip(page)), 'Needs FACE_RECOGNITION_ENABLED=true and the demo studio on VIP')
  project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: customer, customerPhone: '98450 22334', eventName: `${customer} Wedding`, quota: 5 } })).json()
  const folder = await (await page.request.post(`/api/v1/selections/${project.id}/folders`, { data: { name: 'Edited' } })).json()
  for (let i = 0; i < 3; i++) {
    const r = await page.request.post(`/api/v1/selections/${project.id}/photos`, { multipart: { folderId: folder.id, file: { name: `E${i}.png`, mimeType: 'image/png', buffer: gradientPng(80, 60, i * 70, i * 70 + 40) } } })
    expect(r.ok()).toBe(true)
  }

  // Directly below Photo Selection.
  const nav = page.locator('.nav-section').first().locator('.nav-link')
  const labels = await nav.allInnerTexts()
  expect(labels.map((l) => l.trim()).slice(0, 3)).toEqual(['Dashboard', 'Photo Selection', 'Face Recognition'])

  await page.getByRole('link', { name: 'Face Recognition' }).click()
  await expect(page.getByRole('heading', { name: 'Face Recognition', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: /Enable for an event/ }).first().click()
  const dlg = page.getByRole('dialog', { name: 'Enable for an event' })
  await dlg.getByLabel('Search event or customer').fill(customer)
  await dlg.getByText(`${customer} Wedding`).click()
  await dlg.getByRole('button', { name: 'Enable' }).click()
  await expect(page).toHaveURL(new RegExp(`/face-recognition/${project.id}`))
  await expect(page.getByRole('heading', { name: `${customer} Wedding`, level: 1 })).toBeVisible()

  await page.getByText('Guests can register').click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Open: guests can register')).toBeVisible()
  const url = await page.locator('.fr-url').innerText()
  code = url.split('/f/')[1]
  expect(code).toMatch(/^[A-Za-z0-9_-]{22,}$/)
})

test('guest: registers on the phone with a selfie', async ({ browser }) => {
  test.skip(!code, 'Studio step skipped')
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await phone.goto(`/f/${code}`)
  await expect(phone.getByRole('heading', { name: customer })).toBeVisible()
  await phone.getByRole('button', { name: 'Get started' }).click()
  await phone.getByRole('button', { name: 'Next' }).click()
  await expect(phone.getByText('Please enter your name')).toBeVisible()
  await phone.getByLabel('Your name').fill('Kavin')
  await phone.getByLabel('WhatsApp number').fill('98400 77777')
  await phone.getByText('Groom').click()
  await phone.getByRole('button', { name: 'Next' }).click()
  await phone.locator('input[type=file]').last().setInputFiles({ name: 'me.jpg', mimeType: 'image/jpeg', buffer: await selfie(phone) })
  await phone.getByRole('button', { name: 'Use this selfie' }).click()
  const register = phone.getByRole('button', { name: 'Register' })
  await expect(register).toBeDisabled()
  await phone.getByText(/I agree that my selfie and phone number/).click()
  await register.click()
  await expect(phone.getByRole('heading', { name: 'You’re registered!' })).toBeVisible()
  await expect(phone.getByRole('button', { name: 'Delete my data' })).toBeVisible()
})

test('studio: scan, review, send; the guest opens only their gallery', async ({ page, context }) => {
  test.skip(!code, 'Studio step skipped')
  test.setTimeout(180_000)
  await login(page)
  await page.goto(`/face-recognition/${project.id}?tab=guests`)
  const row = page.getByTestId('face-guests-table').getByRole('row', { name: /Kavin/ })
  await expect(row).toContainText('+91 9840077777')
  await expect(row).toContainText('Groom')

  await page.getByRole('tab', { name: /Scan photos/ }).click()
  await page.getByRole('button', { name: /Scan now/ }).click()
  await expect(page.getByText(/Last scan finished/)).toBeVisible({ timeout: 60_000 })

  await page.goto(`/face-recognition/${project.id}?tab=guests`)
  await expect(row).toContainText('Matched')
  await row.getByRole('button', { name: /Review Kavin/ }).click()
  const grid = page.getByRole('region', { name: 'Photos found for Kavin' })
  await expect(grid.locator('.fr-photo')).toHaveCount(3)
  await grid.getByRole('button', { name: 'Remove this photo (wrong match)' }).first().click()
  await expect(grid.locator('.fr-photo')).toHaveCount(2)
  await page.getByRole('button', { name: /Mark as reviewed/ }).click()
  const [wa] = await Promise.all([context.waitForEvent('page'), page.getByRole('button', { name: /^Send$/ }).click()])
  await wa.waitForURL(/wa\.me|whatsapp/, { waitUntil: 'commit' }).catch(() => undefined)
  const sentTo = decodeURIComponent(wa.url())
  // wa.me forwards to api.whatsapp.com/send?phone=… when online.
  expect(sentTo).toMatch(/wa\.me\/919840077777|phone=919840077777/)
  const gallery = /\/p\/([A-Za-z0-9_-]{22,})/.exec(sentTo)![1]
  await wa.close()

  const guest = await (await context.browser()!.newContext()).newPage()
  await guest.goto(`/p/${gallery}`)
  await expect(guest.getByText(/Hi Kavin, here are your 2 photos/)).toBeVisible()
  await expect(guest.locator('.fg-gallery img')).toHaveCount(2)
  await guest.getByRole('button', { name: 'Open photo 1' }).click()
  await expect(guest.getByRole('dialog', { name: 'Photo 1 of 2' })).toBeVisible()
})
