import { expect, test } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// The event link (/f/<code>) on a phone that already registered for the event opens that guest's own photos straight away
// (it used to start at "Get started" again). A different phone still starts at the form. Several people on one phone see who
// to open. The photos page offers "Register someone else" to get back to the form.
// Needs FACE_RECOGNITION_ENABLED=true and the demo studio on VIP. The page's face check is switched off: a drawn pattern stands in for the selfie.

test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const tag = uniqueTag()
const fr = '/api/v1/face-recognition'

test('guest: a phone that registered opens its photos straight from the event link; another phone is asked for details', async ({ page, browser }) => {
  await login(page)
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  test.skip(!(me.features?.facePeople === true && me.studio?.plan?.code === 'ALL_ACCESS'), 'Needs FACE_RECOGNITION_ENABLED and the demo studio on VIP')

  const eventName = `Return ${tag} Wedding`
  const project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: `Return ${tag}`, customerPhone: '98450 22336', eventName } })).json()
  const event = await (await page.request.post(`${fr}/events`, { data: { projectId: project.id } })).json()
  expect((await page.request.put(`${fr}/${project.id}`, { data: { ...event.setup, enabled: true, liveGallery: true } })).ok()).toBe(true)
  const link = new URL(`/f/${event.code}`, page.url()).href

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const guest = await phone.newPage()
  const errors: string[] = []
  guest.on('pageerror', (e) => errors.push(e.message))
  await guest.route(/\/api\/v1\/public\/face\/[^/]+$/, async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, json: { ...(await res.json()), photoCheck: false } })
  })
  await guest.goto(link)
  const picture = Buffer.from(
    await guest.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 480, height: 480 })
      const ctx = c.getContext('2d')!
      for (let y = 0; y < 480; y += 24) for (let x = 0; x < 480; x += 24) (ctx.fillStyle = (x + y) % 48 ? '#d8d8d8' : '#606060'), ctx.fillRect(x, y, 24, 24)
      return c.toDataURL('image/jpeg').split(',')[1]
    }),
    'base64',
  )
  const register = async (who: string) => {
    await guest.getByLabel('Your name').fill(who)
    await guest.getByLabel('WhatsApp number').fill('98400 55555')
    await guest.getByRole('button', { name: 'Next' }).click()
    await guest.locator('input[type=file]:not([capture])').setInputFiles({ name: 'me.jpg', mimeType: 'image/jpeg', buffer: picture })
    await guest.getByRole('button', { name: 'Use this selfie' }).click()
    await guest.getByRole('button', { name: 'Register' }).click()
    await expect(guest.getByRole('heading', { name: 'You’re registered!' })).toBeVisible()
  }

  // First visit: the form, as before.
  await guest.getByRole('button', { name: 'Get started' }).click()
  await register('Asha')
  const mine = new URL(await guest.getByRole('link', { name: 'Open my photos' }).getAttribute('href').then((h) => new URL(h!, link).href)).pathname
  expect(mine).toMatch(/^\/p\/[A-Za-z0-9_-]{22,}$/)

  // The link opened again on the same phone (from WhatsApp, say): the guest's photos, no form, no "Get started".
  await guest.goto(link)
  await expect(guest).toHaveURL(new RegExp(`${mine}$`))
  await expect(guest.getByRole('heading', { name: eventName })).toBeVisible()
  await expect(guest.getByRole('button', { name: 'Get started' })).toHaveCount(0)
  // Back does not bounce to the form and straight on again.
  await guest.goBack()
  await expect(guest.getByRole('button', { name: 'Get started' })).toHaveCount(0)

  // "Register someone else" from the photos page is the way back to the form.
  await guest.goto(new URL(mine, link).href)
  await guest.getByRole('link', { name: 'Register someone else from this phone' }).click()
  await expect(guest).toHaveURL(/\/f\/[^/]+\?new=1$/)
  await guest.getByRole('button', { name: 'Get started' }).click()
  await register('Kiran')

  // Two people on the phone: the link shows whose photos to open, and still lets another person be added.
  await guest.goto(link)
  await expect(guest.getByRole('link', { name: 'Open Asha’s photos' })).toBeVisible()
  await expect(guest.getByRole('link', { name: 'Open Kiran’s photos' })).toBeVisible()
  await expect(guest.getByRole('button', { name: 'Add another person (same number)' })).toBeVisible()
  await expect(guest.getByRole('button', { name: 'Get started' })).toHaveCount(0)
  expect(errors).toEqual([])

  // A different phone (nothing remembered) is still asked for its details.
  const other = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const stranger = await other.newPage()
  await stranger.goto(link)
  await expect(stranger.getByRole('button', { name: 'Get started' })).toBeVisible()
  await phone.close()
  await other.close()
})
