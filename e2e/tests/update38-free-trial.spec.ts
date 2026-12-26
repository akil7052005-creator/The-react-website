import { expect, test } from '@playwright/test'
import { signupStudio } from './helpers'

// The Free plan is a flat 5-day trial of 1 customer event and 200 photos (the "free until 31 Dec" offer is closed):
// the signup page, the plan cards and a brand-new studio's dashboard all say so, with no date in it.

test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

test('the sign-up page and the plan card say "5-day free trial", 1 customer event and 200 photos, with no December date', async ({ page }) => {
  await page.goto('/signup')
  const card = page.getByRole('region', { name: 'Create your studio' })
  await expect(card.getByText('5-day free trial · no card needed')).toBeVisible()
  await page.goto('/pricing')
  const free = page.getByTestId('menu-plan-STARTER')
  await expect(free).toContainText('Free')
  await expect(free).toContainText('5-day trial')
  await expect(free).toContainText('1 customer event')
  await expect(free).toContainText('Up to 200 photos per event')
  await expect(free).not.toContainText(/Dec|until|November/)
})

test('a brand-new studio starts a 5-day countdown, and the plans page shows the same Free plan', async ({ page }) => {
  await signupStudio(page)
  const usage = page.getByRole('region', { name: 'Plan usage' })
  await expect(usage).toContainText('Events 0/1')
  await expect(usage).toContainText(/trial ends \d{1,2} [A-Z][a-z]{2}/)
  await page.goto('/my-subscription')
  await expect(page.getByText(/Free Subscription\s*·\s*5 days left/)).toBeVisible()
  await page.goto('/subscriptions')
  await expect(page.getByText('Free · 5-day trial').first()).toBeVisible()
  await expect(page.getByText('1 customer event').first()).toBeVisible()
  await expect(page.getByText('Up to 200 photos per event').first()).toBeVisible()
  await expect(page.locator('main')).not.toContainText(/until 31 Dec|December 31|in November/)
})

test('Face Recognition is open to a fresh Free trial (1 event, 200 photos): its page, not the "VIP plan" screen', async ({ page }) => {
  await signupStudio(page)
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  test.skip(me.features?.faceRecognitionLive !== true, 'Needs FACE_RECOGNITION_ENABLED=true on the server')
  await page.goto('/face-recognition')
  await expect(page.getByRole('heading', { name: 'Face Recognition', level: 1 })).toBeVisible()
  await expect(page.getByText('Face Recognition and QR & Setup are part of the VIP plan')).toHaveCount(0)
  await expect(page.getByText('No events yet')).toBeVisible()
  // ...and the sidebar does not tag it "VIP" while the trial is live.
  await expect(page.getByRole('link', { name: /Face Recognition/ }).first()).not.toContainText('VIP')
})
