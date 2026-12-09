import { expect, test, type Page } from '@playwright/test'
import { closeNewInvoicePopup, login, uniqueTag } from './helpers'

// Default reminder templates (DEFAULT_TEMPLATES_ENABLED=true on the API; skipped when it is off).
// Admin manages the templates; a studio sees them, makes its own copy, and a new booking gets its
// automatic reminders; picking a template in Add reminder fills the date and time.

test.describe.configure({ mode: 'serial' })
test.beforeEach(() => test.skip(test.info().project.name !== 'desktop', 'Desktop run only'))

const ADMIN = { email: 'admin@weddyzone.app', password: 'Admin@2026' }
const tag = uniqueTag()
const customer = `Anu ${tag}`
const iso = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000))

async function live(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json()
  return me.features?.defaultTemplates === true
}

test('admin: Reminder templates below Subscriptions; add, switch to Auto, delete', async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password)
  test.skip(!(await live(page)), 'DEFAULT_TEMPLATES_ENABLED is off')
  const labels = (await page.locator('.nav-section').first().locator('.nav-link').allInnerTexts()).map((l) => l.trim())
  expect(labels.slice(labels.indexOf('Subscriptions'), labels.indexOf('Subscriptions') + 2)).toEqual(['Subscriptions', 'Reminder templates'])

  await page.getByRole('link', { name: 'Reminder templates' }).click()
  await expect(page.getByRole('heading', { name: 'Reminder templates', level: 1 })).toBeVisible()
  await expect(page.getByText('Auto-sending: On')).toBeVisible()
  const table = page.getByTestId('dt-admin-table')
  await expect(table.locator('tbody tr')).toHaveCount(6)
  await expect(table.getByRole('row', { name: /Booking confirmed/ })).toContainText('On booking day')
  await expect(table.getByRole('row', { name: /Event tomorrow/ })).toContainText('6:00 PM')
  await page.getByRole('tab', { name: 'Staff' }).click()
  await expect(table.getByRole('row', { name: /Duty reminder/ })).toContainText('Manual')
  await page.getByRole('tab', { name: 'Customer' }).click()

  const name = `Album ${tag}`
  await page.getByRole('button', { name: 'Add template' }).click()
  const form = page.getByTestId('dt-form')
  await form.getByLabel('Template name').fill(name)
  await form.getByRole('button', { name: 'Insert Customer name' }).click()
  await form.getByLabel(/^Message/).pressSequentially(', your album is ready!')
  await expect(form.getByTestId('dt-preview')).toHaveText('Priya, your album is ready!')
  // "On event day" has no number of days.
  await form.getByLabel('Timing').selectOption('EVENT_DAY')
  await expect(form.getByLabel('Days')).toHaveCount(0)
  await form.getByLabel('Timing').selectOption('AFTER_EVENT')
  await form.getByLabel('Days').fill('30')
  await form.getByLabel('Hour').selectOption('11')
  await form.getByLabel('Minute').selectOption('0')
  await form.getByRole('group', { name: 'Time' }).getByRole('button', { name: 'AM', exact: true }).click()
  await page.getByRole('button', { name: 'Save template' }).click()
  const row = table.getByRole('row', { name: new RegExp(name) })
  await expect(row).toContainText('30 days after event')
  await expect(row).toContainText('11:00 AM')

  await row.getByRole('button', { name: `${name}: Manual. Change` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Make Auto' }).click()
  await expect(row.getByRole('button', { name: `${name}: Auto. Change` })).toBeVisible()
  await row.getByRole('button', { name: `Delete template ${name}` }).click()
  await expect(page.getByText('Studios using their own edited copy keep it.')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(row).toHaveCount(0)
})

test('admin: Photo selection templates can be timed from the photos being sent and submitted, and be Auto', async ({ page }) => {
  await login(page, ADMIN.email, ADMIN.password)
  test.skip(!(await live(page)), 'DEFAULT_TEMPLATES_ENABLED is off')
  await page.goto('/admin/reminder-templates')
  await page.getByRole('tab', { name: 'Photo selection' }).click()
  const table = page.getByTestId('dt-admin-table')
  await expect(table.getByRole('row', { name: /Photos sent/ })).toContainText('Before selection: when photos are sent')
  await expect(table.getByRole('row', { name: /Photos sent/ })).toContainText('Auto')
  await expect(table.getByRole('row', { name: /Gallery closing soon/ })).toContainText('2 days before the gallery closes')
  await expect(table.getByRole('row', { name: /Selection received/ })).toContainText('After submission: right away')
  await expect(table.getByRole('row', { name: /Editing update/ })).toContainText('After submission: 7 days later')
  // Selection pending keeps its booking timing and can't be Auto.
  await expect(table.getByRole('row', { name: /Selection pending/ })).toContainText('Manual')

  const name = `Album soon ${tag}`
  await page.getByRole('button', { name: 'Add template' }).click()
  const form = page.getByTestId('dt-form')
  await form.getByLabel('Template name').fill(name)
  await form.getByLabel('Type').selectOption('PHOTO_SELECTION')
  await form.getByLabel(/^Message/).fill('Hi {name}, your {event} album is almost ready! – {studio}')
  // The photo timings are offered only for this type.
  await expect(form.getByLabel('Timing').locator('option[value="AFTER_SUBMITTED"]')).toHaveCount(1)
  // Triggered by the selection itself, not by the event date.
  await expect(form.getByLabel('Timing').locator('optgroup[label="Photo selection"] option')).toHaveText(['Before selection (photos sent, not yet submitted)', 'Before the gallery closes', 'After submission', 'After delivery'])
  await form.getByLabel('Timing').selectOption('AFTER_SUBMITTED')
  await expect(form.getByText('0 = right away')).toBeVisible()
  // A Customer template can't use a photo timing: it goes back to a booking one, and the option is gone.
  await form.getByLabel('Type').selectOption('CUSTOMER')
  await expect(form.getByLabel('Timing').locator('option[value="AFTER_SUBMITTED"]')).toHaveCount(0)
  await form.getByLabel('Type').selectOption('PHOTO_SELECTION')
  await form.getByLabel('Timing').selectOption('AFTER_SUBMITTED')
  await form.getByLabel('Days').fill('21')
  await form.locator('.dt-mode-card', { hasText: 'Made for every project' }).click()
  await page.getByRole('button', { name: 'Save template' }).click()
  const row = table.getByRole('row', { name: new RegExp(name) })
  await expect(row).toContainText('After submission: 21 days later')
  await expect(row.getByRole('button', { name: `${name}: Auto. Change` })).toBeVisible()
  await row.getByRole('button', { name: `Delete template ${name}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(row).toHaveCount(0)
})

test('studio: defaults on the Templates tab; Edit makes a copy, Reset brings the default back', async ({ page }) => {
  await login(page)
  test.skip(!(await live(page)), 'DEFAULT_TEMPLATES_ENABLED is off')
  // A fresh studio's own seeded templates are made on its first template list; make them first, so the page's
  // two lists (made at the same moment) don't race on a brand-new database.
  await page.request.get('/api/v1/reminder-templates')
  await page.goto('/reminders/customers?tab=templates')
  const table = page.getByTestId('dt-studio-table')
  const pay = table.getByRole('row', { name: /Payment due/ })
  await expect(pay).toContainText('Wedmanage default')
  await expect(pay).toContainText('7 days before event')
  // The photo selection reminders are on the Photo Selection tab, not mixed into the customer ones.
  await expect(table.getByRole('row', { name: /Photos sent/ })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Photo selection reminders', exact: true })).toHaveCount(0)
  // The unedited seeded copy isn't listed twice.
  await expect(page.getByTestId('templates-table').getByRole('row', { name: /Payment due/ })).toHaveCount(0)
  await page.goto('/reminders/photo-selection?tab=templates')
  await expect(page.getByRole('heading', { name: 'Photo selection reminders', exact: true })).toBeVisible()
  const photo = page.getByTestId('dt-studio-selection-table')
  await expect(photo.getByRole('row', { name: /Photos sent/ })).toContainText('Before selection: when photos are sent')
  await expect(photo.getByRole('row', { name: /Editing update/ })).toContainText('After submission: 7 days later')
  await expect(photo.getByRole('row', { name: /Payment due/ })).toHaveCount(0)
  await page.goto('/reminders/customers?tab=templates')

  await pay.getByRole('button', { name: 'Edit template Payment due' }).click()
  const form = page.getByTestId('dt-form')
  await form.getByLabel(/^Message/).fill('Hi {name}, a gentle reminder: {due} is due. – {studio}')
  await page.getByRole('button', { name: 'Save template' }).click()
  await expect(pay).toContainText('Edited')
  await expect(pay).toContainText('a gentle reminder')

  await pay.getByRole('button', { name: 'Reset Payment due to default' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reset to default' }).click()
  await expect(pay).toContainText('Wedmanage default')
  await expect(pay).not.toContainText('a gentle reminder')
})

test('studio: a new booking gets its automatic reminders; a picked template fills the date and time', async ({ page }) => {
  await login(page)
  test.skip(!(await live(page)), 'DEFAULT_TEMPLATES_ENABLED is off')
  await page.goto('/booking-quotation/booking')
  await page.getByRole('button', { name: 'Add booking' }).first().click()
  const form = page.getByTestId('booking-form')
  await form.getByLabel(/Customer name/).fill(customer)
  await form.getByLabel(/Customer phone/).fill('98401 23456')
  await form.getByLabel(/Event name/).fill('Wedding')
  await form.getByLabel(/Event date/).fill(iso(30))
  await form.getByLabel(/Order price/).fill('120000')
  await form.getByLabel(/Advance paid/).fill('20000')
  await page.getByRole('dialog').getByRole('button', { name: /Add booking$/ }).click()
  await expect(page.getByText(`Booking added for ${customer}`)).toBeVisible()
  await closeNewInvoicePopup(page)

  // Its reminders are on Reminders → Customer.
  await page.goto(`/reminders/customers?search=${encodeURIComponent(customer)}`)
  const row = page.getByTestId('bookings-table').getByRole('row', { name: new RegExp(customer) })
  await row.getByRole('button', { name: `Reminders for ${customer}` }).click()
  const reminders = page.getByTestId('reminders-table').locator('tbody tr')
  // Every Active Customer template made one: the 3 Auto ones say Automatic, the 3 Manual ones say Manual.
  await expect(reminders).toHaveCount(6)
  await expect(page.getByTestId('reminders-table').getByText('Automatic')).toHaveCount(3)
  await expect(page.getByTestId('reminders-table').getByText('Manual', { exact: true })).toHaveCount(3)
  await expect(page.getByTestId('reminders-table')).toContainText('10:00 AM')

  await page.getByRole('button', { name: 'Add reminder' }).click()
  const rform = page.getByTestId('reminder-form')
  await rform.getByLabel('Template').selectOption({ label: 'Payment due' })
  await expect(rform.getByTestId('message-preview')).toContainText(`Hi ${customer}, your balance of ₹1,00,000`)
  await expect(rform.locator('#rmf-date')).toHaveValue(iso(23))
  await expect(rform.getByLabel('Hour')).toHaveValue('10')
  await expect(rform.getByLabel('Minute')).toHaveValue('0')
  await expect(rform.getByRole('group', { name: 'Time' }).getByRole('button', { name: 'AM', exact: true })).toHaveAttribute('aria-pressed', 'true')
  // "Event tomorrow" (1 day before at 6:00 PM) → 6:00 PM, the day before the event.
  await rform.getByLabel('Template').selectOption({ label: 'Event tomorrow' })
  await expect(rform.locator('#rmf-date')).toHaveValue(iso(29))
  await expect(rform.getByLabel('Hour')).toHaveValue('6')
  await expect(rform.getByRole('group', { name: 'Time' }).getByRole('button', { name: 'PM', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await rform.getByRole('button', { name: 'Add reminder' }).click()
  await expect(page.getByText(/Reminder scheduled for .* at 6:00 PM/)).toBeVisible()
  await expect(reminders).toHaveCount(7)
})
