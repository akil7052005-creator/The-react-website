import { expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gradientPng } from '../../apps/api/src/common/png'
import { login, uniqueTag } from './helpers'

// A studio that is not on VIP, on a server where Face Recognition is switched on (FACE_RECOGNITION_ENABLED=true).
// The Upload folders window quietly asks whether the event has face guests; the server answers "VIP only" for
// this studio. That background answer must not open the "Upgrade to keep going" dialog.
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

test('Pro studio, face feature on: opening Upload Folder shows the folders window, not the upgrade dialog', async ({ page }) => {
  await login(page)
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  test.skip(me.features?.faceRecognitionLive !== true || me.studio?.plan?.code === 'ALL_ACCESS', 'needs Face Recognition on and a studio that is not on VIP')

  const tag = uniqueTag()
  const couple = `Nila ${tag}`
  const eventTitle = `${couple} Wedding`
  await page.goto('/photo-selection')
  await page.getByRole('button', { name: 'Add Photo Selection' }).first().click()
  const form = page.getByRole('dialog', { name: 'Event Details' })
  await form.getByLabel('Customer Name').fill(couple)
  await form.getByLabel('Customer Phone Number').fill('98450 11224')
  await form.getByLabel('Event Name').fill(eventTitle)
  await form.getByLabel(/Selection Limit/).fill('2')
  await form.getByRole('button', { name: 'Add Event' }).click()
  await expect(form).toHaveCount(0)
  await page.locator('tr', { hasText: couple }).getByRole('link', { name: `Upload & Download: ${eventTitle}` }).click()
  await expect(page).toHaveURL(/\/photo-selection\/[0-9a-f-]{36}$/)

  const root = mkdtempSync(join(tmpdir(), 'wz-nopopup-'))
  const folder = join(root, 'Wedding')
  mkdirSync(folder)
  writeFileSync(join(folder, 'DSC_0001.png'), gradientPng(60, 40, 10, 10))
  const chooser = page.waitForEvent('filechooser')
  await page.locator('.ef-actions .ef-btn', { hasText: 'Upload Folder' }).click()
  await (await chooser).setFiles(folder)

  const dialog = page.getByRole('dialog', { name: 'Select Folders to Upload' })
  await expect(dialog.getByText('Albums (1)')).toBeVisible()
  // Give the background face check time to come back, then make sure no upgrade dialog opened.
  await page.waitForTimeout(1500)
  await expect(page.getByRole('dialog', { name: 'Upgrade to keep going' })).toHaveCount(0)
  await expect(page.getByText('Face Recognition is part of the VIP plan.')).toHaveCount(0)
})
