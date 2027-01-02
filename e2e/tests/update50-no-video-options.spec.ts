import { expect, test } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// Video is no longer offered: New Folder goes straight to the name of a photo folder (no Photo / Video choice), and the
// event's Settings have no "Video Download" row, Video add-on upgrade notice or "Allow video selection" switch.

const tag = uniqueTag()

test('New Folder makes a photo folder straight away, and Settings has no Video Download or video selection', async ({ page }) => {
  await login(page)
  const selection = await (await page.request.post('/api/v1/selections/details', { data: { customerName: `NoVideo ${tag}`, customerPhone: '98450 22337', eventName: `NoVideo ${tag} Wedding` } })).json()

  await page.goto(`/photo-selection/${selection.id}`)
  await page.getByRole('button', { name: 'New Folder' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel(/Folder name/)).toBeVisible()
  await expect(dialog.getByText('Video Folder')).toHaveCount(0)
  await expect(dialog.getByText(/Choose the type of folder/)).toHaveCount(0)
  await dialog.getByLabel(/Folder name/).fill(`Haldi ${tag}`)
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(page.getByText(`Haldi ${tag}`).first()).toBeVisible()
  const folders = await (await page.request.get(`/api/v1/selections/${selection.id}`)).json().catch(() => null)
  if (folders?.folders) expect(folders.folders.find((f: { name: string }) => f.name === `Haldi ${tag}`)?.type).toBe('photo')

  await page.goto(`/photo-selection/${selection.id}/settings`)
  await expect(page.getByText('Photos online')).toBeVisible()
  await expect(page.getByText('Video Download')).toHaveCount(0)
  await expect(page.getByText(/Video add-on bundle/)).toHaveCount(0)
  await expect(page.getByText('Allow video selection')).toHaveCount(0)
  await expect(page.getByText('Allow client selection')).toBeVisible()
})
