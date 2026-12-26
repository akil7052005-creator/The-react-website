import { expect, type Page } from '@playwright/test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** Phones (≤ 640px) show the Photo Selection list as cards; wider screens show the table. */
export const isPhoneList = (page: Page) => (page.viewportSize()?.width ?? 1366) <= 640

/** A Photo Selection list row: the table row, or the card on phones. */
export function selectionRow(page: Page, text: string | RegExp) {
  return isPhoneList(page)
    ? page.getByTestId('selection-cards').locator('article', { hasText: text })
    : page.getByTestId('selections-table').locator('tbody tr', { hasText: text })
}

/** Where the e2e API server saves console-mode emails (MAIL_OUTBOX_DIR in playwright.config.ts). */
const OUTBOX = resolve(__dirname, '../../apps/api/e2e-mail')

/** The newest email sent to `to`, or null if none has arrived yet. */
export function latestMailTo(to: string): { to: string; subject: string; text: string } | null {
  if (!existsSync(OUTBOX)) return null
  const mails = readdirSync(OUTBOX)
    .sort()
    .reverse()
    .map((f) => JSON.parse(readFileSync(join(OUTBOX, f), 'utf8')) as { to: string; subject: string; text: string })
  return mails.find((m) => m.to === to) ?? null
}

/**
 * The studio sidebar's collapsible groups (Services, Business, Plans & Wallet, Account): opens one so its links can be
 * clicked. Only one group is open at a time, so this also closes whichever other group was open. On a phone the menu is
 * opened first. Does nothing if the group is already open.
 */
export async function openNavGroup(page: Page, group: 'Services' | 'Business' | 'Plans & Wallet' | 'Account') {
  if ((page.viewportSize()?.width ?? 1366) <= 1024 && (await page.locator('.app.nav-open').count()) === 0) await page.getByRole('button', { name: 'Open menu' }).click()
  const toggle = page.locator('aside.sidebar').getByRole('button', { name: group, exact: true })
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
}

export const DEMO = { email: 'hello@goldenhour.studio', password: 'Golden@2026' }

/**
 * Letters-only tag unique to this moment. The desktop and mobile projects share one database,
 * so data a test saves must not collide with what the other project saved earlier in the run.
 */
export function uniqueTag(): string {
  return Date.now().toString(26).replace(/\d/g, (d) => 'qrstuvwxyz'[Number(d)])
}

/** Signs up a brand-new studio (on the Starter trial) and lands on its dashboard. */
export async function signupStudio(page: Page, email = `studio.${Date.now()}@example.com`, password = 'Fresh2026x') {
  await page.goto('/signup')
  // The home page's Create your studio card (the Login panel has an Email field too).
  const card = page.getByRole('region', { name: 'Create your studio' })
  await card.getByLabel('Studio name').fill('Fresh Frames')
  await card.getByLabel('Your name').fill('Asha Menon')
  await card.getByRole('textbox', { name: 'Email' }).fill(email)
  await card.getByLabel('Phone number (+91)').fill('98400 33445')
  await card.getByRole('textbox', { name: 'Password', exact: true }).fill(password)
  await card.getByRole('button', { name: 'Create studio' }).click()
  await expect(page).toHaveURL(/\/$/)
  return { email, password }
}

export async function login(page: Page, email = DEMO.email, password = DEMO.password) {
  await page.goto('/login')
  // The Login panel (the Create your studio card on the same page has Email and Password too).
  const panel = page.getByRole('dialog', { name: 'Log in' })
  await panel.getByRole('textbox', { name: 'Email' }).fill(email)
  await panel.getByRole('textbox', { name: 'Password', exact: true }).fill(password)
  await panel.getByRole('button', { name: 'Log in' }).click()
  await expect(page).not.toHaveURL(/\/login/)
}

/**
 * After Add booking saves a booking, its new invoice pops up once (when the studio has a state set). Closes it
 * with "Not now"; carries on when it does not appear.
 */
export async function closeNewInvoicePopup(page: Page) {
  const notNow = page.getByRole('dialog', { name: /is ready$/ }).getByRole('button', { name: 'Not now' })
  try {
    await notNow.waitFor({ timeout: 8000 })
    await notNow.click()
  } catch {
    // No popup: nothing to close.
  }
}
