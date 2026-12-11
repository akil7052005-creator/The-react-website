import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// A shared WhatsApp number on the guest's QR page (FACE_RECOGNITION_ENABLED=true, demo studio on VIP).
// Skipped in a normal run. The page's face check is switched off here: a drawn pattern stands in for the selfie.

test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const SHOTS = process.env.FACE_SHOT_DIR
const tag = uniqueTag()
const fr = '/api/v1/face-recognition'
const shot = async (page: Page, name: string) => void (SHOTS && (await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true })))

test('guest: a family on one number registers one by one and sits together in the guest table', async ({ page, browser }) => {
  await login(page)
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  test.skip(!(me.features?.facePeople === true && me.studio?.plan?.code === 'ALL_ACCESS'), 'Needs FACE_RECOGNITION_ENABLED and the demo studio on VIP')

  const project = await (await page.request.post('/api/v1/selections/details', { data: { customerName: `Family ${tag}`, customerPhone: '98450 22334', eventName: `Family ${tag} Wedding`, quota: 5 } })).json()
  const event = await (await page.request.post(`${fr}/events`, { data: { projectId: project.id } })).json()
  await page.request.put(`${fr}/${project.id}`, { data: { ...event.setup, enabled: true } })
  const guests = async () => (await (await page.request.get(`${fr}/${project.id}/guests`)).json()) as { name: string; phone: string }[]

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
    await expect(guest.getByRole('checkbox')).not.toBeChecked() // each person agrees for themselves
    await guest.getByRole('checkbox').check()
    await guest.getByRole('button', { name: 'Register' }).click()
    await expect(guest.getByRole('heading', { name: 'You’re registered!' })).toBeVisible()
  }

  await guest.getByRole('button', { name: 'Get started' }).click()
  await guest.getByLabel('Your name').fill('Asha')
  await guest.getByLabel('WhatsApp number').fill('98400 33333')
  await finish()
  await expect(guest.getByRole('button', { name: 'Delete my data' })).toBeVisible()

  // Someone else registers on another phone in between.
  const other = await page.request.post(`/api/v1/public/face/${event.code}/register`, {
    multipart: { name: 'Bala', phone: '98400 44444', consent: 'true', deviceId: 'device-e2e-bala-aaaaaaaa', selfie: { name: 'me.png', mimeType: 'image/png', buffer: gradientPng(320, 240, 20, 60) } },
  })
  expect(other.status()).toBe(201)

  await guest.getByRole('button', { name: 'Add another person (same number)' }).click()
  await expect(guest.getByLabel('WhatsApp number')).toHaveValue('98400 33333')
  await expect(guest.getByLabel('Your name')).toHaveValue('')
  await guest.getByLabel('Your name').fill('Kiran')
  await finish()
  await expect(guest.getByRole('button', { name: 'Delete Asha’s data' })).toBeVisible()
  await expect(guest.getByRole('button', { name: 'Delete Kiran’s data' })).toBeVisible()
  await shot(guest, 'shared-number-done')

  // The studio's table: Kiran right below Asha, although Bala came in between.
  await page.goto(`/face-recognition/${project.id}?tab=guests`)
  const rows = page.getByTestId('face-guests-table').locator('tbody tr')
  await expect(rows).toHaveText([/Bala/, /Asha/, /Kiran/])
  await shot(page, 'shared-number-table')

  guest.once('dialog', (d) => void d.accept())
  await guest.getByRole('button', { name: 'Delete Kiran’s data' }).click()
  await expect(guest.getByRole('button', { name: 'Delete my data' })).toBeVisible()
  expect((await guests()).map((g) => g.name)).toEqual(['Bala', 'Asha'])
  expect(errors).toEqual([])
  await context.close()
})
