import { expect, test, type Page } from '@playwright/test'
import { login, uniqueTag } from './helpers'

// Assign team (ASSIGN_TEAM_ENABLED=true on the API; skipped when it is off): the Team column, the form
// (captain, members, a new category), the on-the-spot messages and the update rules.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const tag = uniqueTag()
const customer = `Divya ${tag}`
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))
const rand = String(Math.floor(Math.random() * 90_000) + 10_000)
const n = (base: number) => String((Number(rand) + base) % 100_000).padStart(5, '0')
const captainPhone = `98${n(100)}111`.slice(0, 10)
const sureshPhone = `97${n(200)}222`.slice(0, 10)
const dronePhone = `96${n(300)}333`.slice(0, 10)

async function live(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.assignTeam === true
}

test('studio: the Team column; assign a captain and members (with a new category); the messages', async ({ page, context }) => {
  await login(page)
  test.skip(!(await live(page)), 'ASSIGN_TEAM_ENABLED is off')
  await page.request.post('/api/v1/bookings', { data: { customerName: customer, phone: '98402 55555', eventName: 'Wedding', eventDate: iso(15), orderPrice: 90000, advance: 10000 } })
  await page.goto(`/booking-quotation/booking?search=${encodeURIComponent(customer)}`)
  const row = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) })
  await expect(row.getByRole('button', { name: `Assign team for ${customer}` })).toBeVisible()
  const headers = (await page.getByTestId('bookings-table').locator('thead th').allTextContents()).map((h) => h.trim())
  // Booking & Quotation → Booking: no Reminders column (that's on Reminders → Customer).
  expect(headers.slice(-5)).toEqual(['Order Price', 'Team', 'Invoice', 'Edit', 'Delete'])

  await row.getByRole('button', { name: `Assign team for ${customer}` }).click()
  const dialog = page.getByRole('dialog', { name: new RegExp(`Assign team · ${customer} – Wedding`) })
  const form = dialog.getByTestId('team-form')
  // Captain is required.
  await dialog.getByRole('button', { name: 'Assign' }).click()
  await expect(form.getByText('Enter the name')).toBeVisible()
  await form.getByLabel('Captain name').fill(`Karthik ${tag}`)
  await form.getByLabel('Phone').first().fill(captainPhone)
  await expect(form.getByLabel('Save to Staff list')).toBeChecked()

  await form.getByRole('button', { name: 'Add member' }).click()
  const m1 = form.getByRole('group', { name: 'Team member 1' })
  await m1.getByRole('combobox', { name: /^Category/ }).selectOption({ label: 'Traditional photographer' })
  await m1.getByLabel('Member name').fill('Suresh')
  await m1.getByLabel('Phone').fill(sureshPhone)

  await form.getByRole('button', { name: 'Add member' }).click()
  const m2 = form.getByRole('group', { name: 'Team member 2' })
  await m2.getByRole('combobox', { name: /^Category/ }).selectOption({ label: '+ Add new category…' })
  await m2.getByLabel('New category name').fill(`Drone ${tag}`)
  await m2.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(m2.getByRole('combobox', { name: /^Category/ })).toHaveValue(/[0-9a-f-]{36}/)
  await m2.getByLabel('Member name').fill('Arjun')
  // The same phone twice is refused.
  await m2.getByLabel('Phone').fill(sureshPhone)
  await dialog.getByRole('button', { name: 'Assign' }).click()
  await expect(m2.getByText('This phone is already in the team')).toBeVisible()
  await m2.getByLabel('Phone').fill(dronePhone)
  await expect(form.getByLabel('Notify customer and team on WhatsApp')).toBeChecked()
  await dialog.getByRole('button', { name: 'Assign' }).click()

  // The messages, Ready to send; the customer's mentions only the captain.
  const sendTable = page.getByTestId('team-send-table')
  await expect(sendTable.locator('tbody tr')).toHaveCount(4)
  const customerRow = sendTable.locator('tbody tr').filter({ has: page.getByText(/^Customer · /) })
  await expect(customerRow).toContainText(`Your captain is Karthik ${tag}`)
  await expect(customerRow).not.toContainText('Suresh')
  await expect(customerRow).not.toContainText('Arjun')
  const memberRow = sendTable.locator('tbody tr').filter({ has: page.getByText(/^Team member · /) }).filter({ hasText: 'Suresh' })
  const captainRow = sendTable.locator('tbody tr').filter({ has: page.getByText(/^Captain · /) })
  if ((await (await page.request.get('/api/v1/auth/me')).json()).features?.defaultTemplates === true) {
    // With the default templates on, the editable "Team assigned" message goes to everyone and names the customer's contact.
    await expect(memberRow).toContainText('contact: +91 98402 55555')
    await expect(captainRow).toContainText('contact: +91 98402 55555')
  } else {
    // The older "Duty assigned" messages: only the captain gets the customer's number.
    await expect(memberRow).not.toContainText('98402 55555')
    await expect(captainRow).toContainText('Customer: +91 98402 55555')
  }

  const [wa] = await Promise.all([context.waitForEvent('page'), customerRow.getByRole('button', { name: `Send on WhatsApp to ${customer}` }).click()])
  await wa.waitForURL(/wa\.me|whatsapp/, { waitUntil: 'commit' }).catch(() => undefined)
  expect(decodeURIComponent(wa.url())).toContain(`Your captain is Karthik ${tag}`)
  await wa.close()
  await expect(customerRow).toContainText('Sent')
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(row.getByRole('button', { name: `View assigned team for ${customer}` })).toHaveText('Assigned ✓')
})

test('studio: Update messages only who changed; the Reminders popup lists them and can remind a member', async ({ page }) => {
  await login(page)
  test.skip(!(await live(page)), 'ASSIGN_TEAM_ENABLED is off')
  // With the default templates on, the "Team assigned" messages replace these "Duty assigned" ones (see update31-reminders-by-audience).
  test.skip((await (await page.request.get('/api/v1/auth/me')).json()).features?.defaultTemplates === true, 'DEFAULT_TEMPLATES_ENABLED is on')
  await page.goto(`/booking-quotation/booking?search=${encodeURIComponent(customer)}`)
  const row = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) })
  await row.getByRole('button', { name: `View assigned team for ${customer}` }).click()
  const form = page.getByTestId('team-form')
  await expect(form.getByLabel('Captain name')).toHaveValue(`Karthik ${tag}`)
  // Replace Arjun with Vijay (same category).
  const m2 = form.getByRole('group', { name: 'Team member 2' })
  await m2.getByLabel('Member name').fill('Vijay')
  await m2.getByLabel('Phone').fill(`95${n(400)}444`.slice(0, 10))
  await page.getByRole('button', { name: 'Update' }).click()
  const sendTable = page.getByTestId('team-send-table')
  await expect(sendTable.locator('tbody tr')).toHaveCount(2)
  await expect(sendTable).toContainText('Vijay')
  await expect(sendTable).toContainText(`Karthik ${tag}`)
  // No message to the customer (the captain didn't change).
  await expect(sendTable.getByText(/^Customer · /)).toHaveCount(0)
  await page.getByRole('button', { name: 'Done' }).click()

  await page.goto(`/reminders/customers?search=${encodeURIComponent(customer)}`)
  await page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) }).getByRole('button', { name: `Reminders for ${customer}` }).click()
  await expect(page.getByTestId('team-messages-table')).toContainText('Vijay')
  await page.getByRole('button', { name: 'Add reminder' }).click()
  await page.getByLabel('Send to').selectOption({ label: `Captain · Karthik ${tag}` })
  const rform = page.getByTestId('reminder-form')
  await expect(rform.locator('#rmf-event')).toHaveValue(/[0-9a-f-]{36}/)
})

test('studio: the Team messages templates are on the Team tab’s Templates', async ({ page }) => {
  await login(page)
  test.skip(!(await live(page)), 'ASSIGN_TEAM_ENABLED is off')
  await page.goto('/reminders/team?tab=templates')
  const t = page.getByTestId('team-templates-table')
  await expect(t.getByRole('row', { name: /Team assigned – customer/ })).toContainText('Your captain is {captain_name}')
  await expect(t.getByRole('row', { name: /Duty assigned – captain/ })).toBeVisible()
  await expect(t.getByRole('row', { name: /Duty assigned – member/ })).toBeVisible()
})
