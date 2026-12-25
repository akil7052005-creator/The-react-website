import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { login, uniqueTag } from './helpers'

// The guest's done screen when the live gallery is on (FACE_RECOGNITION_ENABLED=true, demo studio on VIP): a green button
// puts the guest's private photos link into their OWN WhatsApp (a chat with their own number, link typed in; they tap Send),
// next to "Open my photos". Nothing is sent by Wedmanage, and the page no longer promises an automatic WhatsApp message.
// Skipped in a normal run. The page's face check is switched off here: a drawn pattern stands in for the selfie.

test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const tag = uniqueTag()
const fr = '/api/v1/face-recognition'
const SHOTS = process.env.FACE_SHOT_DIR
const shot = async (page: Page, name: string) => void (SHOTS && (await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true })))

test('guest: the done screen offers the photos link in their own WhatsApp', async ({ page, browser }) => {
  await login(page)
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  test.skip(!(me.features?.facePeople === true && me.studio?.plan?.code === 'ALL_ACCESS'), 'Needs FACE_RECOGNITION_ENABLED and the demo studio on VIP')

  const eventName = `Link ${tag} Wedding`
  const project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: `Link ${tag}`, customerPhone: '98450 22334', eventName } })).json()
  const event = await (await page.request.post(`${fr}/events`, { data: { projectId: project.id } })).json()
  expect((await page.request.put(`${fr}/${project.id}`, { data: { ...event.setup, enabled: true, liveGallery: true } })).ok()).toBe(true)

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const guest = await context.newPage()
  const errors: string[] = []
  guest.on('pageerror', (e) => errors.push(e.message))
  await guest.route(/\/api\/v1\/public\/face\/[^/]+$/, async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, json: { ...(await res.json()), photoCheck: false } })
  })
  await guest.goto(new URL(`/f/${event.code}`, page.url()).href)
  const picture = Buffer.from(
    await guest.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 480, height: 480 })
      const ctx = c.getContext('2d')!
      for (let y = 0; y < 480; y += 24) for (let x = 0; x < 480; x += 24) (ctx.fillStyle = (x + y) % 48 ? '#d8d8d8' : '#606060'), ctx.fillRect(x, y, 24, 24)
      return c.toDataURL('image/jpeg').split(',')[1]
    }),
    'base64',
  )
  const finish = async () => {
    await guest.getByRole('button', { name: 'Next' }).click()
    await guest.locator('input[type=file]:not([capture])').setInputFiles({ name: 'me.jpg', mimeType: 'image/jpeg', buffer: picture })
    await guest.getByRole('button', { name: 'Use this selfie' }).click()
    await guest.getByRole('button', { name: 'Register' }).click()
    await expect(guest.getByRole('heading', { name: 'You’re registered!' })).toBeVisible()
  }

  await guest.getByRole('button', { name: 'Get started' }).click()
  await guest.getByLabel('Your name').fill('Asha')
  await guest.getByLabel('WhatsApp number').fill('98400 33333')
  await finish()

  // The promise of an automatic WhatsApp message is gone; the link button is there.
  await expect(guest.getByText(/We’ll also send them on WhatsApp/)).toHaveCount(0)
  await expect(guest.getByText(/Send the link to your WhatsApp so you can open it any time/)).toBeVisible()
  const own = guest.getByRole('link', { name: 'Send my photos link to WhatsApp' })
  await expect(own).toBeVisible()
  const href = (await own.getAttribute('href')) ?? ''
  expect(href.startsWith('https://wa.me/919840033333?text=')).toBe(true)
  const text = decodeURIComponent(href.split('?text=')[1] ?? '')
  expect(text).toContain(`Your photos from ${eventName}: `)
  expect(text).toMatch(/\/p\/[A-Za-z0-9_-]{22,}$/)
  await expect(own).toHaveAttribute('target', '_blank')

  await shot(guest, 'guest-own-whatsapp')

  // "Open my photos" still opens the same private page.
  const open = guest.getByRole('link', { name: 'Open my photos' })
  const path = new URL(text.split(': ')[1]!).pathname
  await expect(open).toHaveAttribute('href', path)

  // Two people on one phone: each has their own pair of buttons.
  await guest.getByRole('button', { name: 'Add another person (same number)' }).click()
  await guest.getByLabel('Your name').fill('Kiran')
  await finish()
  await expect(guest.getByRole('link', { name: 'Send Asha’s photos link to WhatsApp' })).toBeVisible()
  await expect(guest.getByRole('link', { name: 'Send Kiran’s photos link to WhatsApp' })).toBeVisible()
  expect(errors).toEqual([])
  await context.close()
})

// The same link for an event whose live gallery is switched OFF: the guest still gets it, and its page says the photos are
// not ready until the studio shares them.
test('guest: an event with the live gallery off still gives the link, and the page says the photos are not ready yet', async ({ page, browser }) => {
  await login(page)
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  test.skip(!(me.features?.facePeople === true && me.studio?.plan?.code === 'ALL_ACCESS'), 'Needs FACE_RECOGNITION_ENABLED and the demo studio on VIP')

  const project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: `Off ${tag}`, customerPhone: '98450 22335', eventName: `Off ${tag} Wedding` } })).json()
  const event = await (await page.request.post(`${fr}/events`, { data: { projectId: project.id } })).json()
  expect(event.setup.liveGallery).toBe(true) // the default for a new event
  expect((await page.request.put(`${fr}/${project.id}`, { data: { ...event.setup, enabled: true, liveGallery: false } })).ok()).toBe(true)

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const guest = await context.newPage()
  await guest.route(/\/api\/v1\/public\/face\/[^/]+$/, async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, json: { ...(await res.json()), photoCheck: false } })
  })
  await guest.goto(new URL(`/f/${event.code}`, page.url()).href)
  const picture = Buffer.from(
    await guest.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 480, height: 480 })
      const ctx = c.getContext('2d')!
      for (let y = 0; y < 480; y += 24) for (let x = 0; x < 480; x += 24) (ctx.fillStyle = (x + y) % 48 ? '#d8d8d8' : '#606060'), ctx.fillRect(x, y, 24, 24)
      return c.toDataURL('image/jpeg').split(',')[1]
    }),
    'base64',
  )
  await guest.getByRole('button', { name: 'Get started' }).click()
  await guest.getByLabel('Your name').fill('Meera')
  await guest.getByLabel('WhatsApp number').fill('98400 44444')
  await guest.getByRole('button', { name: 'Next' }).click()
  await guest.locator('input[type=file]:not([capture])').setInputFiles({ name: 'me.jpg', mimeType: 'image/jpeg', buffer: picture })
  await guest.getByRole('button', { name: 'Use this selfie' }).click()
  await guest.getByRole('button', { name: 'Register' }).click()
  await expect(guest.getByRole('heading', { name: 'You’re registered!' })).toBeVisible()

  // The old "we'll send them on WhatsApp" is gone: the link is here, and says when the photos appear.
  await expect(guest.getByText(/once the photographer has shared them/)).toBeVisible()
  await expect(guest.getByRole('link', { name: 'Send my photos link to WhatsApp' })).toBeVisible()
  await shot(guest, 'guest-link-live-off')
  await guest.getByRole('link', { name: 'Open my photos' }).click()
  await expect(guest.getByText(/Hi Meera, your photos are not ready yet/)).toBeVisible()
  await expect(guest.locator('.fg-gallery img')).toHaveCount(0)
  await shot(guest, 'guest-page-not-ready')
  await context.close()
})
